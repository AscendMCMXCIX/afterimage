/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script, run with node, not bundled */
/*
  Page-load and interaction measurements (LCP, CLS, INP, TTFB, FCP) under documented conditions.
  Not part of the test suite; run on purpose, before and after a change:

    node scripts/perf/vitals.cjs --base http://127.0.0.1:3000 --demo --label after
    node scripts/perf/vitals.cjs --base https://afterimage-playlists.vercel.app --label production

  Conditions (written into the results):
  - "chromium-mobile": iPhone 13 viewport, touch, Chromium with Lighthouse's mobile throttling
    (150 ms round trip, 1.6 Mbit/s down, 0.75 Mbit/s up, CPU slowed 4x).
  - "webkit": iPhone 13 profile in WebKit (Safari's engine), this machine's network and CPU
    (Playwright can't throttle WebKit). WebKit only reports the metrics it supports.
  Each page is loaded RUNS times in a fresh browser context (cold browser cache; the server may be
  warm). The p75 of each metric is reported. INP here is the longest tap → next paint among a few
  taps on the page (Event Timing where supported; otherwise a rAF-based proxy), not field data.

  With --demo it signs in through the demo sign-in and measures member pages, including a long
  playlist made of LONG_TRACKS tracks inserted into the local demo database. Nothing about any
  account is written to the results.
*/
const { chromium, webkit, devices } = require("playwright");
const { execFileSync } = require("node:child_process");
const { mkdirSync, writeFileSync } = require("node:fs");
const { dirname } = require("node:path");

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const BASE = arg("base", "http://127.0.0.1:3000");
const DEMO = args.includes("--demo");
const LABEL = arg("label", "");
const RUNS = Number(arg("runs", "5"));
const OUT = arg("out", `test-results/perf/vitals-${LABEL || "run"}.json`);
const ONLY = arg("browsers", "chromium-mobile,webkit").split(",");
const LONG_TRACKS = Number(arg("long", "400"));
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://afterimage:afterimage@127.0.0.1:5432/afterimage";

const p75 = (xs) => {
  const s = xs.filter((x) => typeof x === "number" && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  return Math.round(s[Math.min(s.length - 1, Math.ceil(s.length * 0.75) - 1)] * 1000) / 1000;
};

const OBSERVE = () => {
  const w = window;
  w.__v = { lcp: null, cls: 0, inp: [], fcp: null, supported: {} };
  const sup = PerformanceObserver.supportedEntryTypes || [];
  w.__v.supported = { lcp: sup.includes("largest-contentful-paint"), cls: sup.includes("layout-shift"), event: sup.includes("event") };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__v.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) w.__v.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.interactionId) w.__v.inp.push(e.duration);
    }).observe({ type: "event", buffered: true, durationThreshold: 16 });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.name === "first-contentful-paint") w.__v.fcp = e.startTime;
    }).observe({ type: "paint", buffered: true });
  } catch {}
  // Proxy for browsers without Event Timing: pointerdown → the paint after the next frame.
  w.__v.proxy = [];
  addEventListener(
    "pointerdown",
    (ev) => {
      const t0 = ev.timeStamp || performance.now();
      requestAnimationFrame(() => setTimeout(() => w.__v.proxy.push(performance.now() - t0), 0));
    },
    true,
  );
};

async function newContext(browserName) {
  const browser = browserName === "webkit" ? await webkit.launch() : await chromium.launch();
  const device = devices["iPhone 13"];
  const ctx = await browser.newContext({ ...device, ...(browserName === "webkit" ? {} : { defaultBrowserType: undefined }), locale: "en-AU", timezoneId: "Australia/Sydney", colorScheme: "dark" });
  await ctx.addInitScript(OBSERVE);
  return { browser, ctx };
}

async function throttle(page, browserName) {
  if (browserName !== "chromium-mobile") return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
}

