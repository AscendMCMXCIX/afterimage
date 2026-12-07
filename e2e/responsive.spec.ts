import type { Page } from "@playwright/test";
import { expect, test, createDraft, createSavedPlaylist, isDesktop, openTab, saveToLibrary, signIn, trackRows } from "./helpers";

/*
  Responsive layout on every project (phone, tablet, desktop): no sideways scrolling, the right
  navigation for the width, dialogs inside the viewport, and touch-sized controls in the editor.
  Screenshots of key pages go to test-results/screens/<project>-<page>.png (gitignored).
*/

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth, `${label}: page is ${scrollWidth}px wide in a ${innerWidth}px viewport`).toBeLessThanOrEqual(innerWidth);
}

async function shot(page: Page, name: string) {
  const project = test.info().project.name;
  // CSS pixels: at an iPhone's 3x, a long page passes WebKit's 32,767-pixel screenshot limit.
  const path = `test-results/screens/${project}-${name}.png`;
  await page.screenshot({ path, fullPage: true, animations: "disabled", scale: "css" }).catch(() => page.screenshot({ path, animations: "disabled" }));
}

async function check(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  await expectNoHorizontalOverflow(page, name);
  await shot(page, name);
}

async function expectInViewport(page: Page, label: string) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // Let the opening layout settle.
  await page.waitForTimeout(100);
  const box = (await dialog.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.x, `${label}: left edge`).toBeGreaterThanOrEqual(-1);
  expect(box.y, `${label}: top edge`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${label}: right edge`).toBeLessThanOrEqual(vp.width + 1);
  expect(box.y + box.height, `${label}: bottom edge`).toBeLessThanOrEqual(vp.height + 1);
  // The close button is reachable.
  await expect(dialog.getByRole("button", { name: "Close" })).toBeInViewport();
}

function tabBar(page: Page) {
  return page.locator("nav.fixed[aria-label=Primary]");
}

function sidebar(page: Page) {
  return page.locator("aside nav[aria-label=Primary]");
}

test("guest pages fit the screen and show the right navigation", async ({ page }) => {
  await page.goto("/");
  if (isDesktop(page)) {
    await expect(sidebar(page)).toBeVisible();
    await expect(tabBar(page)).toBeHidden();
  } else {
    await expect(tabBar(page)).toBeVisible();
    await expect(sidebar(page)).toBeHidden();
    // The tab bar sits at the bottom edge and every tab is a comfortable target.
    const bar = (await tabBar(page).boundingBox())!;
    expect(Math.round(bar.y + bar.height)).toBe(page.viewportSize()!.height);
    for (const link of await tabBar(page).getByRole("link").all()) {
      const b = (await link.boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.width).toBeGreaterThanOrEqual(44);
    }
  }
  await check(page, "home-guest");

  await page.goto("/signin");
  await check(page, "signin");

  await page.goto("/legal/privacy");
  await check(page, "legal-privacy");

  await page.goto("/create");
  await page.getByLabel("Search for artists, tracks or albums").fill("glass");
  await expect(page.locator("#ref-search-results")).toBeVisible();
  await page.getByRole("button", { name: /^Advanced/ }).click();
  await check(page, "create");

  // The draft editor.
  await page.getByLabel("Search for artists, tracks or albums").fill("");
  await createDraft(page, { genres: ["melodic dubstep"], moods: ["late night"], minutes: 45 });
  await check(page, "draft-editor");

  // Touch targets in the editor rows: every visible button is at least 36px in both directions.
  const sizes = await trackRows(page).first().locator("button").evaluateAll((buttons) =>
    buttons
      .filter((b) => (b as HTMLElement).offsetParent !== null)
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { name: b.getAttribute("aria-label") ?? b.textContent ?? "", width: r.width, height: r.height };
      }),
  );
  expect(sizes.length).toBeGreaterThanOrEqual(2);
  for (const s of sizes) {
    expect(s.width, `${s.name} width`).toBeGreaterThanOrEqual(36);
    expect(s.height, `${s.name} height`).toBeGreaterThanOrEqual(36);
  }

  // Phones change lock and pin through the menu (the row only shows state marks); wider screens show the buttons.
  const lockButton = trackRows(page).first().getByRole("button", { name: /^Lock / });
  if (page.viewportSize()!.width < 640) await expect(lockButton).toBeHidden();
  else await expect(lockButton).toBeVisible();

  // The row menu fits on screen (a bottom sheet on phones), and its items are touch-sized there.
  await trackRows(page).nth(2).getByRole("button", { name: /^Actions for / }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeInViewport({ ratio: 1 });
  const item = (await menu.getByRole("menuitem").first().boundingBox())!;
  expect(item.height).toBeGreaterThanOrEqual(page.viewportSize()!.width < 640 ? 44 : 36);
  await shot(page, "draft-menu");
  await page.keyboard.press("Escape");

  // The Add tracks dialog fits the viewport.
  await page.getByRole("button", { name: "Add tracks" }).click();
  await page.getByRole("dialog").getByLabel("Search for a track").fill("light");
  await expect(page.locator("#add-search-results")).toBeVisible();
  await expectInViewport(page, "add tracks");
  await shot(page, "dialog-add-tracks");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("member pages fit the screen", async ({ page }) => {
  const id = await createSavedPlaylist(page, { genres: ["melodic techno"], minutes: 60 });
  await check(page, "playlist-tracks");

  // Sync dialog.
  await page.getByTestId("sync-open").click();
  await expectInViewport(page, "sync");
  await shot(page, "dialog-sync");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await saveToLibrary(page);

  await openTab(page, id, "refresh");
  await page.getByTestId("propose").click();
  await expect(page.getByRole("region", { name: "Proposed changes" })).toBeVisible();
  await check(page, "playlist-refresh");

  await openTab(page, id, "automation");
  await check(page, "playlist-automation");

  await openTab(page, id, "history");
  await check(page, "playlist-history");

  // The playlist tabs stay reachable on narrow screens.
  for (const tab of ["Tracks", "Refresh", "Automation", "History"]) await expect(page.getByRole("navigation", { name: "Playlist sections" }).getByRole("link", { name: new RegExp(`^${tab}`) })).toBeVisible();

  await page.goto("/");
  await check(page, "home-member");
  await page.goto("/playlists");
  await check(page, "playlists");
  await page.goto("/import");
  await check(page, "import");
  await page.goto("/settings");
  await check(page, "settings");

  await page.getByRole("button", { name: "Delete account" }).click();
  await expectInViewport(page, "delete account");
  await shot(page, "dialog-delete-account");
});

test("admin pages fit the screen", async ({ page }) => {
  await signIn(page, "owner");
  for (const path of ["/admin", "/admin/users", "/admin/jobs", "/admin/errors", "/admin/diagnostics", "/admin/security", "/admin/usage", "/admin/settings", "/admin/invites"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await check(page, path.slice(1).replace(/\//g, "-"));
  }
  if (isDesktop(page)) await expect(sidebar(page).getByRole("link", { name: "Admin" })).toBeVisible();
  else await expect(tabBar(page).getByRole("link", { name: "Admin" })).toBeVisible();
});
