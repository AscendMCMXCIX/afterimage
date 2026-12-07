import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { env, spotifyConfigured, spotifyRedirectUri } from "@/server/env";
import { hashIp, safeEqual, verifyPayload } from "@/server/crypto";
import { oauthCookieName } from "@/server/auth/cookies";
import { exchangeCode, storeTokens } from "@/server/spotify/tokens";
import { spotifyFetch } from "@/server/spotify/http";
import { image } from "@/server/spotify/map";
import { signInWithProfile } from "@/server/auth/signin";
import { ipFromHeaders, recordAppError } from "@/server/audit";
import { recordThrottledSecurityEvent } from "@/server/rate-limit";
import { safeNext } from "@/lib/safe-next";

interface OAuthState {
  state: string;
  verifier: string;
  next: string;
  /** The person confirmed they are 16 or older when starting this sign-in. */
  age?: boolean;
  exp: number;
}

function to(path: string) {
  return NextResponse.redirect(new URL(path, env().APP_URL));
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const jar = await cookies();
  const flow = verifyPayload<OAuthState>(jar.get(oauthCookieName())?.value, "oauth");
  jar.delete(oauthCookieName());

  if (sp.get("error")) return to(`/signin?error=${sp.get("error") === "access_denied" ? "denied" : "spotify"}`);
  const code = sp.get("code");
  const state = sp.get("state");
  if (!spotifyConfigured() || !code || !state || !flow || flow.exp < Date.now() || !safeEqual(flow.state, state)) {
    await recordThrottledSecurityEvent("oauth_state_invalid", hashIp(ipFromHeaders(request.headers)) ?? "unknown", { hasFlow: !!flow });
    return to("/signin?error=state");
  }

  try {
    const tokens = await exchangeCode(code, flow.verifier, spotifyRedirectUri());
    const me = await spotifyFetch<{ id: string; display_name?: string | null; images?: { url: string; width?: number | null }[] }>("/me", { token: tokens.access_token, operation: "me" });
    const result = await signInWithProfile({ provider: "spotify", providerUserId: me.id, displayName: me.display_name ?? "Spotify listener", avatarUrl: image(me.images, 64), ageConfirmed: flow.age === true });
    if (!result.ok) return to(result.reason === "preview" ? "/preview?error=invite" : result.reason === "closed" ? "/signin?error=closed" : result.reason === "age" ? "/signin?error=age" : "/signin?error=conflict");
    await storeTokens(result.userId, me.id, tokens);
    return to(safeNext(flow.next, "/create"));
  } catch (err) {
    await recordAppError("oauth.callback", err);
    const forbidden = err instanceof Error && "kind" in err && (err as { kind: string }).kind === "forbidden";
    return to(`/signin?error=${forbidden ? "allowlist" : "spotify"}`);
  }
}
