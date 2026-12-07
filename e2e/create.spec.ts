import type { Page } from "@playwright/test";
import { expect, test, fillCreateForm, generate, totalSeconds, trackKeys, trackRows } from "./helpers";

/*
  The create page: references, the direction panel, advanced controls, and generation across the
  genres AFTERIMAGE promises to handle. Generation is randomised: these tests check properties
  (non-empty, close to the target length, no duplicates), never exact tracks.
*/

test.describe("create form", () => {
  test("reference search adds an artist chip that can be removed", async ({ page }) => {
    await page.goto("/create");
    const search = page.getByLabel("Search for artists, tracks or albums");
    await search.fill("glass");
    const results = page.locator("#ref-search-results");
    await expect(results).toBeVisible();
    // Artist hits are labelled "Artist"; pick the first.
    const artistHit = results.getByRole("button").filter({ hasText: /^.+Artist(Add|Added)$/ }).first();
    await expect(artistHit).toBeVisible();
    const artistName = (await artistHit.locator("span.block").first().textContent())!.trim();
    await artistHit.click();
    const chips = page.getByRole("list", { name: "Chosen references" });
    await expect(chips.getByText(artistName, { exact: true })).toBeVisible();
    // The hit now reads "Added" and is disabled.
    await expect(artistHit).toBeDisabled();
    await expect(artistHit).toContainText("Added");
    // The direction panel counts it.
    await expect(page.getByRole("region", { name: "Direction" })).toContainText("1 artist");
    // Generate is now possible from the artist alone.
    await expect(page.getByTestId("generate")).toBeEnabled();
    // Remove the chip.
    await chips.getByRole("button", { name: `Remove artist ${artistName}` }).click();
    await expect(page.getByRole("list", { name: "Chosen references" })).toHaveCount(0);
    await expect(page.getByTestId("generate")).toBeDisabled();
  });

  test("direction panel shows the detected genre, mood and era before generating", async ({ page }) => {
    await page.goto("/create");
    const direction = page.getByRole("region", { name: "Direction" });
    await expect(direction).toContainText("Add references, a genre, a mood");
    await expect(page.getByTestId("generate")).toBeDisabled();

    await fillCreateForm(page, { genres: ["drum and bass"], moods: ["dark"] });
    await expect(direction.locator("dt", { hasText: "Genres" }).locator("+ dd")).toContainText("drum and bass");
    await expect(direction.locator("dt", { hasText: "Mood" }).locator("+ dd")).toContainText("dark");

    await page.locator("#describe").fill("late night melodic dubstep from the 2010s");
    await expect(direction.locator("dt", { hasText: "Genres" }).locator("+ dd")).toContainText("melodic dubstep");
    await expect(direction.locator("dt", { hasText: "Mood" }).locator("+ dd")).toContainText("late night");
    await expect(direction.locator("dt", { hasText: "Era" }).locator("+ dd")).toContainText("2010");

    // An unknown genre is still accepted, with a note.
    await fillCreateForm(page, { genres: ["zzqxor"] });
    await expect(direction).toContainText("Not in AFTERIMAGE's genre list: zzqxor");

    // Mood chips toggle off again.
    const dark = page.getByRole("group", { name: "Mood" }).getByRole("button", { name: "dark", exact: true });
    await dark.click();
    await expect(dark).toHaveAttribute("aria-pressed", "false");
  });

  test("a genre outside the known list can still be generated from", async ({ page }) => {
    // "zydeco" is not in the genre list (and is not an alias), so the note about search terms appears.
    await fillCreateForm(page, { genres: ["zydeco"], minutes: 30 });
    await expect(page.getByRole("region", { name: "Direction" })).toContainText("It will still be used as a search term");
    // The note promises it will be used, so Generate must be available.
    await expect(page.getByTestId("generate")).toBeEnabled();
    await page.getByTestId("generate").click();
    // Either a draft, or an explanation; never a silent no-op.
    await expect(page.getByRole("region", { name: "Playlist editor" }).or(page.getByRole("alert").filter({ hasText: /\w/ })).first()).toBeVisible({ timeout: 30_000 });
  });

  test("the draft explains how it was made, each note once", async ({ page }) => {
    await fillCreateForm(page, { genres: ["deep house"], minutes: 30 });
    await generate(page);
    const about = page.locator("details", { hasText: "How this playlist was made" });
    await about.locator("summary").click();
    const items = await about.locator("li").allTextContents();
    expect(items.length).toBeGreaterThan(0);
    expect(new Set(items).size, "no repeated lines").toBe(items.length);
    expect(items.filter((t) => t.startsWith("Demo mode:"))).toHaveLength(1);
  });

  test("advanced controls are sent with the request and respected", async ({ page }) => {
    await fillCreateForm(page, { genres: ["metalcore"], minutes: 30 });
    const toggle = page.getByRole("button", { name: /^Advanced/ });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = page.locator("#advanced");
    await panel.getByRole("radiogroup", { name: "Explicit content" }).getByRole("radio", { name: "Avoid" }).click();
    await expect(panel.getByRole("radiogroup", { name: "Explicit content" }).getByRole("radio", { name: "Avoid" })).toHaveAttribute("aria-checked", "true");
    await panel.getByRole("radiogroup", { name: "Vocals" }).getByRole("radio", { name: "Vocal", exact: true }).click();
    await expect(panel.getByRole("radiogroup", { name: "Vocals" }).getByRole("radio", { name: "Vocal", exact: true })).toHaveAttribute("aria-checked", "true");
    await panel.getByLabel("Most tracks per artist").fill("2");

    // The generation request (POST /api/generate, which reports progress) carries the chosen controls.
    const actionRequest = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/generate") && (r.postData() ?? "").includes("targetDurationMs"));
    const count = await generate(page);
    const body = (await actionRequest).postData() ?? "";
    expect(body).toContain('"explicit":"avoid"');
    expect(body).toContain('"vocals":"vocal"');
    expect(body).toContain('"maxPerArtist":2');
    expect(count).toBeGreaterThan(0);

    // No explicit tracks, and no artist more than twice.
    await expect(trackRows(page).getByLabel("Explicit", { exact: true })).toHaveCount(0);
    const keys = await trackKeys(page);
    const perArtist = new Map<string, number>();
    for (const k of keys) {
      const artist = k.split(" — ")[1]!.split(",")[0]!.trim();
      perArtist.set(artist, (perArtist.get(artist) ?? 0) + 1);
    }
    expect(Math.max(...perArtist.values())).toBeLessThanOrEqual(2);
  });
});

