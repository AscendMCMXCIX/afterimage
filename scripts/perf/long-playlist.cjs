/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script, run with node, not bundled */
/*
  Long-playlist measurements: opening, editing and saving a playlist of 400 and 1,000 tracks.
  Not part of the test suite; run on purpose against local production builds in demo mode. To
  compare two builds under the same conditions, start both (on different ports, same database) and
  give both: their runs are interleaved, so load from anything else on the machine falls on both.

    AFTERIMAGE_DEMO_MODE=1 APP_URL=http://127.0.0.1:3401 pnpm exec next start -H 127.0.0.1 -p 3401   # before
    AFTERIMAGE_DEMO_MODE=1 APP_URL=http://127.0.0.1:3400 pnpm exec next start -H 127.0.0.1 -p 3400   # after
    node scripts/perf/long-playlist.cjs --bases before=http://127.0.0.1:3401,after=http://127.0.0.1:3400 --sizes 400,1000

  Conditions (written into the results): iPhone 13 profile, this machine's CPU and network (no
  throttling), Chromium and WebKit (Safari's engine); "chromium-x4" (--browsers) is Chromium with its
  CPU slowed four times, closer to a phone. Each open is a fresh browser context (cold
  cache, signed in again). The playlist is made through the app (Create → Generate → Save), then
  grown to N tracks in the local demo database (as scripts/perf/vitals.cjs does). Nothing about any
  account is written to the results.

  Open (median and range of RUNS loads):
  - htmlKB: the page's HTML as sent; rscKB: its server-component payload (a client navigation).
  - firstRowsMs: the first frame with track rows on screen; interactiveMs: React has attached to the
    first row (its menu and drag handle work); allRowsMs: every row is in the page and React has
    attached to the last one (drag, menus and find in page reach every row).
  - frameGapMs: the time in frames over 50 ms apart (whole), from the first frame until a second
    after allRowsMs: the page couldn't draw or answer a tap at once. longestFrameMs: the longest.
    Work React splits into slices (a transition) lets frames through, so it doesn't count; a timer
    heartbeat would count it, because the browser runs React's slices before timers.
  - tbtMs (Chromium only, Long Tasks API): the sum of each task's time over 50 ms, same window.
  - fcp, lcp, cls where the engine reports them; dom: elements once every row is in.
  Edits (median of --edit-rounds, default 3, ranges): click or key → the next painted frame (rAF, then a task), the same
  proxy vitals.cjs uses without Event Timing.
  Save: the bytes of the save request's body and the time from the click to "Saved."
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
// label=url pairs; --base URL --label X for one build.
const BASES = (arg("bases", "") || `${arg("label", "run")}=${arg("base", "http://127.0.0.1:3400")}`).split(",").map((p) => {
  const [label, url] = p.split("=");
  return { label, url };
});
const RUNS = Number(arg("runs", "5"));
const OUT = arg("out", `test-results/perf/long-playlist-${BASES.map((b) => b.label).join("-vs-")}.json`);
const ENGINES = arg("browsers", "webkit,chromium").split(",");
const SIZES = arg("sizes", "400,1000").split(",").map(Number);
const SKIP = arg("skip", "").split(",");
const EDIT_ROUNDS = Number(arg("edit-rounds", "3"));
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://afterimage:afterimage@127.0.0.1:5432/afterimage";
for (const b of BASES) if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(b.url)) throw new Error("local servers only: this script grows playlists in the local database");

const stats = (xs) => {
  const s = xs.filter((x) => typeof x === "number" && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  return { median: Math.round(s[Math.floor(s.length / 2)] * 10) / 10, min: Math.round(s[0] * 10) / 10, max: Math.round(s[s.length - 1] * 10) / 10, n: s.length };
};

// Installed before any of the page's own scripts: frames, rows, long tasks, paint entries, layout shifts.
const OBSERVE = () => {
  const w = window;
  w.__p = { frames: [], rows: [], lcp: null, cls: 0, fcp: null, clicks: [], longTasks: [], firstRows: null, interactive: null };
  const fiber = (el) => !!el && Object.keys(el).some((k) => k.startsWith("__reactFiber") || k.startsWith("__reactProps"));
  let last = null;
  const frame = () => {
    const now = performance.now();
    if (last !== null && now - last > 50) w.__p.frames.push([last, now - last]);
    last = now;
    if (w.__p.interactive === null) {
      const first = document.querySelector('[data-testid="track-row"]');
      if (first && w.__p.firstRows === null) w.__p.firstRows = now;
      if (fiber(first?.querySelector("button"))) w.__p.interactive = now;
    }
    if (!w.__p.stop) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__p.longTasks.push([e.startTime, e.duration]);
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__p.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) w.__p.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.name === "first-contentful-paint") w.__p.fcp = e.startTime;
    }).observe({ type: "paint", buffered: true });
  } catch {}
  // Input → next paint: rAF after the event, then a task (the frame has been produced by then).
  const mark = (ev) => {
    const t0 = ev.timeStamp || performance.now();
    requestAnimationFrame(() => setTimeout(() => w.__p.clicks.push(performance.now() - t0), 0));
  };
  addEventListener("click", mark, true);
  addEventListener("keydown", mark, true);
};

const launch = (engine) => (engine === "webkit" ? webkit.launch() : chromium.launch());
async function context(browser, base, who) {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "en-AU", timezoneId: "Australia/Sydney", colorScheme: "dark" });
  await ctx.addInitScript(OBSERVE);
  const r = await ctx.request.post(`${base}/api/auth/demo`, { form: { role: "owner", who, next: "/", age: "confirmed" }, headers: { Origin: base }, maxRedirects: 0 });
  if (r.status() !== 303) throw new Error(`demo sign-in answered ${r.status()}`);
  return ctx;
}

/** A saved playlist for `who`, made through the app, then grown to `n` tracks in the database. */
async function longPlaylist(base, who, n) {
  const browser = await launch("chromium");
  try {
    const ctx = await context(browser, base, who);
    const page = await ctx.newPage();
    await page.goto(`${base}/create`);
    await page.waitForTimeout(1500);
    await page.locator("#genre").fill("melodic house");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByTestId("generate").click();
    await page.getByTestId("save-playlist").waitFor({ timeout: 60_000 });
    await page.getByTestId("save-playlist").click();
    await page.waitForURL(/\/playlists\/[0-9a-f-]{36}/, { timeout: 30_000 });
    const id = new URL(page.url()).pathname.split("/")[2];
    const sql = `
      with v as (select pv.items from playlist_versions pv join playlists p on p.id = pv.playlist_id and pv.version = p.current_version where p.id = '${id}'),
      grown as (
        select jsonb_agg(jsonb_set(jsonb_set(e.item, '{track,id}', to_jsonb((e.item->'track'->>'id') || '_x' || g.n)), '{track,title}', to_jsonb((e.item->'track'->>'title') || ' ' || g.n)) order by g.n, e.ord) as items
        from v, generate_series(1, 400) g(n), jsonb_array_elements(v.items) with ordinality e(item, ord)
      )
      update playlist_versions pv set items = (select jsonb_path_query_array(items, '$[0 to ${n - 1}]') from grown)
      from playlists p where p.id = pv.playlist_id and pv.version = p.current_version and p.id = '${id}'
      returning jsonb_array_length(pv.items);`;
    const count = Number(execFileSync("psql", [DATABASE_URL, "-tAc", sql]).toString().trim().split("\n")[0]);
    // The page's target length follows the tracks, as an imported playlist's does.
    execFileSync("psql", [DATABASE_URL, "-tAc", `update playlists p set target_duration_ms = (select sum((e->'track'->>'durationMs')::bigint) from playlist_versions pv, jsonb_array_elements(pv.items) e where pv.playlist_id = p.id and pv.version = p.current_version) where p.id = '${id}'`]);
    if (count !== n) throw new Error(`grew to ${count}, wanted ${n}`);
    return id;
  } finally {
    await browser.close();
  }
}

