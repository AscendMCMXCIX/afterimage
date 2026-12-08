import type { Page, Route } from "@playwright/test";
import { expect, test, createDraft, createSavedPlaylist, fillCreateForm, escapeRegex, isDesktop, rowMenu, signIn, trackRows, trackTitles } from "./helpers";

/*
  Adverse conditions: slow answers, lost connections, server errors, rate limits, an expired
  session, double presses and reloads in the middle of work. Each test makes the condition real in
  the browser (Playwright intercepts the request) and checks what the person sees: an immediate
  acknowledgement, words that say what happened, a way forward, and nothing lost or done twice.

  Most run on one project: the behaviour is the same at every size. Opening a playlist on a slow
  connection and the offline indicator run everywhere, since the layout differs.
*/

const desktopOnly = (page: Page) => test.skip(!isDesktop(page), "Same behaviour at every size; checked on desktop.");

/** Server actions are POSTs carrying a Next-Action header. */
function isServerAction(route: Route): boolean {
  const req = route.request();
  return req.method() === "POST" && !!req.headers()["next-action"];
}

async function playlistCount(page: Page): Promise<number> {
  const res = await page.request.get("/api/account/export");
  const body = (await res.json()) as { playlists: unknown[] };
  return body.playlists.length;
}

test("opening a playlist on a slow connection is acknowledged at once, with its name", async ({ page }) => {
  const id = await createSavedPlaylist(page);
  const name = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();
  // Every request for the playlist page, its prefetch included, takes 2.5 seconds to answer: the
  // case where a press lands before the prefetch is back (a cold server), which used to show
  // nothing at all until the page arrived.
  await page.route(`**/playlists/${id}**`, async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  await page.goto("/playlists");
  const started = Date.now();
  await page.getByTestId("playlist-list").getByRole("link", { name: new RegExp(escapeRegex(name)) }).click();
  await expect(page.getByTestId("route-loading").getByRole("heading", { name })).toBeVisible({ timeout: 1000 });
  expect(Date.now() - started).toBeLessThan(1500);
  await expect(trackRows(page).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("route-loading")).toHaveCount(0);
});

test("a playlist that never opens gives up with a reason and leaves the list usable", async ({ page }) => {
  desktopOnly(page);
  const id = await createSavedPlaylist(page);
  await page.route(`**/playlists/${id}**`, () => undefined); // never answers
  await page.goto("/playlists");
  await page.clock.install();
  await page.getByTestId("playlist-list").getByRole("link").first().click();
  await expect(page.getByTestId("route-loading")).toBeVisible();
  await page.clock.runFor(21_000);
  await expect(page.getByTestId("toast")).toContainText("taking too long to open");
  await expect(page.getByTestId("playlist-list")).toBeVisible();
});

test("going offline and back is shown quietly, and the page keeps working", async ({ page, context }) => {
  await signIn(page);
  await page.goto("/playlists");
  await context.setOffline(true);
  await expect(page.getByTestId("connection-status")).toContainText("You're offline");
  await context.setOffline(false);
  await expect(page.getByTestId("connection-status")).toContainText("Back online");
  await expect(page.getByTestId("connection-status")).toHaveCount(0, { timeout: 6000 });
  await page.getByRole("link", { name: "Create" }).first().click();
  await expect(page.getByRole("heading", { name: "Create a playlist" })).toBeVisible();
});

test("search that loses its connection says so and recovers with Try again", async ({ page }) => {
  desktopOnly(page);
  await signIn(page);
  await page.goto("/create");
  let fail = true;
  await page.route("**/api/search**", (route) => (fail ? route.abort("connectionreset") : route.continue()));
  await page.locator("#ref-search").fill("glass");
  const alert = page.getByRole("alert").filter({ hasText: "Search didn't answer" });
  // Two automatic retries with backoff come first.
  await expect(alert).toBeVisible({ timeout: 15_000 });
  fail = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#ref-search-results li").first()).toBeVisible();
});

test("search isn't held up while a playlist is being made", async ({ page }) => {
  desktopOnly(page);
  await signIn(page);
  await fillCreateForm(page, { genres: ["melodic bass"], minutes: 30 });
  // Generation answers only after 6 seconds.
  await page.route("**/api/generate", async (route) => {
    await new Promise((r) => setTimeout(r, 6000));
    await route.continue();
  });
  await page.getByTestId("generate").click();
  await expect(page.getByTestId("generation-progress")).toBeVisible();
  const started = Date.now();
  await page.locator("#ref-search").fill("glass");
  await expect(page.locator("#ref-search-results li").first()).toBeVisible({ timeout: 5000 });
  expect(Date.now() - started).toBeLessThan(5000);
  await expect(page.getByRole("region", { name: "Playlist editor" })).toBeVisible({ timeout: 30_000 });
});

test("generation shows its real stages, and a server failure keeps the form with Try again", async ({ page }) => {
  desktopOnly(page);
  await signIn(page);
  await fillCreateForm(page, { genres: ["melodic bass"], moods: ["energetic"], minutes: 30 });
  let mode: "error" | "cut" | "real" = "error";
  const cutKeys: string[] = [];
  const stages: string[] = [];
  await page.route("**/api/generate", async (route) => {
    if (mode === "error") return route.fulfill({ status: 503, contentType: "text/html", body: "<html>Service Unavailable</html>" });
    if (mode === "cut") {
      cutKeys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
      return route.fulfill({ status: 200, contentType: "application/x-ndjson", body: '{"stage":"understand"}\n{"stage":"find"}\n' });
    }
    // Read the real answer here, so the stages are recorded however the request was started.
    const response = await route.fetch();
    const body = await response.text();
    for (const line of body.split("\n")) if (line.includes('"stage"')) stages.push(JSON.parse(line).stage);
    return route.fulfill({ response, body });
  });
  await page.getByTestId("generate").click();
  await expect(page.getByRole("alert").filter({ hasText: "Something went wrong" })).toBeVisible();
  // Nothing typed was lost.
  await expect(page.getByRole("list", { name: "Chosen references" }).getByText("melodic bass")).toBeVisible();
  await expect(page.getByRole("group", { name: "Mood" }).getByRole("button", { name: "energetic" })).toHaveAttribute("aria-pressed", "true");

  // The stream stops before a result (the function was stopped): said plainly, not left spinning.
  mode = "cut";
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "This took too long" })).toBeVisible();
  // Before saying so, a signed-in person's cut-short generation was asked for again with the same
  // key (the server may have finished it and kept the result), twice.
  expect(cutKeys).toHaveLength(3);
  expect(new Set(cutKeys).size).toBe(1);

  mode = "real";
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("region", { name: "Playlist editor" })).toBeVisible({ timeout: 60_000 });
  // The server reported the stages it actually went through, in order.
  expect(stages.slice(0, 2)).toEqual(["understand", "find"]);
  expect(stages).toContain("build");
});