async function demoSignIn(ctx) {
  const who = `perf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const res = await ctx.request.post(`${BASE}/api/auth/demo`, { form: { role: "owner", who, next: "/", age: "confirmed" }, headers: { Origin: BASE }, maxRedirects: 0 });
  if (res.status() !== 303) throw new Error(`demo sign-in answered ${res.status()}`);
  return who;
}

/** A playlist of LONG_TRACKS tracks for the signed-in demo account, made by repeating a generated one. */
async function longPlaylist(ctx) {
  const page = await ctx.newPage();
  await page.goto(`${BASE}/playlists`);
  const ids = await page.locator('a[href^="/playlists/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")).filter((h) => /^\/playlists\/[0-9a-f-]{36}$/.test(h)));
  await page.close();
  let id = ids[0]?.split("/")[2];
  if (!id) throw new Error("no demo playlist to grow (the demo account starts with none?)");
  const sql = `
    with v as (select pv.playlist_id, pv.items from playlist_versions pv join playlists p on p.id = pv.playlist_id and pv.version = p.current_version where p.id = '${id}'),
    grown as (
      select jsonb_agg(jsonb_set(jsonb_set(e.item, '{track,id}', to_jsonb((e.item->'track'->>'id') || '_x' || g.n)), '{track,title}', to_jsonb((e.item->'track'->>'title') || ' ' || g.n)) order by g.n, e.ord) as items
      from v, generate_series(1, 60) g(n), jsonb_array_elements(v.items) with ordinality e(item, ord)
    )
    update playlist_versions pv set items = (select jsonb_path_query_array(items, '$[0 to ${LONG_TRACKS - 1}]') from grown)
    from playlists p where p.id = pv.playlist_id and pv.version = p.current_version and p.id = '${id}'
    returning jsonb_array_length(pv.items);`;
  const out = execFileSync("psql", [DATABASE_URL, "-tAc", sql]).toString().trim();
  return { id, tracks: Number(out.split("\n")[0]) };
}

async function measure(browserName, path, setup) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const { browser, ctx } = await newContext(browserName);
    try {
      if (setup) await setup(ctx);
      const page = await ctx.newPage();
      await throttle(page, browserName);
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
      const t0 = Date.now();
      const resp = await page.goto(`${BASE}${path}`, { waitUntil: "load", timeout: 90_000 });
      await page.waitForTimeout(1500);
      // A few taps on things that do nothing harmful: the page body and the first tab or disclosure.
      for (const sel of ["main h1", "main summary", "main [role=tab]"]) {
        const el = page.locator(sel).first();
        if (await el.count()) await el.tap({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(400);
      }
      const nav = await page.evaluate(() => {
        const n = performance.getEntriesByType("navigation")[0];
        return n ? { ttfb: n.responseStart, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, transfer: n.transferSize } : null;
      });
      const v = await page.evaluate(() => window.__v);
      const dom = await page.evaluate(() => document.getElementsByTagName("*").length);
      const inp = v.inp.length ? Math.max(...v.inp) : v.proxy.length ? Math.max(...v.proxy) : null;
      runs.push({ status: resp?.status() ?? null, finalPath: new URL(page.url()).pathname, wall: Date.now() - t0, ttfb: nav?.ttfb ?? null, fcp: v.fcp, lcp: v.lcp, cls: v.supported.cls ? v.cls : null, inp, inpSource: v.inp.length ? "event-timing" : "raf-proxy", supported: v.supported, dom, errors });
    } finally {
      await browser.close();
    }
  }
  const pick = (k) => p75(runs.map((r) => r[k]));
  return { path, finalPath: runs[0]?.finalPath, status: runs[0]?.status, p75: { ttfb: pick("ttfb"), fcp: pick("fcp"), lcp: pick("lcp"), cls: pick("cls"), inp: pick("inp"), wall: pick("wall") }, dom: runs[0]?.dom, inpSource: runs[0]?.inpSource, supported: runs[0]?.supported, errors: [...new Set(runs.flatMap((r) => r.errors))] };
}

(async () => {
  const results = {};
  let setup;
  let paths = ["/", "/legal/privacy"];
  let longInfo = null;
  if (DEMO) {
    // One demo account, with a saved playlist made through the app (Create → Generate → Save),
    // then grown to LONG_TRACKS tracks in the local demo database. Each measured context signs in
    // again as the same account (fresh cookies, cold browser cache).
    const { browser, ctx } = await newContext("webkit");
    const who = await demoSignIn(ctx);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/create`);
    await page.waitForTimeout(2500);
    await page.locator("#genre").fill("melodic house");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByTestId("generate").click();
    await page.getByTestId("save-playlist").waitFor({ timeout: 60_000 });
    await page.getByTestId("save-playlist").click();
    await page.waitForURL(/\/playlists\/[0-9a-f-]{36}/, { timeout: 30_000 });
    await page.close();
    longInfo = await longPlaylist(ctx);
    await browser.close();
    setup = async (c) => {
      const r = await c.request.post(`${BASE}/api/auth/demo`, { form: { role: "owner", who, next: "/", age: "confirmed" }, headers: { Origin: BASE }, maxRedirects: 0 });
      if (r.status() !== 303) throw new Error("demo sign-in failed");
    };
    paths = ["/", "/playlists", `/playlists/${longInfo.id}`, "/create", "/settings"];
  }
  for (const b of ONLY) {
    results[b] = [];
    for (const p of paths) {
      process.stdout.write(`${b} ${p} … `);
      const r = await measure(b, p, setup);
      results[b].push(r);
      if (longInfo) r.path = r.path.replace(longInfo.id, ":long");
      console.log(JSON.stringify(r.p75), r.dom, r.errors.length ? `errors: ${r.errors.join(" | ")}` : "");
    }
  }
  if (DEMO && longInfo) results.long = { tracks: longInfo.tracks };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), label: LABEL, base: BASE.replace(/\/\/[^/]*@/, "//"), runs: RUNS, conditions: { "chromium-mobile": "iPhone 13, 150 ms RTT, 1.6 Mbit/s down, 0.75 up, CPU x4", webkit: "iPhone 13 profile, WebKit, unthrottled" }, results }, null, 2));
  console.log(`written ${OUT}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
