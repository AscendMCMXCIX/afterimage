import "server-only";
import { isHttps } from "../env";

/*
  Cookie names. On https the session cookie uses the __Host- prefix (Secure, Path=/, no Domain:
  it cannot be set or overwritten by a sibling subdomain). On plain-http loopback development the
  browser would refuse a __Host- cookie, so a plain name is used there.
*/
export function sessionCookieName(): string {
  return isHttps() ? "__Host-ai_session" : "ai_session";
}
export function previewCookieName(): string {
  return isHttps() ? "__Host-ai_preview" : "ai_preview";
}
export function oauthCookieName(): string {
  return isHttps() ? "__Host-ai_oauth" : "ai_oauth";
}
export function guestCookieName(): string {
  return isHttps() ? "__Host-ai_guest" : "ai_guest";
}

export function baseCookie(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: isHttps(),
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}
