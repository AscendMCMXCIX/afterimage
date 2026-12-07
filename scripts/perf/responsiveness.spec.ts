import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page, Route } from "@playwright/test";
import { expect, test, createSavedPlaylist, fillCreateForm, signIn } from "../../e2e/helpers";

/*
  Responsiveness measurements (docs/research/RESPONSIVENESS_AUDIT.md). Not part of the test suite:
  run on purpose, against a production build in demo mode, before and after a change:

    pnpm build && pnpm exec playwright test -c scripts/perf/playwright.perf.config.ts

  Each measurement records what a person would notice: how long after a click the screen first
  changes, whether a failed request leaves a spinner turning, and how long a search waits behind
  another request. Server delays are simulated by holding responses in the browser, so the numbers
  show how the interface behaves when the server is slow, not how fast this machine is.
  Results go to RESULTS_FILE as JSON; nothing about any account is written.
*/

const RESULTS_FILE = process.env.PERF_RESULTS ?? "test-results/perf/responsiveness.json";
const results: Record<string, unknown> = {};

test.describe.configure({ mode: "serial" });
test.afterAll(() => {
  mkdirSync(dirname(RESULTS_FILE), { recursive: true });
  let earlier: Record<string, unknown> = {};
  try {
    earlier = (JSON.parse(readFileSync(RESULTS_FILE, "utf8")) as { results?: Record<string, unknown> }).results ?? {};
  } catch {}
  writeFileSync(RESULTS_FILE, JSON.stringify({ at: new Date().toISOString(), label: process.env.PERF_LABEL ?? "", results: { ...earlier, ...results } }, null, 2));
});

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? NaN;
};

/** Starts watching the page for its first visible change: any DOM mutation or URL change. */
async function armFirstChange(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __first?: number; __href?: string };
    w.__first = undefined;
    w.__href = location.href;
    const mark = () => {
      if (w.__first === undefined) w.__first = performance.now();
    };
    const obs = new MutationObserver(() => {
      mark();
      obs.disconnect();
    });
    obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const poll = () => {
      if (location.href !== w.__href) mark();
      else if (w.__first === undefined) requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  });
}

/** Holds server-component (navigation) responses for `ms` before letting them through. */
async function delayNavigations(page: Page, ms: number): Promise<() => Promise<void>> {
  const handler = async (route: Route) => {
    const h = route.request().headers();
    if (h["rsc"] === "1" && !h["next-router-prefetch"]) await new Promise((r) => setTimeout(r, ms));
    await route.continue();
  };
  await page.route("**/*", handler);
  return () => page.unroute("**/*", handler);
}

