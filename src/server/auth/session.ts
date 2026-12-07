import "server-only";
import { cookies, headers } from "next/headers";
import { and, eq, gt, lt, or } from "drizzle-orm";
import { cache } from "react";
import { db, schema, withDbRetry } from "../db";
import { randomToken, sha256Hex } from "../crypto";
import { baseCookie, sessionCookieName } from "./cookies";
import { isDemoMode, ownerSpotifyIds } from "../env";
import { recordAudit } from "../audit";

/*
  Server-side sessions (docs/SECURITY.md → Sessions).
  - The cookie holds a random 256-bit token; the database holds only its SHA-256.
  - Absolute lifetime 30 days (7 for the owner), idle timeout 7 days, renewed at most hourly.
  - Signing out, disconnecting and deleting the account delete the row, so the cookie stops working at once.
*/
const DAY = 24 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 30 * DAY;
export const OWNER_SESSION_ABSOLUTE_MS = 7 * DAY;
export const SESSION_IDLE_MS = 7 * DAY;
const TOUCH_EVERY_MS = 60 * 60 * 1000;

export type SessionUser = typeof schema.users.$inferSelect;

export async function createSession(userId: string, role: "user" | "owner"): Promise<void> {
  const token = randomToken(32);
  const now = Date.now();
  const absolute = role === "owner" ? OWNER_SESSION_ABSOLUTE_MS : SESSION_ABSOLUTE_MS;
  const ua = (await headers()).get("user-agent")?.slice(0, 160) ?? null;
  await db().insert(schema.sessions).values({
    id: sha256Hex(token),
    userId,
    expiresAt: new Date(now + absolute),
    idleExpiresAt: new Date(now + SESSION_IDLE_MS),
    userAgent: ua,
  });
  (await cookies()).set(sessionCookieName(), token, baseCookie(Math.floor(absolute / 1000)));
}

/** The signed-in user for this request, or null. Cached per request. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(sessionCookieName())?.value;
  if (!token || token.length < 30 || token.length > 100) return null;
  const id = sha256Hex(token);
  const now = new Date();
  // Every signed-in page starts here: a dropped pooled connection is retried once, not shown as an error page.
  const rows = await withDbRetry(() =>
    db()
      .select({ session: schema.sessions, user: schema.users })
      .from(schema.sessions)
      .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
      .where(and(eq(schema.sessions.id, id), gt(schema.sessions.expiresAt, now), gt(schema.sessions.idleExpiresAt, now)))
      .limit(1),
  );
  const row = rows[0];
  if (!row) return null;
  if (now.getTime() - row.session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
    await db()
      .update(schema.sessions)
      .set({ lastSeenAt: now, idleExpiresAt: new Date(Math.min(now.getTime() + SESSION_IDLE_MS, row.session.expiresAt.getTime())) })
      .where(eq(schema.sessions.id, id));
    // Any use clears a pending inactive-account deletion (src/server/inactive-accounts.ts).
    await db().update(schema.users).set({ lastActiveAt: now, deletionScheduledAt: null }).where(eq(schema.users.id, row.user.id));
  }
  return settleOwnerRole(row.user);
});

/**
 * The account with the role its configuration gives it now. Used for every request (above) and by
 * background work that acts for a user (scheduled refreshes), so a removed owner loses the role
 * whether or not they come back.
 */
export async function settleOwnerRole(user: SessionUser): Promise<SessionUser> {
  if (user.role !== "owner" || (await ownerStillConfigured(user))) return user;
  return demoteOwner(user);
}

/**
 * The owner role follows server configuration at every request, not only at sign-in: an account
 * stays owner only while one of its Spotify identities is in OWNER_SPOTIFY_USER_IDS (or, in local
 * demo mode, it is a demo account). Removing an id from the configuration takes effect at once.
 */
export async function ownerStillConfigured(user: SessionUser): Promise<boolean> {
  if (user.isDemo) return isDemoMode();
  const owners = ownerSpotifyIds();
  if (owners.size === 0) return false;
  const ids = await db()
    .select({ providerUserId: schema.identities.providerUserId })
    .from(schema.identities)
    .where(and(eq(schema.identities.userId, user.id), eq(schema.identities.provider, "spotify")));
  return ids.some((i) => owners.has(i.providerUserId));
}

async function demoteOwner(user: SessionUser): Promise<SessionUser> {
  const demoted: SessionUser = { ...user, role: "user" };
  // A deployment with no owners configured at all (a preview sharing the database, a missing
  // setting) treats the account as a member for this request but doesn't rewrite the database.
  if (!user.isDemo && ownerSpotifyIds().size === 0) return demoted;
  const changed = await db()
    .update(schema.users)
    .set({ role: "user" })
    .where(and(eq(schema.users.id, user.id), eq(schema.users.role, "owner")))
    .returning({ id: schema.users.id });
  // Audited once, by whichever request actually made the change.
  if (changed.length) await recordAudit(null, "role.owner_removed", { type: "user", id: user.id }, { reason: "not in OWNER_SPOTIFY_USER_IDS" });
  return demoted;
}

export async function destroyCurrentSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (token) await db().delete(schema.sessions).where(eq(schema.sessions.id, sha256Hex(token)));
  jar.delete(sessionCookieName());
}

export async function destroyAllSessions(userId: string): Promise<void> {
  await db().delete(schema.sessions).where(eq(schema.sessions.userId, userId));
}

export async function purgeExpiredSessions(): Promise<number> {
  const now = new Date();
  const res = await db()
    .delete(schema.sessions)
    .where(or(lt(schema.sessions.expiresAt, now), lt(schema.sessions.idleExpiresAt, now)))
    .returning({ id: schema.sessions.id });
  return res.length;
}
