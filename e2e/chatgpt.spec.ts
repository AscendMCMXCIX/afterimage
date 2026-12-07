import type { Page } from "@playwright/test";
import { expect, test, createDraft, createSavedPlaylist, openTab, signIn, trackRows } from "./helpers";

/*
  The manual ChatGPT handoff (docs/CHATGPT.md), phone first: copy the request, paste ChatGPT's
  answer, match the tracks, review and save. No AI is called anywhere in these tests: the "answer"
  is written by the test from tracks in the fictional demo catalogue, as a person would paste it.
*/

const FORMAT = "afterimage-playlist-v1";

/** Title and first artist of each track row, as shown. */
async function rowsAsSuggestions(page: Page): Promise<{ artist: string; title: string }[]> {
  return trackRows(page).evaluateAll((rows) =>
    rows.map((row) => {
      const ps = row.querySelectorAll("p");
      const title = (ps[0]?.querySelector("a, span.truncate")?.textContent ?? "").trim();
      const artist = (ps[1]?.childNodes[0]?.textContent ?? "").split(",")[0]!.trim();
      return { artist, title };
    }),
  );
}

function answerFor(tracks: { artist: string; title: string }[]): string {
  return ["Here is your playlist:", "", "```json", JSON.stringify({ format: FORMAT, title: "From ChatGPT", description: "A test answer.", tracks: tracks.map((t) => ({ ...t, why: "fits the mood" })) }), "```"].join("\n");
}

async function openHandoff(page: Page) {
  const toggle = page.getByTestId("chatgpt-toggle");
  await toggle.scrollIntoViewIfNeeded();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(page.getByTestId("chatgpt-answer")).toBeVisible();
}

test("create: copy the request, paste ChatGPT's answer, match it and save the playlist", async ({ page, context, browserName }) => {
  await signIn(page);
  // Real demo tracks to "suggest": generated once with the built-in engine, then discarded.
  await createDraft(page, { genres: ["future bass"], moods: ["bright"], text: "sunny afternoon drive", minutes: 30 });
  const real = (await rowsAsSuggestions(page)).slice(0, 5);
  expect(real.length).toBe(5);
  await page.getByRole("button", { name: "Start over" }).click();
  await page.getByTestId("confirm-discard").click();
  await expect(page.getByTestId("generate")).toBeVisible();

  await openHandoff(page);
  // The preview shows exactly what the request holds: the person's words, genres and moods.
  await page.getByText("What ChatGPT will see").click();
  const brief = page.getByTestId("chatgpt-brief");
  await expect(brief).toContainText("sunny afternoon drive");
  await expect(brief).toContainText(/future bass/i);
  await expect(brief).toContainText(FORMAT);

  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByTestId("chatgpt-copy").click();
    await expect(page.getByTestId("chatgpt-copy")).toHaveText(/Copied/);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe((await brief.textContent())?.trim());
  }
  await expect(page.getByTestId("chatgpt-open")).toHaveAttribute("href", "https://chatgpt.com/");

  await page.getByTestId("chatgpt-answer").fill(answerFor([...real, { artist: "Nobody Real", title: "A Song That Does Not Exist" }]));
  await page.getByTestId("chatgpt-build").click();
  await expect(page.getByRole("region", { name: "Playlist editor" })).toBeVisible({ timeout: 60_000 });
  expect((await rowsAsSuggestions(page)).map((t) => t.title)).toEqual(real.map((t) => t.title));
  await page.getByText("How this playlist was made").click();
  await expect(page.getByText(/Nobody Real – A Song That Does Not Exist/)).toBeVisible();
  await expect(page.getByText(/suggested by ChatGPT in your own ChatGPT account/).first()).toBeVisible();

  await page.getByTestId("save-playlist").click();
  await page.waitForURL(/\/playlists\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(trackRows(page)).toHaveCount(5);
});

test("create: the pasted answer survives a reload (switching to the ChatGPT app and back)", async ({ page }) => {
  await signIn(page);
  await page.goto("/create");
  await page.locator("#describe").fill("quiet piano for reading");
  await openHandoff(page);
  await page.getByTestId("chatgpt-answer").fill("1. Someone – Something");
  await page.reload();
  await expect(page.getByTestId("chatgpt-answer")).toHaveValue("1. Someone – Something");
  await expect(page.locator("#describe")).toHaveValue("quiet piano for reading");
});