test("the Create form survives a reload", async ({ page }) => {
  desktopOnly(page);
  await signIn(page);
  await fillCreateForm(page, { name: "Kept across reloads", genres: ["melodic bass"], moods: ["dreamy"], text: "night drive" });
  await page.reload();
  await expect(page.locator("#name")).toHaveValue("Kept across reloads");
  await expect(page.getByRole("list", { name: "Chosen references" }).getByText("melodic bass")).toBeVisible();
  await expect(page.getByRole("group", { name: "Mood" }).getByRole("button", { name: "dreamy" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#describe")).toHaveValue("night drive");
});

test("a double press of Save makes one playlist", async ({ page }) => {
  desktopOnly(page);
  await signIn(page);
  await createDraft(page);
  // Slow the save down so the second press lands while the first is on its way.
  await page.route("**/*", async (route) => {
    if (isServerAction(route)) await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  const save = page.getByTestId("save-playlist");
  await save.click();
  await save.click({ force: true });
  await save.click({ force: true });
  await page.waitForURL(/\/playlists\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  expect(await playlistCount(page)).toBe(1);
});

test("a save whose answer is lost can be tried again without making a duplicate", async ({ page }) => {
  desktopOnly(page);
  await signIn(page);
  await createDraft(page);
  // The first save reaches the server and is carried out, but its answer never arrives.
  let dropped = false;
  await page.route("**/*", async (route) => {
    if (!dropped && isServerAction(route)) {
      dropped = true;
      await route.fetch();
      return route.abort("connectionreset");
    }
    return route.continue();
  });
  await page.getByTestId("save-playlist").click();
  const alert = page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("may or may not have gone through");
  // The draft is still on screen.
  await expect(trackRows(page).first()).toBeVisible();
  await alert.getByRole("button", { name: "Try again" }).click();
  await page.waitForURL(/\/playlists\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  expect(await playlistCount(page)).toBe(1);
});

test("an answer that never comes doesn't hold up the page: the next press says to reload", async ({ page }) => {
  desktopOnly(page);
  await signIn(page);
  await createDraft(page);
  // The first save's answer never comes, and the connection stays open (no error to see).
  let held = 0;
  await page.route("**/*", async (route) => {
    if (held === 0 && isServerAction(route)) {
      held++;
      return; // never answered
    }
    return route.continue();
  });
  await page.clock.install();
  await page.getByTestId("save-playlist").click();
  await page.clock.runFor(46_000);
  const timedOut = page.getByRole("alert").filter({ hasText: "This took too long" });
  await expect(timedOut).toBeVisible();
  // Next.js sends a page's actions one at a time: before, Try again queued behind the unanswered
  // save and waited out another 45 s. Now it says so at once, and offers to reload.
  await timedOut.getByRole("button", { name: "Try again" }).click();
  const blocked = page.getByRole("alert").filter({ hasText: "Still waiting for an earlier answer" });
  await expect(blocked).toBeVisible({ timeout: 2000 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await blocked.getByRole("button", { name: "Reload" }).or(blocked.getByRole("link", { name: "Reload" })).first().click();
  // The draft comes back and saves normally.
  await expect(trackRows(page).first()).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("save-playlist").click();
  await page.waitForURL(/\/playlists\/[0-9a-f-]{36}/, { timeout: 30_000 });
});

/*
  Regression (Phase 2 audit): a Save that reached the server but whose answer was lost left the
  page on the old version. The next Save, with more edits, was refused as "changed elsewhere" (by
  the person's own save), and the Reload it offered threw those edits away.
*/
async function loseNextSaveAnswer(page: Page) {
  let dropped = false;
  await page.route("**/*", async (route) => {
    if (!dropped && isServerAction(route)) {
      dropped = true;
      await route.fetch();
      return route.abort("connectionreset");
    }
    return route.continue();
  });
}

test("more edits after a save whose answer was lost save normally, not as a conflict with that save", async ({ page }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const original = await trackTitles(page);
  const before = original.length;
  // The lost save removes the first track, so every later track moves up one place in the version
  // it makes: the next save's references must point into that version, not the one the page opened.
  await rowMenu(page, 0, "Remove");
  await loseNextSaveAnswer(page);
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // Another edit, then Save: the lost save is found to have gone through, and this one follows it.
  await rowMenu(page, before - 2, "Remove");
  await page.getByTestId("save-playlist").click();
  await expect(page.locator("span").filter({ hasText: /^Saved(\.| in AFTERIMAGE)/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("This playlist changed elsewhere")).toHaveCount(0);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(before - 2, { timeout: 20_000 });
  expect(await trackTitles(page)).toEqual(original.slice(1, -1));
});

test("edits made after a save whose answer was lost come back after a reload", async ({ page }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const original = await trackTitles(page);
  const before = original.length;
  await rowMenu(page, 0, "Remove");
  await loseNextSaveAnswer(page);
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await rowMenu(page, before - 2, "Remove");
  await expect(trackRows(page)).toHaveCount(before - 2);
  // The page goes away (a reload, or iOS closing it) before anything else is saved.
  await page.reload();
  await expect(page.getByText("Your unsaved changes are back")).toBeVisible({ timeout: 20_000 });
  await expect(trackRows(page)).toHaveCount(before - 2);
  await page.getByTestId("save-playlist").click();
  await expect(page.locator("span").filter({ hasText: /^Saved(\.| in AFTERIMAGE)/ })).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(trackRows(page)).toHaveCount(before - 2, { timeout: 20_000 });
  expect(await trackTitles(page)).toEqual(original.slice(1, -1));
});

/*
  Regressions (review of the lost-save recovery): the answer lost as the device goes offline (an
  iPhone changing networks), a lost save that can't be asked again at once, a follow-up whose own
  answer is lost, and a reload whose check gets no answer.
*/
type ActionStep = "pass" | "lose" | "lose-offline" | "fail";
/** The next server actions, in order: sent and answered, sent with the answer lost (optionally as the device goes offline), or not sent. */
async function planServerActions(page: Page, steps: ActionStep[]) {
  const plan = [...steps];
  await page.route("**/*", async (route) => {
    if (!isServerAction(route) || plan.length === 0) return route.continue();
    const step = plan.shift();
    if (step === "pass") return route.continue();
    if (step === "fail") return route.abort("connectionreset");
    await route.fetch();
    if (step === "lose-offline") {
      await page.context().setOffline(true);
      return route.abort("internetdisconnected");
    }
    return route.abort("connectionreset");
  });
}

const savedNote = (page: Page) => page.locator("span").filter({ hasText: /^Saved(\.| in AFTERIMAGE)/ });

test("a save whose answer is lost as the device goes offline is recovered like any lost answer", async ({ page }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const original = await trackTitles(page);
  await rowMenu(page, 0, "Remove");
  await planServerActions(page, ["lose-offline"]);
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toBeVisible();
  await page.context().setOffline(false);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await rowMenu(page, original.length - 2, "Remove");
  await page.getByTestId("save-playlist").click();
  await expect(savedNote(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("This playlist changed elsewhere")).toHaveCount(0);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(original.length - 2, { timeout: 20_000 });
  expect(await trackTitles(page)).toEqual(original.slice(1, -1));
});

test("retrying a save while offline doesn't push out the earlier lost save that went through", async ({ page }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const original = await trackTitles(page);
  await rowMenu(page, 0, "Remove");
  await planServerActions(page, ["lose"]);
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await rowMenu(page, original.length - 2, "Remove");
  // Offline: the same save tried again and again (more times than lost saves are kept).
  await page.context().setOffline(true);
  for (let i = 0; i < 5; i++) {
    await page.getByTestId("save-playlist").click();
    await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toBeVisible();
    await expect(page.getByTestId("save-playlist")).toBeEnabled();
  }
  await page.context().setOffline(false);
  await page.getByTestId("save-playlist").click();
  await expect(savedNote(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("This playlist changed elsewhere")).toHaveCount(0);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(original.length - 2, { timeout: 20_000 });
  expect(await trackTitles(page)).toEqual(original.slice(1, -1));
});

test("when asking a lost save again gets no answer, the next try still finds it", async ({ page }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const original = await trackTitles(page);
  await rowMenu(page, 0, "Remove");
  await planServerActions(page, ["lose"]);
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // The next save is refused (the lost one went through), and asking the lost one again fails.
  await planServerActions(page, ["pass", "fail"]);
  await rowMenu(page, original.length - 2, "Remove");
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.getByTestId("save-playlist").click();
  await expect(savedNote(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("This playlist changed elsewhere")).toHaveCount(0);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(original.length - 2, { timeout: 20_000 });
  expect(await trackTitles(page)).toEqual(original.slice(1, -1));
});

test("a follow-up save whose answer is lost isn't reported as a change elsewhere, and the next save follows it", async ({ page }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const original = await trackTitles(page);
  await rowMenu(page, 0, "Remove");
  await planServerActions(page, ["lose"]);
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // Refused, the lost save found, then the follow-up's own answer is lost.
  await planServerActions(page, ["pass", "pass", "lose"]);
  await rowMenu(page, original.length - 2, "Remove");
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" })).toBeVisible();
  await expect(page.getByText("This playlist changed elsewhere")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await rowMenu(page, 0, "Remove");
  await page.getByTestId("save-playlist").click();
  await expect(savedNote(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("This playlist changed elsewhere")).toHaveCount(0);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(original.length - 3, { timeout: 20_000 });
  expect(await trackTitles(page)).toEqual(original.slice(2, -1));
});

test("kept edits survive a reload whose check of the lost save gets no answer", async ({ page }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const original = await trackTitles(page);
  await rowMenu(page, 0, "Remove");
  await planServerActions(page, ["lose"]);
  await page.getByTestId("save-playlist").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't reach AFTERIMAGE" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await rowMenu(page, original.length - 2, "Remove");
  await expect(trackRows(page)).toHaveCount(original.length - 2);
  // Reloaded on a bad connection: the check of the lost save doesn't get through.
  await planServerActions(page, ["fail"]);
  await page.reload();
  await expect(page.locator("span").filter({ hasText: "Your unsaved changes couldn't be checked" })).toBeVisible({ timeout: 20_000 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect(page.getByText("Your unsaved changes are back")).toBeVisible({ timeout: 20_000 });
  await expect(trackRows(page)).toHaveCount(original.length - 2);
  await page.getByTestId("save-playlist").click();
  await expect(savedNote(page)).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(trackRows(page)).toHaveCount(original.length - 2, { timeout: 20_000 });
  expect(await trackTitles(page)).toEqual(original.slice(1, -1));
});

test("an expired session says so and offers to sign in again, keeping the edits", async ({ page, context }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const before = await trackRows(page).count();
  await rowMenu(page, before - 1, "Remove");
  await expect(trackRows(page)).toHaveCount(before - 1);
  // The session ends underneath the page (signed out elsewhere, or expired).
  await context.clearCookies();
  await page.getByTestId("save-playlist").click();
  const alert = page.getByRole("alert").filter({ hasText: "You're signed out" });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", /\/signin\?next=%2Fplaylists%2F/);
  await expect(trackRows(page)).toHaveCount(before - 1);
});

test("Spotify's rate limit on search is explained, not shown as a broken page", async ({ page }) => {
  desktopOnly(page);
  await signIn(page);
  await page.goto("/create");
  await page.route("**/api/search**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: false, code: "provider_rate_limited", error: "Spotify is limiting requests right now. Please try again in a moment.", retryAfterSeconds: 20 }) }));
  await page.locator("#ref-search").fill("glass");
  const alert = page.getByRole("alert").filter({ hasText: "Spotify is limiting requests right now" });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("leaving unsaved edits by a link asks first", async ({ page }) => {
  desktopOnly(page);
  await createSavedPlaylist(page);
  const before = await trackRows(page).count();
  await rowMenu(page, before - 1, "Remove");
  await expect(trackRows(page)).toHaveCount(before - 1);
  let asked = "";
  page.once("dialog", (d) => {
    asked = d.message();
    void d.dismiss();
  });
  const url = page.url();
  await page.getByRole("navigation", { name: "Primary" }).filter({ visible: true }).getByRole("link", { name: "Create" }).click();
  expect(asked).toContain("unsaved changes");
  expect(page.url()).toBe(url);
  await expect(trackRows(page)).toHaveCount(before - 1);
  // Leaving anyway and coming back by Back brings the edits back.
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("navigation", { name: "Primary" }).filter({ visible: true }).getByRole("link", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: "Create a playlist" })).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Your unsaved changes are back")).toBeVisible();
  await expect(trackRows(page)).toHaveCount(before - 1);
});
