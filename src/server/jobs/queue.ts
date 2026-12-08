import "server-only";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db, schema, rawSql, type Tx } from "../db";
import { notifyDeadJob } from "../notifications";

/*
  A durable job queue in Postgres (docs/AUTOMATION.md).
  - enqueue() is idempotent by key: a scheduled refresh for a given playlist and slot is queued once.
  - claim() leases jobs with FOR UPDATE SKIP LOCKED, so concurrent workers never take the same job.
  - A lease that expires (worker crashed mid-job) makes the job claimable again.
  - Failures back off exponentially (1, 4, 16 … minutes) and become "dead" after maxAttempts.
*/

export type JobRow = typeof schema.jobs.$inferSelect;

/** Queues a job. Pass `tx` to queue it inside a caller's transaction, so it commits (or not) with it. */
export async function enqueue(type: string, payload: Record<string, unknown>, opts: { idempotencyKey?: string; runAt?: Date; maxAttempts?: number } = {}, tx: Tx = db()): Promise<{ id: string; created: boolean }> {
  const rows = await tx
    .insert(schema.jobs)
    .values({ type, payload, idempotencyKey: opts.idempotencyKey ?? null, runAt: opts.runAt ?? new Date(), maxAttempts: opts.maxAttempts ?? 5 })
    .onConflictDoNothing({ target: schema.jobs.idempotencyKey })
    .returning({ id: schema.jobs.id });
  if (rows[0]) return { id: rows[0].id, created: true };
  const existing = await tx.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.idempotencyKey, opts.idempotencyKey!)).limit(1);
  return { id: existing[0]!.id, created: false };
}

export async function claim(workerId: string, limit: number, leaseSeconds = 120, onlyJobId?: string): Promise<JobRow[]> {
  const sqlc = rawSql();
  const only = onlyJobId ?? null;
  const rows = await sqlc<Record<string, unknown>[]>`
    update jobs set status = 'running', locked_by = ${workerId}, locked_until = now() + make_interval(secs => ${leaseSeconds}),
      attempts = attempts + 1, updated_at = now()
    where id in (
      select id from jobs
      where ((status = 'queued' and run_at <= now())
          or (status = 'running' and locked_until < now()))
        and (${only}::uuid is null or id = ${only}::uuid)
      order by run_at
      for update skip locked
      limit ${limit}
    )
    returning id`;
  if (rows.length === 0) return [];
  return db().select().from(schema.jobs).where(inArray(schema.jobs.id, rows.map((r) => r.id as string)));
}

/**
 * Puts a job back for later without counting this try (the claim counted it): for a run that
 * couldn't start because something else held the playlist, which says nothing about the job.
 */
export async function defer(job: JobRow, workerId: string, seconds: number, message: string): Promise<void> {
  await db()
    .update(schema.jobs)
    .set({ status: "queued", lockedBy: null, lockedUntil: null, attempts: sql`greatest(0, ${schema.jobs.attempts} - 1)`, lastError: message.slice(0, 500), runAt: new Date(Date.now() + seconds * 1000), updatedAt: new Date() })
    .where(and(eq(schema.jobs.id, job.id), eq(schema.jobs.lockedBy, workerId)));
}

export async function complete(job: JobRow, workerId: string): Promise<void> {
  await db()
    .update(schema.jobs)
    .set({ status: "succeeded", lockedBy: null, lockedUntil: null, finishedAt: new Date(), updatedAt: new Date(), lastError: null })
    .where(and(eq(schema.jobs.id, job.id), eq(schema.jobs.lockedBy, workerId)));
}

export function backoffMs(attempts: number, retryAfterSeconds?: number): number {
  const base = Math.min(60, 4 ** Math.max(0, attempts - 1)) * 60_000;
  return Math.max(base, (retryAfterSeconds ?? 0) * 1000);
}

export async function fail(job: JobRow, workerId: string, message: string, opts: { retryable: boolean; retryAfterSeconds?: number }): Promise<"retry" | "dead" | "failed"> {
  const exhausted = job.attempts >= job.maxAttempts;
  const status = !opts.retryable ? "failed" : exhausted ? "dead" : "queued";
  const updated = await db()
    .update(schema.jobs)
    .set({
      status,
      lockedBy: null,
      lockedUntil: null,
      lastError: message.slice(0, 500),
      runAt: status === "queued" ? new Date(Date.now() + backoffMs(job.attempts, opts.retryAfterSeconds)) : job.runAt,
      finishedAt: status === "queued" ? null : new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(schema.jobs.id, job.id), eq(schema.jobs.lockedBy, workerId)))
    .returning({ id: schema.jobs.id });
  // Only the worker that held the job reports it (a lost lease means another worker owns it now).
  if (status === "dead" && updated.length > 0) await notifyDeadJob(job.type, job.id);
  return status === "queued" ? "retry" : status;
}

/** Re-queues a failed or dead job (owner action). */
export async function retryJob(id: string): Promise<boolean> {
  const rows = await db()
    .update(schema.jobs)
    .set({ status: "queued", runAt: new Date(), attempts: 0, lastError: null, finishedAt: null, updatedAt: new Date() })
    .where(and(eq(schema.jobs.id, id), inArray(schema.jobs.status, ["failed", "dead"])))
    .returning({ id: schema.jobs.id });
  return rows.length === 1;
}

export async function purgeOldJobs(days = 30): Promise<void> {
  await db().delete(schema.jobs).where(and(inArray(schema.jobs.status, ["succeeded"]), lt(schema.jobs.finishedAt, sql`now() - make_interval(days => ${days})`)));
}
