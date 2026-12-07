/*
  Pure per-playlist quality metrics for the harness (scripts/eval/run.ts). No I/O. Definitions are
  documented in docs/research/ENGINE_BASELINE.md → "Metric definitions".

  Genre, energy and vocal measures read each track's ground truth (the demo catalogue's own genres
  and popularity, through `truth`), so that in spotify-like mode a track whose genres the engine
  could not see is still judged on what it really is. Coverage (`noGenreShare`) reads what the
  engine saw.
*/
import type { GenerationRequest, PlaylistItem, Track } from "../../src/lib/playlist-types";
import { genreById, profileSimilarity } from "../../src/engine/genres";
import { estimateEnergy, estimateVocal } from "../../src/engine/features";
import { arcTarget, sequenceMetrics } from "../../src/engine/sequence";
import { rng, shuffle } from "../../src/engine/random";
import { songKey, trackKey } from "../../src/engine/track-text";
import type { EnergyBand, EvalLabels, Journey } from "./prompts";

export interface MetricContext {
  request: GenerationRequest;
  labels: EvalLabels;
  /** The engine's own intent genre weights (for mix fidelity). */
  intentGenres: Record<string, number>;
  /** Ground-truth view of a track. */
  truth: (t: Track) => Track;
}

export interface PlaylistMetrics {
  tracks: number;
  durationMin: number;
  durationError: number;
  dupIsrc: number;
  dupSong: number;
  altVersions: number;
  duplicateRate: number;
  uniqueArtistRatio: number;
  maxPerArtist: number;
  maxPerArtistAnyCredit: number;
  maxPerAlbum: number;
  artistEntropy: number;
  genreFit: number | null;
  genreFit07: number | null;
  familyShare: number | null;
  avoidGenreShare: number | null;
  intentFit: number;
  noGenreShare: number;
  genreMixL1: number;
  explicitViolations: number;
  excludedArtistViolations: number;
  yearViolations: number;
  artistCapViolations: number;
  vocalsViolationShare: number | null;
  /** Share of tracks breaking any hard constraint (explicit, excluded artist, year range, artist cap). */
  hardViolationShare: number;
  adjacentSameArtist: number;
  nearSameArtist: number;
  avgTransition: number;
  flowGain: number;
  meanEnergy: number;
  energyBandHit: boolean | null;
  energyInBandShare: number | null;
  arcCorrelation: number | null;
  eraShare: number | null;
  meanPopularity: number | null;
  deepCutShare: number | null;
}

export const DEFAULT_CAP = (minutes: number) => (minutes <= 45 ? 2 : minutes <= 120 ? 3 : 4);

export const BANDS: Record<EnergyBand, [number, number]> = { low: [0, 2.6], mid: [2.6, 3.6], high: [3.6, 5.01] };

export function energyBand(e: number): EnergyBand {
  return e < BANDS.low[1] ? "low" : e < BANDS.mid[1] ? "mid" : "high";
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

export function meanOrNull(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? mean(v) : null;
}

export function jaccard<T>(a: Iterable<T>, b: Iterable<T>): number {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

function ranks(xs: number[]): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1]![0] === idx[i]![0]) j++;
    for (let k = i; k <= j; k++) r[idx[k]![1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}

/** Spearman rank correlation; null when either series is constant. */
export function spearman(a: number[], b: number[]): number | null {
  if (a.length < 3 || a.length !== b.length) return null;
  const ra = ranks(a);
  const rb = ranks(b);
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i]! - ma) * (rb[i]! - mb);
    da += (ra[i]! - ma) ** 2;
    db += (rb[i]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? null : num / Math.sqrt(da * db);
}

/** The energy shape a stated journey implies, at relative position p. */
export function journeyTemplate(j: Journey, p: number): number {
  if (j === "build") return p;
  if (j === "wind-down") return 1 - p;
  return arcTarget(p, 0, 1);
}

export function uniformProfile(genres: string[]): Record<string, number> {
  return Object.fromEntries(genres.map((g) => [g, 1 / genres.length]));
}

function l1(a: Record<string, number>, b: Record<string, number>): number {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const sa = Object.values(a).reduce((s, x) => s + x, 0) || 1;
  const sb = Object.values(b).reduce((s, x) => s + x, 0) || 1;
  let d = 0;
  for (const k of keys) d += Math.abs((a[k] ?? 0) / sa - (b[k] ?? 0) / sb);
  return d;
}

/** Excluded artist names, from the labels and the advanced controls (lowercase). */
export function excludedNames(request: GenerationRequest, labels: EvalLabels): Set<string> {
  return new Set([...(labels.excludedArtists ?? []), ...(request.advanced?.excludedArtists ?? []).map((a) => a.name)].map((n) => n.toLowerCase()));
}

