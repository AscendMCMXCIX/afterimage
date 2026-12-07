/*
  Private-preview policy shared by the proxy (which cannot import server-only modules) and the
  server. Pure functions over an environment record, so they are unit-tested directly.
*/
export type EnvLike = Record<string, string | undefined>;

export function isLoopbackUrl(url: string | undefined): boolean {
  try {
    const host = new URL(url ?? "http://127.0.0.1:3000").hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  } catch {
    return true;
  }
}

export function previewPrivate(e: EnvLike): boolean {
  if (e.PREVIEW_MODE === "private") return true;
  if (e.PREVIEW_MODE === "open") return false;
  return e.VERCEL_ENV === "production" || (e.NODE_ENV === "production" && !isLoopbackUrl(e.APP_URL));
}

/** Paths reachable without the preview pass. Everything else needs it while the preview is private. */
// "/signin" is open so the owner and existing members can sign in without an invite code; whether a
// Spotify account may join is decided at sign-in (src/server/auth/signin.ts: owner, member or invite).
const OPEN_PREFIXES = ["/preview", "/signin", "/api/preview", "/api/auth/", "/api/health", "/api/cron/", "/legal", "/_next/", "/brand/"];
const OPEN_EXACT = new Set(["/robots.txt", "/favicon.ico", "/icon.png", "/manifest.webmanifest", "/apple-icon.png"]);

export function isOpenPath(pathname: string): boolean {
  if (OPEN_EXACT.has(pathname)) return true;
  return OPEN_PREFIXES.some((p) => (p.endsWith("/") ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`)));
}

export interface PreviewPass {
  /** Expiry, ms since epoch. */
  exp: number;
  /** Invite id or "user:<id>" — where the pass came from. */
  src: string;
}

export const PREVIEW_PASS_DAYS = 30;

const encoder = new TextEncoder();

function base64url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64url(s: string): string {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
}

/** Verifies a pass signed by src/server/crypto.ts signPayload(…, "preview"), with Web Crypto. */
export async function verifyPreviewPass(value: string | undefined, secret: string, now = Date.now()): Promise<PreviewPass | null> {
  if (!value || value.length > 600) return null;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(`preview:${payload}`)));
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const pass = JSON.parse(decodeBase64url(payload)) as PreviewPass;
    if (typeof pass.exp !== "number" || pass.exp < now) return null;
    return pass;
  } catch {
    return null;
  }
}

export const IMAGE_ORIGINS = ["https://i.scdn.co", "https://mosaic.scdn.co", "https://image-cdn-ak.spotifycdn.com", "https://image-cdn-fa.spotifycdn.com", "https://wrapped-images.spotifycdn.com"];

export function contentSecurityPolicy(nonce: string, opts: { https: boolean; dev: boolean }): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${IMAGE_ORIGINS.join(" ")}`,
    "font-src 'self'",
    `connect-src 'self'${opts.dev ? " ws:" : ""}`,
    "media-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self' https://accounts.spotify.com",
    "object-src 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
    ...(opts.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
