import "server-only";
import { and, eq, isNotNull, lt, lte, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { claim, complete, enqueue, fail, type JobRow } from "./queue";
import { recordAutomationFailure, runRefresh, type RefreshPayload } from "./refresh";
import { nextRun } from "@/lib/schedule";
import { purgeExpiredSessions } from "../auth/session";
import { purgeRateLimits } from "../rate-limit";
import { errorMessage, log } from "../log";
import { recordAppError } from "../audit";
import { randomToken } from "../crypto";
import { getFeatureFlags, recordTick } from "../settings";
import { purgeExpiredRecords } from "../retention";
import { reencryptStaleTokens } from "../spotify/tokens";
import { processInactiveAccounts } from "../inactive-accounts";
import { checkErrorSpike } from "../notifications";

/*
  The scheduler tick, called every few minutes by an external scheduler (docs/DEPLOYMENT.md →
  Scheduling) through /api/cron/tick, or by `pnpm jobs:worker` locally. Each tick:
   1. marks refreshes stuck "running" for over 20 minutes as failed (crashed workers);
   2. enqueues due automations, idempotently per scheduled slot, and advances their next run;
   3. works through queued jobs within a time budget;
   4. does light housekeeping.
  Scheduled refreshes therefore never depend on anyone having the website open.
*/

export interface TickResult {
  scheduled: number;
  processed: number;
  succeeded: number;
  failed: number;
  retried: number;
}

export async function scheduleDue(now = new Date(), limit = 100): Promise<number> {
  // Owner's global switch: due refreshes wait (their slots stay due) until it is turned back on.
  if (!(await getFeatureFlags()).automation) return 0;
  return db().transaction(async (tx) => {
    const due = await tx
      .select()
      .from(schema.automations)
      .where(and(eq(schema.automations.enabled, true), eq(schema.automations.paused, false), isNotNull(schema.automations.nextRunAt), lte(schema.automations.nextRunAt, now)))
      .limit(limit)
      .for("update", { skipLocked: true });
    for (const a of due) {
      const slot = a.nextRunAt!;
      const payload: RefreshPayload = { playlistId: a.playlistId, userId: a.userId, trigger: "schedule", scheduledFor: slot.toISOString() };
      // Queued in the same transaction: the job and the advanced schedule commit together.
      await enqueue("refresh", payload as unknown as Record<string, unknown>, { idempotencyKey: `refresh:${a.id}:${slot.toISOString()}`, maxAttempts: 5 }, tx);
      // A missed slot (scheduler downtime) runs once, then the schedule continues from now.
      const next = nextRun({ frequency: a.frequency, daysOfWeek: a.daysOfWeek, timeOfDay: a.timeOfDay, timezone: a.timezone }, slot > now ? slot : now);
      await tx.update(schema.automations).set({ nextRunAt: next, updatedAt: new Date() }).where(eq(schema.automations.id, a.id));
    }
    return due.length;
  });
}

export async function enqueueManualRefresh(playlistId: string, userId: string): Promise<{ id: string; created: boolean }> {
  // One manual refresh per playlist per minute (double-clicks and repeated taps collapse into one).
  const minute = new Date().toISOString().slice(0, 16);
  return enqueue("refresh", { playlistId, userId, trigger: "manual" }, { idempotencyKey: `manual:${playlistId}:${minute}`, maxAttempts: 3 });
}

async function processJob(job: JobRow, workerId: string): Promise<"succeeded" | "failed" | "retry"> {
  if (job.type !== "refresh") {
    await fail(job, workerId, `Unknown job type ${job.type}`, { retryable: false });
    return "failed";
  }
  const payload = job.payload as unknown as RefreshPayload;
  const outcome = await runRefresh(payload);
  if (outcome.status === "succeeded" || outcome.status === "skipped") {
    await complete(job, workerId);
    return "succeeded";
  }
  if (outcome.status === "retry") {
    if (outcome.pushVersion) await db().update(schema.jobs).set({ payload: { ...payload, pushVersion: outcome.pushVersion } }).where(eq(schema.jobs.id, job.id));
    // The saved version can no longer be written as it is: the next try refreshes afresh.
    else if (outcome.dropPush && payload.pushVersion) {
      const { pushVersion: _dropped, ...rest } = payload;
      await db().update(schema.jobs).set({ payload: rest }).where(eq(schema.jobs.id, job.id));
    }
    const res = await fail(job, workerId, outcome.message, { retryable: true, retryAfterSeconds: outcome.retryAfterSeconds });
    if (payload.trigger === "schedule") await recordAutomationFailure(payload.playlistId, outcome.message, res === "dead");
    return res === "retry" ? "retry" : "failed";
  }
  await fail(job, workerId, outcome.message, { retryable: false });
  return "failed";
}

/** How long past the budget a claimed job's lease lasts: room for the last job to finish. */
const JOB_LEASE_MARGIN_S = 120;

export async function processJobs(budgetMs: number, workerId = `w_${randomToken(6)}`, opts: { onlyJobId?: string } = {}): Promise<Omit<TickResult, "scheduled">> {
  const started = Date.now();
  const result = { processed: 0, succeeded: 0, failed: 0, retried: 0 };
  // One job at a time, and a new one only while the budget lasts: a claimed batch could otherwise
  // start a refresh near the function's time limit and be cut off half-way.
  while (Date.now() - started < budgetMs) {
    const jobs = await claim(workerId, 1, Math.ceil(budgetMs / 1000) + JOB_LEASE_MARGIN_S, opts.onlyJobId);
    if (jobs.length === 0) break;
    for (const job of jobs) {
      try {
        const r = await processJob(job, workerId);
        result.processed++;
        if (r === "succeeded") result.succeeded++;
        else if (r === "retry") result.retried++;
        else result.failed++;
      } catch (err) {
        await recordAppError("jobs.process", err, { jobId: job.id, type: job.type });
        await fail(job, workerId, errorMessage(err), { retryable: true }).catch(() => {});
        result.failed++;
      }
    }
  }
  return result;
}

export async function tick(opts: { budgetMs?: number } = {}): Promise<TickResult> {
  await db()
    .update(schema.refreshRuns)
    .set({ status: "failed", message: "The refresh was interrupted and will be retried.", finishedAt: new Date() })
    .where(and(eq(schema.refreshRuns.status, "running"), lt(schema.refreshRuns.startedAt, sql`now() - interval '20 minutes'`)));
  const scheduled = await scheduleDue();
  const processed = await processJobs(opts.budgetMs ?? 150_000);
  // Housekeeping roughly once an hour (cheap; safe to run concurrently).
  if (new Date().getUTCMinutes() < 6) {
    const [, , , rekey, inactive] = await Promise.allSettled([purgeExpiredSessions(), purgeRateLimits(), purgeExpiredRecords(), reencryptStaleTokens(), processInactiveAccounts(), checkErrorSpike()]);
    if (rekey.status === "fulfilled" && (rekey.value.reencrypted > 0 || rekey.value.remaining > 0)) log.info("token re-encryption", rekey.value);
    if (inactive.status === "fulfilled" && (inactive.value.scheduled > 0 || inactive.value.deleted > 0)) log.info("inactive accounts", { ...inactive.value });
    if (inactive.status === "rejected") await recordAppError("retention.inactive", inactive.reason);
  }
  await recordTick().catch(() => undefined);
  log.info("tick", { scheduled, ...processed });
  return { scheduled, ...processed };
}
