import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { env, spotifyConfigured, spotifyRedirectUri } from "@/server/env";
import { randomToken, signPayload, hashIp } from "@/server/crypto";
import { baseCookie, oauthCookieName } from "@/server/auth/cookies";
import { checkRateLimit, LIMITS } from "@/server/rate-limit";
import { safeNext } from "@/lib/safe-next";
import { SPOTIFY_BASE_SCOPES, SPOTIFY_HISTORY_SCOPES } from "@/lib/spotify-scopes";

/*
  Starts Spotify sign-in: Authorization Code with PKCE (S256) and a random state. The state, the
  PKCE verifier and the destination are kept in a short-lived, signed, httpOnly cookie, so the
  callback can verify that it completes a flow this browser started (login CSRF protection).
*/
export async function GET(request: NextRequest) {
  if (!spotifyConfigured()) return NextResponse.redirect(new URL("/signin?error=unconfigured", env().APP_URL));
  const ip = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown";
  const limit = await checkRateLimit(LIMITS.oauthStart, hashIp(ip) ?? "unknown");
  if (!limit.ok) return NextResponse.redirect(new URL("/signin?error=rate", env().APP_URL));

  const sp = request.nextUrl.searchParams;
  const history = sp.get("history") === "1";
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const next = safeNext(sp.get("next"), "/create");
  const scopes = [...SPOTIFY_BASE_SCOPES, ...(history ? SPOTIFY_HISTORY_SCOPES : [])];

  const authorize = new URL("https://accounts.spotify.com/authorize");
  authorize.search = new URLSearchParams({
    client_id: env().SPOTIFY_CLIENT_ID!,
    response_type: "code",
    redirect_uri: spotifyRedirectUri(),
    state,
    scope: scopes.join(" "),
    code_challenge_method: "S256",
    code_challenge: challenge,
    ...(sp.get("switch") === "1" ? { show_dialog: "true" } : {}),
  }).toString();

  const res = NextResponse.redirect(authorize);
  res.cookies.set(oauthCookieName(), signPayload({ state, verifier, next, exp: Date.now() + 10 * 60_000 }, "oauth"), baseCookie(600));
  return res;
}
