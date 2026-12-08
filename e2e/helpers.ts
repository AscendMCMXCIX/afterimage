import { test as base, expect, type Locator, type Page } from "@playwright/test";

/*
  Every test is a separate visitor: each sends its own address in X-Forwarded-For (from
  198.18.0.0/15, reserved for benchmarking). Guests are rate-limited per IP as well as per cookie
  (src/server/actions/create.ts); that limit is skipped on a loopback APP_URL today, but if it ever
  applies, a whole suite run from 127.0.0.1 would otherwise share one guest allowance.
*/
function visitorIp(): string {
  const n = Math.floor(Math.random() * 2 ** 17);
  return `198.${18 + (n >> 16)}.${(n >> 8) & 255}.${n & 255}`;
}

export const test = base.extend({
  extraHTTPHeaders: async ({ extraHTTPHeaders }, provide) => {
    await provide({ ...extraHTTPHeaders, "x-forwarded-for": visitorIp() });
  },
});

export { expect };

/*
  Shared steps for the end-to-end specs. Generation is randomised, so helpers return what was
  generated (titles, counts, durations) and specs assert properties rather than exact tracks.
*/

export const BASE_URL = `http://127.0.0.1:${process.env.E2E_PORT || 3000}`;

/** A demo account id unique to this run and test (letters, digits and dashes; at most 24 characters). */
export function uniqueWho(prefix: string): string {
  const stamp = Date.now().toString(36).slice(-6);
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix.replace(/[^a-z0-9]/gi, "").slice(0, 10)}-${stamp}${rand}`.slice(0, 24);
}

/**
 * Signs the page's browser context in as a demo account. Listeners get a fresh account per call
 * (unless `who` is given), so tests don't share playlists, allowances or rate limits.
 * Posts the same form the sign-in page posts, with this app's Origin (the route checks it).
 */
export async function signIn(page: Page, role: "listener" | "owner" = "listener", who?: string): Promise<string> {
  const id = who ?? uniqueWho(role === "owner" ? "owner" : "e2e");
  const res = await page.request.post("/api/auth/demo", {
    form: { role, who: id, next: "/", age: "confirmed" },
    headers: { Origin: BASE_URL },
    maxRedirects: 0,
  });
  expect(res.status(), "demo sign-in redirects").toBe(303);
  expect(res.headers()["location"] ?? "").not.toContain("error=");
  return id;
}

/** The account id of the signed-in user, read from their own data export. */
export async function currentUserId(page: Page): Promise<string> {
  const res = await page.request.get("/api/account/export");
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { account: { id: string } };
  return body.account.id;
}

export function isPhone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1440) < 640;
}

export function isDesktop(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1440) >= 1024;
}

export interface DraftOptions {
  genres?: string[];
  moods?: string[];
  text?: string;
  /** Target length in minutes (must be one of the length options). */
  minutes?: number;
  name?: string;
}

/** Fills the create form. Leaves the page on /create with the form ready to generate. */
export async function fillCreateForm(page: Page, opts: DraftOptions): Promise<void> {
  if (!page.url().includes("/create")) await page.goto("/create");
  await expect(page.getByRole("heading", { name: "Create a playlist" })).toBeVisible();
  if (opts.name) await page.locator("#name").fill(opts.name);
  // Selects take a choice only once the page has hydrated (src/components/ui/field.tsx): before
  // that, WebKit's hydration put the default back, and generations came out the wrong length.
  if (opts.minutes) {
    await expect(page.locator("#duration")).toHaveAttribute("data-hydrated", "");
    await page.locator("#duration").selectOption(String(opts.minutes * 60_000));
  }
  for (const g of opts.genres ?? []) {
    await page.locator("#genre").fill(g);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("list", { name: "Chosen references" }).getByText(g, { exact: true })).toBeVisible();
  }
  for (const m of opts.moods ?? []) {
    const chip = page.getByRole("group", { name: "Mood" }).getByRole("button", { name: m, exact: true });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
  }
  if (opts.text) await page.locator("#describe").fill(opts.text);
}

/** Generates a draft from the create form and waits for the editor. Returns the number of tracks. */
export async function generate(page: Page): Promise<number> {
  const button = page.getByTestId("generate");
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByRole("region", { name: "Playlist editor" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("track-row").first()).toBeVisible();
  return page.getByTestId("track-row").count();
}

export async function createDraft(page: Page, opts: DraftOptions = { genres: ["melodic bass"], moods: ["energetic"], minutes: 30 }): Promise<number> {
  await fillCreateForm(page, opts);
  return generate(page);
}

/** Saves the open draft (signed in) and waits for its playlist page. Returns the playlist id. */
export async function saveDraft(page: Page): Promise<string> {
  await page.getByTestId("save-playlist").click();
  await page.waitForURL(/\/playlists\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const id = /\/playlists\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  expect(id).toBeTruthy();
  return id!;
}

/** Signs in a fresh listener, generates and saves a playlist. Returns its id. */
export async function createSavedPlaylist(page: Page, opts?: DraftOptions): Promise<string> {
  await signIn(page);
  await createDraft(page, opts);
  return saveDraft(page);
}

export function trackRows(page: Page): Locator {
  return page.getByTestId("track-row");
}

/** Track titles in their current order (from each row's drag-handle label, which names the track). */
export async function trackTitles(page: Page): Promise<string[]> {
  return trackRows(page).evaluateAll((rows) =>
    rows.map((row) => {
      const title = row.querySelector("p a, p span.truncate");
      return (title?.textContent ?? "").trim();
    }),
  );
}

/** "Title — Artists" for every row, to check for duplicates. */
export async function trackKeys(page: Page): Promise<string[]> {
  return trackRows(page).evaluateAll((rows) =>
    rows.map((row) => {
      const ps = row.querySelectorAll("p");
      const title = (ps[0]?.querySelector("a, span.truncate")?.textContent ?? "").trim();
      const artists = (ps[1]?.childNodes[0]?.textContent ?? "").trim();
      return `${title.toLowerCase()} — ${artists.toLowerCase()}`;
    }),
  );
}

/** Sum of the row durations ("m:ss" or "h:mm:ss"), in seconds. */
export async function totalSeconds(page: Page): Promise<number> {
  const times = await trackRows(page).evaluateAll((rows) => rows.map((row) => (row.querySelector("span.tabular.w-11")?.textContent ?? "").trim()));
  return times.reduce((sum, t) => {
    const parts = t.split(":").map(Number);
    return sum + parts.reduce((acc, n) => acc * 60 + n, 0);
  }, 0);
}

/**
 * Call after picking a track up with the keyboard, before the first arrow key. dnd-kit's keyboard
 * sensor adds its key listener in a setTimeout after the pickup (KeyboardSensor.attach in
 * @dnd-kit/core), and Chromium runs input events before timers, so an arrow key sent the moment the
 * pickup is announced can arrive before the listener and be lost. A zero-delay timer queued now
 * runs after dnd-kit's, so once it has run the listener is there. (A person never presses within a
 * millisecond of picking up; a test does.)
 */
export async function afterKeyboardPickup(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

/** Opens a row's action menu and picks an item. */
export async function rowMenu(page: Page, index: number, item: string): Promise<void> {
  const row = trackRows(page).nth(index);
  await row.getByRole("button", { name: /^Actions for / }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: new RegExp(`^${escapeRegex(item)}`) }).click();
  await expect(menu).toBeHidden();
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Navigates to a playlist tab. */
export async function openTab(page: Page, id: string, tab: "tracks" | "refresh" | "automation" | "history"): Promise<void> {
  await page.goto(tab === "tracks" ? `/playlists/${id}` : `/playlists/${id}?tab=${tab}`);
  await expect(page.getByRole("navigation", { name: "Playlist sections" }).getByRole("link", { name: new RegExp(`^${tab}`, "i") })).toHaveAttribute("aria-current", "page");
}

/** Saves the playlist to the (demo) library through the sync dialog. */
export async function saveToLibrary(page: Page): Promise<void> {
  await page.getByTestId("sync-open").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("sync-confirm").click();
  await expect(dialog.getByRole("status")).toContainText(/Saved as a new playlist|Updated on/);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("On demo library", { exact: true })).toBeVisible();
}

/** Parses one CSV line (RFC 4180 quoting). */
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cell);
      cell = "";
    } else cell += c;
  }
  out.push(cell);
  return out;
}
