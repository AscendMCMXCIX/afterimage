import "server-only";
import { cookies } from "next/headers";
import { randomToken, sha256Hex } from "./crypto";
import { baseCookie, guestCookieName } from "./auth/cookies";

/**
 * An anonymous, random guest id (httpOnly cookie) used only to count guest allowances. No
 * personal data; the database stores only its hash, alongside usage counts.
 */
export async function guestKey(): Promise<string> {
  const jar = await cookies();
  let id = jar.get(guestCookieName())?.value;
  if (!id || id.length < 20 || id.length > 60) {
    id = randomToken(18);
    jar.set(guestCookieName(), id, baseCookie(30 * 86_400));
  }
  return sha256Hex(`guest:${id}`).slice(0, 32);
}