test("create: a track picked from the music service stays out of the request, automatic name included", async ({ page }) => {
  await signIn(page);
  await page.goto("/create");
  await page.getByLabel("Search for artists, tracks or albums").fill("glass");
  const results = page.locator("#ref-search-results");
  const trackHit = results.getByRole("button").filter({ hasText: /Track ·/ }).first();
  await expect(trackHit).toBeVisible();
  const title = (await trackHit.locator("span.block").first().textContent())!.trim();
  await trackHit.click();
  await openHandoff(page);
  await page.getByText("What ChatGPT will see").click();
  const brief = page.getByTestId("chatgpt-brief");
  await expect(brief).toContainText("Suggest a playlist");
  await expect(brief).not.toContainText(title);
  await expect(brief).not.toContainText("Inspired by");
  await expect(page.getByTestId("chatgpt-withheld")).toContainText(`Track: ${title}`);
  // The automatic name ("Inspired by …") is never offered to the request at all, so nothing is withheld for it.
  await expect(page.getByTestId("chatgpt-withheld")).not.toContainText("Playlist name");
});

test("create: an answer with nothing usable says so and keeps the form", async ({ page }) => {
  await signIn(page);
  await page.goto("/create");
  await page.locator("#describe").fill("late night jazz");
  await openHandoff(page);
  await page.getByTestId("chatgpt-answer").fill(answerFor([{ artist: "Nobody Real", title: "Nothing Here" }]));
  await page.getByTestId("chatgpt-build").click();
  await expect(page.getByText(/None of ChatGPT's suggestions were found/)).toBeVisible();
  await expect(page.getByTestId("chatgpt-answer")).toBeVisible();
});

test("refresh: swap tracks for ChatGPT's suggestions, review the proposal and apply it", async ({ page }) => {
  const id = await createSavedPlaylist(page, { genres: ["melodic house"], minutes: 45 });
  await openTab(page, id, "refresh");
  // Tracks not in the playlist: the built-in smart refresh's additions, previewed but not applied.
  await page.getByLabel("Share of tracks to swap").fill("30");
  await page.getByTestId("propose").click();
  const proposal = page.getByRole("region", { name: "Proposed changes" });
  await expect(proposal).toBeVisible();
  const fresh = await proposal.locator("ol li").filter({ hasText: "New" }).evaluateAll((rows) =>
    rows.map((row) => {
      const ps = row.querySelectorAll("p");
      return { title: (ps[0]?.textContent ?? "").trim(), artist: (ps[1]?.textContent ?? "").split(",")[0]!.trim() };
    }),
  );
  expect(fresh.length).toBeGreaterThan(0);

  await page.getByRole("radio", { name: /Refresh with ChatGPT/ }).check();
  await expect(page.getByTestId("chatgpt-refresh")).toBeVisible();
  await page.getByText("What ChatGPT will see").click();
  await expect(page.getByTestId("chatgpt-brief")).toContainText("new tracks to refresh my playlist");
  // Switching to the ChatGPT app and back can reload the page: the panel, its words and the share to swap come back.
  await page.getByLabel(/In your words/).fill("more late-night warmth");
  await page.getByTestId("chatgpt-answer").fill(answerFor(fresh));
  await page.reload();
  await expect(page.getByTestId("chatgpt-refresh")).toBeVisible();
  await expect(page.getByLabel(/In your words/)).toHaveValue("more late-night warmth");
  await expect(page.getByLabel("Share of tracks to swap")).toHaveValue("30");
  await expect(page.getByTestId("chatgpt-answer")).toHaveValue(answerFor(fresh));
  await page.getByTestId("chatgpt-build").click();
  await expect(proposal).toBeVisible();
  await expect(proposal).toContainText(/Refreshed with ChatGPT/);
  await expect(proposal.getByText("New", { exact: true }).first()).toBeVisible();
  await page.getByTestId("apply-this").click();
  await expect(page.getByText(/^Applied as version 2\./)).toBeVisible();
});
