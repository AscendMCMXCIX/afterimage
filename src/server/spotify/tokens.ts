import "server-only";
import { and, asc, count, eq, gt, isNull, sql } from "drizzle-orm";
import { ProviderError } from "@/providers/types";
import { db, schema } from "../db";
import { currentKeyId, decryptSecret, encryptSecret, needsReencryption, UnknownKeyError } from "../crypto";
import { env, spotifyConfigured } from "../env";
import { recordSecurityEvent } from "../audit";
import { assertNoSpotifyCooldown, parseRetryAfter, rateLimitedError, startCooldown } from "./http";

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

const UNAVAILABLE = "Spotify is unavailable right now. Please try again shortly.";

/*
  One request to the token endpoint. Like the Web API calls (http.ts), none is made during a
  Spotify cooldown, and a 429 starts one, carrying its Retry-After. A lost connection, a timeout or
  a 5xx is "unavailable". The errors are built here from fixed words: never the request (secret,
  code, refresh token), the response or the underlying error.
*/
async function tokenRequest(body: URLSearchParams): Promise<Response> {
  await assertNoSpotifyCooldown();
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { Authorization: `Basic ${basicAuth()}`, "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
      // Spotify never redirects these; following one would resend the request (and its body) elsewhere.
      redirect: "error",
    });
  } catch {
    throw new ProviderError("Spotify could not be reached. Please try again shortly.", "unavailable");
  }
  if (res.status === 429) {
    const retryAfter = parseRetryAfter(res.headers.get("retry-after")) ?? 5;
    startCooldown(retryAfter);
    throw rateLimitedError(retryAfter);
  }
  if (res.status >= 500) throw new ProviderError(UNAVAILABLE, "unavailable");
  return res;
}

/** A successful answer's body; one that can't be read (cut off, not JSON) is "unavailable". */
async function tokenJson<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new ProviderError(UNAVAILABLE, "unavailable");
  }
}

let appToken: { token: string; exp: number } | null = null;
let appTokenPending: Promise<string> | null = null;

export async function getAppToken(): Promise<string> {
  if (!spotifyConfigured()) throw new ProviderError("Spotify is not configured on this server.", "unavailable");
  if (appToken && appToken.exp > Date.now() + 60_000) return appToken.token;
  if (appTokenPending) return appTokenPending;
  appTokenPending = (async () => {
    const res = await tokenRequest(new URLSearchParams({ grant_type: "client_credentials" }));
    if (!res.ok) throw new ProviderError("Spotify catalogue access is unavailable right now.", "unavailable");
    const json = await tokenJson<{ access_token: string; expires_in: number }>(res);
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
  const res = await tokenRequest(new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }));
  if (!res.ok) throw new ProviderError("Spotify sign-in could not be completed.", "auth");
  return tokenJson<TokenSet>(res);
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
    // A fresh authorisation: Spotify's refresh token lasts six months from here (the reconnect reminder).
    authorizedAt: new Date(),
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
  if (!force && conn.expiresAt && conn.expiresAt.getTime() > Date.now() + 60_000) return readSecret(conn, conn.accessTokenEnc);
  const existing = refreshing.get(userId);
  if (existing) return existing;
  const p = refreshUserToken(conn).finally(() => refreshing.delete(userId));
  refreshing.set(userId, p);
  return p;
}

async function refreshUserToken(conn: typeof schema.providerConnections.$inferSelect): Promise<string> {
  if (!conn.refreshTokenEnc) throw new ProviderError("Reconnect Spotify to continue.", "auth");
  const refused = await readSecret(conn, conn.refreshTokenEnc);
  const res = await tokenRequest(new URLSearchParams({ grant_type: "refresh_token", refresh_token: refused }));
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (body.error === "invalid_grant") {
      // Another server instance (the scheduler, another tab's request) may have refreshed first and
      // received a new refresh token, which makes this older one invalid. Use its result rather
      // than revoking a connection that works.
      const [now] = await db().select().from(schema.providerConnections).where(eq(schema.providerConnections.id, conn.id)).limit(1);
      if (now && now.status !== "revoked" && now.accessTokenEnc && now.refreshTokenEnc !== conn.refreshTokenEnc && now.expiresAt && now.expiresAt.getTime() > Date.now() + 30_000) {
        return readSecret(now, now.accessTokenEnc);
      }
      // Revoke only if the stored refresh token is still the one that was refused.
      const revoke = (storedEnc: string) =>
        db()
          .update(schema.providerConnections)
          .set({ status: "revoked", accessTokenEnc: null, refreshTokenEnc: null, lastError: "Spotify access expired or was revoked. Reconnect to continue.", updatedAt: new Date() })
          .where(and(eq(schema.providerConnections.id, conn.id), eq(schema.providerConnections.refreshTokenEnc, storedEnc)))
          .returning({ id: schema.providerConnections.id });
      const revoked = await revoke(conn.refreshTokenEnc);
      if (!revoked.length) {
        // The row changed meanwhile. A token another instance refreshed in the meantime is used if
        // it is still good; the same refused token re-encrypted (a key rotation changes only its
        // ciphertext) is still refused, so it is revoked after all; never an expired access token.
        const [latest] = await db().select().from(schema.providerConnections).where(eq(schema.providerConnections.id, conn.id)).limit(1);
        if (latest && latest.status !== "revoked" && latest.accessTokenEnc && latest.expiresAt && latest.expiresAt.getTime() > Date.now() + 30_000) return readSecret(latest, latest.accessTokenEnc);
        if (latest?.refreshTokenEnc && latest.status !== "revoked" && (await readSecret(latest, latest.refreshTokenEnc).catch(() => null)) === refused) await revoke(latest.refreshTokenEnc);
      }
      await recordSecurityEvent("token_refresh_revoked", { userId: conn.userId });
      throw new ProviderError("Your Spotify access has expired or was revoked. Reconnect Spotify to continue.", "auth");
    }
    throw new ProviderError(UNAVAILABLE, "unavailable");
  }
  const tokens = await tokenJson<TokenSet>(res);
  await db()
    .update(schema.providerConnections)
    .set({
      accessTokenEnc: encryptSecret(tokens.access_token),
      // Spotify may rotate the refresh token; keep the old one when it doesn't (re-encrypted with
      // the current key if it was written with a previous one).
      ...(tokens.refresh_token
        ? { refreshTokenEnc: encryptSecret(tokens.refresh_token) }
        : needsReencryption(conn.refreshTokenEnc)
          ? { refreshTokenEnc: encryptSecret(decryptSecret(conn.refreshTokenEnc)) }
          : {}),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      status: "active",
      lastError: null,
      updatedAt: new Date(),
    })
    .where(eq(schema.providerConnections.id, conn.id));
  return tokens.access_token;
}

