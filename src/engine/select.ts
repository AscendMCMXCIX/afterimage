import type { PlaylistItem, Track } from "@/lib/playlist-types";
import { genreById, profileSimilarity } from "./genres";
import { features } from "./features";
import type { Intent } from "./intent";
import { rng } from "./random";
import { isSameRecordingVersion, looksLikeFiller, songKey, trackKey, versionOf } from "./track-text";

/*
  Candidate scoring and selection. Pure and deterministic for a given seed.

  score = genre fit (taxonomy similarity to the intent's genre weights)
        + energy fit (estimated from genres)
        + provenance (found through a referenced artist, a neighbouring genre, …)
        + era / vocals / discovery adjustments
        − penalties (filler, alternate versions, feedback)
  Selection is greedy with diversity: an artist cap, a penalty for repeating artists and albums,
  and a pull towards the intent's genre mix, until the target duration is reached; then a swap pass
  brings the total closer to the target using only tracks that score well enough.
*/

export type Provenance = "reference" | "reference-artist" | "context" | "similar-artist" | "genre" | "search" | "existing";

export interface Candidate {
  track: Track;
  provenance: Provenance;
  /** The anchor (referenced) artist this candidate was reached through, if any. */
  via?: string;
}

export interface ScoredCandidate extends Candidate {
  key: string;
  song: string;
  score: number;
  genreFit: number;
  energy: number;
  reason: string;
}

export interface Feedback {
  dislikedTrackKeys: Set<string>;
  dislikedArtistIds: Set<string>;
  likedTrackKeys: Set<string>;
}

export const NO_FEEDBACK: Feedback = { dislikedTrackKeys: new Set(), dislikedArtistIds: new Set(), likedTrackKeys: new Set() };

const PROVENANCE_BONUS: Record<Provenance, number> = {
  reference: 1,
  "reference-artist": 0.32,
  context: 0.28,
  "similar-artist": 0.18,
  genre: 0.1,
  search: 0.05,
  existing: 0.2,
};

export interface ScoreOptions {
  feedback?: Feedback;
  /** Track keys that must not be chosen (already in the playlist, recently rotated out, …). */
  exclude?: Set<string>;
  /** Track keys to discourage (recently removed): a penalty rather than an exclusion. */
  discourage?: Set<string>;
  seed: number;
  currentYear?: number;
}

/** True when a candidate is ineligible regardless of score. */
export function isExcluded(c: Candidate, intent: Intent, opts: ScoreOptions): boolean {
  const t = c.track;
  const key = trackKey(t);
  if (opts.exclude?.has(key)) return true;
  if (intent.excludedTrackKeys.has(key)) return true;
  if (opts.feedback?.dislikedTrackKeys.has(key)) return true;
  if (t.artists.some((a) => intent.excludedArtistIds.has(a.id) || intent.excludedArtistNames.has(a.name.toLowerCase()) || opts.feedback?.dislikedArtistIds.has(a.id))) return true;
  if (intent.explicit === "avoid" && t.explicit && c.provenance !== "reference") return true;
  if (c.provenance !== "reference") {
    const y = t.album.releaseYear;
    if (y !== null && intent.years.from !== null && y < intent.years.from) return true;
    if (y !== null && intent.years.to !== null && y > intent.years.to) return true;
  }
  if (t.durationMs < 45_000 || t.durationMs > 20 * 60_000) return c.provenance !== "reference";
  return false;
}

