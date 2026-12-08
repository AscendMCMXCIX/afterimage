import postgres from "postgres";
import type { Page } from "@playwright/test";
import { expect, test, afterKeyboardPickup, createSavedPlaylist, rowMenu, trackRows, trackTitles } from "./helpers";

/*
  Long playlists (up to 1,000 tracks; production holds one of 400+). The editor puts the first rows
  in the server's HTML and adds the rest in steps after hydration, with a spacer holding the list at
  its full height meanwhile (src/components/editor/editor.tsx, TrackList); saves send the stored
  tracks as references (src/lib/item-refs.ts). These check what a person would notice: the page
  doesn't move while rows arrive, a reload returns to the same place, every row is reachable by
  find in page, keyboard and menus, and a save of 1,000 tracks is small and works.

  The playlist is made through the app, then grown in the local demo database (as
  scripts/perf/vitals.cjs does): copies of its tracks with new ids and numbered titles.
*/

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://afterimage:afterimage@127.0.0.1:5432/afterimage";

async function growPlaylist(id: string, n: number): Promise<void> {
  const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    const [row] = await sql<{ n: number }[]>`
      with v as (select pv.items from playlist_versions pv join playlists p on p.id = pv.playlist_id and pv.version = p.current_version where p.id = ${id}),
      grown as (
        select jsonb_agg(jsonb_set(jsonb_set(e.item, '{track,id}', to_jsonb((e.item->'track'->>'id') || '_x' || g.n)), '{track,title}', to_jsonb((e.item->'track'->>'title') || ' ' || g.n)) order by g.n, e.ord) as items
        from v, generate_series(1, 400) g(n), jsonb_array_elements(v.items) with ordinality e(item, ord)
      )
      update playlist_versions pv set items = (select jsonb_path_query_array(items, ${`$[0 to ${n - 1}]`}::jsonpath) from grown)
      from playlists p where p.id = pv.playlist_id and pv.version = p.current_version and p.id = ${id}
      returning jsonb_array_length(pv.items) as n`;
    expect(row?.n).toBe(n);
    // An imported playlist's target is its own length.
    await sql`update playlists p set target_duration_ms = (select sum((e->'track'->>'durationMs')::bigint) from playlist_versions pv, jsonb_array_elements(pv.items) e where pv.playlist_id = p.id and pv.version = p.current_version) where p.id = ${id}`;
  } finally {
    await sql.end();
  }
}

async function longPlaylist(page: Page, n: number): Promise<string> {
  const id = await createSavedPlaylist(page, { genres: ["melodic house"], minutes: 30 });
  await growPlaylist(id, n);
  return id;
}

/** The track list's height and row count as the HTML first lays out, and every layout shift after. */
async function watchLayout(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __layout: { first?: { height: number; rows: number }; shifts: number } };
    w.__layout = { shifts: 0 };
    document.addEventListener("DOMContentLoaded", () => {
      const ol = document.querySelector('ol[aria-label="Tracks"]');
      if (ol) w.__layout.first = { height: ol.getBoundingClientRect().height, rows: ol.querySelectorAll('[data-testid="track-row"]').length };
    });
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) w.__layout.shifts += e.value;
      }).observe({ type: "layout-shift", buffered: true });
    } catch {
      // WebKit doesn't report layout shifts; the heights are compared instead.
    }
  });
}

