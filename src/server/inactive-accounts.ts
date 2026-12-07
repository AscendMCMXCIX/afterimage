import "server-only";
import { and, count, eq, gt, inArray, isNotNull, isNull, lt, ne, notExists, notInArray, or, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { recordAudit } from "./audit";
import { ownerSpotifyIds } from "./env";
import { getFeatureFlags } from "./settings";
import { notifyAccountsDeleted } from "./notifications";

/*
  Inactive-account deletion: the retention policy published on /legal/data and in the Privacy Policy.

  1. An account unused for INACTIVE_DAYS (no sign-in and no visit: users.last_active_at) is scheduled
     for deletion (deletion_scheduled_at). Any use clears the schedule (src/server/auth/session.ts,
     signin.ts), and the account page shows the policy.
  2. After NOTICE_DAYS more without use, it is deleted with everything it holds (the same cascade as
     "Delete account"). Playlists already on Spotify stay in the person's Spotify library.

  Safeguards, checked again at deletion time:
  - never an owner (by role or by a Spotify id in OWNER_SPOTIFY_USER_IDS);
  - never an account with active Pro (complimentary or billing);
  - never an account whose automation refreshed successfully in the last 30 days (it is in use);
  - at most MAX_DELETIONS_PER_RUN per run, so a wrong clock or a bad migration can't empty the table;
  - the owner's switch (Settings → Delete inactive accounts) stops both steps;
  - every deletion is audited by account id (no name), and the owner gets a notice with the counts.
*/

export const INACTIVE_DAYS = 365;
export const NOTICE_DAYS = 30;
export const MAX_DELETIONS_PER_RUN = 25;
const RECENT_AUTOMATION_DAYS = 30;

const daysAgo = (days: number, now: Date) => new Date(now.getTime() - days * 86_400_000);

/** Conditions an account must meet to be scheduled or deleted (the safeguards above). */
function eligible(now: Date) {
  const u = schema.users;
  const owners = [...ownerSpotifyIds()];
  return and(
    ne(u.role, "owner"),
    notExists(
      db()
        .select({ one: sql`1` })
        .from(schema.entitlementGrants)
        .where(and(eq(schema.entitlementGrants.userId, u.id), isNull(schema.entitlementGrants.revokedAt), or(isNull(schema.entitlementGrants.endsAt), gt(schema.entitlementGrants.endsAt, now)))),
    ),
    notExists(
      db()
        .select({ one: sql`1` })
        .from(schema.refreshRuns)
        .where(and(eq(schema.refreshRuns.userId, u.id), eq(schema.refreshRuns.status, "succeeded"), gt(schema.refreshRuns.finishedAt, daysAgo(RECENT_AUTOMATION_DAYS, now)))),
    ),
    owners.length === 0
      ? undefined
      : notExists(
          db()
            .select({ one: sql`1` })
            .from(schema.identities)
            .where(and(eq(schema.identities.userId, u.id), eq(schema.identities.provider, "spotify"), inArray(schema.identities.providerUserId, owners))),
        ),
  );
}

export interface InactiveRunResult {
  enabled: boolean;
  scheduled: number;
  deleted: number;
  /** Due for deletion but left for the next run (the per-run cap). */
  remaining: number;
}

/** One pass of the policy: schedule newly inactive accounts, delete those past the notice period. */
export async function processInactiveAccounts(now = new Date()): Promise<InactiveRunResult> {
  if (!(await getFeatureFlags()).inactiveDeletion) return { enabled: false, scheduled: 0, deleted: 0, remaining: 0 };
  const u = schema.users;

  const scheduled = await db()
    .update(u)
    .set({ deletionScheduledAt: now })
    .where(and(isNull(u.deletionScheduledAt), lt(u.lastActiveAt, daysAgo(INACTIVE_DAYS, now)), eligible(now)))
    .returning({ id: u.id });

  // Due: scheduled long enough ago, and not used since it was scheduled.
  const isDue = and(isNotNull(u.deletionScheduledAt), lt(u.deletionScheduledAt, daysAgo(NOTICE_DAYS, now)), sql`${u.lastActiveAt} < ${u.deletionScheduledAt}`, eligible(now));
  const [dueCount] = await db().select({ n: count() }).from(u).where(isDue);
  const batch = await db().select({ id: u.id, lastActiveAt: u.lastActiveAt }).from(u).where(isDue).orderBy(u.deletionScheduledAt, u.id).limit(MAX_DELETIONS_PER_RUN);

  let deleted = 0;
  for (const row of batch) {
    // Every condition once more in the delete itself, so a sign-in, a Pro grant or a refresh a
    // moment ago wins.
    const gone = await db()
      .delete(u)
      .where(and(eq(u.id, row.id), isNotNull(u.deletionScheduledAt), sql`${u.lastActiveAt} < ${u.deletionScheduledAt}`, eligible(now)))
      .returning({ id: u.id });
    if (gone.length === 0) continue;
    deleted++;
    await recordAudit(null, "account.deleted_inactive", { type: "user", id: row.id }, { inactiveDays: Math.floor((now.getTime() - row.lastActiveAt.getTime()) / 86_400_000) });
  }

  await notifyAccountsDeleted(deleted, scheduled.length);
  return { enabled: true, scheduled: scheduled.length, deleted, remaining: Math.max(0, Number(dueCount?.n ?? 0) - batch.length) };
}

/** Counts for the owner's settings page. */
export async function inactiveAccountCounts(now = new Date()): Promise<{ scheduled: number; dueWithinWeek: number }> {
  const u = schema.users;
  const rows = await db()
    .select({ scheduledAt: u.deletionScheduledAt })
    .from(u)
    .where(and(isNotNull(u.deletionScheduledAt), notInArray(u.role, ["owner"])));
  const weekCutoff = daysAgo(NOTICE_DAYS - 7, now);
  return { scheduled: rows.length, dueWithinWeek: rows.filter((r) => r.scheduledAt && r.scheduledAt < weekCutoff).length };
}

/** The date an account will be deleted if it stays unused (for the account page). */
export function deletionDateFor(user: { lastActiveAt: Date; deletionScheduledAt: Date | null }): Date {
  if (user.deletionScheduledAt) return new Date(user.deletionScheduledAt.getTime() + NOTICE_DAYS * 86_400_000);
  return new Date(user.lastActiveAt.getTime() + (INACTIVE_DAYS + NOTICE_DAYS) * 86_400_000);
}
