import { expect, test, createSavedPlaylist, isPhone } from "./helpers";

/*
  iPhone-specific behaviour. Runs on every project; the WebKit iPhone projects (iphone-webkit,
  iphone-se-webkit, iphone-max-webkit in playwright.config.ts) are the ones that use Safari's
  engine. WebKit in Playwright is not a real iPhone: these catch engine behaviour, not device
  behaviour (keyboard, Home Screen, memory pressure).
*/

test.describe("iPhone fields", () => {
  /*
    Regression: fields were 14px. iOS Safari zooms the page into any field under 16px when it is
    focused, and it stays zoomed after the keyboard closes.
  */
  test("every text field and select is at least 16px on a phone, so focusing one doesn't zoom the page", async ({ page }) => {
    test.skip(!isPhone(page), "phones only (from the sm breakpoint up fields are 14px)");
    const id = await createSavedPlaylist(page, { genres: ["melodic bass"], minutes: 30 });
    const small = async (where: string) =>
      (
        await page.locator("input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=range]), textarea, select").evaluateAll((els) =>
          els
            .filter((e) => (e as HTMLElement).offsetParent !== null)
            .map((e) => ({ id: e.id || e.getAttribute("name") || e.tagName.toLowerCase(), size: parseFloat(getComputedStyle(e).fontSize) }))
            .filter((f) => f.size < 16),
        )
      ).map((f) => `${where} ${f.id} ${f.size}px`);
    const found: string[] = [];
    await page.goto("/create");
    await expect(page.getByRole("heading", { name: "Create a playlist" })).toBeVisible();
    found.push(...(await small("/create")));
    await page.goto(`/playlists/${id}`);
    await page.getByRole("button", { name: "Edit details" }).click();
    await expect(page.locator("#pl-name")).toBeVisible();
    found.push(...(await small("playlist details")));
    await page.goto("/settings");
    found.push(...(await small("/settings")));
    expect(found).toEqual([]);
  });
});

test.describe("a page left open across a deployment", () => {
  /*
    Regression: the server no longer knows the page's actions after a deploy. Next answers 404
    with x-nextjs-action-not-found; that read as "Couldn't reach AFTERIMAGE" and nothing worked
    until the app was killed. Now it says what happened and offers a reload.
  */
  test("an action the server no longer has offers a reload instead of a connection error", async ({ page }) => {
    const id = await createSavedPlaylist(page, { genres: ["melodic bass"], minutes: 30 });
    await page.goto(`/playlists/${id}`);
    await page.getByRole("button", { name: "Edit details" }).click();
    await page.locator("#pl-desc").fill("left open across a deployment");
    await page.route(`**/playlists/${id}**`, async (route) => {
      if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
        await route.fulfill({ status: 404, headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" }, body: "Server action not found." });
        return;
      }
      await route.continue();
    });
    await page.getByTestId("save-playlist").click();
    await expect(page.getByText("AFTERIMAGE was updated").first()).toBeVisible();
    await expect(page.getByTestId("update-available")).toBeVisible();
    await expect(page.getByText("Couldn't reach AFTERIMAGE")).toHaveCount(0);
    await expect(page.getByTestId("connection-status")).toHaveCount(0);
    // The reload loads the page again in full, and the unsaved edit is still there.
    await page.unroute(`**/playlists/${id}**`);
    await page.getByTestId("update-available").getByRole("button", { name: "Reload" }).click();
    await page.waitForLoadState("load");
    await expect(page.getByTestId("update-available")).toHaveCount(0);
  });
});
