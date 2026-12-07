/*
  Metadata cache (curation v2). Independent data only (MusicBrainz/ListenBrainz, CC0 and
  CC BY-NC-SA with attribution), so caching is allowed; entries keep source, licence and fetch
  time. Spotify data is never cached here. The server backs this with the metadata_cache table
  (src/server/curation/cache.ts); tests and the demo use the in-memory version.
*/

import type { RecordingMetadata } from "./types";
import type { MetadataProvider } from "./types";

export interface MetadataCache {
  /** Fresh entries only, unless allowStale: then expired ones still held are returned too. */
  getMany(keys: string[], opts?: { allowStale?: boolean }): Promise<Map<string, unknown>>;
  setMany(entries: { key: string; value: unknown; source: string; licence: string; ttlMs: number }[]): Promise<void>;
}

export function memoryCache(now: () => number = Date.now): MetadataCache & { size(): number } {
  const m = new Map<string, { value: unknown; expires: number }>();
  return {
    size: () => m.size,
    async getMany(keys, opts) {
      const out = new Map<string, unknown>();
      for (const k of keys) {
        const e = m.get(k);
        if (e && (opts?.allowStale || e.expires > now())) out.set(k, e.value);
      }
      return out;
    },
    async setMany(entries) {
      for (const e of entries) m.set(e.key, { value: e.value, expires: now() + e.ttlMs });
    },
  };
}

const DAY = 24 * 60 * 60 * 1000;
export const TTL = { recording: 30 * DAY, candidates: 2 * DAY, artistSearch: 7 * DAY };

/**
 * Wraps a provider with the cache. A provider failure falls back to whatever the cache still holds,
 * expired entries included (the database keeps them for 30 days past expiry for this).
 */
export function cachedProvider(inner: MetadataProvider, cache: MetadataCache): MetadataProvider {
  const candidates = async <T>(key: string, fetcher: () => Promise<T>): Promise<T> => {
    const hit = (await cache.getMany([key])).get(key);
    if (hit !== undefined) return hit as T;
    let value: T;
    try {
      value = await fetcher();
    } catch (err) {
      const stale = (await cache.getMany([key], { allowStale: true })).get(key);
      if (stale !== undefined) return stale as T;
      throw err;
    }
    await cache.setMany([{ key, value, source: inner.source, licence: "CC0-1.0", ttlMs: TTL.candidates }]);
    return value;
  };
  return {
    source: inner.source,
    candidatesForTags: (tags, o) => candidates(`tags:${[...tags].sort().join("|")}:${o.count}:${o.popularity.join("-")}`, () => inner.candidatesForTags(tags, o)),
    candidatesNearArtist: (mbid, o) => candidates(`artist:${mbid}:${o.count}:${o.popularity.join("-")}`, () => inner.candidatesNearArtist(mbid, o)),
    searchArtists: (q, limit) => candidates(`search:${q.toLowerCase().trim()}:${limit ?? 8}`, () => inner.searchArtists(q, limit)),
    async recordings(mbids) {
      const keys = mbids.map((m) => `rec:${m}`);
      const hits = await cache.getMany(keys);
      const out = new Map<string, RecordingMetadata>();
      for (const m of mbids) {
        const v = hits.get(`rec:${m}`) as RecordingMetadata | undefined;
        if (v) out.set(m, v);
      }
      const missing = mbids.filter((m) => !out.has(m));
      if (missing.length) {
        try {
          const fresh = await inner.recordings(missing);
          await cache.setMany([...fresh.values()].map((v) => ({ key: `rec:${v.recording.mbid}`, value: v, source: v.source, licence: `${v.licence}; tags ${v.tagLicence}`, ttlMs: TTL.recording })));
          for (const [k, v] of fresh) out.set(k, v);
        } catch (err) {
          // Serve what the cache has, expired entries included; fail only when it has nothing.
          const stale = await cache.getMany(missing.map((m) => `rec:${m}`), { allowStale: true });
          for (const m of missing) {
            const v = stale.get(`rec:${m}`) as RecordingMetadata | undefined;
            if (v) out.set(m, v);
          }
          if (!out.size) throw err;
        }
      }
      return out;
    },
  };
}