test.describe("long playlists", () => {
  test.describe.configure({ timeout: 180_000 });

  test("a 400-track playlist opens with its first rows, then every row, without the page moving", async ({ page }) => {
    const id = await longPlaylist(page, 400);
    await watchLayout(page);
    await page.goto(`/playlists/${id}`);
    await expect(trackRows(page)).toHaveCount(400, { timeout: 30_000 });
    const layout = await page.evaluate(() => (window as unknown as { __layout: { first?: { height: number; rows: number }; shifts: number } }).__layout);
    // The server's HTML holds the first rows only, with the list already at its full height.
    expect(layout.first!.rows).toBeLessThan(400);
    expect(layout.first!.rows).toBeGreaterThanOrEqual(30);
    const height = await page.locator('ol[aria-label="Tracks"]').evaluate((ol) => ol.getBoundingClientRect().height);
    expect(Math.abs(height - layout.first!.height)).toBeLessThan(1);
    expect(layout.shifts).toBe(0);
    // Every row is in the page: find in page reaches the last track, and its menu works.
    const last = (await trackTitles(page))[399]!;
    expect(await page.evaluate((t) => document.body.textContent?.includes(t), last)).toBe(true);
    await expect(trackRows(page).nth(399).getByRole("button", { name: `Actions for ${last}` })).toBeAttached();
    expect(await page.locator('[aria-hidden="true"].track-rows-pending').count()).toBe(0);
  });

  test("a reload deep in a 400-track playlist returns to the same place", async ({ page }) => {
    const id = await longPlaylist(page, 400);
    await page.goto(`/playlists/${id}`);
    await expect(trackRows(page)).toHaveCount(400, { timeout: 30_000 });
    const row = trackRows(page).nth(300);
    await row.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const title = (await trackTitles(page))[300]!;
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(10_000);
    await page.reload();
    await expect(trackRows(page)).toHaveCount(400, { timeout: 30_000 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 60);
    expect(await page.evaluate(() => window.scrollY)).toBeLessThan(before + 60);
    // By position: the demo catalogue can hold two tracks of the same title.
    await expect(trackRows(page).nth(300)).toBeInViewport();
    expect((await trackTitles(page))[300]).toBe(title);
  });

  test("keyboard reorder and row menus reach the end of a 400-track playlist", async ({ page }) => {
    const id = await longPlaylist(page, 400);
    await page.goto(`/playlists/${id}`);
    await expect(trackRows(page)).toHaveCount(400, { timeout: 30_000 });
    const before = await trackTitles(page);
    // Pick up the second-to-last row by its handle, move it down one, drop it.
    const handle = trackRows(page).nth(398).getByRole("button", { name: /^Reorder / });
    await handle.focus();
    // Each step waits for what a screen reader is told (as in a11y.spec.ts).
    const announced = page.locator('[id^="DndLiveRegion"]');
    await page.keyboard.press("Space");
    await expect(announced).toContainText(`${before[398]} is over position 399`);
    await afterKeyboardPickup(page);
    await page.keyboard.press("ArrowDown");
    await expect(announced).toContainText(`${before[398]} is over position 400`);
    await page.keyboard.press("Space");
    await expect(announced).toContainText(`${before[398]} dropped at position 400`);
    await expect.poll(async () => (await trackTitles(page)).slice(398)).toEqual([before[399], before[398]]);
    // The last row's menu moves it to the top.
    await rowMenu(page, 399, "Move to top");
    await expect.poll(async () => (await trackTitles(page))[0]).toBe(before[398]);
    await expect(trackRows(page)).toHaveCount(400);
  });

  test("saving edits to a 1,000-track playlist sends a small request and keeps every track", async ({ page }) => {
    const id = await longPlaylist(page, 1000);
    await page.goto(`/playlists/${id}`);
    await expect(trackRows(page)).toHaveCount(1000, { timeout: 60_000 });
    const before = await trackTitles(page);
    await rowMenu(page, 1, "Remove");
    await expect(trackRows(page)).toHaveCount(999);
    let bytes = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && req.headers()["next-action"]) bytes = Math.max(bytes, req.postDataBuffer()?.length ?? 0);
    });
    await page.getByTestId("save-playlist").click();
    await expect(page.getByText(/^Saved/).first()).toBeVisible({ timeout: 30_000 });
    // About 60 bytes a track sent as a reference; the whole list is about 500 bytes a track.
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(120_000);
    await page.reload();
    await expect(trackRows(page)).toHaveCount(999, { timeout: 60_000 });
    expect(await trackTitles(page)).toEqual([before[0], ...before.slice(2)]);
  });
});
