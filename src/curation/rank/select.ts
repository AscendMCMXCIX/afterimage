/*
  Constraints and diverse selection (curation v2).
  Hard constraints (the person's own words or controls): excluded recordings and artists, avoided
  genres, hard year ranges, and a verified vocal mismatch. A candidate whose year is unknown fails
  a hard year range: it cannot be shown to meet it. Selection then uses maximal marginal relevance
  so the list is not twenty near-identical tracks, with at most `maxPerArtist` per artist.
*/

import { GENRES, genrePairSimilarity } from "@/engine/genres";

/** A ruled-out style counts once it carries this share of a recording's genre tags (one stray vote doesn't). */
const AVOID_MIN_WEIGHT = 0.15;

/** Album framing pieces, not songs: "Intro", "Outro", "Interlude", "Skit" (alone or with a suffix). */
const NOT_A_SONG = /^(?:intro|outro|interlude|skit)(?:\s*(?:[-–:(]|\d|$)|$)/i;
import type { IntentProfile } from "../types";
import { knownGenres, type Scored } from "./score";

export interface Rejection {
  mbid: string;
  reason: "excluded-recording" | "excluded-artist" | "avoided-genre" | "outside-years" | "unknown-year" | "vocals" | "not-a-song";
}

export function applyConstraints(scored: Scored[], intent: IntentProfile): { kept: Scored[]; rejected: Rejection[] } {
  const exRec = new Set(intent.excludedRecordings);
  const exArtist = new Set(intent.excludedArtists.map((a) => a.mbid));
  // "No k-pop" also rules out its named sub-styles ("k-pop girl group").
  const avoid = new Set(Object.keys(intent.avoidGenres));
  for (const g of GENRES) if ([...avoid].some((a) => g.id.startsWith(`${a} `))) avoid.add(g.id);
  const kept: Scored[] = [];
  const rejected: Rejection[] = [];
  const anchors = new Set(intent.anchorRecordings.map((r) => r.mbid));
  for (const s of scored) {
    const r = s.candidate.recording;
    const reject = (reason: Rejection["reason"]) => rejected.push({ mbid: r.mbid, reason });
    if (exRec.has(r.mbid)) reject("excluded-recording");
    // Intros, interludes and skits under a minute aren't songs for a playlist (unless the person named one).
    else if (!anchors.has(r.mbid) && ((r.lengthMs !== null && r.lengthMs < 60_000) || NOT_A_SONG.test(r.title))) reject("not-a-song");
    else if (r.artists.some((a) => exArtist.has(a.mbid))) reject("excluded-artist");
    else if (knownGenres(s.candidate).some((t) => t.weight >= AVOID_MIN_WEIGHT && avoid.has(t.id))) reject("avoided-genre");
    else if (intent.years.hard && (intent.years.from !== null || intent.years.to !== null) && r.year === null) reject("unknown-year");
    else if (intent.years.hard && r.year !== null && ((intent.years.from !== null && r.year < intent.years.from) || (intent.years.to !== null && r.year > intent.years.to))) reject("outside-years");
    else if (intent.vocals.value === "instrumental" && intent.vocals.origin !== "ai" && s.candidate.features.vocal.status === "verified" && (s.candidate.features.vocal.value ?? 0) >= 0.5) reject("vocals");
    else kept.push(s);
  }
  return { kept, rejected };
}

function similarity(a: Scored, b: Scored): number {
  const ra = a.candidate.recording;
  const rb = b.candidate.recording;
  if (ra.artists.some((x) => rb.artists.some((y) => y.mbid === x.mbid))) return 1;
  const ga = knownGenres(a.candidate)[0]?.id;
  const gb = knownGenres(b.candidate)[0]?.id;
  const g = ga && gb ? genrePairSimilarity(ga, gb) : 0;
  const era = ra.year !== null && rb.year !== null ? Math.max(0, 1 - Math.abs(ra.year - rb.year) / 15) : 0.5;
  return 0.6 * g + 0.2 * era;
}

const titleKey = (s: Scored) =>
  `${s.candidate.recording.artists[0]?.mbid ?? ""}|${s.candidate.recording.title
    .toLowerCase()
    .replace(/\s*[([].*?[)\]]\s*/g, " ")
    .replace(/\s+-\s+.*$/, "")
    .trim()}`;

export interface SelectOptions {
  targetMs: number;
  /** 0 = pure relevance, 1 = maximum variety. */
  diversity: number;
  /** Recordings that must be included (anchors, locked items), already scored. */
  required?: Scored[];
  /** Assumed length for a recording whose length is unknown (labelled in the summary). */
  assumedLengthMs?: number;
}

export function selectDiverse(pool: Scored[], intent: IntentProfile, opts: SelectOptions): { picked: Scored[]; assumedLengths: number } {
  const assumed = opts.assumedLengthMs ?? 210_000;
  const picked: Scored[] = [];
  const perArtist = new Map<string, number>();
  const seen = new Set<string>();
  let total = 0;
  let assumedLengths = 0;
  const take = (s: Scored) => {
    picked.push(s);
    seen.add(s.candidate.recording.mbid);
    seen.add(titleKey(s));
    for (const a of s.candidate.recording.artists) perArtist.set(a.mbid, (perArtist.get(a.mbid) ?? 0) + 1);
    if (s.candidate.recording.lengthMs === null) assumedLengths++;
    total += s.candidate.recording.lengthMs ?? assumed;
  };
  for (const r of opts.required ?? []) if (!seen.has(r.candidate.recording.mbid)) take(r);

  const remaining = pool.filter((s) => !seen.has(s.candidate.recording.mbid)).sort((a, b) => b.score - a.score);
  const lambda = Math.min(1, Math.max(0, opts.diversity)) * 0.5;
  while (total < opts.targetMs && remaining.length) {
    let bestIdx = -1;
    let best = -Infinity;
    for (let i = 0; i < remaining.length && i < 300; i++) {
      const s = remaining[i]!;
      if (seen.has(titleKey(s)) || s.candidate.recording.artists.some((a) => (perArtist.get(a.mbid) ?? 0) >= intent.maxPerArtist)) continue;
      const maxSim = picked.reduce((m, p) => Math.max(m, similarity(s, p)), 0);
      const mmr = (1 - lambda) * s.score - lambda * maxSim;
      if (mmr > best) {
        best = mmr;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    // Stop when one more track would land farther past the target than stopping short of it.
    const len = remaining[bestIdx]!.candidate.recording.lengthMs ?? assumed;
    if (picked.length && total + len - opts.targetMs > opts.targetMs - total) break;
    take(remaining.splice(bestIdx, 1)[0]!);
  }
  return { picked, assumedLengths };
}