/** Waits until every row is in the page and React has attached to the last one. */
async function waitAllRows(page, n) {
  return page.evaluate(
    (n) =>
      new Promise((resolve) => {
        const check = () => {
          const rows = document.querySelectorAll('[data-testid="track-row"]');
          const lastButton = rows.length === n ? rows[n - 1].querySelector("button") : null;
          if (lastButton && Object.keys(lastButton).some((k) => k.startsWith("__reactFiber") || k.startsWith("__reactProps"))) resolve(performance.now());
          else requestAnimationFrame(check);
        };
        check();
      }),
    n,
  );
}

async function openOnce(engine, base, who, id, n) {
  const browser = await launch(engine);
  try {
    const ctx = await context(browser, base, who);
    const page = await ctx.newPage();
    // "chromium-x4": Chromium with its CPU slowed four times (as vitals.cjs's chromium-mobile, without its network throttling).
    if (engine === "chromium-x4") await (await ctx.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    let htmlBytes = null;
    page.on("response", (res) => {
      if (res.request().resourceType() === "document") res.body().then((b) => (htmlBytes = b.length), () => undefined);
    });
    await page.goto(`${base}/playlists/${id}`, { waitUntil: "load", timeout: 90_000 });
    const allRows = await waitAllRows(page, n);
    await page.waitForTimeout(1000);
    const p = await page.evaluate((until) => {
      const w = window;
      w.__p.stop = true;
      const frames = w.__p.frames.filter(([at]) => at < until);
      const longTasks = w.__p.longTasks.filter(([at]) => at < until);
      return {
        frameGap: frames.reduce((s, [, d]) => s + d, 0),
        longestFrame: frames.reduce((m, [, d]) => Math.max(m, d), 0),
        tbt: PerformanceObserver.supportedEntryTypes?.includes("longtask") ? longTasks.reduce((s, [, d]) => s + Math.max(0, d - 50), 0) : null,
        firstRows: w.__p.firstRows,
        interactive: w.__p.interactive,
        lcp: w.__p.lcp,
        cls: w.__p.cls,
        fcp: w.__p.fcp,
        dom: document.getElementsByTagName("*").length,
        rows: document.querySelectorAll('[data-testid="track-row"]').length,
      };
    }, allRows + 1000);
    const rsc = await ctx.request.get(`${base}/playlists/${id}`, { headers: { RSC: "1" } });
    const rscBytes = (await rsc.body()).length;
    return { ...p, allRows, htmlBytes, rscBytes, errors };
  } finally {
    await browser.close();
  }
}

function summariseOpen(engine, runs) {
  const pick = (k) => stats(runs.map((r) => r[k]));
  return {
    htmlKB: Math.round((runs[0].htmlBytes ?? 0) / 1024),
    rscKB: Math.round(runs[0].rscBytes / 1024),
    firstRowsMs: pick("firstRows"),
    interactiveMs: pick("interactive"),
    allRowsMs: pick("allRows"),
    frameGapMs: pick("frameGap"),
    longestFrameMs: pick("longestFrame"),
    tbtMs: engine === "webkit" ? null : pick("tbt"),
    fcp: pick("fcp"),
    lcp: pick("lcp"),
    cls: engine === "webkit" ? null : pick("cls"),
    dom: runs[0].dom,
    rows: runs[0].rows,
    errors: [...new Set(runs.flatMap((r) => r.errors))],
  };
}

/** Click or key → next paint, for the last input. */
async function lastInput(page) {
  await page.waitForTimeout(400);
  return page.evaluate(() => window.__p.clicks[window.__p.clicks.length - 1] ?? null);
}

async function measureEdits(engine, base, who, id, n) {
  const browser = await launch(engine);
  const out = { remove: [], undo: [], redo: [], optimise: [], moveToTop: [], keyboardMove: [], save: [] };
  try {
    const ctx = await context(browser, base, who);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    await page.goto(`${base}/playlists/${id}`, { waitUntil: "load" });
    await waitAllRows(page, n);
    await page.waitForTimeout(1500);
    const rows = page.getByTestId("track-row");
    for (let k = 0; k < EDIT_ROUNDS; k++) {
      // Remove the second row (menu → Remove), then undo and redo it, then undo again.
      await rows.nth(1).getByRole("button", { name: /^Actions for / }).click();
      await page.getByRole("menuitem", { name: "Remove" }).click();
      out.remove.push(await lastInput(page));
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      out.undo.push(await lastInput(page));
      await page.getByRole("button", { name: /^Redo/ }).first().click();
      out.redo.push(await lastInput(page));
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      await page.waitForTimeout(300);
      // Optimise order.
      await page.getByRole("button", { name: "Optimise order", exact: true }).click();
      out.optimise.push(await lastInput(page));
      // A row far down to the top (menu → Move to top).
      await rows.nth(n - 5).getByRole("button", { name: /^Actions for / }).click();
      await page.getByRole("menuitem", { name: "Move to top" }).click();
      out.moveToTop.push(await lastInput(page));
      // Keyboard reorder: pick up the third row's handle, move it down one, drop it.
      await page.evaluate(() => window.scrollTo(0, 0));
      const handle = rows.nth(2).getByRole("button", { name: /^Reorder / });
      await handle.focus();
      await page.keyboard.press("Space");
      await page.waitForTimeout(300);
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(300);
      await page.keyboard.press("Space");
      out.keyboardMove.push(await lastInput(page));
      await page.waitForTimeout(300);
    }
    // Save (the edits above), measuring the request body and the time to "Saved."
    let body = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && req.headers()["next-action"]) body = Math.max(body, (req.postDataBuffer() ?? Buffer.alloc(0)).length);
    });
    const t0 = Date.now();
    await page.getByTestId("save-playlist").click();
    await page.getByText(/^Saved/).first().waitFor({ timeout: 60_000 });
    out.save.push({ ms: Date.now() - t0, bodyKB: Math.round(body / 102.4) / 10 });
    out.errors = errors;
  } finally {
    await browser.close();
  }
  const result = {};
  for (const [k, v] of Object.entries(out)) result[k] = k === "save" || k === "errors" ? v : stats(v);
  return result;
}

