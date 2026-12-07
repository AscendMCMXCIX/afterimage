import type { Page } from "@playwright/test";
import { expect, test, createSavedPlaylist, openTab, rowMenu, saveToLibrary, trackRows, trackTitles } from "./helpers";

/*
  A signed-in member's saved playlist: library sync, versions, the refresh modes, automation and
  deletion. Each test signs in as its own fresh demo listener and builds its own playlist.
*/

function versionsList(page: Page) {
  return page.getByRole("region", { name: "Versions" }).getByRole("list");
}

function versionRow(page: Page, version: number) {
  return versionsList(page).getByRole("listitem").filter({ has: page.locator("span.tabular", { hasText: new RegExp(`^v${version}$`) }) });
}

test("save a draft, sync it to the library, edit it and restore an older version", async ({ page }) => {
  const id = await createSavedPlaylist(page, { genres: ["future bass"], moods: ["bright"], minutes: 30 });
  await expect(page.getByText("Saved to your library")).toBeVisible();
  await expect(page.getByText("Only in AFTERIMAGE", { exact: true })).toBeVisible();
  const original = await trackTitles(page);
  expect(original.length).toBeGreaterThan(3);

  // Save to the demo library through the sync dialog.
  await saveToLibrary(page);
  await expect(page.getByTestId("sync-open")).toHaveText("Sync to library");

  // Edit: remove the first track and save the change.
  await rowMenu(page, 0, "Remove");
  await expect(trackRows(page)).toHaveCount(original.length - 1);
  await expect(page.getByTestId("save-playlist")).toBeEnabled();
  await page.getByTestId("save-playlist").click();
  await expect(trackRows(page)).toHaveCount(original.length - 1);
  await expect(page.getByTestId("save-playlist")).toBeHidden();
  // Reloading shows the saved state.
  await page.reload();
  expect(await trackTitles(page)).toEqual(original.slice(1));

  // History lists the new version as current.
  await openTab(page, id, "history");
  await expect(versionRow(page, 1)).toContainText("Created");
  await expect(versionRow(page, 2)).toContainText("Edited");
  await expect(versionRow(page, 2)).toContainText("Current");
  await expect(versionRow(page, 2)).toContainText(`${original.length - 1} tracks`);

  // Restore version 1: a new version 3 with the original tracks.
  await versionRow(page, 1).getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Version 1 restored as version 3." })).toBeVisible();
  await expect(versionRow(page, 3)).toContainText("Restored");
  await expect(versionRow(page, 3)).toContainText("Current");
  await expect(versionRow(page, 3)).toContainText(`${original.length} tracks`);
  await openTab(page, id, "tracks");
  expect(await trackTitles(page)).toEqual(original);
});

test("refresh tab: preview a smart refresh, apply it, and save another as a new playlist", async ({ page }) => {
  const id = await createSavedPlaylist(page, { genres: ["melodic house"], minutes: 45 });
  const before = await trackTitles(page);

  await openTab(page, id, "refresh");
  await expect(page.getByRole("radio", { name: /Smart refresh/ })).toBeChecked();
  await page.getByLabel("Share of tracks to swap").fill("30");
  await page.getByTestId("propose").click();
  const proposal = page.getByRole("region", { name: "Proposed changes" });
  await expect(proposal).toBeVisible();
  const summary = proposal.locator("p.tabular").first();
  await expect(summary).toContainText(/\d+ added tracks? · \d+ removed tracks? · \d+ moved · \d+ kept/);
  const added = Number(/(\d+) added/.exec((await summary.textContent()) ?? "")?.[1]);
  expect(added).toBeGreaterThan(0);
  // New tracks are marked, and removed ones are listed.
  await expect(proposal.getByText("New", { exact: true }).first()).toBeVisible();
  await expect(proposal.getByRole("heading", { name: "Removed" })).toBeVisible();

  await page.getByTestId("apply-this").click();
  await expect(page.getByText(/^Applied as version 2\./)).toBeVisible();
  await openTab(page, id, "tracks");
  const after = await trackTitles(page);
  expect(after).not.toEqual(before);
  expect(after.filter((t) => !before.includes(t)).length).toBeGreaterThan(0);

  // Preserve and optimise keeps every track; save the result as a new playlist instead.
  await openTab(page, id, "refresh");
  await page.getByRole("radio", { name: /Preserve and optimise/ }).check();
  await page.getByTestId("propose").click();
  await expect(page.getByRole("region", { name: "Proposed changes" })).toContainText(/0 added tracks · 0 removed tracks/);
  await page.getByRole("button", { name: "Save as new playlist" }).click();
  await page.waitForURL((url) => /\/playlists\/[0-9a-f-]{36}\?saved=1/.test(url.toString()) && !url.toString().includes(id));
  await expect(page.getByText("Saved to your library")).toBeVisible();
  expect((await trackTitles(page)).sort()).toEqual([...after].sort());

  // Both playlists are in the library.
  await page.goto("/playlists");
  await expect(page.getByTestId("playlist-list").getByRole("listitem")).toHaveCount(2);
});

