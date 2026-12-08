import "server-only";
import type { Track } from "@/lib/playlist-types";
import type { CatalogSource } from "@/providers/types";
import { ProviderError } from "@/providers/types";
import { matchQueries, matchRecording, type CatalogueCandidate, type Match } from "@/curation/match/catalogue";
import type { MatchFn } from "@/curation/pipeline";
import { fromDemoMbid } from "./demo-metadata";

/*
  Finds the Spotify (or demo) track for each recording curation v2 chose. Uses only the catalogue
  search the API offers, at most two searches per recording and a total cap per run, and keeps the
  Track objects only to build the draft (display and saving by id). Nothing from these results is
  passed back into ranking, preferences, the AI, logs or analytics. The person's own exclusions of
  catalogue artists (picked in the older artist search) are honoured here as a plain filter.
*/

const toCandidate = (t: Track): CatalogueCandidate => ({ id: t.id, title: t.title, artistNames: t.artists.map((a) => a.name), isrc: t.isrc, durationMs: t.durationMs, explicit: t.explicit });

export interface Matcher {
  match: MatchFn;
  /** Catalogue tracks found so far, by catalogue id. */
  tracks: Map<string, Track>;
  /** Searches made. */
  calls: () => number;
  /** True when the call cap or a rate limit stopped matching early. */
  stoppedEarly: () => boolean;
}

export function catalogueMatcher(source: CatalogSource, opts: { maxCalls: number; excludedCatalogueArtistIds?: Set<string>; concurrency?: number }): Matcher {
  const tracks = new Map<string, Track>();
  const excluded = opts.excludedCatalogueArtistIds ?? new Set<string>();
  let calls = 0;
  let stopped = false;

  const one = async (rec: Parameters<MatchFn>[0][number], avoidExplicit: boolean): Promise<Match | null> => {
    if (source.id === "demo") {
      const id = fromDemoMbid(rec.mbid);
      const t = id ? await source.getTrack(id) : null;
      if (!t || (avoidExplicit && t.explicit) || t.artists.some((a) => excluded.has(a.id))) return null;
      tracks.set(t.id, t);
      return { catalogueId: t.id, method: "isrc", confidence: 1, explicit: t.explicit };
    }
    for (const q of matchQueries(rec)) {
      if (stopped || calls >= opts.maxCalls) {
        stopped = true;
        return null;
      }
      calls++;
      let found: Track[];
      try {
        found = (await source.search(q, ["track"], { limit: 5, lane: "bulk" })).tracks;
      } catch (err) {
        if (err instanceof ProviderError && (err.kind === "rate_limited" || err.kind === "quota")) stopped = true;
        if (err instanceof ProviderError && err.kind === "auth") throw err;
        return null;
      }
      const usable = found.filter((t) => !t.artists.some((a) => excluded.has(a.id)));
      const m = matchRecording(rec, usable.map(toCandidate), { avoidExplicit });
      if (m) {
        const t = usable.find((x) => x.id === m.catalogueId);
        if (t) tracks.set(t.id, t);
        return m;
      }
    }
    return null;
  };

  return {
    tracks,
    calls: () => calls,
    stoppedEarly: () => stopped,
    async match(recordings, { avoidExplicit }) {
      const out = new Map<string, Match>();
      const queue = recordings.slice();
      const worker = async () => {
        for (let rec = queue.shift(); rec; rec = queue.shift()) {
          const m = await one(rec, avoidExplicit);
          if (m) out.set(rec.mbid, m);
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
      return out;
    },
  };
}
