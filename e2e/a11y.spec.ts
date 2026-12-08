import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test, afterKeyboardPickup, createDraft, createSavedPlaylist, openTab, saveToLibrary, signIn, trackRows, trackTitles } from "./helpers";

/*
  Accessibility: axe (WCAG 2.0 A/AA and 2.1 AA) on every main screen, with zero serious or
  critical violations allowed, plus keyboard-only reordering and the row menu.
*/

async function expectNoSeriousViolations(page: Page, label: string) {
  // Let entrance transitions finish so colours are measured at rest.
  await page.waitForTimeout(150);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const report = serious.map((v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.slice(0, 5).map((n) => `    ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim() ?? ""}`).join("\n")}`).join("\n");
  expect.soft(serious, `${label}:\n${report}`).toEqual([]);
}

test.describe("axe", () => {
  test("guest pages: home, sign-in, create with search results, draft editor, privacy, not found", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Create and manage your playlists" })).toBeVisible();
    await expectNoSeriousViolations(page, "home (guest)");

    await page.goto("/signin");
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await expectNoSeriousViolations(page, "sign-in");

    await page.goto("/create");
    await page.getByLabel("Search for artists, tracks or albums").fill("neon");
    await expect(page.locator("#ref-search-results")).toBeVisible();
    await page.locator("#genre").fill("melodic bass");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("group", { name: "Mood" }).getByRole("button", { name: "dreamy" }).click();
    await page.getByRole("button", { name: /^Advanced/ }).click();
    await expectNoSeriousViolations(page, "create (search results open, advanced open)");

    await createDraft(page, { minutes: 30 });
    await page.getByRole("checkbox", { name: "Why each track" }).check();
    await expectNoSeriousViolations(page, "draft editor");
    // Open menu and dialogs inside the editor.
    await trackRows(page).first().getByRole("button", { name: /^Actions for / }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expectNoSeriousViolations(page, "track menu");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add tracks" }).click();
    await page.getByRole("dialog", { name: "Add tracks" }).getByLabel("Search for a track").fill("light");
    await expect(page.locator("#add-search-results")).toBeVisible();
    await expectNoSeriousViolations(page, "add tracks dialog");
    // One Escape closes the dialog, even with text in its search field (regression: it took two).
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Add tracks" })).toBeHidden();

    await page.goto("/legal/privacy");
    await expectNoSeriousViolations(page, "legal/privacy");

    await page.goto("/this-page-does-not-exist");
    await expect(page.getByRole("heading", { name: "This page doesn't exist" })).toBeVisible();
    await expectNoSeriousViolations(page, "not found");
  });

  test("member pages: home, playlist tabs, import, settings", async ({ page }) => {
    const id = await createSavedPlaylist(page, { genres: ["dream pop"], moods: ["dreamy"], minutes: 30 });
    await saveToLibrary(page);
    await expectNoSeriousViolations(page, "playlist: tracks");

    await openTab(page, id, "refresh");
    await page.getByTestId("propose").click();
    await expect(page.getByRole("region", { name: "Proposed changes" })).toBeVisible();
    await expectNoSeriousViolations(page, "playlist: refresh with proposal");

    await openTab(page, id, "automation");
    await expect(page.getByRole("switch", { name: "Refresh automatically" })).toBeVisible();
    await expectNoSeriousViolations(page, "playlist: automation");

    await openTab(page, id, "history");
    await expectNoSeriousViolations(page, "playlist: history");

    await page.getByTestId("sync-open").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoSeriousViolations(page, "sync dialog");
    await page.keyboard.press("Escape");

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: /^Welcome back/ })).toBeVisible();
    await expectNoSeriousViolations(page, "home (member)");

    await page.goto("/playlists");
    await expectNoSeriousViolations(page, "playlists");

    await page.goto("/import");
    await expect(page.getByTestId("import-list")).toBeVisible();
    await expectNoSeriousViolations(page, "import");

    // A playlist that isn't yours: the not-found page inside the app shell, with one main landmark.
    await page.goto("/playlists/00000000-0000-4000-8000-000000000000");
    await expect(page.getByRole("heading", { name: "This page doesn't exist" })).toBeVisible();
    await expect(page.getByRole("main")).toHaveCount(1);
    expect(await page.locator("[id=main]").count()).toBe(1);
    await expectNoSeriousViolations(page, "not found (signed in)");

    await page.goto("/settings");
    await expectNoSeriousViolations(page, "settings");
    await page.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByRole("dialog", { name: "Delete your account?" })).toBeVisible();
    await expectNoSeriousViolations(page, "delete account dialog");
  });

  test("admin overview and sections", async ({ page }) => {
    await signIn(page, "owner");
    for (const path of ["/admin", "/admin/users", "/admin/settings", "/admin/invites", "/admin/usage"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectNoSeriousViolations(page, path);
    }
  });
});

test.describe("keyboard", () => {
  test("reorder a track with the keyboard using its drag handle", async ({ page }) => {
    await createDraft(page, { genres: ["chillhop"], minutes: 30 });
    const before = await trackTitles(page);
    // Tab from the toolbar's last control into the list: the first stop is the first drag handle.
    await page.getByRole("checkbox", { name: "Why each track" }).focus();
    let found = false;
    for (let i = 0; i < 20 && !found; i++) {
      await page.keyboard.press("Tab");
      found = await page.evaluate(() => (document.activeElement?.getAttribute("aria-label") ?? "").startsWith("Reorder "));
    }
    expect(found, "a drag handle is reachable with Tab").toBe(true);
    await expect(page.locator(":focus")).toHaveAccessibleName(`Reorder ${before[0]}, position 1 of ${before.length}`);
    // Its instructions are exposed to assistive technology.
    await expect(page.locator(":focus")).toHaveAttribute("aria-describedby", /.+/);

    // Each step waits for what a screen reader is told, not a fixed time (fixed waits were flaky in WebKit).
    const announced = page.locator('[id^="DndLiveRegion"]');
    await page.keyboard.press("Space");
    // "Picked up …" is followed at once by where it is over.
    await expect(announced).toContainText(`${before[0]} is over position 1`);
    await afterKeyboardPickup(page);
    await page.keyboard.press("ArrowDown");
    await expect(announced).toContainText(`${before[0]} is over position 2`);
    await page.keyboard.press("Space");
    await expect(announced).toContainText(`${before[0]} dropped at position 2`);
    await expect.poll(() => trackTitles(page)).not.toEqual(before);
    const after = await trackTitles(page);
    expect(after[1]).toBe(before[0]);
    expect(after[0]).toBe(before[1]);
    expect(after.slice(2)).toEqual(before.slice(2));
    // One undoable step.
    await expect(page.getByRole("button", { name: "Undo move track" })).toBeEnabled();
  });

  test("row menu: Enter opens, arrow keys move, Escape closes and returns focus", async ({ page }) => {
    await createDraft(page, { genres: ["house"], minutes: 30 });
    const trigger = trackRows(page).nth(1).getByRole("button", { name: /^Actions for / });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    // Focus starts on the first item.
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await expect(page.locator(":focus")).toHaveAccessibleName(/^Lock/);
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(":focus")).toHaveAccessibleName(/^Pin position/);
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(":focus")).toHaveAccessibleName(/^Replace/);
    await page.keyboard.press("ArrowUp");
    await expect(page.locator(":focus")).toHaveAccessibleName(/^Pin position/);
    await page.keyboard.press("End");
    await expect(page.locator(":focus")).toHaveAccessibleName(/^Remove/);
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(":focus")).toHaveAccessibleName(/^Lock/);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");

    // Enter on an item acts on it: lock the track from the keyboard.
    await page.keyboard.press("Enter");
    await expect(page.locator(":focus")).toHaveAccessibleName(/^Lock/);
    await page.keyboard.press("Enter");
    await expect(menu).toBeHidden();
    await expect(page.getByText("1 locked")).toBeVisible();
    await expect(trigger).toBeFocused();
  });
});