test("automation: schedule weekly refreshes, pause, resume and refresh now", async ({ page }) => {
  const id = await createSavedPlaylist(page, { genres: ["melodic bass"], moods: ["calm"], minutes: 30 });

  // Not linked yet: automation asks to save to the library first.
  await openTab(page, id, "automation");
  await expect(page.getByText("Save to Spotify first")).toBeVisible();
  await saveToLibrary(page);

  await openTab(page, id, "automation");
  const enabled = page.getByRole("switch", { name: "Refresh automatically" });
  await expect(enabled).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radiogroup", { name: "How often" }).getByRole("radio", { name: "Weekly" })).toHaveAttribute("aria-checked", "true");
  // Weekly on chosen days: add Friday, then drop Monday.
  await page.getByRole("button", { name: "Fri", exact: true }).click();
  await page.getByRole("button", { name: "Mon", exact: true }).click();
  await expect(page.getByRole("button", { name: "Fri", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Mon", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("If saved now, the first refresh would be")).toBeVisible();
  await page.getByTestId("automation-save").click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved\. Next refresh / })).toBeVisible();

  // Status panel: on, with the next refresh shown; the header shows Auto-refresh.
  const status = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Status" }) });
  await expect(status.getByText("On", { exact: true })).toBeVisible();
  await expect(status.locator("dt", { hasText: "Next refresh" }).locator("+ dd")).toContainText(/Fri|\d/);
  await expect(page.getByText("Auto-refresh", { exact: true }).first()).toBeVisible();

  // Daily is open to every member (no paid tier): choosing it raises no alert.
  const often = page.getByRole("radiogroup", { name: "How often" });
  await often.getByRole("radio", { name: "Daily" }).click();
  await expect(often.getByRole("radio", { name: "Daily" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("alert").filter({ hasText: /limited|turned off|upgrade|pro\b/i })).toHaveCount(0);
  await often.getByRole("radio", { name: "Weekly" }).click();

  // Pause and resume.
  await status.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Paused. Nothing will change until you resume." })).toBeVisible();
  await expect(status.getByText("Paused", { exact: true }).first()).toBeVisible();
  await expect(status.locator("dt", { hasText: "Next refresh" }).locator("+ dd")).toHaveText("Paused");
  await status.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Resumed\.$/ })).toBeVisible();
  await expect(status.getByText("On", { exact: true })).toBeVisible();

  // Refresh now: the run appears in History.
  await page.getByTestId("refresh-now").click();
  await expect(page.getByRole("status").filter({ hasText: /Refresh started|already queued/ })).toBeVisible({ timeout: 40_000 });
  await openTab(page, id, "history");
  const runs = page.getByRole("region", { name: "Refreshes" }).getByRole("listitem");
  await expect(runs.first()).toContainText("Manual");
  // Another request's job runner may still be finishing it: reload until the run is done.
  await expect(async () => {
    await page.reload();
    await expect(runs.first().getByText("Done", { exact: true })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 45_000, intervals: [500, 1_000, 2_000] });
  // A run that changed tracks writes an automatic "Refreshed" version.
  const runText = (await runs.first().textContent()) ?? "";
  const changed = /(\d+) added, (\d+) removed/.exec(runText);
  if (changed && Number(changed[1]) + Number(changed[2]) > 0) {
    await expect(versionsList(page).getByRole("listitem").filter({ hasText: "Refreshed" }).first()).toContainText("Automatic");
  } else {
    await expect(runs.first()).toContainText(/kept|No changes|replacements/i);
  }

  // The home page shows the schedule.
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Next refreshes" })).not.toContainText("None scheduled");
});

test("delete a playlist", async ({ page }) => {
  const id = await createSavedPlaylist(page, { genres: ["synthwave"], minutes: 30 });
  const name = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();
  await page.getByRole("button", { name: "Remove from AFTERIMAGE" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove this playlist?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(name);
  // Cancel keeps it.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Remove from AFTERIMAGE" }).click();
  await page.getByRole("dialog", { name: "Remove this playlist?" }).getByRole("button", { name: "Remove", exact: true }).click();
  await page.waitForURL(/\/playlists$/);
  await expect(page.getByText("No playlists yet")).toBeVisible();
  // Its page is gone.
  await page.goto(`/playlists/${id}`);
  await expect(page.getByRole("heading", { name: "This page doesn't exist" })).toBeVisible();
});
