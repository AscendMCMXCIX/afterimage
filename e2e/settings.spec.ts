import { readFile } from "node:fs/promises";
import { expect, test, createSavedPlaylist, signIn } from "./helpers";

/* The Account page: preferences, data export, disconnecting the music service and deleting the account. */

test("preferences are saved and come back after a reload", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings");
  const prefs = page.getByRole("region", { name: "Preferences" });
  // Selects take a choice once the page has hydrated (src/components/ui/field.tsx).
  await expect(prefs.getByLabel("Default length for new playlists")).toHaveAttribute("data-hydrated", "");
  await prefs.getByLabel("Default length for new playlists").selectOption(String(90 * 60_000));
  await prefs.getByRole("radiogroup", { name: "Explicit tracks" }).getByRole("radio", { name: "Avoid" }).click();
  await prefs.getByLabel("Default share swapped per refresh").fill("30");
  await prefs.getByRole("button", { name: "Save preferences" }).click();
  await expect(prefs.getByRole("status")).toHaveText("Saved.");

  await page.reload();
  await expect(prefs.getByLabel("Default length for new playlists")).toHaveValue(String(90 * 60_000));
  await expect(prefs.getByRole("radiogroup", { name: "Explicit tracks" }).getByRole("radio", { name: "Avoid" })).toHaveAttribute("aria-checked", "true");
  await expect(prefs.getByLabel("Default share swapped per refresh")).toHaveValue("30");
});

test("data export downloads the account's data without secrets", async ({ page }) => {
  await createSavedPlaylist(page, { genres: ["indie pop"], minutes: 30 });
  const name = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();
  await page.goto("/settings");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download my data" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^afterimage-data-\d{4}-\d{2}-\d{2}\.json$/);
  const text = await readFile((await download.path())!, "utf8");
  const data = JSON.parse(text) as { format: string; account: { id: string; displayName: string }; playlists: { name: string; versions: unknown[] }[]; connections: unknown[] };
  expect(data.format).toBe("afterimage-export-v1");
  expect(data.account.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(data.account.displayName).toBe("Demo listener");
  expect(data.playlists).toHaveLength(1);
  expect(data.playlists[0]!.name).toBe(name);
  expect(data.playlists[0]!.versions.length).toBeGreaterThan(0);
  expect(data.connections).toHaveLength(1);
  for (const secret of ["accessTokenEnc", "refreshTokenEnc", "ipHash", "tokenHash"]) expect(text).not.toContain(secret);
});

test("disconnecting the demo library deletes the account's playlists", async ({ page }) => {
  await createSavedPlaylist(page, { genres: ["trance"], minutes: 30 });
  await page.goto("/playlists");
  await expect(page.getByTestId("playlist-list").getByRole("listitem")).toHaveCount(1);

  await page.goto("/settings");
  await expect(page.getByText("Connected to Demo library")).toBeVisible();
  await page.getByRole("button", { name: "Disconnect Demo library" }).click();
  const dialog = page.getByRole("dialog", { name: "Disconnect Demo library?" });
  await expect(dialog).toContainText("deletes everything it got from Demo library");
  await dialog.getByRole("button", { name: "Disconnect and delete" }).click();
  await page.waitForURL(/\/settings$/);
  await expect(page.getByText("Not connected to Demo library")).toBeVisible();

  await page.goto("/playlists");
  await expect(page.getByText("No playlists yet")).toBeVisible();
});

test("deleting the account needs DELETE typed, then signs out", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete your account?" });
  const confirm = dialog.getByRole("button", { name: "Delete account" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("delete");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByRole("heading", { name: "Create and manage your playlists" })).toBeVisible();

  // Signed out: member pages send you to sign in.
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/signin\?next=%2Fsettings/);
});
