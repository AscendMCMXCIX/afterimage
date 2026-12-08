import "server-only";
import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { env } from "../env";

export type Db = PostgresJsDatabase<typeof schema>;
/** A transaction (or the database itself): anything that runs queries. */
export type Tx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Serialises work per key for the rest of the transaction (pg_advisory_xact_lock). Used where a
 * count and an insert must not interleave, such as the limits on saved and automated playlists.
 */
export async function lockFor(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

const globalForDb = globalThis as unknown as { __afterimageSql?: postgres.Sql; __afterimageDb?: Db; __afterimageDbUsedAt?: number; __afterimagePoolStartedAt?: number };

/*
  Serverless instances are frozen between requests. A connection left open while frozen can be
  dropped by Supabase's pooler without the instance noticing (its idle timer can't run), and the
  first query after waking then fails. So after IDLE_RECYCLE_MS without use the instance starts a
  fresh pool. Code calls db() for each query rather than keeping a handle across awaits.

  The pool it replaces is retired, not ended at once. Another request may have just handed it a
  query (drizzle sends one a few ticks after db() returns) or be waiting on one: ending the pool
  then refused the first (CONNECTION_ENDED) and, after a 30-second cutoff, failed the rest
  (CONNECTION_DESTROYED; production, 8 December 2026). A retired pool's idle connections close by
  themselves (idle_timeout), and RETIRE_AFTER_MS later it is ended, which only cuts off a query
  that has outlived the database's own statement limit (migration 0009: 20 s), such as one on a
  connection that died without the instance noticing.
*/
export const IDLE_RECYCLE_MS = 15_000;
export const RETIRE_AFTER_MS = 25_000;

function retire(old: postgres.Sql): void {
  const timer = setTimeout(() => void old.end({ timeout: 30 }).catch(() => undefined), RETIRE_AFTER_MS);
  // A retired pool must not keep a script or test process alive.
  timer.unref?.();
}

function connect(): Db {
  const old = globalForDb.__afterimageSql;
  if (old) retire(old);
  globalForDb.__afterimagePoolStartedAt = Date.now();
  const url = env().DATABASE_URL;
  const sql = postgres(url, {
    max: Number(process.env.DB_POOL_MAX ?? 5),
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
    onnotice: () => {},
  });
  globalForDb.__afterimageSql = sql;
  globalForDb.__afterimageDb = drizzle(sql, { schema });
  return globalForDb.__afterimageDb;
}

/** One small pool per server instance (serverless-friendly: few connections, prepared statements off for poolers). */
export function db(): Db {
  const now = Date.now();
  const last = globalForDb.__afterimageDbUsedAt ?? now;
  globalForDb.__afterimageDbUsedAt = now;
  if (globalForDb.__afterimageDb && now - last < IDLE_RECYCLE_MS) return globalForDb.__afterimageDb;
  return connect();
}

/** Errors that mean the connection was lost, not that the query was wrong. */
const CONNECTION_ERRORS = new Set(["CONNECTION_CLOSED", "CONNECTION_ENDED", "CONNECTION_DESTROYED", "CONNECT_TIMEOUT", "ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNREFUSED", "57P01", "08000", "08003", "08006"]);

/**
 * For error records only: how old the instance's pool is and how long since it was last used, in
 * whole seconds, so a lost connection can be told apart from a stall (no data, no addresses).
 */
export function poolState(): { poolAgeS: number | null; idleS: number | null } {
  const now = Date.now();
  const age = globalForDb.__afterimagePoolStartedAt;
  const used = globalForDb.__afterimageDbUsedAt;
  return { poolAgeS: age === undefined ? null : Math.round((now - age) / 1000), idleS: used === undefined ? null : Math.round((now - used) / 1000) };
}

export function isConnectionError(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && CONNECTION_ERRORS.has(code)) return true;
  }
  return false;
}

/**
 * Runs a read once more on a fresh pool when the connection was lost (Supabase's pooler can drop
 * an idle connection; a frozen instance can wake with a dead socket). Only for reads that are safe
 * to repeat, such as what every page's shell loads.
 */
export async function withDbRetry<T>(read: () => Promise<T>): Promise<T> {
  db();
  const failedPool = globalForDb.__afterimageSql;
  try {
    return await read();
  } catch (err) {
    if (!isConnectionError(err)) throw err;
    // Replace the pool only if it is still the one that failed: two requests retrying at once
    // must not end each other's fresh pool.
    if (globalForDb.__afterimageSql === failedPool) connect();
    return read();
  }
}

export function rawSql(): postgres.Sql {
  db();
  return globalForDb.__afterimageSql!;
}

export { schema };
