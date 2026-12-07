import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, isOpenPath, previewPrivate, verifyPreviewPass } from "@/lib/preview-policy";

/*
  Runs before every page and API route (docs/SECURITY.md → Edge controls):
  1. Private preview: while the preview is private, every path except the gate, OAuth, health,
     cron and legal pages needs a valid signed preview pass (HMAC; verified here without a DB).
     Pages additionally verify the session against the database themselves.
  2. A per-request nonce for the Content Security Policy (scripts only run with it).
  3. noindex while private.
*/
const DEV_SECRET = "development-only-session-secret-not-for-production-use";

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const env = process.env as Record<string, string | undefined>;
  const isPrivate = previewPrivate(env);
  const https = (env.APP_URL ?? "").startsWith("https:");
  const dev = env.NODE_ENV === "development";

  if (isPrivate && !isOpenPath(pathname)) {
    // The development secret is public (it's in this file): only a local machine may use it, as in
    // src/server/env.ts devFallbackAllowed(). A deployment without SESSION_SECRET is closed instead.
    const configured = env.SESSION_SECRET && env.SESSION_SECRET.length >= 32 ? env.SESSION_SECRET : null;
    if (!configured && !localOnly(env)) return new NextResponse("Service unavailable: configuration incomplete.", { status: 503, headers: { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" } });
    const secret = configured ?? DEV_SECRET;
    const cookieName = https ? "__Host-ai_preview" : "ai_preview";
    const pass = await verifyPreviewPass(request.cookies.get(cookieName)?.value, secret);
    if (!pass) {
      if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Private preview: access required." }, { status: 401, headers: { "X-Robots-Tag": "noindex, nofollow" } });
      const gate = new URL("/preview", request.url);
      if (pathname !== "/") gate.searchParams.set("next", `${pathname}${search}`.slice(0, 300));
      return NextResponse.redirect(gate);
    }
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce, { https, dev });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  if (isPrivate) response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return response;
}

function localOnly(env: Record<string, string | undefined>): boolean {
  if (env.VERCEL_ENV) return false;
  try {
    const host = new URL(env.APP_URL ?? "http://127.0.0.1:3000").hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export const config = {
  matcher: [{ source: "/((?!_next/static|_next/image|favicon\\.ico$|icon\\.png$).*)" }],
};
