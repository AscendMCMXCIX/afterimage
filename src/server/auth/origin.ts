import "server-only";
import { env } from "../env";
import { hashIp } from "../crypto";
import { ipFromHeaders } from "../audit";
import { recordThrottledSecurityEvent } from "../rate-limit";

/**
 * CSRF defence for state-changing route handlers: the Origin (or, failing that, Referer) must be
 * this app. Cookies are SameSite=Lax as a second layer. Server actions get Next's own Origin check.
 */
export async function assertSameOrigin(request: Request): Promise<boolean> {
  const expected = new URL(env().APP_URL).origin;
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  let ok = false;
  if (origin) ok = origin === expected || origin === own;
  else if (referer) {
    try {
      const r = new URL(referer).origin;
      ok = r === expected || r === own;
    } catch {
      ok = false;
    }
  }
  if (!ok) await recordThrottledSecurityEvent("csrf_rejected", hashIp(ipFromHeaders(request.headers)) ?? "unknown", { path: new URL(request.url).pathname });
  return ok;
}
