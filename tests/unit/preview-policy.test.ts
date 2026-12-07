import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, isLoopbackUrl, isOpenPath, previewPrivate, verifyPreviewPass } from "@/lib/preview-policy";

function sign(data: unknown, secret: string): string {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(`preview:${payload}`).digest("base64url")}`;
}

describe("isOpenPath", () => {
  it.each(["/preview", "/preview/x", "/signin", "/api/auth/spotify", "/api/auth/callback/spotify", "/api/health", "/api/cron/tick", "/legal", "/legal/privacy", "/_next/static/a.js", "/robots.txt", "/icon.png", "/apple-icon.png", "/manifest.webmanifest", "/favicon.ico", "/brand/afterimage-mark-48.png"])("%s is open", (p) => {
    expect(isOpenPath(p)).toBe(true);
  });

  it.each(["/", "/create", "/playlists", "/admin", "/settings", "/api/account/export", "/previewx", "/legalese", "/api/healthz", "/api/cron", "/api/auth", "/robots.txt.bak", "/_nextx/a", "/api/preview-hack", "/signinx", "/confirm-age"])("%s needs the pass", (p) => {
    expect(isOpenPath(p)).toBe(false);
  });
});

describe("previewPrivate", () => {
  it("follows PREVIEW_MODE, and defaults to private only on a deployment", () => {
    expect(previewPrivate({ PREVIEW_MODE: "private" })).toBe(true);
    expect(previewPrivate({ PREVIEW_MODE: "open", VERCEL_ENV: "production" })).toBe(false);
    expect(previewPrivate({ VERCEL_ENV: "production" })).toBe(true);
    expect(previewPrivate({ NODE_ENV: "production", APP_URL: "https://afterimage.example" })).toBe(true);
    expect(previewPrivate({ NODE_ENV: "production", APP_URL: "http://127.0.0.1:3000" })).toBe(false);
    expect(previewPrivate({ NODE_ENV: "development" })).toBe(false);
  });

  it("recognises loopback URLs", () => {
    expect(isLoopbackUrl("http://localhost:3000")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1")).toBe(true);
    expect(isLoopbackUrl("https://afterimage.example")).toBe(false);
    expect(isLoopbackUrl("http://127.0.0.1.evil.example")).toBe(false);
  });
});

describe("verifyPreviewPass", () => {
  const secret = "s".repeat(40);

  it("accepts a pass signed by the server's signPayload format", async () => {
    const pass = { exp: Date.now() + 60_000, src: "invite:abc" };
    expect(await verifyPreviewPass(sign(pass, secret), secret)).toEqual(pass);
  });

  it("rejects tampered, re-signed, expired and malformed passes", async () => {
    const good = sign({ exp: Date.now() + 60_000, src: "user:1" }, secret);
    const [payload, sig] = good.split(".") as [string, string];
    const forgedPayload = Buffer.from(JSON.stringify({ exp: Date.now() + 1e12, src: "user:1" })).toString("base64url");
    expect(await verifyPreviewPass(`${forgedPayload}.${sig}`, secret)).toBeNull();
    expect(await verifyPreviewPass(`${payload}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`, secret)).toBeNull();
    expect(await verifyPreviewPass(sign({ exp: Date.now() + 60_000, src: "user:1" }, "x".repeat(40)), secret)).toBeNull();
    expect(await verifyPreviewPass(sign({ exp: Date.now() - 1, src: "user:1" }, secret), secret)).toBeNull();
    expect(await verifyPreviewPass(sign({ src: "user:1" }, secret), secret)).toBeNull();
    expect(await verifyPreviewPass(undefined, secret)).toBeNull();
    expect(await verifyPreviewPass("nodot", secret)).toBeNull();
    expect(await verifyPreviewPass(`${"a".repeat(700)}.b`, secret)).toBeNull();
    // A value signed for another purpose is not a preview pass.
    const other = Buffer.from(JSON.stringify({ exp: Date.now() + 60_000, src: "user:1" })).toString("base64url");
    expect(await verifyPreviewPass(`${other}.${createHmac("sha256", secret).update(`oauth:${other}`).digest("base64url")}`, secret)).toBeNull();
  });
});

describe("contentSecurityPolicy", () => {
  const nonce = "bm9uY2UtdmFsdWU";
  const directives = (csp: string) => new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name!, values]));

  it("scripts need the nonce; no unsafe-inline for scripts; framing and plugins are off", () => {
    const csp = contentSecurityPolicy(nonce, { https: true, dev: false });
    const d = directives(csp);
    const script = d.get("script-src")!;
    expect(script).toContain(`'nonce-${nonce}'`);
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(script).not.toContain("*");
    expect(d.get("default-src")).toEqual(["'self'"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("base-uri")).toEqual(["'none'"]);
    expect(d.has("upgrade-insecure-requests")).toBe(true);
    expect(d.get("connect-src")).toEqual(["'self'"]);
  });

  it("development adds only unsafe-eval and websockets, never unsafe-inline scripts", () => {
    const d = directives(contentSecurityPolicy(nonce, { https: false, dev: true }));
    expect(d.get("script-src")).toContain("'unsafe-eval'");
    expect(d.get("script-src")).not.toContain("'unsafe-inline'");
    expect(d.get("connect-src")).toContain("ws:");
    expect(d.has("upgrade-insecure-requests")).toBe(false);
  });

  it("a fresh nonce appears in the policy", () => {
    expect(contentSecurityPolicy("abc123", { https: true, dev: false })).toContain("'nonce-abc123'");
    expect(contentSecurityPolicy("abc123", { https: true, dev: false })).not.toContain(nonce);
  });
});
