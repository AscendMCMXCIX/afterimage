import type { Page, Route } from "@playwright/test";
import { expect, test, signIn, trackRows } from "./helpers";

/*
  Import from the (simulated) music library. Every demo account starts with three playlists in its
  demo library: "Late night bass", "Desk focus" and "Sunday house". Imports queue on the page and
  run one at a time (src/lib/import-queue.ts); nothing navigates away.
*/

const NAMES = ["Late night bass", "Desk focus", "Sunday house"] as const;

const row = (page: Page, name: string) => page.getByTestId("import-list").getByRole("listitem").filter({ hasText: name });

/** The playlist an import request asks for (null for any other server action on the page). */
function importedId(route: Route): string | null {
  const req = route.request();
  if (req.method() !== "POST" || !req.headers()["next-action"]) return null;
  return /"providerPlaylistId":"([A-Za-z0-9_-]+)"/.exec(req.postData() ?? "")?.[1] ?? null;
}

/** Holds every import request for `ms` before sending it, so the queue's states can be seen. */
async function slowImports(page: Page, ms: number) {
  await page.route("**/import", async (route) => {
    if (importedId(route)) await new Promise((r) => setTimeout(r, ms));
    await route.continue();
  });
}

test("lists the demo library, imports a playlist without leaving the page, and offers Open", async ({ page }) => {
  await signIn(page);
  await page.goto("/import");
  await expect(page.getByRole("heading", { name: "Import a playlist" })).toBeVisible();
  const list = page.getByTestId("import-list");
  await expect(list.getByRole("listitem")).toHaveCount(3);
  const bass = row(page, "Late night bass");
  for (const name of NAMES) await expect(row(page, name)).toContainText(/\d+ tracks/);
  const trackCount = Number(/(\d+) tracks/.exec((await bass.textContent()) ?? "")?.[1]);
  expect(trackCount).toBeGreaterThan(0);

  // The import's answer carries no re-render of this page (no Spotify list read per import); the
  // one call after the run revalidates the library for the lot.
  const actions: { body: string; revalidated: string | undefined }[] = [];
  page.on("response", async (res) => {
    if (res.request().method() === "POST" && res.request().headers()["next-action"]) actions.push({ body: res.request().postData() ?? "", revalidated: res.headers()["x-action-revalidated"] });
  });
  await bass.getByRole("button", { name: "Import Late night bass" }).click();
  await expect(bass).toContainText("Imported · Open");
  await expect(page.getByTestId("import-summary")).toContainText("1 imported");
  await expect.poll(() => actions.length).toBe(2);
  expect(actions[0]).toMatchObject({ body: expect.stringContaining("providerPlaylistId") });
  expect(actions[0]!.revalidated ?? "0").toBe("0");
  expect(actions[1]!.revalidated).toBe("1");
  expect(new URL(page.url()).pathname).toBe("/import");
  const open = bass.getByRole("link", { name: "Open" });
  const href = await open.getAttribute("href");
  expect(href).toMatch(/^\/playlists\/[0-9a-f-]{36}$/);
  const id = href!.split("/").pop()!;

  await open.click();
  await page.waitForURL(`**/playlists/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Late night bass" })).toBeVisible();
  await expect(page.getByText("Imported", { exact: true })).toBeVisible();
  await expect(page.getByText("On demo library", { exact: true })).toBeVisible();
  // The tracks match the library playlist.
  await expect(trackRows(page)).toHaveCount(trackCount);

  // Loaded afresh, the page knows it's imported: Open instead of Import.
  await page.goto("/import");
  await expect(row(page, "Late night bass").getByRole("link", { name: "Open" })).toHaveAttribute("href", `/playlists/${id}`);
  await expect(row(page, "Late night bass").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import Desk focus" })).toBeVisible();
});

test("three imports pressed in a row queue, run one at a time and all finish, even across a visit to the library", async ({ page }) => {
  await signIn(page);
  await page.goto("/import");
  await expect(page.getByTestId("import-list").getByRole("listitem")).toHaveCount(3);
  await slowImports(page, 1500);

  for (const name of NAMES) await page.getByRole("button", { name: `Import ${name}` }).click();
  const summary = page.getByTestId("import-summary");
  await expect(summary.getByRole("status")).toHaveText("Importing 1 of 3…");
  await expect(row(page, NAMES[0])).toContainText("Importing…");
  await expect(row(page, NAMES[1])).toContainText("Queued");
  await expect(row(page, NAMES[2])).toContainText("Queued");
  await expect(row(page, NAMES[2]).getByRole("button", { name: `Remove ${NAMES[2]} from the queue` })).toBeVisible();

  // Off to the library and back while the queue runs: the rows show where it has got to.
  await page.getByRole("link", { name: "Playlists", exact: true }).filter({ visible: true }).first().click();
  await page.waitForURL("**/playlists");
  await page.getByRole("main").getByRole("link", { name: "Import", exact: true }).click();
  await page.waitForURL("**/import");
  await expect(row(page, NAMES[2])).toContainText(/Queued|Importing…|Imported · Open/);

  for (const name of NAMES) await expect(row(page, name)).toContainText("Imported · Open", { timeout: 30_000 });
  await expect(summary.getByRole("status")).toHaveText("3 imported");
  expect(new URL(page.url()).pathname).toBe("/import");
  const hrefs = await Promise.all(NAMES.map((name) => row(page, name).getByRole("link", { name: "Open" }).getAttribute("href")));
  expect(new Set(hrefs).size).toBe(3);

  // The library shows all three.
  await page.getByRole("link", { name: "Playlists", exact: true }).filter({ visible: true }).first().click();
  await page.waitForURL("**/playlists");
  for (const name of NAMES) await expect(page.getByTestId("playlist-list")).toContainText(name);
});

test("a queued import can be taken out of the queue before it starts", async ({ page }) => {
  await signIn(page);
  await page.goto("/import");
  await slowImports(page, 1500);
  for (const name of NAMES) await page.getByRole("button", { name: `Import ${name}` }).click();
  await row(page, NAMES[2]).getByRole("button", { name: `Remove ${NAMES[2]} from the queue` }).click();
  await expect(row(page, NAMES[2]).getByRole("button", { name: `Import ${NAMES[2]}` })).toBeVisible();
  await expect(page.getByTestId("import-summary").getByRole("status")).toHaveText(/Importing \d of 2…/);
  await expect(row(page, NAMES[1])).toContainText("Imported · Open", { timeout: 30_000 });
  await expect(page.getByTestId("import-summary").getByRole("status")).toHaveText("2 imported");
  await expect(row(page, NAMES[2]).getByRole("button", { name: `Import ${NAMES[2]}` })).toBeVisible();
});

test("a failed import leaves the others importing and offers Try again", async ({ page }) => {
  await signIn(page);
  await page.goto("/import");
  await expect(page.getByTestId("import-list").getByRole("listitem")).toHaveCount(3);
  // Every request to import the second playlist pressed loses its connection, retries included.
  const seen: string[] = [];
  let failing = true;
  await page.route("**/import", async (route) => {
    const id = importedId(route);
    if (id && !seen.includes(id)) seen.push(id);
    if (id && failing && id === seen[1]) return route.abort("connectionreset");
    await new Promise((r) => setTimeout(r, id ? 400 : 0));
    await route.continue();
  });

  for (const name of NAMES) await page.getByRole("button", { name: `Import ${name}` }).click();
  const failed = row(page, NAMES[1]);
  await expect(failed.getByRole("alert")).toContainText("Couldn't reach AFTERIMAGE", { timeout: 30_000 });
  await expect(row(page, NAMES[0])).toContainText("Imported · Open");
  await expect(row(page, NAMES[2])).toContainText("Imported · Open", { timeout: 30_000 });
  await expect(page.getByTestId("import-summary").getByRole("status")).toHaveText("2 imported · 1 failed");

  failing = false;
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed).toContainText("Imported · Open", { timeout: 30_000 });
  await expect(page.getByTestId("import-summary").getByRole("status")).toHaveText("1 imported");
});

test("a Spotify rate limit pauses the rest; carrying on retries with the same key, so nothing imports twice", async ({ page }) => {
  await signIn(page);
  await page.goto("/import");
  await expect(page.getByTestId("import-list").getByRole("listitem")).toHaveCount(3);
  // The first import goes through on the server, but its answer is replaced by Spotify's rate limit.
  let limited = false;
  await page.route("**/import", async (route) => {
    if (!importedId(route) || limited) return route.continue();
    limited = true;
    const res = await route.fetch();
    const body = (await res.text()).replace(/\{"ok":true,"data":\{[^}]*\}\}/, JSON.stringify({ ok: false, code: "provider_rate_limited", error: "Spotify is limiting requests right now.", retryAfterSeconds: 120 }));
    await route.fulfill({ response: res, body });
  });

  for (const name of NAMES) await page.getByRole("button", { name: `Import ${name}` }).click();
  const summary = page.getByTestId("import-summary");
  await expect(summary.getByRole("status")).toHaveText("Spotify is busy, so the rest are waiting.");
  await expect(summary).toContainText(/Carrying on in \d+ seconds/);
  for (const name of NAMES) await expect(row(page, name)).toContainText("Queued");

  await summary.getByRole("button", { name: "Carry on now" }).click();
  for (const name of NAMES) await expect(row(page, name)).toContainText("Imported · Open", { timeout: 30_000 });
  // "Imported", not "Already in your library": the retry got the first import's own answer back.
  await expect(summary.getByRole("status")).toHaveText("3 imported");
  await page.goto("/playlists");
  await expect(page.getByTestId("playlist-list").getByRole("listitem")).toHaveCount(3);
});

/** The idempotency key an import request carries. */
const keyOf = (route: Route) => /"idempotencyKey":"([A-Za-z0-9-]+)"/.exec(route.request().postData() ?? "")?.[1] ?? "";

test("a reload while the queue runs carries it on with the same keys, so nothing is imported twice", async ({ page }) => {
  await signIn(page);
  await page.goto("/import");
  await expect(page.getByTestId("import-list").getByRole("listitem")).toHaveCount(3);
  // The first import reaches the server and finishes there, but the page is reloaded before its
  // answer comes back (as when iOS closes a Home Screen app mid-import). The rest go through slowly.
  const sent: { id: string; key: string }[] = [];
  let held: Route | null = null;
  let reachedServer: () => void = () => {};
  const firstDone = new Promise<void>((r) => (reachedServer = r));
  let reloaded = false;
  const afterReload: string[] = [];
  await page.route("**/import", async (route) => {
    const id = importedId(route);
    const isAction = route.request().method() === "POST" && !!route.request().headers()["next-action"];
    if (isAction && reloaded) afterReload.push(id ?? "other");
    if (!id) return route.continue();
    sent.push({ id, key: keyOf(route) });
    if (sent.length === 1) {
      held = route;
      await route.fetch();
      reachedServer();
      return;
    }
    await new Promise((r) => setTimeout(r, 600));
    await route.continue().catch(() => {});
  });

  for (const name of NAMES) await page.getByRole("button", { name: `Import ${name}` }).click();
  await firstDone;
  await expect(row(page, NAMES[0])).toContainText("Importing…");
  await expect(row(page, NAMES[1])).toContainText("Queued");
  await expect(row(page, NAMES[2])).toContainText("Queued");

  reloaded = true;
  await page.reload();
  await (held as Route | null)?.abort().catch(() => {});
  // The restored queue carries on by itself and finishes.
  for (const name of NAMES) await expect(row(page, name)).toContainText("Imported · Open", { timeout: 30_000 });
  // "Imported", not "Already in your library": the first import was sent again with its own key
  // and got its own answer back.
  await expect(page.getByTestId("import-summary").getByRole("status")).toHaveText("3 imported");

  expect(sent).toHaveLength(4);
  expect(sent[1]).toEqual(sent[0]);
  expect(new Set(sent.map((s) => s.id)).size).toBe(3);
  expect(new Set(sent.map((s) => s.key)).size).toBe(3);
  // One revalidation of the library after the resumed run, besides the imports.
  await expect.poll(() => afterReload.filter((id) => id === "other").length).toBe(1);

  await page.goto("/playlists");
  await expect(page.getByTestId("playlist-list").getByRole("listitem")).toHaveCount(3);
});

test("a second tab shows the queue and passes its presses to the tab running it; each playlist is sent once", async ({ page, context }) => {
  await signIn(page);
  await page.goto("/import");
  await expect(page.getByTestId("import-list").getByRole("listitem")).toHaveCount(3);
  const sentFrom: { id: string; tab: "first" | "second" }[] = [];
  await context.route("**/import", async (route) => {
    const id = importedId(route);
    if (id) {
      sentFrom.push({ id, tab: route.request().frame().page() === page ? "first" : "second" });
      await new Promise((r) => setTimeout(r, 1500));
    }
    await route.continue().catch(() => {});
  });

  await page.getByRole("button", { name: `Import ${NAMES[0]}` }).click();
  await page.getByRole("button", { name: `Import ${NAMES[1]}` }).click();
  const second = await context.newPage();
  await second.goto("/import");
  // The second tab shows where the first has got to.
  await expect(row(second, NAMES[0])).toContainText(/Importing…|Imported · Open/);
  await expect(row(second, NAMES[1])).toContainText(/Queued|Importing…/);
  // A press there joins the same queue, run by the first tab.
  await second.getByRole("button", { name: `Import ${NAMES[2]}` }).click();
  await expect(row(page, NAMES[2])).toContainText(/Queued|Importing…/);

  for (const p of [page, second]) for (const name of NAMES) await expect(row(p, name)).toContainText("Imported · Open", { timeout: 30_000 });
  await expect(second.getByTestId("import-summary").getByRole("status")).toHaveText("3 imported");
  expect(sentFrom).toHaveLength(3);
  expect(new Set(sentFrom.map((s) => s.id)).size).toBe(3);
  expect(sentFrom.every((s) => s.tab === "first")).toBe(true);
});
