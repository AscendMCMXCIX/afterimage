/*
  Same-data adapter for comparing the curation engine (v2, src/curation/) with the legacy engine
  (v1, src/engine/) on the SAME tracks: v1's demo catalogue (src/providers/demo/catalog.ts) served
  through v2's MetadataProvider interface. Nothing under src/ is changed. Method and caveats:
  docs/research/ENGINE_COMPARISON.md.

  Mapping (demo record → what v2 sees):
  - recording mbid = demo track id; artist mbid = demo artist id; ISRC, length and year as given.
  - tags = the primary artist's genre labels, artist level (as MusicBrainz artist tags reach a
    recording). Count: 3–7 votes for the artist's first genre and 1–2 for its second, fixed per
    artist by a hash, the same ranges as src/curation/metadata/demo.ts.
  - listeners = round(10^(1 + popularity / 20)): demo popularity 5 → 18 listeners, 94 → about
    500,000. The mapping is monotonic, so v2 (which uses listener RANKS only) sees the demo
    popularity order exactly.
  - popularity band = percentile of the track's popularity in the whole catalogue (mid-rank for ties).
  - candidatesForTags: tracks whose primary artist carries a genre that `findGenre` maps a wanted tag
    to, inside the band; artists ordered by tag votes (stronger tag first, ties by a stable hash),
    each artist's tracks by popularity, taken round-robin across artists (ListenBrainz tag radio
    spreads artists; plain catalogue order would give the first artists of each genre everything).
  - candidatesNearArtist: the artist's own tracks (by popularity, any band), then tracks by the
    demo's similar artists (DemoCatalog.similarArtists: same primary genre, then its neighbours, 10
    at most) inside the band, round-robin.
  - searchArtists: case-insensitive name substring.

  "sparse-tags" mode (the v2 analogue of v1's "spotify-like"): about 40% of artists have no tags,
  chosen with the same seeded `isBlanked` as spotify-like mode, so the same artists lose their
  genres in both. Their recordings carry no tags (so v2 sees no genres, energy or vocal estimate)
  and never match a tag search, as an untagged artist never appears in ListenBrainz tag radio.
  Listeners and similar artists stay: ListenBrainz derives them from listening, not from tags.
*/
import type { GenerationRequest, PlaylistItem, Track } from "../../src/lib/playlist-types";
import { DemoCatalog, demoDb } from "../../src/providers/demo/catalog";
import { findGenre, genreById } from "../../src/engine/genres";
import { hashString } from "../../src/engine/random";
import type { CandidateRef, MetadataProvider, RawTag, RecordingMetadata } from "../../src/curation/metadata/types";
import type { CurationControls } from "../../src/curation/intent/merge";
import type { CurationRequest, MatchedItem, MatchFn } from "../../src/curation/pipeline";
import type { Match } from "../../src/curation/match/catalogue";
import type { ArtistCredit, Recording } from "../../src/curation/types";
import { fromUserInput } from "../../src/curation/user-text";
import { isBlanked } from "./sources";

export type V2Mode = "demo" | "sparse-tags";

export const PROVIDER_METHODS = ["candidatesForTags", "candidatesNearArtist", "recordings", "searchArtists"] as const;
export type ProviderMethod = (typeof PROVIDER_METHODS)[number];

/** Demo popularity → ListenBrainz-like listener count (log scale; rank-preserving). */
export const listenersFor = (popularity: number) => Math.round(10 ** (1 + popularity / 20));

interface Indexed {
  meta: Map<string, RecordingMetadata>;
  pct: Map<string, number>;
  byArtist: Map<string, Track[]>;
}

const indexCache = new Map<V2Mode, Indexed>();

function tagsForArtist(artistId: string, mode: V2Mode): RawTag[] {
  if (mode === "sparse-tags" && isBlanked(artistId)) return [];
  const a = demoDb().artists.get(artistId);
  if (!a) return [];
  const h = hashString(`tags:${artistId}`);
  return a.genres.map((g, i) => ({ name: genreById(g)?.label.toLowerCase() ?? g, count: i === 0 ? 3 + (h % 5) : 1 + ((h >> 3) % 2), level: "artist" as const }));
}

export function toRecording(t: Track): Recording {
  return { mbid: t.id, title: t.title, artists: t.artists.map((a) => ({ mbid: a.id, name: a.name })), isrcs: t.isrc ? [t.isrc] : [], lengthMs: t.durationMs, year: t.album.releaseYear };
}