/**
 * Decrypts a stored token. A value written with a key that is no longer configured can't be read:
 * callers get an "auth" error (automations pause with "Reconnect Spotify") instead of failing as
 * "unexpected" and retrying.
 */
async function readSecret(conn: typeof schema.providerConnections.$inferSelect, stored: string): Promise<string> {
  try {
    return decryptSecret(stored);
  } catch (err) {
    if (!(err instanceof UnknownKeyError)) throw err;
    // Nothing is deleted or revoked: if the key was only misconfigured, restoring it recovers the
    // connection (reconnecting overwrites the values anyway). Recorded once, not on every attempt.
    const message = "Stored Spotify access could not be read. Reconnect to continue.";
    if (conn.lastError !== message) {
      await db().update(schema.providerConnections).set({ lastError: message, updatedAt: new Date() }).where(eq(schema.providerConnections.id, conn.id));
      await recordSecurityEvent("token_unreadable", { userId: conn.userId });
    }
    throw new ProviderError("Reconnect Spotify to continue.", "auth");
  }
}

/**
 * Key rotation: re-encrypts tokens written with a previous key (TOKEN_ENCRYPTION_KEY_PREVIOUS)
 * using the current one, a batch at a time. Run by the scheduler's hourly housekeeping, so idle
 * accounts are covered too and the previous key can be removed once this reports 0 remaining.
 */
export async function reencryptStaleTokens(limit = 200): Promise<{ reencrypted: number; remaining: number }> {
  const kid = currentKeyId();
  const stale = sql`((${schema.providerConnections.accessTokenEnc} like 'v1.%' and split_part(${schema.providerConnections.accessTokenEnc}, '.', 2) <> ${kid})
    or (${schema.providerConnections.refreshTokenEnc} like 'v1.%' and split_part(${schema.providerConnections.refreshTokenEnc}, '.', 2) <> ${kid}))`;
  let reencrypted = 0;
  let after: string | null = null;
  // Walk in id order with a cursor, so unreadable rows (left for readSecret) never block the rest.
  for (let page = 0; page < 50; page++) {
    const rows: (typeof schema.providerConnections.$inferSelect)[] = await db()
      .select()
      .from(schema.providerConnections)
      .where(after ? and(stale, gt(schema.providerConnections.id, after)) : stale)
      .orderBy(asc(schema.providerConnections.id))
      .limit(limit);
    if (rows.length === 0) break;
    after = rows[rows.length - 1]!.id;
    for (const c of rows) {
      const re = (v: string | null) => (v && needsReencryption(v) ? encryptSecret(decryptSecret(v)) : v);
      try {
        const updated = await db()
          .update(schema.providerConnections)
          // Only if unchanged since it was read (a concurrent token refresh wins).
          .set({ accessTokenEnc: re(c.accessTokenEnc), refreshTokenEnc: re(c.refreshTokenEnc) })
          .where(and(eq(schema.providerConnections.id, c.id), c.accessTokenEnc === null ? isNull(schema.providerConnections.accessTokenEnc) : eq(schema.providerConnections.accessTokenEnc, c.accessTokenEnc)))
          .returning({ id: schema.providerConnections.id });
        reencrypted += updated.length;
      } catch (err) {
        if (!(err instanceof UnknownKeyError)) throw err; // unreadable: left for readSecret to handle on use
      }
    }
    if (rows.length < limit) break;
  }
  const [left] = await db().select({ n: count() }).from(schema.providerConnections).where(stale);
  return { reencrypted, remaining: Number(left?.n ?? 0) };
}