(async () => {
  const results = Object.fromEntries(BASES.map((b) => [b.label, { open: {}, edits: {} }]));
  for (const n of SIZES) {
    // --reuseN who:id measures a playlist made by an earlier run (printed below, not written to the results).
    const reuse = arg(`reuse${n}`, "");
    const who = reuse ? reuse.split(":")[0] : `perfl-${n}-${Date.now().toString(36)}`;
    const id = reuse ? reuse.split(":")[1] : await longPlaylist(BASES[0].url, who, n);
    console.log(`playlist of ${n}: --reuse${n} ${who}:${id}`);
    for (const engine of ENGINES) {
      if (!SKIP.includes("open")) {
        const runs = Object.fromEntries(BASES.map((b) => [b.label, []]));
        for (let i = 0; i < RUNS; i++) for (const b of i % 2 ? [...BASES].reverse() : BASES) runs[b.label].push(await openOnce(engine, b.url, who, id, n));
        for (const b of BASES) {
          const r = summariseOpen(engine, runs[b.label]);
          (results[b.label].open[engine] ??= {})[n] = r;
          console.log(`open ${b.label} ${engine} ${n}: ${JSON.stringify(r)}`);
        }
      }
      if (!SKIP.includes("edits")) {
        for (const b of BASES) {
          const r = await measureEdits(engine, b.url, who, id, n);
          (results[b.label].edits[engine] ??= {})[n] = r;
          console.log(`edits ${b.label} ${engine} ${n}: ${JSON.stringify(r)}`);
        }
      }
    }
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), builds: BASES.map((b) => b.label), runs: RUNS, conditions: "iPhone 13 profile, local production builds in demo mode on one machine, runs interleaved between builds; Chromium and WebKit unthrottled, chromium-x4 with the CPU slowed four times (CDP)", results }, null, 2));
  console.log(`written ${OUT}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