/** Generates and checks: non-empty, near the target length, no duplicate title + artist. */
async function expectGoodPlaylist(page: Page, minutes: number, allowFill = false) {
  const count = await generate(page);
  expect(count).toBeGreaterThan(allowFill ? 0 : 5);
  let seconds = await totalSeconds(page);
  const target = minutes * 60;
  if (allowFill && seconds < target - Math.max(3 * 60, target * 0.05)) {
    // The engine came up short: the editor must say so honestly and "Fill to length" must close the gap.
    await expect(page.getByText(/short of the target\./)).toBeVisible();
    if (seconds < target - 5 * 60) {
      // More than 5 minutes short: the draft's notes explain why.
      await page.locator("details", { hasText: "How this playlist was made" }).locator("summary").click();
      await expect(page.getByText(/Only enough well-matched tracks were found for \d+ of the requested/)).toBeVisible();
    }
    await page.getByRole("button", { name: "Fill to length" }).click();
    await expect(page.getByText(/Added \d+ tracks? that fit/).first()).toBeAttached({ timeout: 30_000 });
    seconds = await totalSeconds(page);
  }
  // The editor's own "on target" tolerance is max(3 min, 5%); allow a little more for rounding.
  const tolerance = Math.max(4 * 60, target * 0.08);
  expect(Math.abs(seconds - target), `total ${seconds}s vs target ${target}s`).toBeLessThanOrEqual(tolerance);
  const keys = await trackKeys(page);
  expect(new Set(keys).size, "no duplicate tracks").toBe(keys.length);
  // The track list has titles and artists.
  expect(keys.every((k) => /^.+ — .+$/.test(k))).toBe(true);
}

// allowFill: accept a short draft that "Fill to length" completes. No scenario needs it now: umbrella
// genres such as "alternative" (no demo artists tagged with it directly) widen to their sub-genres.
const SCENARIOS: { name: string; genres: string[]; moods?: string[]; minutes: number; expectGenres: string[]; allowFill?: boolean }[] = [
  { name: "melodic bass", genres: ["melodic bass"], moods: ["uplifting"], minutes: 60, expectGenres: ["melodic bass"] },
  { name: "dubstep", genres: ["dubstep"], moods: ["aggressive"], minutes: 45, expectGenres: ["dubstep"] },
  { name: "drum and bass", genres: ["drum and bass"], minutes: 60, expectGenres: ["drum and bass"] },
  { name: "metalcore", genres: ["metalcore"], moods: ["energetic"], minutes: 45, expectGenres: ["metalcore"] },
  { name: "k-pop", genres: ["k-pop"], moods: ["bright"], minutes: 45, expectGenres: ["k-pop"] },
  { name: "electronic", genres: ["electronic"], minutes: 60, expectGenres: ["electronic"] },
  { name: "lo-fi", genres: ["lo-fi"], moods: ["focus"], minutes: 90, expectGenres: ["lo-fi"] },
  { name: "alternative", genres: ["alternative"], minutes: 45, expectGenres: ["alternative"] },
  { name: "mixed: dubstep + lo-fi", genres: ["dubstep", "lo-fi"], minutes: 60, expectGenres: ["dubstep", "lo-fi"] },
];

test.describe("generation scenarios", () => {
  for (const s of SCENARIOS) {
    test(`${s.name} generates a full playlist`, async ({ page }) => {
      await fillCreateForm(page, { genres: s.genres, moods: s.moods, minutes: s.minutes });
      const genresRow = page.getByRole("region", { name: "Direction" }).locator("dt", { hasText: "Genres" }).locator("+ dd");
      for (const g of s.expectGenres) await expect(genresRow).toContainText(g);
      await expectGoodPlaylist(page, s.minutes, s.allowFill);
      // The draft is named from the request.
      await expect(page.locator("#pl-name")).not.toHaveValue("");
    });
  }
});
