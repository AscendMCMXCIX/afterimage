import { expect, test } from "@playwright/test";
import { BASE_URL, createSavedPlaylist, signIn } from "./helpers";

/* Edge security: page guards, response headers, CSP nonces, CSRF on the demo route, cron auth and ownership. */

test.describe("signed out", () => {
  for (const path of ["/playlists", "/settings", "/admin", "/import", "/admin/users"]) {
    test(`${path} redirects to sign-in`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/signin\?next=/);
      expect(new URL(page.url()).searchParams.get("next")).toBe(path === "/admin/users" ? "/admin" : path);
      await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    });
  }

  test("a playlist URL redirects to sign-in and comes back to it", async ({ page }) => {
    await page.goto("/playlists/00000000-0000-4000-8000-000000000000");
    await expect(page).toHaveURL(/\/signin\?next=%2Fplaylists%2F00000000/);
  });
});

test("responses carry the security headers and a nonce-based CSP", async ({ request }) => {
  for (const path of ["/", "/signin", "/create", "/legal/privacy"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    const h = res.headers();
    const csp = h["content-security-policy"] ?? "";
    expect(csp, path).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{16,}' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["x-powered-by"]).toBeUndefined();
    expect(h["permissions-policy"]).toContain("camera=()");

    // Every script tag in the HTML carries this response's nonce.
    const nonce = /'nonce-([^']+)'/.exec(csp)![1]!;
    const html = await res.text();
    const scripts = html.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag, `${path}: ${tag.slice(0, 80)}`).toContain(`nonce="${nonce}"`);
  }
  // A fresh nonce per response.
  const a = (await request.get("/")).headers()["content-security-policy"];
  const b = (await request.get("/")).headers()["content-security-policy"];
  expect(a).not.toBe(b);
});

test("pages run with no CSP violations and no inline script without a nonce", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (msg) => {
    if (/Content Security Policy|Refused to (execute|load)/i.test(msg.text())) violations.push(msg.text());
  });
  await signIn(page);
  for (const path of ["/", "/create", "/playlists", "/import", "/settings"]) {
    const res = await page.goto(path);
    const nonce = /'nonce-([^']+)'/.exec(res!.headers()["content-security-policy"] ?? "")?.[1];
    expect(nonce).toBeTruthy();
    // Inline scripts in the live DOM: each has the nonce (read through the property; browsers hide the attribute).
    const inline = await page.evaluate(() => Array.from(document.querySelectorAll("script:not([src])")).map((s) => (s as HTMLScriptElement).nonce));
    for (const n of inline) expect(n).toBe(nonce);
  }
  // The app is interactive (hydrated) under the CSP.
  await page.goto("/create");
  await page.locator("#genre").fill("house");
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeEnabled();
  expect(violations).toEqual([]);
});

test("demo sign-in refuses a foreign Origin", async ({ request }) => {
  const res = await request.post("/api/auth/demo", { form: { role: "owner" }, headers: { Origin: "https://evil.example" }, maxRedirects: 0 });
  expect(res.status()).toBe(403);
  // And no session cookie was set.
  expect(res.headers()["set-cookie"] ?? "").not.toMatch(/session/i);
  // Same-origin works (the control).
  const ok = await request.post("/api/auth/demo", { form: { role: "listener", who: "csrf-control" }, headers: { Origin: BASE_URL }, maxRedirects: 0 });
  expect(ok.status()).toBe(303);
});

test("the cron endpoint needs its bearer secret", async ({ request }) => {
  expect((await request.get("/api/cron/tick")).status()).toBe(401);
  expect((await request.post("/api/cron/tick")).status()).toBe(401);
  expect((await request.post("/api/cron/tick", { headers: { Authorization: "Bearer not-the-secret-not-the-secret-123456" } })).status()).toBe(401);
});

test("the data export needs a session", async ({ request }) => {
  expect((await request.get("/api/account/export")).status()).toBe(401);
});

test("another member's playlist shows the not-found page", async ({ page, browser }) => {
  const id = await createSavedPlaylist(page, { genres: ["deep house"], minutes: 30 });

  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await signIn(other);
  const res = await other.goto(`/playlists/${id}`);
  expect(res?.status()).toBe(404);
  await expect(other.getByRole("heading", { name: "This page doesn't exist" })).toBeVisible();
  await expect(other.getByText("Playlists can only be opened by the account that owns them.")).toBeVisible();
  // Nothing of the playlist leaks into the page.
  const name = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();
  await expect(other.getByText(name, { exact: true })).toHaveCount(0);
  expect(await other.locator('[data-testid="track-row"]').count()).toBe(0);
  // A malformed id is also not found.
  expect((await other.goto("/playlists/not-a-uuid"))?.status()).toBe(404);
  await otherContext.close();
});
