import { expect, test, type Page } from "@playwright/test";
import { currentUserId, isDesktop, signIn, uniqueWho } from "./helpers";

/*
  The owner dashboard. The demo owner is one shared account (it is the owner because of how it
  signs in), so these tests only read shared state, except the feature-flag test, which changes a
  global setting and therefore runs in one project only and puts it back.
*/

const SECTIONS: { path: string; heading: string }[] = [
  { path: "/admin", heading: "Overview" },
  { path: "/admin/users", heading: "Users" },
  { path: "/admin/pro", heading: "Complimentary Pro" },
  { path: "/admin/jobs", heading: "Jobs & refreshes" },
  { path: "/admin/errors", heading: "Errors" },
  { path: "/admin/security", heading: "Security" },
  { path: "/admin/usage", heading: "Usage & costs" },
  { path: "/admin/settings", heading: "Settings" },
  { path: "/admin/invites", heading: "Preview invites" },
];

function primaryNav(page: Page) {
  // The sidebar on desktop; the tab bar on smaller screens.
  return page.getByRole("navigation", { name: "Primary" }).filter({ visible: true });
}

test("the owner sees Admin in the navigation and every admin section loads", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/");
  await expect(primaryNav(page).getByRole("link", { name: "Admin" })).toBeVisible();
  await primaryNav(page).getByRole("link", { name: "Admin" }).click();
  await page.waitForURL(/\/admin$/);

  for (const s of SECTIONS) {
    const res = await page.goto(s.path);
    expect(res?.status(), s.path).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: s.heading, exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Admin sections" }).getByRole("link", { name: s.heading === "Jobs & refreshes" ? "Jobs" : s.heading === "Preview invites" ? "Invites" : s.heading, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }
  // The overview reads the database.
  await page.goto("/admin");
  await expect(page.getByText("Database unavailable")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "People" })).toBeVisible();
});

test("a listener can't reach the admin pages and sees no Admin link", async ({ page }) => {
  await signIn(page);
  await page.goto("/");
  await expect(primaryNav(page).getByRole("link", { name: "Account" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  for (const path of ["/admin", "/admin/users", "/admin/settings"]) {
    await page.goto(path);
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await expect(page.getByRole("heading", { level: 1, name: /^Welcome back/ })).toBeVisible();
  }
});

test("granting complimentary Pro shows on the listener's Account page", async ({ page, browser }) => {
  // The listener, in their own browser context.
  const listenerContext = await browser.newContext();
  const listener = await listenerContext.newPage();
  await signIn(listener, "listener", uniqueWho("pro"));
  const userId = await currentUserId(listener);
  await listener.goto("/settings");
  await expect(listener.getByRole("region", { name: "Plan" }).getByText("Free", { exact: true })).toBeVisible();

  // The owner grants Pro from the user's admin page.
  await signIn(page, "owner");
  await page.goto(`/admin/users/${userId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Demo listener" })).toBeVisible();
  const form = page.getByRole("form", { name: "Grant complimentary Pro to Demo listener" });
  await form.getByLabel("Note").fill("E2E beta tester");
  await form.getByRole("button", { name: "Grant complimentary Pro" }).click();
  await expect(form.getByRole("status")).toContainText("Demo listener now has complimentary Pro.");
  await expect(page.getByRole("table", { name: "Entitlement history" }).or(page.getByText("E2E beta tester")).first()).toBeVisible();

  // The listener sees it.
  await listener.reload();
  const plan = listener.getByRole("region", { name: "Plan" });
  await expect(plan.getByText(/^Afterimage Pro/)).toBeVisible();
  await expect(plan).toContainText("Complimentary Pro.");
  // Pro limits apply.
  await expect(plan.locator("dt", { hasText: "Refreshes" }).locator("+ dd")).toHaveText("Daily or weekly");
  await listenerContext.close();
});

test("creating an invite shows its code once", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/admin/invites");
  const label = `E2E invite ${uniqueWho("inv")}`;
  await page.getByLabel("Label").fill(label);
  await page.getByLabel("Max uses").fill("2");
  await page.getByRole("button", { name: "Create invite" }).click();
  const created = page.getByRole("status").filter({ hasText: `Invite code for ${label}` });
  await expect(created).toBeVisible();
  const code = (await created.locator("p.font-mono").textContent())!.trim();
  expect(code.length).toBeGreaterThanOrEqual(8);
  await expect(created).toContainText("shown only once");
  // The new invite is listed, but its code isn't shown again.
  await page.reload();
  await expect(page.getByText(label).first()).toBeVisible();
  await expect(page.getByText(code)).toHaveCount(0);
});

test("a maintenance message appears in the app shell and can be cleared", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Changes a global setting: runs in one project only.");
  await signIn(page, "owner");
  const message = `Planned maintenance ${uniqueWho("m")}`;
  await page.goto("/admin/settings");
  const field = page.getByLabel("Maintenance message");
  await field.fill(message);
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();

  try {
    // Every app page shows it, signed in or not.
    await page.goto("/playlists");
    await expect(page.getByRole("status").filter({ hasText: message })).toBeVisible();
    const guest = await page.context().browser()!.newContext();
    const guestPage = await guest.newPage();
    await guestPage.goto("/create");
    await expect(guestPage.getByRole("status").filter({ hasText: message })).toBeVisible();
    await guest.close();
    // The overview notes it.
    await page.goto("/admin");
    await expect(page.getByText("a maintenance message is showing", { exact: false })).toBeVisible();
  } finally {
    // Clear it again.
    await page.goto("/admin/settings");
    await page.getByLabel("Maintenance message").fill("");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Settings saved.")).toBeVisible();
  }
  await page.goto("/playlists");
  await expect(page.getByText(message)).toHaveCount(0);
  expect(isDesktop(page)).toBe(true);
});