test("opening a playlist from the list: time to first visible response and to content", async ({ page }) => {
  const id = await createSavedPlaylist(page, { genres: ["melodic bass"], minutes: 30 });
  const name = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
  const out: Record<string, { firstChangeMs: number; contentMs: number }> = {};
  for (const delay of [0, 1500]) {
    const first: number[] = [];
    const content: number[] = [];
    for (let i = 0; i < 3; i++) {
      await page.goto("/playlists");
      await expect(page.getByTestId("playlist-list")).toBeVisible();
      await page.waitForLoadState("networkidle");
      const undo = await delayNavigations(page, delay);
      await armFirstChange(page);
      const link = page.locator(`a[href="/playlists/${id}"]`).first();
      const t0 = await page.evaluate(() => performance.now());
      await link.click();
      // Content means the tracks, not just a heading (the loading screen also shows the name).
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("track-row").first()).toBeVisible({ timeout: 30_000 });
      const t1 = await page.evaluate(() => performance.now());
      const f = await page.evaluate(() => (window as unknown as { __first?: number }).__first ?? NaN);
      first.push(Math.round(f - t0));
      content.push(Math.round(t1 - t0));
      await undo();
    }
    out[`serverDelay${delay}ms`] = { firstChangeMs: median(first), contentMs: median(content) };
  }
  // Cold: the press lands before the link's prefetch has come back (every request for the page,
  // the prefetch included, takes 1.5 s, as on a server that has to start up). What matters is
  // whether a loading screen with the playlist's name appears, and when.
  const cold: { firstChangeMs: number; loadingScreenMs: number | null; contentMs: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const handler = async (route: Route) => {
      if (route.request().headers()["rsc"] === "1") await new Promise((r) => setTimeout(r, 1500));
      // Next.js may have dropped the request meanwhile (a prefetch superseded by the navigation).
      await route.continue().catch(() => undefined);
    };
    await page.route("**/*", handler);
    await page.goto("/playlists");
    await expect(page.getByTestId("playlist-list")).toBeVisible();
    await armFirstChange(page);
    const t0 = await page.evaluate(() => performance.now());
    const w0 = Date.now();
    await page.locator(`a[href="/playlists/${id}"]`).first().click();
    // Watched side by side: a version with no loading screen must not be charged for waiting on one.
    const content = (async () => {
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("track-row").first()).toBeVisible({ timeout: 30_000 });
      return Date.now() - w0;
    })();
    const loading = page
      .getByTestId("route-loading")
      .getByText(name)
      .first()
      .waitFor({ timeout: 30_000 })
      .then(() => Date.now() - w0)
      .catch(() => null);
    const loadingMs = await Promise.race([loading, content.then(() => null)]);
    const contentMs = await content;
    const f = await page.evaluate(() => (window as unknown as { __first?: number }).__first ?? NaN);
    cold.push({ firstChangeMs: Math.round(f - t0), loadingScreenMs: loadingMs, contentMs });
    await page.unroute("**/*", handler);
  }
  out.coldPrefetchInFlight1500ms = { firstChangeMs: median(cold.map((c) => c.firstChangeMs)), loadingScreenWithNameMs: cold.map((c) => c.loadingScreenMs), contentMs: median(cold.map((c) => c.contentMs)) } as never;
  results.openPlaylist = out;
});

test("a request that fails on the network: does the button recover and say what happened?", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings");
  const save = page.getByRole("button", { name: "Save preferences" });
  await expect(save).toBeVisible();
  await page.route("**/*", (route) => (route.request().method() === "POST" && route.request().headers()["next-action"] ? route.abort("internetdisconnected") : route.continue()));
  await save.click();
  await page.waitForTimeout(4000);
  const stillBusy = (await save.getAttribute("aria-busy")) === "true" || (await save.isDisabled());
  const alertShown = await page.getByRole("alert").filter({ hasText: /\S/ }).count();
  results.failedSave = { buttonStuckAfter4s: stillBusy, errorMessageShown: alertShown > 0 };
});

test("search while another request is in flight: does it wait behind it?", async ({ page }) => {
  await signIn(page);
  const measure = async (holdFirstActionMs: number) => {
    await fillCreateForm(page, { genres: ["melodic bass"], minutes: 30 });
    let held = false;
    await page.route("**/*", async (route) => {
      const r = route.request();
      // Hold the generation request, whichever way it is sent (a server action before, POST
      // /api/generate after).
      if (!held && holdFirstActionMs > 0 && r.method() === "POST" && (r.headers()["next-action"] || r.url().endsWith("/api/generate"))) {
        held = true;
        await new Promise((res) => setTimeout(res, holdFirstActionMs));
      }
      await route.continue();
    });
    await page.getByTestId("generate").click();
    const t0 = Date.now();
    await page.locator("#ref-search").fill("night");
    // Either the results arrive, or the finished generation replaces the form first (the search
    // waited the whole time). Report which, and when.
    const first = await Promise.race([
      page.locator("#ref-search-results li").first().waitFor({ timeout: 30_000 }).then(() => "results" as const),
      page.getByRole("region", { name: "Playlist editor" }).waitFor({ timeout: 30_000 }).then(() => "generation finished first" as const),
    ]);
    const ms = Date.now() - t0;
    await page.unroute("**/*");
    return { first, ms };
  };
  // The search box sits on the create form, which the editor replaces once a draft exists, so each
  // run starts from a fresh form.
  const quiet: number[] = [];
  const busy: { first: string; ms: number }[] = [];
  const freshCreate = async () => {
    await page.goto("/create");
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("/create");
  };
  for (let i = 0; i < 2; i++) {
    await freshCreate();
    await page.locator("#ref-search").fill("night");
    const t0 = Date.now();
    await expect(page.locator("#ref-search-results li").first()).toBeVisible();
    quiet.push(Date.now() - t0);
    await freshCreate();
    busy.push(await measure(4000));
  }
  results.searchBehindSlowAction = { searchAloneMs: median(quiet), whileGeneratingHeld4s: busy };
});

