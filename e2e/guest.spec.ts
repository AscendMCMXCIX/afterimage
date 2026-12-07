import { readFile } from "node:fs/promises";
import { expect, test, createDraft, parseCsvLine, rowMenu, trackRows, trackTitles, uniqueWho } from "./helpers";

/*
  A guest (no account) builds a playlist, edits it, exports it, then signs in to save it. The draft
  lives in sessionStorage, so it must survive the round trip through the sign-in page.
*/

test("guest creates, edits, exports and then saves a playlist after signing in", async ({ page }) => {
  // 1. Generate from a genre and a mood.
  await page.goto("/create");
  const count = await createDraft(page, { genres: ["melodic bass"], moods: ["energetic"], minutes: 30 });
  expect(count).toBeGreaterThan(3);
  await expect(page.getByText("You're creating as a guest")).toBeVisible();
  const original = await trackTitles(page);
  expect(original.every((t) => t.length > 0)).toBe(true);

  // 2. Remove the first track, then undo and redo it.
  await rowMenu(page, 0, "Remove");
  await expect(trackRows(page)).toHaveCount(count - 1);
  expect(await trackTitles(page)).toEqual(original.slice(1));

  const undo = page.getByRole("button", { name: /^Undo/ });
  const redo = page.getByRole("button", { name: /^Redo/ });
  await expect(undo).toHaveAccessibleName("Undo remove track");
  await undo.click();
  await expect(trackRows(page)).toHaveCount(count);
  expect(await trackTitles(page)).toEqual(original);
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(trackRows(page)).toHaveCount(count - 1);
  await undo.click();
  await expect(trackRows(page)).toHaveCount(count);

  // 3. Lock the second track: it can no longer be removed.
  await rowMenu(page, 1, "Lock");
  await expect(page.getByText("1 locked")).toBeVisible();
  await trackRows(page).nth(1).getByRole("button", { name: /^Actions for / }).click();
  await expect(page.getByRole("menuitem", { name: /^Remove/ })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();

  // 4. Pin the third track, then optimise the order: the pinned track keeps its position.
  const pinnedTitle = original[2]!;
  await rowMenu(page, 2, "Pin position");
  await expect(page.getByText(/1 pinned/)).toBeVisible();
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "Optimise order", exact: true }).click();
    await expect(page.getByText("Pinned tracks stayed in place", { exact: false }).first()).toBeAttached();
    expect((await trackTitles(page))[2]).toBe(pinnedTitle);
  }
  // Its drag handle says it is pinned and can't be dragged.
  await expect(trackRows(page).nth(2).getByRole("button", { name: `${pinnedTitle}: pinned at position 3` })).toHaveAttribute("aria-disabled", "true");

  // 5. Move the first track down through its menu (skipping nothing: slot 2 is free).
  const before = await trackTitles(page);
  await rowMenu(page, 0, "Move down");
  const after = await trackTitles(page);
  expect(after[1]).toBe(before[0]);
  expect(after[0]).toBe(before[1]);
  expect(after[2]).toBe(pinnedTitle);
  // Move to bottom puts it last.
  await rowMenu(page, 1, "Move to bottom");
  const moved = await trackTitles(page);
  expect(moved[moved.length - 1]).toBe(before[0]);
  expect(moved[2]).toBe(pinnedTitle);

  // 6. Export as CSV.
  await page.getByRole("button", { name: "Export" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /^Download CSV/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const csv = (await readFile((await download.path())!, "utf8")).replace(/^﻿/, "");
  const lines = csv.trim().split(/\r?\n/);
  expect(parseCsvLine(lines[0]!)).toEqual(["#", "Title", "Artists", "Album", "Year", "Duration (s)", "Spotify link"]);
  expect(lines).toHaveLength(moved.length + 1);
  // Rows follow the edited order.
  expect(lines.slice(1).map((l) => parseCsvLine(l)[1])).toEqual(moved);
  expect(parseCsvLine(lines[1]!)[0]).toBe("1");

  // 7. "Sign in to save" keeps the draft through the demo sign-in.
  const edited = await trackTitles(page);
  await page.getByRole("button", { name: "Sign in to save" }).click();
  await page.waitForURL(/\/signin\?next=/);
  // Sign in as a fresh demo listener (the form's own button, with a unique account id added).
  await page.locator('form[action="/api/auth/demo"]').evaluate((form, who) => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "who";
    input.value = who;
    form.appendChild(input);
  }, uniqueWho("guest"));
  await page.locator("#age-demo").check();
  await page.getByTestId("demo-listener").click();
  await page.waitForURL(/\/create\?restore=1/);
  await expect(page.getByText("Your draft is back")).toBeVisible();
  await expect(trackRows(page)).toHaveCount(edited.length);
  expect(await trackTitles(page)).toEqual(edited);
  // Locks and pins come back too.
  await expect(page.getByText(/1 locked · 1 pinned/)).toBeVisible();

  // 8. Save it: lands on the new playlist's page.
  await page.getByTestId("save-playlist").click();
  await page.waitForURL(/\/playlists\/[0-9a-f-]{36}\?saved=1/);
  await expect(page.getByText("Saved to your library")).toBeVisible();
  await expect(trackRows(page)).toHaveCount(edited.length);
  expect(await trackTitles(page)).toEqual(edited);
  // The draft is cleared from the tab once saved.
  expect(await page.evaluate(() => sessionStorage.getItem("afterimage:draft:v1"))).toBeNull();
});
