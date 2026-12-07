import "server-only";
import { count, desc, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "../db";

/* Jobs, refresh runs, app errors, security events and the audit log, newest first, capped. */

export const JOB_STATUSES = ["queued", "running", "succeeded", "failed", "dead"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

const weekAgo = () => new Date(Date.now() - 7 * 86_400_000);

export async function listJobs(status: JobStatus | null, limit = 50) {
  const j = schema.jobs;
  return db()
    .select({
      id: j.id,
      type: j.type,
      status: j.status,
      attempts: j.attempts,
      maxAttempts: j.maxAttempts,
      runAt: j.runAt,
      updatedAt: j.updatedAt,
      finishedAt: j.finishedAt,
      createdAt: j.createdAt,
      lastError: j.lastError,
      trigger: sql<string | null>`${j.payload}->>'trigger'`,
    })
    .from(j)
    .where(status ? eq(j.status, status) : undefined)
    .orderBy(desc(j.updatedAt))
    .limit(Math.min(100, limit));
}

export async function jobStatusCounts(): Promise<Record<JobStatus, number>> {
  const rows = await db().select({ status: schema.jobs.status, n: count() }).from(schema.jobs).groupBy(schema.jobs.status);
  const out = Object.fromEntries(JOB_STATUSES.map((s) => [s, 0])) as Record<JobStatus, number>;
  for (const r of rows) out[r.status] = Number(r.n);
  return out;
}

export async function listRefreshRuns(limit = 50) {
  const r = schema.refreshRuns;
  return db()
    .select({
      id: r.id,
      userId: r.userId,
      userName: schema.users.displayName,
      trigger: r.trigger,
      status: r.status,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      added: r.added,
      removed: r.removed,
      message: r.message,
      externalChangeDetected: r.externalChangeDetected,
    })
    .from(r)
    .leftJoin(schema.users, eq(schema.users.id, r.userId))
    .orderBy(desc(r.startedAt))
    .limit(Math.min(100, limit));
}

export async function refreshRunCounts7d(): Promise<Record<string, number>> {
  const r = schema.refreshRuns;
  const rows = await db().select({ status: r.status, n: count() }).from(r).where(gte(r.startedAt, weekAgo())).groupBy(r.status);
  return Object.fromEntries(rows.map((x) => [x.status, Number(x.n)]));
}

export async function listAppErrors(limit = 100) {
  const e = schema.appErrors;
  return db().select().from(e).orderBy(desc(e.createdAt)).limit(Math.min(100, limit));
}

export async function appErrorSources7d() {
  const e = schema.appErrors;
  return db()
    .select({ source: e.source, n: count(), last: sql<string>`max(${e.createdAt})` })
    .from(e)
    .where(gte(e.createdAt, weekAgo()))
    .groupBy(e.source)
    .orderBy(desc(count()))
    .limit(20);
}

export async function listSecurityEvents(limit = 100) {
  const s = schema.securityEvents;
  return db()
    .select({ id: s.id, kind: s.kind, userId: s.userId, userName: schema.users.displayName, ipHash: s.ipHash, details: s.details, createdAt: s.createdAt })
    .from(s)
    .leftJoin(schema.users, eq(schema.users.id, s.userId))
    .orderBy(desc(s.createdAt))
    .limit(Math.min(100, limit));
}

export async function securityKinds7d() {
  const s = schema.securityEvents;
  return db().select({ kind: s.kind, n: count() }).from(s).where(gte(s.createdAt, weekAgo())).groupBy(s.kind).orderBy(desc(count())).limit(20);
}

export async function listAudit(limit = 100) {
  const l = schema.auditLog;
  return db()
    .select({ id: l.id, action: l.action, actorName: schema.users.displayName, targetType: l.targetType, targetId: l.targetId, details: l.details, createdAt: l.createdAt })
    .from(l)
    .leftJoin(schema.users, eq(schema.users.id, l.actorUserId))
    .orderBy(desc(l.createdAt))
    .limit(Math.min(100, limit));
}
