import "server-only";
import { findGenre, genreById } from "@/engine/genres";
import type { CandidateRef, MetadataProvider, RecordingMetadata } from "@/curation/metadata/types";
import { demoDb } from "@/providers/demo/catalog";

/*
  Demo mode for curation v2: the fictional demo catalogue seen as "independent metadata", so the
  v2 pipeline can run end to end without network access. Recording ids are "demo:<track id>".
  Popularity becomes a listener figure here only because the demo has nothing else; with real
  Spotify, v2 never reads Spotify popularity.
*/

export const demoMbid = (id: string) => `demo:${id}`;
export const fromDemoMbid = (mbid: string) => (mbid.startsWith("demo:") ? mbid.slice(5) : null);

export function demoMetadataProvider(): MetadataProvider {
  const db = demoDb();
  const meta = (trackId: string): RecordingMetadata | null => {
    const t = db.tracks.get(trackId);
    if (!t) return null;
    const artist = db.artists.get(t.artists[0]?.id ?? "");
    const genres = artist?.genres ?? [];
    return {
      recording: { mbid: demoMbid(t.id), title: t.title, artists: t.artists.map((a) => ({ mbid: demoMbid(a.id), name: a.name })), isrcs: t.isrc ? [t.isrc] : [], lengthMs: t.durationMs, year: t.album.releaseYear },
      tags: genres.map((g, i) => ({ name: genreById(g)?.label.toLowerCase() ?? g, count: i === 0 ? 5 : 2, level: "artist" as const })),
      listeners: t.popularity === null ? null : Math.round(t.popularity * 1000),
      source: "demo",
      licence: "n/a",
      tagLicence: "n/a",
      fetchedAt: new Date(0).toISOString(),
    };
  };
  const inBand = (pop: number | null, [lo, hi]: [number, number]) => pop === null || (pop >= lo && pop <= hi);
  return {
    source: "demo",
    async candidatesForTags(tags, { count, popularity }) {
      const ids = new Set(tags.map((t) => findGenre(t)?.id).filter((x): x is string => !!x));
      const out: CandidateRef[] = [];
      for (const t of db.tracks.values()) {
        const a = db.artists.get(t.artists[0]?.id ?? "");
        if (a && a.genres.some((g) => ids.has(g)) && inBand(t.popularity, popularity)) out.push({ mbid: demoMbid(t.id), via: `tag:${tags.join("|")}` });
        if (out.length >= count) break;
      }
      return out;
    },
    async candidatesNearArtist(mbid, { count }) {
      const id = fromDemoMbid(mbid);
      const a = id ? db.artists.get(id) : undefined;
      if (!a) return [];
      const g = genreById(a.primary);
      const similar = [...new Set([...(db.byGenre.get(a.primary) ?? []), ...(g?.neighbours.flatMap((n) => db.byGenre.get(n) ?? []) ?? [])])].filter((x) => x !== a.id).slice(0, 8);
      const out: CandidateRef[] = [];
      for (const t of db.tracks.values()) {
        const first = t.artists[0]?.id ?? "";
        if (first === a.id) out.push({ mbid: demoMbid(t.id), via: `artist:${mbid}` });
        else if (similar.includes(first)) out.push({ mbid: demoMbid(t.id), via: `near-artist:${mbid}` });
      }
      return out.slice(0, count);
    },
    async recordings(mbids) {
      const out = new Map<string, RecordingMetadata>();
      for (const m of mbids) {
        const id = fromDemoMbid(m);
        const r = id ? meta(id) : null;
        if (r) out.set(m, r);
      }
      return out;
    },
    async searchArtists(query, limit = 8) {
      const q = query.toLowerCase().trim();
      return [...db.artists.values()]
        .filter((a) => a.name.toLowerCase().includes(q))
        .slice(0, limit)
        .map((a) => ({ mbid: demoMbid(a.id), name: a.name }));
    },
  };
}
