import "server-only";
import { desc, gte, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { inBackground } from "./background";

/*
  Operational metrics (op_metrics): how many of each operation ran per UTC day, how each ended
  (a result code: "ok", "rate_limited", "provider_unavailable", "internal"…) and how long they took.
  Anonymous by construction: callers pass a fixed operation name and a code, never a user, input,
  track or anything from Spotify. Writes run in the background (after the answer, src/server/background.ts), so measuring
  never slows or breaks the operation measured.
*/

export const SLOW_MS = 5000;
const OPERATION = /^[a-z0-9_.:/-]{1,100}$/i;

export function recordOp(operation: string, outcome: string, ms: number): void {
  if (!OPERATION.test(operation) || !OPERATION.test(outcome)) return;
  const day = new Date().toISOString().slice(0, 10);
  const d = Math.max(0, Math.min(Math.round(ms), 2_000_000_000));
  const slow = d >= SLOW_MS ? 1 : 0;
  inBackground(() =>
    db()
      .insert(schema.opMetrics)
      .values({ day, operation, outcome: outcome.slice(0, 60), count: 1, totalMs: d, maxMs: d, slow })
      .onConflictDoUpdate({
        target: [schema.opMetrics.day, schema.opMetrics.operation, schema.opMetrics.outcome],
        set: {
          count: sql`${schema.opMetrics.count} + 1`,
          totalMs: sql`${schema.opMetrics.totalMs} + ${d}`,
          maxMs: sql`greatest(${schema.opMetrics.maxMs}, ${d})`,
          slow: sql`${schema.opMetrics.slow} + ${slow}`,
        },
      }),
    "op_metrics",
  );
}

/** Times `fn` and records it; the outcome is "ok" or what `outcomeOf` makes of the error. */
export async function measured<T>(operation: string, fn: () => Promise<T>, outcomeOf: (err: unknown) => string = () => "internal"): Promise<T> {
  const t0 = performance.now();
  try {
    const out = await fn();
    recordOp(operation, "ok", performance.now() - t0);
    return out;
  } catch (err) {
    recordOp(operation, outcomeOf(err), performance.now() - t0);
    throw err;
  }
}

export interface OpRow {
  operation: string;
  outcome: string;
  count: number;
  avgMs: number;
  maxMs: number;
  slow: number;
}

/** The last `days` days (today included), summed per operation and outcome, busiest first. */
export async function opSummary(days = 7): Promise<OpRow[]> {
  const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const rows = await db()
    .select({
      operation: schema.opMetrics.operation,
      outcome: schema.opMetrics.outcome,
      count: sql<number>`sum(${schema.opMetrics.count})::int`,
      totalMs: sql<number>`sum(${schema.opMetrics.totalMs})::bigint`,
      maxMs: sql<number>`max(${schema.opMetrics.maxMs})::int`,
      slow: sql<number>`sum(${schema.opMetrics.slow})::int`,
    })
    .from(schema.opMetrics)
    .where(gte(schema.opMetrics.day, since))
    .groupBy(schema.opMetrics.operation, schema.opMetrics.outcome)
    .orderBy(desc(sql`sum(${schema.opMetrics.count})`))
    .limit(300);
  return rows.map((r) => ({ operation: r.operation, outcome: r.outcome, count: Number(r.count), avgMs: Number(r.count) ? Math.round(Number(r.totalMs) / Number(r.count)) : 0, maxMs: Number(r.maxMs), slow: Number(r.slow) }));
}
