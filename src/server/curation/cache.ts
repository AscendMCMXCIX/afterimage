import "server-only";
import { inArray, lt, sql } from "drizzle-orm";
import type { MetadataCache } from "@/curation/metadata/cache";
import { db, schema } from "../db";

/** The metadata cache in Postgres (independent data only; see src/curation/metadata/cache.ts). */
export const dbMetadataCache: MetadataCache = {
  async getMany(keys, opts) {
    const out = new Map<string, unknown>();
    if (!keys.length) return out;
    const rows = await db()
      .select({ key: schema.metadataCache.key, value: schema.metadataCache.value, expiresAt: schema.metadataCache.expiresAt })
      .from(schema.metadataCache)
      .where(inArray(schema.metadataCache.key, keys.slice(0, 500)));
    const now = Date.now();
    for (const r of rows) if (opts?.allowStale || r.expiresAt.getTime() > now) out.set(r.key, r.value);
    return out;
  },
  async setMany(entries) {
    if (!entries.length) return;
    const now = Date.now();
    for (let i = 0; i < entries.length; i += 200) {
      await db()
        .insert(schema.metadataCache)
        .values(entries.slice(i, i + 200).map((e) => ({ key: e.key, value: e.value, source: e.source, licence: e.licence, fetchedAt: new Date(now), expiresAt: new Date(now + e.ttlMs) })))
        .onConflictDoUpdate({ target: schema.metadataCache.key, set: { value: sql`excluded.value`, source: sql`excluded.source`, licence: sql`excluded.licence`, fetchedAt: sql`excluded.fetched_at`, expiresAt: sql`excluded.expires_at` } });
    }
  },
};

/** Deletes cache rows expired for over 30 days (expired rows serve as a stale fallback until then). */
export async function purgeExpiredMetadata(): Promise<number> {
  const res = await db().delete(schema.metadataCache).where(lt(schema.metadataCache.expiresAt, new Date(Date.now() - 30 * 86_400_000))).returning({ key: schema.metadataCache.key });
  return res.length;
}
