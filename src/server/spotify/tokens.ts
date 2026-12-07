import "server-only";
import { and, eq } from "drizzle-orm";
import { ProviderError } from "@/providers/types";
import { db, schema } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { env, spotifyConfigured } from "../env";
import { recordSecurityEvent } from "../audit";

/*
  Spotify credentials.
  - App token (client credentials) for catalogue reads, cached per instance until shortly before expiry.
  - User tokens: stored encrypted; refreshed when within 60 seconds of expiry. Spotify refresh tokens
    expire 6 months after issue (since mid-2026) and an expired or revoked one returns invalid_grant:
    the connection is marked "revoked" and the user is asked to reconnect (automations pause).
*/
const TOKEN_URL = "https://accounts.spotify.com/api/token";

function basicAuth(): string {
  const e = env();
  return Buffer.from(`${e.SPOTIFY_CLIENT_ID}:${e.SPOTIFY_CLIENT_SECRET}`).toString("base64");
}

let appToken: { token: string; exp: number } | null = null;
let appTokenPending: Promise<string> | null = null;

export async function getAppToken(): Promise<string> {
  if (!spotifyConfigured()) throw new ProviderError("Spotify is not configured on this server.", "unavailable");
  if (appToken && appToken.exp > Date.now() + 60_000) return appToken.token;
  if (appTokenPending) return appTokenPending;
  appTokenPending = (async () => {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { Authorization: `Basic ${basicAuth()}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials" }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!res.ok) throw new ProviderError("Spotify catalogue access is unavailable right now.", res.status === 429 ? "rate_limited" : "unavailable");
    const json = (await res.json()) as { access_token: string; expires_in: number };
    appToken = { token: json.access_token, exp: Date.now() + json.expires_in * 1000 };
    return json.access_token;
  })().finally(() => {
    appTokenPending = null;
  });
  return appTokenPending;
}

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

export async function exchangeCode(code: string, verifier: string, redirectUri: string): Promise<TokenSet> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { Authorization: `Basic ${basicAuth()}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!res.ok) throw new ProviderError("Spotify sign-in could not be completed.", "auth");
  return (await res.json()) as TokenSet;
}

export async function storeTokens(userId: string, providerUserId: string, tokens: TokenSet): Promise<void> {
  const values = {
    userId,
    provider: "spotify" as const,
    providerUserId,
    accessTokenEnc: encryptSecret(tokens.access_token),
    refreshTokenEnc: tokens.refresh_token ? encryptSecret(tokens.refresh_token) : null,
    expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    scopes: tokens.scope ?? "",
    status: "active" as const,
    lastError: null,
    updatedAt: new Date(),
  };
  await db()
    .insert(schema.providerConnections)
    .values(values)
    .onConflictDoUpdate({
      target: [schema.providerConnections.userId, schema.providerConnections.provider],
      set: { ...values, refreshTokenEnc: values.refreshTokenEnc ?? undefined },
    });
}

const refreshing = new Map<string, Promise<string>>();

/** A valid user access token, refreshing it when needed. Concurrent callers share one refresh. */
export async function getUserToken(userId: string, force = false): Promise<string> {
  const rows = await db()
    .select()
    .from(schema.providerConnections)
    .where(and(eq(schema.providerConnections.userId, userId), eq(schema.providerConnections.provider, "spotify")))
    .limit(1);
  const conn = rows[0];
  if (!conn || conn.status === "revoked" || !conn.accessTokenEnc) throw new ProviderError("Connect Spotify to continue.", "auth");
  if (!force && conn.expiresAt && conn.expiresAt.getTime() > Date.now() + 60_000) return decryptSecret(conn.accessTokenEnc);
  const existing = refreshing.get(userId);
  if (existing) return existing;
  const p = refreshUserToken(conn).finally(() => refreshing.delete(userId));
  refreshing.set(userId, p);
  return p;
}

async function refreshUserToken(conn: typeof schema.providerConnections.$inferSelect): Promise<string> {
  if (!conn.refreshTokenEnc) throw new ProviderError("Reconnect Spotify to continue.", "auth");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { Authorization: `Basic ${basicAuth()}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: decryptSecret(conn.refreshTokenEnc) }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (body.error === "invalid_grant") {
      await db()
        .update(schema.providerConnections)
        .set({ status: "revoked", accessTokenEnc: null, refreshTokenEnc: null, lastError: "Spotify access expired or was revoked. Reconnect to continue.", updatedAt: new Date() })
        .where(eq(schema.providerConnections.id, conn.id));
      await recordSecurityEvent("token_refresh_revoked", { userId: conn.userId });
      throw new ProviderError("Your Spotify access has expired or was revoked. Reconnect Spotify to continue.", "auth");
    }
    throw new ProviderError("Spotify is unavailable right now. Please try again shortly.", res.status === 429 ? "rate_limited" : "unavailable");
  }
  const tokens = (await res.json()) as TokenSet;
  await db()
    .update(schema.providerConnections)
    .set({
      accessTokenEnc: encryptSecret(tokens.access_token),
      // Spotify may rotate the refresh token; keep the old one when it doesn't.
      ...(tokens.refresh_token ? { refreshTokenEnc: encryptSecret(tokens.refresh_token) } : {}),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      status: "active",
      lastError: null,
      updatedAt: new Date(),
    })
    .where(eq(schema.providerConnections.id, conn.id));
  return tokens.access_token;
}