export function scoreCandidate(c: Candidate, intent: Intent, opts: ScoreOptions): ScoredCandidate {
  const t = c.track;
  const key = trackKey(t);
  const song = songKey(t.title, t.artists[0]?.name ?? "");
  const hasProfile = Object.keys(intent.genres).length > 0;
  const genreFit = hasProfile ? profileSimilarity(t.genres, intent.genres) : 0.5;
  // A track with no genre data inherits a neutral fit from how it was found.
  const effectiveFit = t.genres.length === 0 ? (c.provenance === "reference-artist" || c.provenance === "context" ? 0.6 : c.provenance === "similar-artist" ? 0.5 : 0.35) : genreFit;
  const f = features(t, intent.energy.target);
  const energyDiff = Math.abs(f.energy - intent.energy.target);
  const energyFit = f.energyKnown ? Math.max(0, 1 - energyDiff / (intent.energy.spread * 2.5)) : 0.6;

  let score = effectiveFit * 1.0 + energyFit * 0.45 + PROVENANCE_BONUS[c.provenance];
  const reasons: string[] = [];

  if (intent.vocals !== "any") {
    const want = intent.vocals === "vocal" ? 1 : 0;
    score -= Math.abs(f.vocal - want) * 0.4;
  }
  if (intent.moods.length && t.genres.length) {
    const genreMoods = new Set(t.genres.flatMap((g) => genreById(g)?.moods ?? []));
    const overlap = intent.moods.filter((m) => genreMoods.has(m)).length;
    score += Math.min(2, overlap) * 0.08;
  }
  if (t.popularity !== null) {
    // Discovery: 0 favours well-known tracks, 100 favours lesser-known ones.
    const familiarity = t.popularity / 100;
    const want = 1 - intent.discovery / 100;
    score += (1 - Math.abs(familiarity - want)) * 0.15 - 0.075;
  }
  const version = versionOf(t.title);
  if (!isSameRecordingVersion(version) && c.provenance !== "reference") score -= version === "remix" || version === "vip" ? 0.12 : 0.22;
  if (looksLikeFiller(t.title, t.durationMs) && c.provenance !== "reference") score -= 0.5;
  if (opts.feedback?.likedTrackKeys.has(key)) score += 0.15;
  if (opts.discourage?.has(key)) score -= 0.35;

  // Small seeded variation so equal candidates don't always resolve the same way across playlists.
  const jitter = rng(opts.seed ^ hashKey(key))() * 0.06;
  score += jitter;

  if (c.provenance === "reference") reasons.push("You chose this track.");
  else if (c.provenance === "reference-artist") reasons.push(`From ${c.via ?? "an artist you referenced"}.`);
  else if (c.provenance === "similar-artist") reasons.push(`An artist close to ${c.via ?? "your references"}.`);
  if (t.genres.length && genreFit >= 0.7) reasons.push(`Matches ${t.genres.slice(0, 2).map((g) => genreById(g)?.label ?? g).join(" / ")}.`);
  else if (t.genres.length && genreFit >= 0.45) reasons.push(`Close to the playlist's genres.`);

  return { ...c, key, song, score, genreFit, energy: f.energy, reason: reasons.join(" ") || "Fits the playlist's direction." };
}

function hashKey(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h >>> 0;
}

/** Removes duplicates: the same ISRC, the same song key (keeping the best-scoring version), within one pool. */
export function dedupe(cands: ScoredCandidate[]): ScoredCandidate[] {
  const bySong = new Map<string, ScoredCandidate>();
  const isrcs = new Set<string>();
  const sorted = cands.slice().sort((a, b) => (a.provenance === "reference" ? -1 : 0) - (b.provenance === "reference" ? -1 : 0) || b.score - a.score);
  for (const c of sorted) {
    if (c.track.isrc && isrcs.has(c.track.isrc)) continue;
    const prev = bySong.get(c.song);
    if (prev) continue; // the higher-scoring (or referenced) version is already kept
    bySong.set(c.song, c);
    if (c.track.isrc) isrcs.add(c.track.isrc);
  }
  return [...bySong.values()];
}

export interface SelectOptions extends ScoreOptions {
  targetDurationMs: number;
  /** Items that must stay (locked items or required references), counted towards duration and diversity. */
  keep?: PlaylistItem[];
  /** Hard cap on tracks (safety). */
  maxTracks?: number;
}

export interface SelectResult {
  chosen: ScoredCandidate[];
  pool: ScoredCandidate[];
  durationMs: number;
  notes: string[];
}