function index(mode: V2Mode): Indexed {
  const hit = indexCache.get(mode);
  if (hit) return hit;
  const db = demoDb();
  const tracks = [...db.tracks.values()];
  const meta = new Map<string, RecordingMetadata>();
  const byArtist = new Map<string, Track[]>();
  for (const t of tracks) {
    const aid = t.artists[0]?.id ?? "";
    meta.set(t.id, { recording: toRecording(t), tags: tagsForArtist(aid, mode), listeners: t.popularity === null ? null : listenersFor(t.popularity), source: "demo", licence: "n/a", tagLicence: "n/a", fetchedAt: "2026-12-07T00:00:00.000Z" });
    byArtist.set(aid, [...(byArtist.get(aid) ?? []), t]);
  }
  for (const list of byArtist.values()) list.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0) || a.id.localeCompare(b.id));
  // Percentile of popularity, mid-rank for ties.
  const pops = tracks.map((t) => t.popularity ?? 0).sort((a, b) => a - b);
  const below = (p: number) => {
    let lo = 0;
    let hi = pops.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pops[mid]! < p) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const pct = new Map<string, number>();
  for (const t of tracks) {
    const p = t.popularity ?? 0;
    const lo = below(p);
    const eq = below(p + 1) - lo; // popularity is an integer
    pct.set(t.id, (100 * (lo + (eq - 1) / 2)) / Math.max(1, pops.length - 1));
  }
  const out = { meta, pct, byArtist };
  indexCache.set(mode, out);
  return out;
}

function roundRobin(lists: Track[][], count: number): Track[] {
  const out: Track[] = [];
  for (let k = 0; out.length < count; k++) {
    let any = false;
    for (const l of lists) {
      const t = l[k];
      if (!t) continue;
      any = true;
      out.push(t);
      if (out.length >= count) break;
    }
    if (!any) break;
  }
  return out;
}

/** A MetadataProvider over v1's demo catalogue, counting calls per method. */
export class DemoV1MetadataProvider implements MetadataProvider {
  readonly source = "demo-v1-catalogue";
  readonly counts: Record<ProviderMethod, number> = { candidatesForTags: 0, candidatesNearArtist: 0, recordings: 0, searchArtists: 0 };
  private readonly idx: Indexed;
  private readonly similar = new DemoCatalog();

  constructor(readonly mode: V2Mode) {
    this.idx = index(mode);
  }

  get totalCalls(): number {
    return PROVIDER_METHODS.reduce((s, m) => s + this.counts[m], 0);
  }

  private inBand(t: Track, [lo, hi]: [number, number]): boolean {
    const p = this.idx.pct.get(t.id) ?? 0;
    return p >= lo && p <= hi;
  }

  async candidatesForTags(tags: string[], opts: { count: number; popularity: [number, number] }): Promise<CandidateRef[]> {
    this.counts.candidatesForTags++;
    const wanted = new Set(tags.map((t) => findGenre(t)?.id).filter((g): g is string => !!g));
    if (!wanted.size) return [];
    const artists: { id: string; votes: number; h: number }[] = [];
    for (const a of demoDb().artists.values()) {
      const tagList = tagsForArtist(a.id, this.mode);
      const votes = tagList.filter((t) => wanted.has(findGenre(t.name)?.id ?? "")).reduce((s, t) => s + t.count, 0);
      if (votes > 0) artists.push({ id: a.id, votes, h: hashString(`${[...wanted].sort().join("|")}:${a.id}`) });
    }
    artists.sort((a, b) => b.votes - a.votes || a.h - b.h);
    const lists = artists.map((a) => (this.idx.byArtist.get(a.id) ?? []).filter((t) => this.inBand(t, opts.popularity)));
    return roundRobin(lists, opts.count).map((t) => ({ mbid: t.id, via: `tag:${tags.join("|")}` }));
  }

  async candidatesNearArtist(artistMbid: string, opts: { count: number; popularity: [number, number] }): Promise<CandidateRef[]> {
    this.counts.candidatesNearArtist++;
    if (!demoDb().artists.has(artistMbid)) return [];
    const own = (this.idx.byArtist.get(artistMbid) ?? []).map((t) => ({ mbid: t.id, via: `artist:${artistMbid}` }));
    const similar = await this.similar.similarArtists(artistMbid);
    const lists = similar.map((a) => (this.idx.byArtist.get(a.id) ?? []).filter((t) => this.inBand(t, opts.popularity)));
    const near = roundRobin(lists, Math.max(0, opts.count - own.length)).map((t) => ({ mbid: t.id, via: `near-artist:${artistMbid}` }));
    return [...own, ...near].slice(0, opts.count);
  }

