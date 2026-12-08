import "server-only";
import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { env } from "../env";
import { tlsOption } from "./tls";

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

const globalForDb = globalThis as unknown as {
  __afterimageSql?: postgres.Sql;
  __afterimageDb?: Db;
  __afterimageDbUsedAt?: number;
  __afterimagePoolStartedAt?: number;
  __afterimagePoolReason?: PoolReason;
};

/** Why the instance's current pool was started, for error records. */
type PoolReason = "first" | "idle" | "lost-connection";

/*
  Serverless instances are frozen between requests. A connection left open while frozen can be
  dropped by Supabase's pooler without the instance noticing (its idle timer can't run), and the
  first query after waking then fails. So after IDLE_RECYCLE_MS without use the instance starts a
  fresh pool. Code calls db() for each query rather than keeping a handle across awaits.

  The pool it replaces is ended RETIRE_AFTER_MS later, not at once: drizzle hands a query to the
  driver a few ticks after db() returns, so a query another request had just started was refused
  (CONNECTION_ENDED) when the pool was ended in between. Ending lets running queries finish, and
  postgres-js still runs queries that were waiting for a connection; after its 30-second cutoff it
  fails what is still unanswered (CONNECTION_DESTROYED), which by then has outlived the database's
  own statement limit (migration 0009: 20 s), such as a query on a connection that died unnoticed.
  The delay is short so that replaced pools, whose idle connections are closed by ending them,
  don't pile up on an instance whose timers stand still while it is frozen.
*/
export const IDLE_RECYCLE_MS = 15_000;
export const RETIRE_AFTER_MS = 2_000;

function retire(old: postgres.Sql): void {
  const timer = setTimeout(() => void old.end({ timeout: 30 }).catch(() => undefined), RETIRE_AFTER_MS);
  // A replaced pool must not keep a script or test process alive.
  timer.unref?.();
}

function connect(reason: PoolReason): Db {
  const old = globalForDb.__afterimageSql;
  if (old) retire(old);
  globalForDb.__afterimagePoolStartedAt = Date.now();
  globalForDb.__afterimagePoolReason = reason;
  const url = env().DATABASE_URL;
  const sql = postgres(url, {
    max: Number(process.env.DB_POOL_MAX ?? 5),
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
    onnotice: () => {},
    ...tlsOption(url),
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
  return connect(globalForDb.__afterimageDb ? "idle" : "first");
}

/** Errors that mean the connection was lost, not that the query was wrong. */
const CONNECTION_ERRORS = new Set(["CONNECTION_CLOSED", "CONNECTION_ENDED", "CONNECTION_DESTROYED", "CONNECT_TIMEOUT", "ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNREFUSED", "57P01", "08000", "08003", "08006"]);

/**
 * For error records only: how old the instance's current pool is (whole seconds) and why it was
 * started. A young pool after an idle spell or a lost connection means the failed query may have
 * run on the pool it replaced. No data, no addresses.
 */
export function poolState(): { poolAgeS: number | null; poolStartedFor: PoolReason | null } {
  const age = globalForDb.__afterimagePoolStartedAt;
  return { poolAgeS: age === undefined ? null : Math.round((Date.now() - age) / 1000), poolStartedFor: globalForDb.__afterimagePoolReason ?? null };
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
    if (globalForDb.__afterimageSql === failedPool) connect("lost-connection");
    return read();
  }
}

export function rawSql(): postgres.Sql {
  db();
  return globalForDb.__afterimageSql!;
}

export { schema };