export function eraOf(request: GenerationRequest, labels: EvalLabels): { from: number | null; to: number | null } | null {
  if (labels.era) return labels.era;
  const a = request.advanced;
  if (a?.yearFrom || a?.yearTo) return { from: a.yearFrom ?? null, to: a.yearTo ?? null };
  return null;
}

export function capOf(request: GenerationRequest, labels: EvalLabels): number {
  return request.advanced?.maxPerArtist ?? labels.maxPerArtist ?? DEFAULT_CAP(request.targetDurationMs / 60_000);
}

export interface ConstraintReport {
  explicit: number;
  excluded: number;
  year: number;
  cap: number;
  /** Tracks breaking at least one of the above. */
  tracks: number;
}

/** Hard-constraint violations of a playlist against the original request (also used after refreshes). */
export function constraintViolations(items: PlaylistItem[], request: GenerationRequest, labels: EvalLabels): ConstraintReport {
  const avoidExplicit = labels.explicit === "avoid" || request.advanced?.explicit === "avoid";
  const names = excludedNames(request, labels);
  const era = eraOf(request, labels);
  const cap = capOf(request, labels);
  const perArtist = new Map<string, number>();
  const out: ConstraintReport = { explicit: 0, excluded: 0, year: 0, cap: 0, tracks: 0 };
  for (const i of items) {
    const t = i.track;
    let bad = false;
    const isRef = i.reason === "You chose this track.";
    if (avoidExplicit && t.explicit && !isRef) {
      out.explicit++;
      bad = true;
    }
    if (t.artists.some((a) => names.has(a.name.toLowerCase()))) {
      out.excluded++;
      bad = true;
    }
    const y = t.album.releaseYear;
    if (era && y !== null && !isRef && ((era.from !== null && y < era.from) || (era.to !== null && y > era.to))) {
      out.year++;
      bad = true;
    }
    const a = t.artists[0]?.id ?? "";
    const n = (perArtist.get(a) ?? 0) + 1;
    perArtist.set(a, n);
    if (n > cap) {
      out.cap++;
      bad = true;
    }
    if (bad) out.tracks++;
  }
  return out;
}