/** Picks tracks for a playlist from scored candidates. */
export function selectTracks(candidates: Candidate[], intent: Intent, opts: SelectOptions): SelectResult {
  const notes: string[] = [];
  const keep = opts.keep ?? [];
  const keepKeys = new Set(keep.map((i) => trackKey(i.track)));
  const keepSongs = new Set(keep.map((i) => songKey(i.track.title, i.track.artists[0]?.name ?? "")));
  const keepIsrc = new Set(keep.map((i) => i.track.isrc).filter((x): x is string => !!x));
  const eligible = candidates.filter((c) => !isExcluded(c, intent, opts) && !keepKeys.has(trackKey(c.track)));
  const scored = dedupe(eligible.map((c) => scoreCandidate(c, intent, opts))).filter((c) => !keepSongs.has(c.song) && !(c.track.isrc && keepIsrc.has(c.track.isrc)));
  scored.sort((a, b) => b.score - a.score);

  const artistCount = new Map<string, number>();
  const albumCount = new Map<string, number>();
  const genreMass = new Map<string, number>();
  let duration = 0;
  for (const i of keep) {
    duration += i.track.durationMs;
    for (const a of i.track.artists.slice(0, 1)) artistCount.set(a.id, (artistCount.get(a.id) ?? 0) + 1);
    albumCount.set(i.track.album.id, (albumCount.get(i.track.album.id) ?? 0) + 1);
    for (const g of i.track.genres) genreMass.set(g, (genreMass.get(g) ?? 0) + 1 / i.track.genres.length);
  }

  // Quality floor: never add a track that scores far below the best available just to fill time.
  const best = scored[0]?.score ?? 0;
  const floor = Math.max(0.35, best * 0.45);
  const target = opts.targetDurationMs;
  const maxTracks = opts.maxTracks ?? 400;
  const chosen: ScoredCandidate[] = [];
  const remaining = scored.slice();
  const totalGenreWeight = Object.values(intent.genres).reduce((s, w) => s + w, 0) || 1;

  while (duration < target - 60_000 && chosen.length + keep.length < maxTracks && remaining.length) {
    let bestIdx = -1;
    let bestAdj = -Infinity;
    const placed = chosen.length + keep.length;
    for (let i = 0; i < remaining.length && i < 300; i++) {
      const c = remaining[i]!;
      if (c.score < floor) break;
      const primary = c.track.artists[0]?.id ?? "";
      const ac = artistCount.get(primary) ?? 0;
      if (ac >= intent.maxPerArtist) continue;
      let adj = c.score - ac * 0.22 - (albumCount.get(c.track.album.id) ?? 0) * 0.08;
      // Genre balance: favour genres that are under-represented relative to the intent.
      if (placed > 3 && c.track.genres.length) {
        let pull = 0;
        for (const g of c.track.genres) {
          const want = (intent.genres[g] ?? 0) / totalGenreWeight;
          const have = (genreMass.get(g) ?? 0) / placed;
          pull += want - have;
        }
        adj += Math.max(-0.15, Math.min(0.15, pull / c.track.genres.length));
      }
      // Overshooting the target by a lot is worse than stopping a little short.
      const over = duration + c.track.durationMs - target;
      if (over > 4 * 60_000) adj -= 0.3;
      if (adj > bestAdj) {
        bestAdj = adj;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const [c] = remaining.splice(bestIdx, 1) as [ScoredCandidate];
    chosen.push(c);
    duration += c.track.durationMs;
    const primary = c.track.artists[0]?.id ?? "";
    artistCount.set(primary, (artistCount.get(primary) ?? 0) + 1);
    albumCount.set(c.track.album.id, (albumCount.get(c.track.album.id) ?? 0) + 1);
    for (const g of c.track.genres) genreMass.set(g, (genreMass.get(g) ?? 0) + 1 / c.track.genres.length);
  }

  // Duration fit: swap a chosen track for a remaining one when it brings the total closer to the target
  // and the replacement scores almost as well.
  for (let pass = 0; pass < 3; pass++) {
    const err = duration - target;
    if (Math.abs(err) <= 60_000) break;
    let bestSwap: { ci: number; ri: number; newErr: number } | null = null;
    for (let ci = 0; ci < chosen.length; ci++) {
      const out = chosen[ci]!;
      for (let ri = 0; ri < Math.min(remaining.length, 120); ri++) {
        const inn = remaining[ri]!;
        if (inn.score < out.score - 0.15 || inn.score < floor) continue;
        const primary = inn.track.artists[0]?.id ?? "";
        const sameArtist = primary === (out.track.artists[0]?.id ?? "");
        if (!sameArtist && (artistCount.get(primary) ?? 0) >= intent.maxPerArtist) continue;
        const newErr = Math.abs(err - out.track.durationMs + inn.track.durationMs);
        if (newErr < Math.abs(err) - 15_000 && (!bestSwap || newErr < bestSwap.newErr)) bestSwap = { ci, ri, newErr };
      }
    }
    if (!bestSwap) break;
    const out = chosen[bestSwap.ci]!;
    const inn = remaining[bestSwap.ri]!;
    chosen[bestSwap.ci] = inn;
    remaining[bestSwap.ri] = out;
    duration += inn.track.durationMs - out.track.durationMs;
    const op = out.track.artists[0]?.id ?? "";
    artistCount.set(op, (artistCount.get(op) ?? 1) - 1);
    const ip = inn.track.artists[0]?.id ?? "";
    artistCount.set(ip, (artistCount.get(ip) ?? 0) + 1);
  }

  // Close a remaining gap with one short, good track rather than a long irrelevant one.
  if (target - duration > 60_000) {
    const gap = target - duration;
    const filler = remaining.find((c) => c.score >= floor && c.track.durationMs <= gap + 90_000 && (artistCount.get(c.track.artists[0]?.id ?? "") ?? 0) < intent.maxPerArtist);
    if (filler) {
      chosen.push(filler);
      duration += filler.track.durationMs;
    }
  }

  if (duration < target - 5 * 60_000) {
    notes.push(`Only enough well-matched tracks were found for ${Math.round(duration / 60000)} of the requested ${Math.round(target / 60000)} minutes. Add more references or widen the genres for a longer playlist.`);
  }
  return { chosen, pool: remaining, durationMs: duration, notes };
}
