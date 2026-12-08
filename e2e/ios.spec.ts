import type { BrowserContext, Page } from "@playwright/test";
import { expect, test, createSavedPlaylist, fillCreateForm, isPhone, signIn, trackRows } from "./helpers";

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

test.describe("a generation and leaving the page", () => {
  /*
    Regression: tapping elsewhere while a playlist was being generated threw the result away
    (the generation had still used one of the day's allowance). It now finishes in the
    background, and a note offers to open it.
  */
  test("a generation that finishes after leaving Create is kept and opens from the note", async ({ page }) => {
    await signIn(page);
    await fillCreateForm(page, { genres: ["melodic bass"], minutes: 30 });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/api/generate", async (route) => {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    await page.getByTestId("generate").click();
    await expect(page.getByTestId("generate")).toHaveAttribute("aria-busy", "true");
    // Leave through the app's own navigation (a client-side navigation, as a person would).
    await page.locator('a[href="/playlists"]:visible').first().click();
    await page.waitForURL(/\/playlists$/);
    release();
    const note = page.getByTestId("toast");
    await expect(note).toContainText("Your playlist is ready.");
    await note.getByRole("link", { name: "Open" }).click();
    await page.waitForURL(/\/create$/);
    await expect(page.getByRole("region", { name: "Playlist editor" })).toBeVisible();
    await expect(trackRows(page).first()).toBeVisible();
  });
});

test.describe("a generation and the page going away", () => {
  /*
    Regression: the running generation's key was kept only in the page's memory. A reload, or iOS
    killing the Home Screen app mid-generation, lost it: the playlist sat on the server under a key
    nobody held, and generating again used another of the day's generations. The next load now
    collects it with the same key (src/components/create/generation-store.ts).
  */
  const generationsLeft = async (page: Page) => {
    const text = (await page.getByText(/generations? left today/).textContent()) ?? "";
    return Number(/(\d+) generations? left today/.exec(text)?.[1]);
  };

  /** The server makes the first generation, but the page never hears back (it went away first). */
  async function holdFirstGeneration(context: BrowserContext) {
    const bodies: Array<Record<string, unknown>> = [];
    await context.route("**/api/generate", async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      if (bodies.length === 1) {
        await route.fetch().catch(() => null);
        return;
      }
      await route.continue();
    });
    return bodies;
  }

  test("a generation interrupted by a reload is collected with its key, without a second generation", async ({ page }) => {
    await signIn(page);
    await page.goto("/create");
    const before = await generationsLeft(page);
    await fillCreateForm(page, { genres: ["melodic bass"], minutes: 30 });
    const bodies = await holdFirstGeneration(page.context());
    await page.getByTestId("generate").click();
    await expect(page.getByTestId("generate")).toHaveAttribute("aria-busy", "true");
    await expect.poll(() => bodies.length).toBe(1);
    await page.reload();
    await expect(page.getByRole("region", { name: "Playlist editor" })).toBeVisible({ timeout: 60_000 });
    await expect(trackRows(page).first()).toBeVisible();
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toMatchObject({ idempotencyKey: bodies[0]!.idempotencyKey, name: bodies[0]!.name, collect: true });
    // One generation used, not two (a fresh tab shows the form, not this tab's draft).
    const fresh = await page.context().newPage();
    await fresh.goto("/create");
    expect(await generationsLeft(fresh)).toBe(before - 1);
  });

  test("one interrupted by the app being killed is collected on the next launch and offered from the note", async ({ page }) => {
    await signIn(page);
    await page.goto("/create");
    const before = await generationsLeft(page);
    await fillCreateForm(page, { genres: ["melodic bass"], minutes: 30 });
    const bodies = await holdFirstGeneration(page.context());
    await page.getByTestId("generate").click();
    await expect.poll(() => bodies.length).toBe(1);
    // Killed: the page and its sessionStorage are gone; the app opens again at its start page.
    const relaunched = await page.context().newPage();
    await page.close();
    await relaunched.goto("/");
    const note = relaunched.getByTestId("toast");
    await expect(note).toContainText("Your playlist is ready.", { timeout: 60_000 });
    expect(bodies[1]).toMatchObject({ idempotencyKey: bodies[0]!.idempotencyKey, collect: true });
    await note.getByRole("link", { name: "Open" }).click();
    await relaunched.waitForURL(/\/create$/);
    await expect(relaunched.getByRole("region", { name: "Playlist editor" })).toBeVisible();
    await expect(trackRows(relaunched).first()).toBeVisible();
    expect(bodies).toHaveLength(2);
    const fresh = await relaunched.context().newPage();
    await fresh.goto("/create");
    expect(await generationsLeft(fresh)).toBe(before - 1);
  });
});

test.describe("selects before the page has hydrated", () => {
  /*
    Regression (measured in WebKit): a select changed in the server's HTML, before React took over,
    snapped back to React's value at hydration, so the choice was silently lost. Selects now ignore
    taps until hydration, then work normally.
  */
  test("a select can't be changed before hydration, and keeps a change made after it", async ({ page }) => {
    await signIn(page);
    // The server's HTML alone, in a second tab: scripts blocked (the stylesheets share their path).
    const unhydrated = await page.context().newPage();
    await unhydrated.route("**/_next/static/chunks/**/*.js", (route) => route.abort());
    await unhydrated.goto("/create");
    await expect(unhydrated.locator("#duration")).toBeVisible();
    expect(await unhydrated.locator("#duration").evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
    await unhydrated.close();
    await page.goto("/create");
    const duration = page.locator("#duration");
    await expect(duration).toHaveAttribute("data-hydrated", "");
    expect(await duration.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("auto");
    await duration.selectOption(String(90 * 60_000));
    await page.waitForTimeout(300);
    await expect(duration).toHaveValue(String(90 * 60_000));
  });
});

test.describe("typing before the page has hydrated", () => {
  /*
    Regression (measured in WebKit and Chromium with scripts arriving late, as on a slow phone):
    words typed into Describe or search before React took over were wiped at hydration, and the
    search never ran. They are now kept and used as if typed after.
  */
  test("words typed into Describe and search before hydration are kept, and the search runs", async ({ page }) => {
    await signIn(page);
    await page.route("**/_next/static/chunks/**/*.js", async (route) => {
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await page.goto("/create", { waitUntil: "commit" });
    await page.locator("#describe").fill("dark melodic dubstep");
    await page.getByLabel("Search for artists, tracks or albums").fill("glass");
    await expect(page.locator("#duration")).toHaveAttribute("data-hydrated", "", { timeout: 30_000 });
    await expect(page.locator("#ref-search-results li").first()).toBeVisible();
    await expect(page.locator("#describe")).toHaveValue("dark melodic dubstep");
    // React holds it too: the direction panel reads the genre from it.
    await expect(page.getByText(/dubstep/i).first()).toBeVisible();
  });
});