export function measurePlaylist(items: PlaylistItem[], ctx: MetricContext): PlaylistMetrics {
  const { request, labels } = ctx;
  const n = items.length;
  const truthItems = items.map((i) => ({ ...i, track: ctx.truth(i.track) }));
  const tracks = truthItems.map((i) => i.track);
  const total = items.reduce((s, i) => s + i.track.durationMs, 0);

  // Duplicates
  const isrcs = items.map((i) => i.track.isrc).filter((x): x is string => !!x);
  const songs = items.map((i) => songKey(i.track.title, i.track.artists[0]?.name ?? ""));
  const versionsBySong = new Map<string, Set<string>>();
  items.forEach((i, k) => {
    const set = versionsBySong.get(songs[k]!) ?? new Set<string>();
    set.add(trackKey(i.track));
    versionsBySong.set(songs[k]!, set);
  });
  const dupSong = n - new Set(songs).size;

  // Diversity
  const perArtist = new Map<string, number>();
  const perCredit = new Map<string, number>();
  const perAlbum = new Map<string, number>();
  for (const t of tracks) {
    const a = t.artists[0]?.id ?? t.id;
    perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
    for (const c of t.artists) perCredit.set(c.id, (perCredit.get(c.id) ?? 0) + 1);
    perAlbum.set(t.album.id, (perAlbum.get(t.album.id) ?? 0) + 1);
  }
  let entropy = 0;
  for (const k of perArtist.values()) entropy -= (k / n) * Math.log(k / n);

  // Genres
  const labelGenres = labels.genres ?? [];
  const profile = uniformProfile(labelGenres);
  const fits = labelGenres.length ? tracks.map((t) => profileSimilarity(t.genres, profile)) : [];
  const families = new Set<string>([...(labels.families ?? []), ...labelGenres.map((g) => genreById(g)?.family).filter((f): f is NonNullable<typeof f> => !!f)]);
  const avoid = new Set(labels.avoidGenres ?? []);
  const realised: Record<string, number> = {};
  for (const t of tracks) for (const g of t.genres) realised[g] = (realised[g] ?? 0) + 1 / t.genres.length;

  // Constraints
  const cons = constraintViolations(items, request, labels);
  const wantVocals = labels.vocals ?? (request.advanced?.vocals && request.advanced.vocals !== "any" ? request.advanced.vocals : undefined);
  const vocalEst = tracks.map((t) => estimateVocal(t) ?? 0.6);

  // Sequencing (on ground-truth genres so both catalogue modes are judged alike)
  const seq = sequenceMetrics(truthItems);
  const shuffles = [11, 23, 37, 41, 53].map((s) => sequenceMetrics(shuffle(truthItems, rng(s))).avgTransition);
  const shuffleAvg = mean(shuffles);
  let near = 0;
  for (let i = 0; i < n; i++) for (let d = 2; d <= 3 && i - d >= 0; d++) if (tracks[i - d]!.artists[0]?.id === tracks[i]!.artists[0]?.id) near++;

  // Energy
  const energies = tracks.map((t) => estimateEnergy(t) ?? 3);
  const meanEnergy = mean(energies);
  const band = labels.energy ? BANDS[labels.energy] : null;
  const arc = labels.journey && n >= 3 ? spearman(energies, energies.map((_, i) => journeyTemplate(labels.journey!, i / (n - 1)))) : null;

  // Era, popularity
  const era = eraOf(request, labels);
  const years = tracks.map((t) => t.album.releaseYear).filter((y): y is number => y !== null);
  const pops = tracks.map((t) => t.popularity).filter((p): p is number => p !== null);

  return {
    tracks: n,
    durationMin: total / 60_000,
    durationError: Math.abs(total - request.targetDurationMs) / request.targetDurationMs,
    dupIsrc: isrcs.length - new Set(isrcs).size,
    dupSong,
    altVersions: [...versionsBySong.values()].filter((s) => s.size > 1).length,
    duplicateRate: n ? dupSong / n : 0,
    uniqueArtistRatio: n ? perArtist.size / n : 0,
    maxPerArtist: n ? Math.max(...perArtist.values()) : 0,
    maxPerArtistAnyCredit: n ? Math.max(...perCredit.values()) : 0,
    maxPerAlbum: n ? Math.max(...perAlbum.values()) : 0,
    artistEntropy: n > 1 ? entropy / Math.log(n) : 0,
    genreFit: fits.length ? mean(fits) : null,
    genreFit07: fits.length ? fits.filter((f) => f >= 0.7).length / n : null,
    familyShare: families.size && n ? tracks.filter((t) => t.genres.some((g) => families.has(genreById(g)?.family ?? ""))).length / n : null,
    avoidGenreShare: avoid.size && n ? tracks.filter((t) => t.genres.some((g) => avoid.has(g))).length / n : null,
    intentFit: Object.keys(ctx.intentGenres).length ? mean(tracks.map((t) => profileSimilarity(t.genres, ctx.intentGenres))) : 0,
    noGenreShare: n ? items.filter((i) => i.track.genres.length === 0).length / n : 0,
    genreMixL1: Object.keys(ctx.intentGenres).length ? l1(ctx.intentGenres, realised) : 0,
    explicitViolations: cons.explicit,
    excludedArtistViolations: cons.excluded,
    yearViolations: cons.year,
    artistCapViolations: cons.cap,
    vocalsViolationShare: wantVocals && n ? vocalEst.filter((v) => (wantVocals === "instrumental" ? v >= 0.5 : v < 0.35)).length / n : null,
    hardViolationShare: n ? cons.tracks / n : 0,
    adjacentSameArtist: seq.adjacentSameArtist,
    nearSameArtist: near,
    avgTransition: seq.avgTransition,
    flowGain: shuffleAvg > 0 ? 1 - seq.avgTransition / shuffleAvg : 0,
    meanEnergy,
    energyBandHit: labels.energy && n ? energyBand(meanEnergy) === labels.energy : null,
    energyInBandShare: band && n ? energies.filter((e) => e >= band[0] && e < band[1]).length / n : null,
    arcCorrelation: arc,
    eraShare: era && years.length ? years.filter((y) => (era.from === null || y >= era.from) && (era.to === null || y <= era.to)).length / years.length : null,
    meanPopularity: pops.length ? mean(pops) : null,
    deepCutShare: labels.discovery === "deep" && pops.length ? pops.filter((p) => p < 40).length / pops.length : null,
  };
}

/** A 0..1 composite used only to rank cases (worst first). Weights in docs/research/ENGINE_BASELINE.md. */
export function compositeScore(m: PlaylistMetrics): number {
  if (m.tracks === 0) return 0;
  // Context-only cases (no genre labels) are judged on energy instead.
  const genre = m.genreFit ?? m.familyShare ?? m.energyInBandShare ?? 1;
  const parts: [number, number][] = [
    [genre, 0.3],
    [1 - Math.min(1, m.durationError * 4), 0.15],
    [1 - m.hardViolationShare, 0.15],
    [m.vocalsViolationShare === null ? 1 : 1 - m.vocalsViolationShare, 0.1],
    [m.energyInBandShare ?? 1, 0.1],
    [m.avoidGenreShare === null ? 1 : 1 - m.avoidGenreShare, 0.05],
    [m.eraShare ?? 1, 0.05],
    [Math.min(1, m.uniqueArtistRatio * 1.5), 0.05],
    [1 - Math.min(1, m.duplicateRate * 5), 0.05],
  ];
  return parts.reduce((s, [v, w]) => s + v * w, 0);
}
