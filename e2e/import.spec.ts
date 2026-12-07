import { expect, test } from "@playwright/test";
import { signIn, trackRows } from "./helpers";

/*
  Import from the (simulated) music library. Every demo account starts with two playlists in its
  demo library: "Late night bass" and "Desk focus".
*/

test("lists the demo library, imports a playlist and offers Open on the way back", async ({ page }) => {
  await signIn(page);
  await page.goto("/import");
  await expect(page.getByRole("heading", { name: "Import a playlist" })).toBeVisible();
  const list = page.getByTestId("import-list");
  await expect(list.getByRole("listitem")).toHaveCount(2);
  const bass = list.getByRole("listitem").filter({ hasText: "Late night bass" });
  const focus = list.getByRole("listitem").filter({ hasText: "Desk focus" });
  await expect(bass).toContainText(/\d+ tracks/);
  await expect(focus).toContainText(/\d+ tracks/);
  const trackCount = Number(/(\d+) tracks/.exec((await bass.textContent()) ?? "")?.[1]);
  expect(trackCount).toBeGreaterThan(0);

  // Import lands on the Refresh tab of the new playlist.
  await bass.getByRole("button", { name: "Import Late night bass" }).click();
  await page.waitForURL(/\/playlists\/[0-9a-f-]{36}\?tab=refresh/);
  const id = /\/playlists\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  await expect(page.getByRole("heading", { level: 1, name: "Late night bass" })).toBeVisible();
  await expect(page.getByText("Imported", { exact: true })).toBeVisible();
  await expect(page.getByText("On demo library", { exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Playlist sections" }).getByRole("link", { name: "Refresh" })).toHaveAttribute("aria-current", "page");
  // Imported playlists default to keeping the original: "Save as new playlist" is the primary choice.
  await expect(page.getByRole("radio", { name: /Smart refresh/ })).toBeChecked();

  // The tracks match the library playlist.
  await page.goto(`/playlists/${id}`);
  await expect(trackRows(page)).toHaveCount(trackCount);

  // Back on Import, the playlist offers Open instead of Import.
  await page.goto("/import");
  const open = page.getByTestId("import-list").getByRole("listitem").filter({ hasText: "Late night bass" }).getByRole("link", { name: "Open" });
  await expect(open).toHaveAttribute("href", `/playlists/${id}`);
  await expect(page.getByTestId("import-list").getByRole("listitem").filter({ hasText: "Late night bass" }).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import Desk focus" })).toBeVisible();
  await open.click();
  await page.waitForURL(`**/playlists/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Late night bass" })).toBeVisible();
});
