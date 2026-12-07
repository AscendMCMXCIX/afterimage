import "server-only";
import { and, count, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { log } from "./log";

/*
  Notices for the owner, shown on the owner dashboard (a count in its navigation, the list on the
  overview). One open row per problem (dedupe_key): a repeat raises its count and moves it to the
  top instead of adding rows, so a failure storm can't flood the table. Once the owner marks it read,
  the next occurrence opens a new notice.

  Content rule: counts, job types and anonymous ids only. Never a listener's name, Spotify id or
  music data (the dashboard is the owner's, but notices are kept for 90 days and may be screenshotted).
*/

export type NotificationKind = (typeof schema.ownerNotifications.$inferInsert)["kind"];
export type NotificationRow = typeof schema.ownerNotifications.$inferSelect;

export interface NoticeInput {
  kind: NotificationKind;
  severity?: "info" | "warning" | "critical";
  title: string;
  body?: string;
  href?: string;
  dedupeKey: string;
}

/** Opens a notice, or raises the count of the open one with the same key. Never throws. */
export async function notifyOwner(n: NoticeInput): Promise<void> {
  try {
    const values = { kind: n.kind, severity: n.severity ?? "warning", title: n.title.slice(0, 160), body: (n.body ?? "").slice(0, 600), href: n.href ?? null, dedupeKey: n.dedupeKey.slice(0, 200) };
    await db()
      .insert(schema.ownerNotifications)
      .values(values)
      .onConflictDoUpdate({
        target: schema.ownerNotifications.dedupeKey,
        targetWhere: sql`${schema.ownerNotifications.readAt} is null`,
        set: { title: values.title, body: values.body, severity: values.severity, href: values.href, occurrences: sql`${schema.ownerNotifications.occurrences} + 1`, lastAt: new Date() },
      });
  } catch (err) {
    // A notice must never break the work that raised it.
    log.warn("owner notification not recorded", { kind: n.kind, error: err instanceof Error ? err.name : "unknown" });
  }
}

export async function unreadNotificationCount(): Promise<number> {
  const [row] = await db().select({ n: count() }).from(schema.ownerNotifications).where(isNull(schema.ownerNotifications.readAt));
  return Number(row?.n ?? 0);
}

/** Open notices first, newest first; then the last few read ones. */
export async function listNotifications(limit = 20): Promise<NotificationRow[]> {
  return db()
    .select()
    .from(schema.ownerNotifications)
    .orderBy(sql`${schema.ownerNotifications.readAt} is not null`, desc(schema.ownerNotifications.lastAt))
    .limit(limit);
}

export async function markNotificationRead(id: string): Promise<boolean> {
  const rows = await db().update(schema.ownerNotifications).set({ readAt: new Date() }).where(and(eq(schema.ownerNotifications.id, id), isNull(schema.ownerNotifications.readAt))).returning({ id: schema.ownerNotifications.id });
  return rows.length > 0;
}

export async function markAllNotificationsRead(): Promise<number> {
  const rows = await db().update(schema.ownerNotifications).set({ readAt: new Date() }).where(isNull(schema.ownerNotifications.readAt)).returning({ id: schema.ownerNotifications.id });
  return rows.length;
}

/* ---- What raises a notice ---- */

/** A job used up its retries (src/server/jobs/queue.ts). */
export async function notifyDeadJob(jobType: string, jobId: string): Promise<void> {
  await notifyOwner({
    kind: "dead_job",
    severity: "critical",
    title: `A ${jobType} job failed permanently`,
    body: `It used up its retries and won't run again on its own. Latest job: ${jobId.slice(0, 8)}. Retry it from Jobs once the cause is fixed.`,
    href: "/admin/jobs",
    dedupeKey: `dead_job:${jobType}`,
  });
}

/** An automation paused itself after repeated failures (src/server/jobs/refresh.ts). */
export async function notifyAutomationPaused(automationId: string): Promise<void> {
  await notifyOwner({
    kind: "automation_failing",
    severity: "warning",
    title: "An automated playlist paused after repeated failures",
    body: `Automation ${automationId.slice(0, 8)} stopped after its retries failed. Its owner sees the reason on the playlist; Jobs shows the error.`,
    href: "/admin/jobs",
    dedupeKey: "automation_failing",
  });
}

export const ERROR_SPIKE_PER_HOUR = 20;

/** Hourly: many recorded errors in the last hour (src/server/jobs/tick.ts housekeeping). */
export async function checkErrorSpike(now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 3_600_000);
  const [row] = await db().select({ n: count() }).from(schema.appErrors).where(gte(schema.appErrors.createdAt, since));
  const n = Number(row?.n ?? 0);
  if (n >= ERROR_SPIKE_PER_HOUR) {
    await notifyOwner({
      kind: "error_spike",
      severity: "critical",
      title: `${n} errors in the last hour`,
      body: `More than ${ERROR_SPIKE_PER_HOUR} errors were recorded in an hour. Errors lists them (messages are redacted).`,
      href: "/admin/errors",
      dedupeKey: "error_spike",
    });
  }
  return n;
}

/** Inactive accounts removed by the retention job (src/server/inactive-accounts.ts). */
export async function notifyAccountsDeleted(deleted: number, scheduled: number): Promise<void> {
  if (deleted === 0 && scheduled === 0) return;
  await notifyOwner({
    kind: "accounts_deleted",
    severity: "info",
    title: deleted > 0 ? `${deleted} inactive ${deleted === 1 ? "account was" : "accounts were"} deleted` : `${scheduled} ${scheduled === 1 ? "account reached" : "accounts reached"} the inactivity limit`,
    body: `${deleted} deleted, ${scheduled} newly scheduled for deletion under the retention policy (Settings shows the switch and the counts).`,
    href: "/admin/settings",
    dedupeKey: "accounts_deleted",
  });
}