  async recordings(mbids: string[]): Promise<Map<string, RecordingMetadata>> {
    this.counts.recordings++;
    const out = new Map<string, RecordingMetadata>();
    for (const m of mbids) {
      const r = this.idx.meta.get(m);
      if (r) out.set(m, r);
    }
    return out;
  }

  async searchArtists(query: string, limit = 8): Promise<ArtistCredit[]> {
    this.counts.searchArtists++;
    const q = query.toLowerCase().trim();
    if (!q) return [];
    return [...demoDb().artists.values()]
      .filter((a) => a.name.toLowerCase().includes(q))
      .slice(0, limit)
      .map((a) => ({ mbid: a.id, name: a.name }));
  }
}

// ------------------------------------------------------------------ request conversion ----

/** The text v2 reads: the text, genre and mood reference labels, joined with commas. */
export function requestText(request: GenerationRequest): string {
  return request.references
    .filter((r) => r.kind === "text" || r.kind === "genre" || r.kind === "mood")
    .map((r) => r.label)
    .join(", ");
}

/** A v1 GenerationRequest as a v2 CurationRequest (same demo ids). */
export function toCurationRequest(request: GenerationRequest): CurationRequest {
  const db = demoDb();
  const adv = request.advanced ?? {};
  const controls: CurationControls = {};
  const genres = (adv.genres ?? []).map((g) => findGenre(g)?.id).filter((g): g is string => !!g);
  if (genres.length) controls.genres = genres;
  if (adv.moods?.length) controls.moods = adv.moods;
  if (adv.energy != null) controls.energy = adv.energy;
  if (adv.vocals) controls.vocals = adv.vocals;
  if (adv.discovery != null) controls.discovery = adv.discovery / 100;
  if (adv.maxPerArtist != null) controls.maxPerArtist = adv.maxPerArtist;
  if (adv.explicit) controls.explicit = adv.explicit;
  if (adv.yearFrom != null) controls.yearFrom = adv.yearFrom;
  if (adv.yearTo != null) controls.yearTo = adv.yearTo;
  if (adv.excludedArtists?.length) controls.excludedArtists = adv.excludedArtists.map((a) => ({ mbid: a.id, name: a.name }));
  const anchorArtists: ArtistCredit[] = [];
  const anchorRecordings: Recording[] = [];
  for (const r of request.references) {
    if (r.kind === "artist" && r.id) {
      const a = db.artists.get(r.id);
      if (a) anchorArtists.push({ mbid: a.id, name: a.name });
    } else if (r.kind === "track" && r.id) {
      const t = db.tracks.get(r.id);
      if (t) anchorRecordings.push(toRecording(t));
    }
  }
  if (anchorArtists.length) controls.anchorArtists = anchorArtists;
  if (anchorRecordings.length) controls.anchorRecordings = anchorRecordings;
  return { text: fromUserInput(requestText(request)), controls, targetMs: request.targetDurationMs, context: null };
}

/**
 * Catalogue matching for the harness: every recording is a demo track, so it is always found
 * (by its ISRC), except that an explicit track is not a match when explicit content is avoided,
 * exactly as matchRecording drops explicit catalogue candidates.
 */
export const demoMatch: MatchFn = async (recordings, { avoidExplicit }) => {
  const out = new Map<string, Match>();
  for (const r of recordings) {
    const t = demoDb().tracks.get(r.mbid);
    if (!t || (avoidExplicit && t.explicit)) continue;
    out.set(r.mbid, { catalogueId: t.id, method: "isrc", confidence: 1, explicit: t.explicit });
  }
  return out;
};

/** Ground truth: the real demo record. */
export const truthTrack = (id: string): Track => {
  const t = demoDb().tracks.get(id);
  if (!t) throw new Error(`Recording ${id} is not a demo track`);
  return t;
};

/**
 * v2 items in v1's PlaylistItem shape, for measurePlaylist. The track carries the genres v2 SAW
 * (known taxonomy tags, empty when its artist's tags are blanked) so the coverage metric reads the
 * engine's view; every other metric reads the demo record through `truth`.
 */
export function toPlaylistItems(items: MatchedItem[], anchorIds: Set<string>): PlaylistItem[] {
  return items.map((i) => {
    const t = truthTrack(i.recording.mbid);
    const seen = (i.features.genres.value ?? []).filter((g) => g.known).map((g) => g.id);
    return { track: { ...t, genres: seen, genreSource: seen.length ? "artist" : "none" }, locked: anchorIds.has(t.id), pinned: false, reason: anchorIds.has(t.id) ? "You chose this track." : i.reasons[0] };
  });
}
