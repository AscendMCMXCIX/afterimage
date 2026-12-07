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

const globalForDb = globalThis as unknown as { __afterimageSql?: postgres.Sql; __afterimageDb?: Db; __afterimageDbUsedAt?: number };

/*
  Serverless instances are frozen between requests. A connection left open while frozen can be
  dropped by Supabase's pooler without the instance noticing (its idle timer can't run), and the
  first query after waking then fails. So after IDLE_RECYCLE_MS without use the instance starts a
  fresh pool, and ends the old one once its running queries finish (at most 30 s). A query sent
  to the old pool after that fails with CONNECTION_ENDED, so code calls db() for each query
  rather than keeping a handle across awaits.
*/
export const IDLE_RECYCLE_MS = 15_000;

function connect(): Db {
  // The pool it replaces may still be finishing a query for another request: close it once that
  // is done (or after 30 s), so recycled pools don't keep their connections open.
  const old = globalForDb.__afterimageSql;
  if (old) void old.end({ timeout: 30 }).catch(() => undefined);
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
