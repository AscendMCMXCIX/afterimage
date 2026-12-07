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

const globalForDb = globalThis as unknown as { __afterimageSql?: postgres.Sql; __afterimageDb?: Db };

/** One small pool per server instance (serverless-friendly: few connections, prepared statements off for poolers). */
export function db(): Db {
  if (globalForDb.__afterimageDb) return globalForDb.__afterimageDb;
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

export function rawSql(): postgres.Sql {
  db();
  return globalForDb.__afterimageSql!;
}

export { schema };