test("opening a main page from the navigation: first visible response and content", async ({ page }) => {
  await createSavedPlaylist(page, { genres: ["melodic bass"], minutes: 30 });
  const nav = () => page.getByRole("navigation", { name: "Primary" }).filter({ visible: true });
  const out: Record<string, { firstChangeMs: number; contentMs: number }> = {};
  for (const delay of [0, 1500]) {
    const first: number[] = [];
    const content: number[] = [];
    for (let i = 0; i < 3; i++) {
      await page.goto("/create");
      await expect(page.getByRole("heading", { name: "Create a playlist" })).toBeVisible();
      await page.waitForLoadState("networkidle");
      const undo = await delayNavigations(page, delay);
      await armFirstChange(page);
      const t0 = await page.evaluate(() => performance.now());
      await nav().getByRole("link", { name: "Playlists" }).click();
      await expect(page.getByTestId("playlist-list")).toBeVisible({ timeout: 30_000 });
      const t1 = await page.evaluate(() => performance.now());
      const f = await page.evaluate(() => (window as unknown as { __first?: number }).__first ?? NaN);
      first.push(Math.round(f - t0));
      content.push(Math.round(t1 - t0));
      await undo();
    }
    out[`serverDelay${delay}ms`] = { firstChangeMs: median(first), contentMs: median(content) };
  }
  results.openListFromNav = out;
});

test("server render time of the main pages (warm, median of 5)", async ({ page }) => {
  const id = await createSavedPlaylist(page, { genres: ["melodic bass"], minutes: 30 });
  const routes = ["/", "/playlists", `/playlists/${id}`, `/playlists/${id}?tab=history`, "/create", "/import", "/settings"];
  const out: Record<string, number> = {};
  for (const r of routes) {
    const times: number[] = [];
    for (let i = 0; i < 6; i++) {
      const t0 = Date.now();
      const res = await page.request.get(r);
      await res.body();
      if (i > 0) times.push(Date.now() - t0);
    }
    out[r.replace(id, ":id")] = median(times);
  }
  results.serverRenderMs = out;
});

test("JavaScript downloaded on a first visit to each page", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const id = await createSavedPlaylist(page, { genres: ["melodic bass"], minutes: 30 });
  const out: Record<string, number> = {};
  const state = await ctx.storageState();
  for (const r of ["/", "/playlists", `/playlists/${id}`, "/create", "/settings"]) {
    // A new context per page, so nothing comes from the cache of an earlier visit.
    const own = await browser.newContext({ storageState: state });
    const fresh = await own.newPage();
    const sizes: Promise<number>[] = [];
    fresh.on("response", (res) => {
      if (res.request().resourceType() === "script") sizes.push(res.body().then((b) => b.length, () => 0));
    });
    await fresh.goto(r);
    await fresh.waitForLoadState("networkidle");
    const bytes = (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
    out[r.replace(id, ":id")] = Math.round(bytes / 1024);
    await own.close();
  }
  results.firstVisitScriptKB = out;
  await ctx.close();
});
