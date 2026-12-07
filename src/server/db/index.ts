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
 * count and an insert must not interleave, such as plan limits on saved and automated playlists.
 */
export async function lockFor(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

const globalForDb = globalThis as unknown as { __afterimageSql?: postgres.Sql; __afterimageDb?: Db; __afterimageDbUsedAt?: number };

/*
  Serverless instances are frozen between requests. A connection left open while frozen can be
  dropped by Supabase's pooler without the instance noticing (its idle timer can't run), and the
  first query after waking then fails. So after IDLE_RECYCLE_MS without use the instance starts a
  fresh pool. The old one is not ended (code that still holds it keeps working); its connections
  close on their own.
*/
export const IDLE_RECYCLE_MS = 15_000;

function connect(): Db {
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

export function rawSql(): postgres.Sql {
  db();
  return globalForDb.__afterimageSql!;
}

export { schema };
