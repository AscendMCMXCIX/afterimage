import "server-only";
import { and, desc, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { opSummary, type OpRow } from "../metrics";

/*
  Service health for the owner's diagnostics page, from anonymous records only: operation counts,
  outcomes and durations (op_metrics), Spotify call counters (api_usage), job states, and a timed
  database round trip. Nothing here names a person, a playlist or anything from Spotify.
*/

export interface OperationHealth {
  operation: string;
  total: number;
  failures: number;
  /** Failures by result code, busiest first. */
  codes: { code: string; count: number }[];
  avgMs: number;
  maxMs: number;
  slow: number;
}

/** Server operations, grouped: how many ran, how many failed and why, how long they took. */
export function groupOperations(rows: OpRow[]): { server: OperationHealth[]; browser: OperationHealth[] } {
  const byOp = new Map<string, OperationHealth & { totalMs: number }>();
  for (const r of rows) {
    const h = byOp.get(r.operation) ?? { operation: r.operation, total: 0, failures: 0, codes: [], avgMs: 0, maxMs: 0, slow: 0, totalMs: 0 };
    h.total += r.count;
    h.totalMs += r.avgMs * r.count;
    h.maxMs = Math.max(h.maxMs, r.maxMs);
    h.slow += r.slow;
    if (r.outcome !== "ok") {
      h.failures += r.count;
      h.codes.push({ code: r.outcome, count: r.count });
    }
    byOp.set(r.operation, h);
  }
  const all = [...byOp.values()].map(({ totalMs, ...h }) => ({ ...h, avgMs: h.total ? Math.round(totalMs / h.total) : 0, codes: h.codes.sort((a, b) => b.count - a.count) }));
  const order = (a: OperationHealth, b: OperationHealth) => b.failures - a.failures || b.total - a.total;
  return { server: all.filter((h) => !h.operation.startsWith("client.")).sort(order), browser: all.filter((h) => h.operation.startsWith("client.")).sort(order) };
}

export async function databasePing(): Promise<{ ok: boolean; ms: number }> {
  const t0 = performance.now();
  try {
    await db().execute(sql`select 1`);
    return { ok: true, ms: Math.round(performance.now() - t0) };
  } catch {
    return { ok: false, ms: Math.round(performance.now() - t0) };
  }
}

export async function spotifyHealth(days = 7) {
  const u = schema.apiUsage;
  const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  return db()
    .select({ operation: u.operation, calls: sql<number>`sum(${u.calls})::int`, errors: sql<number>`sum(${u.errors})::int`, rateLimited: sql<number>`sum(${u.rateLimited})::int` })
    .from(u)
    .where(and(gte(u.day, since), sql`${u.provider} = 'spotify'`))
    .groupBy(u.operation)
    .orderBy(desc(sql`sum(${u.errors}) + sum(${u.rateLimited})`), desc(sql`sum(${u.calls})`))
    .limit(50);
}

export async function jobHealth() {
  const j = schema.jobs;
  const [byStatus, failing] = await Promise.all([
    db().select({ status: j.status, n: sql<number>`count(*)::int` }).from(j).groupBy(j.status),
    db()
      .select({ id: j.id, type: j.type, status: j.status, attempts: j.attempts, lastError: j.lastError, updatedAt: j.updatedAt })
      .from(j)
      .where(inArray(j.status, ["failed", "dead"]))
      .orderBy(desc(j.updatedAt))
      .limit(20),
  ]);
  return { byStatus, failing };
}

/** The logged error behind a reference someone quoted from an error message. */
export async function findReference(ref: string) {
  if (!/^[0-9a-f]{6,16}$/i.test(ref)) return [];
  const e = schema.appErrors;
  return db()
    .select()
    .from(e)
    .where(sql`${e.context}->>'ref' = ${ref.toLowerCase()}`)
    .orderBy(desc(e.createdAt))
    .limit(5);
}

export async function diagnostics(days = 7) {
  const [rows, db, spotify, jobs] = await Promise.all([opSummary(days), databasePing(), spotifyHealth(days), jobHealth()]);
  return { ...groupOperations(rows), db, spotify, jobs };
}
