import "server-only";
import { and, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { purgeExpiredMetadata } from "./curation/cache";
import { purgeIdempotencyKeys } from "./idempotency";

/*
  Retention periods, enforced by the scheduler's hourly housekeeping (src/server/jobs/tick.ts).
  These numbers are the ones published on /legal/data; change both together.
*/
export const RETENTION_DAYS = {
  securityEvents: 90,
  appErrors: 30,
  auditLog: 730,
  failedJobs: 90,
  succeededJobs: 30,
  usageEvents: 400,
  apiUsage: 400,
  /** Rotation memory reads the last 365 days. */
  trackHistory: 400,
  /** Anonymous operation counts and timings (owner → Diagnostics). */
  opMetrics: 90,
} as const;

const olderThan = (days: number) => sql`now() - make_interval(days => ${days})`;

/** Deletes records past their retention period. Returns the number of rows removed per table. */
export async function purgeExpiredRecords(): Promise<Record<string, number>> {
  const d = db();
  const r = RETENTION_DAYS;
  const [security, errors, audit, failedJobs, okJobs, usage, api, history, metadata, ops, keys] = await Promise.all([
    d.delete(schema.securityEvents).where(lt(schema.securityEvents.createdAt, olderThan(r.securityEvents))).returning({ id: schema.securityEvents.id }),
    d.delete(schema.appErrors).where(lt(schema.appErrors.createdAt, olderThan(r.appErrors))).returning({ id: schema.appErrors.id }),
    d.delete(schema.auditLog).where(lt(schema.auditLog.createdAt, olderThan(r.auditLog))).returning({ id: schema.auditLog.id }),
    d.delete(schema.jobs).where(and(inArray(schema.jobs.status, ["failed", "dead"]), lt(schema.jobs.updatedAt, olderThan(r.failedJobs)))).returning({ id: schema.jobs.id }),
    d.delete(schema.jobs).where(and(inArray(schema.jobs.status, ["succeeded"]), lt(schema.jobs.finishedAt, olderThan(r.succeededJobs)))).returning({ id: schema.jobs.id }),
    d.delete(schema.usageEvents).where(lt(schema.usageEvents.createdAt, olderThan(r.usageEvents))).returning({ id: schema.usageEvents.id }),
    d.delete(schema.apiUsage).where(lt(schema.apiUsage.day, sql`(current_date - ${r.apiUsage}::int)`)).returning({ day: schema.apiUsage.day }),
    d.delete(schema.trackHistory).where(lt(schema.trackHistory.at, olderThan(r.trackHistory))).returning({ id: schema.trackHistory.id }),
    // Open music metadata past its cache lifetime (docs/CURATION_ENGINE.md).
    purgeExpiredMetadata(),
    d.delete(schema.opMetrics).where(lt(schema.opMetrics.day, sql`(current_date - ${r.opMetrics}::int)`)).returning({ day: schema.opMetrics.day }),
    // One-press write keys (src/server/idempotency.ts): a day.
    purgeIdempotencyKeys(),
  ]);
  return { securityEvents: security.length, appErrors: errors.length, auditLog: audit.length, failedJobs: failedJobs.length, succeededJobs: okJobs.length, usageEvents: usage.length, apiUsage: api.length, trackHistory: history.length, metadataCache: metadata, opMetrics: ops.length, idempotencyKeys: keys };
}
