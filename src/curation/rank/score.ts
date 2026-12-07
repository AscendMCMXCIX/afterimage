/*
  Adaptive ranking (curation v2). Each candidate gets component scores from independent features,
  combined with weights that follow the request: a request that names genres weighs genre fit
  most; an activity weighs energy; named artists weigh closeness to them. Estimated features count
  in proportion to their confidence; unavailable features are neutral (0.5), never guessed.
*/

import { genreById, genrePairSimilarity } from "@/engine/genres";
import type { Candidate, IntentProfile } from "../types";

export interface ScoreParts {
  genre: number;
  mood: number;
  energy: number;
  vocal: number;
  era: number;
  popularity: number;
  anchor: number;
}

export type Weights = ScoreParts;

export interface Scored {
  candidate: Candidate;
  score: number;
  parts: ScoreParts;
  reasons: string[];
}

const NEUTRAL = 0.5;

/** Blends a feature score toward neutral by its confidence. */
const trust = (score: number, confidence: number) => NEUTRAL + (score - NEUTRAL) * Math.min(1, Math.max(0, confidence));

export function knownGenres(c: Candidate): { id: string; weight: number }[] {
  return (c.features.genres.value ?? []).filter((t) => t.known);
}

export function genreFit(c: Candidate, intent: IntentProfile): number {
  const wanted = Object.entries(intent.genres);
  const have = knownGenres(c);
  if (!wanted.length) return NEUTRAL;
  if (!have.length) return 0.2;
  let total = 0;
  let wsum = 0;
  let peak = 0;
  for (const [g, w] of wanted) {
    let best = 0;
    for (const t of have) best = Math.max(best, genrePairSimilarity(t.id, g) * (0.6 + 0.4 * t.weight));
    total += w.value * best;
    wsum += w.value;
    peak = Math.max(peak, best * Math.min(1, 0.5 + w.value));
  }
  return Math.min(1, Math.max(total / (wsum || 1), peak * 0.9));
}

function moodFit(c: Candidate, intent: IntentProfile): number {
  if (!intent.moods.length) return NEUTRAL;
  const moods = new Set(knownGenres(c).slice(0, 4).flatMap((t) => genreById(t.id)?.moods ?? []));
  if (!moods.size) return NEUTRAL;
  const hits = intent.moods.filter((m) => moods.has(m.value)).length;
  return trust(Math.min(1, 0.3 + hits / intent.moods.length), 0.5);
}

function energyFit(c: Candidate, target: number | null): number {
  const e = c.features.energy;
  if (target === null || e.value === null) return NEUTRAL;
  return trust(1 - Math.abs(e.value - target) / 4, e.confidence * 1.6);
}

function vocalFit(c: Candidate, intent: IntentProfile): number {
  const v = c.features.vocal;
  if (intent.vocals.value === "any" || v.value === null) return NEUTRAL;
  const want = intent.vocals.value === "instrumental" ? 0 : 1;
  return trust(1 - Math.abs(v.value - want), v.confidence * 1.4);
}

function eraFit(c: Candidate, intent: IntentProfile, thisYear: number): number {
  const y = c.recording.year;
  const { from, to } = intent.years;
  if (y === null) return NEUTRAL;
  let s = NEUTRAL;
  if (from !== null || to !== null) {
    const lo = from ?? -Infinity;
    const hi = to ?? Infinity;
    s = y >= lo && y <= hi ? 1 : Math.max(0, 1 - Math.min(Math.abs(y - lo), Math.abs(y - hi)) / 10);
  }
  if (intent.preferRecent) s = Math.max(s * 0.5, Math.max(0, 1 - (thisYear - y) / 6));
  return s;
}

/** Popularity: how close the candidate's listener rank is to what the discovery setting asks for. */
function popularityFit(c: Candidate, rank: Map<string, number>, discovery: number): number {
  const r = rank.get(c.recording.mbid);
  if (r === undefined) return NEUTRAL;
  const target = 1 - discovery;
  return 1 - Math.abs(r - target);
}

function anchorFit(c: Candidate, intent: IntentProfile): number {
  if (!intent.anchorArtists.length) return NEUTRAL;
  const ids = new Set(intent.anchorArtists.map((a) => a.mbid));
  if (c.recording.artists.some((a) => ids.has(a.mbid))) return 1;
  if (c.via.some((v) => v.startsWith("near-artist:") && ids.has(v.slice(12)))) return 0.8;
  return 0.25;
}

export function adaptiveWeights(intent: IntentProfile): Weights {
  const w: Weights = { genre: 1, mood: 0.4, energy: 0.4, vocal: 0.3, era: 0.3, popularity: 0.3, anchor: 0.3 };
  const genreOrigins = Object.values(intent.genres).map((g) => g.origin);
  if (genreOrigins.includes("explicit")) w.genre = 1.6;
  else if (!genreOrigins.length) w.genre = 0.2;
  if (intent.anchorArtists.length) w.anchor = genreOrigins.length ? 0.9 : 1.4;
  if (intent.energy?.origin === "explicit") w.energy = 1;
  else if (intent.energy) w.energy = 0.6;
  if (intent.vocals.value !== "any") w.vocal = intent.vocals.origin === "explicit" ? 1 : 0.6;
  if (intent.moods.length) w.mood = 0.6;
  if (intent.years.origin !== "default" || intent.preferRecent) w.era = intent.years.hard ? 0.4 : 0.8;
  if (intent.discovery.origin !== "default") w.popularity = 0.8;
  return w;
}

export function scoreAll(candidates: Candidate[], intent: IntentProfile, opts: { thisYear: number }): Scored[] {
  // Listener rank 0..1 within the pool (log scale), from independent popularity only.
  const withListeners = candidates.filter((c) => c.features.listeners.value !== null).sort((a, b) => (a.features.listeners.value ?? 0) - (b.features.listeners.value ?? 0));
  const rank = new Map(withListeners.map((c, i) => [c.recording.mbid, withListeners.length > 1 ? i / (withListeners.length - 1) : 0.5]));
  const weights = adaptiveWeights(intent);
  const wsum = Object.values(weights).reduce((a, b) => a + b, 0);
  const target = intent.energy?.value ?? null;
  const anchorNames = new Map(intent.anchorArtists.map((a) => [a.mbid, a.name]));

  return candidates.map((c) => {
    const parts: ScoreParts = {
      genre: genreFit(c, intent),
      mood: moodFit(c, intent),
      energy: energyFit(c, target),
      vocal: vocalFit(c, intent),
      era: eraFit(c, intent, opts.thisYear),
      popularity: popularityFit(c, rank, intent.discovery.value),
      anchor: anchorFit(c, intent),
    };
    let score = (Object.keys(parts) as (keyof ScoreParts)[]).reduce((s, k) => s + parts[k] * weights[k], 0) / wsum;
    // "less X": a light penalty, not an exclusion.
    const soft = knownGenres(c).filter((t) => intent.genres[t.id]?.value !== undefined && intent.genres[t.id]!.value <= 0.15);
    if (soft.length) score *= 0.85;
    const reasons: string[] = [];
    const top = knownGenres(c)
      .filter((t) => Object.keys(intent.genres).some((g) => genrePairSimilarity(t.id, g) >= 0.75))
      .slice(0, 2)
      .map((t) => genreById(t.id)?.label ?? t.id);
    if (top.length) reasons.push(`Tagged ${top.join(" and ")} on MusicBrainz`);
    const anchorVia = c.via.find((v) => v.startsWith("near-artist:") || v.startsWith("artist:"));
    if (anchorVia) {
      const id = anchorVia.slice(anchorVia.indexOf(":") + 1);
      const name = anchorNames.get(id);
      if (name) reasons.push(anchorVia.startsWith("artist:") ? `By ${name}, whom you named` : `Listeners of ${name} also play this (ListenBrainz)`);
    }
    if (target !== null && c.features.energy.value !== null && Math.abs(c.features.energy.value - target) <= 0.8) reasons.push("Energy fits (estimated from its genres)");
    if (intent.discovery.value >= 0.7 && (rank.get(c.recording.mbid) ?? 1) < 0.35) reasons.push("A less-played pick (ListenBrainz listeners)");
    return { candidate: c, score: Math.round(score * 1000) / 1000, parts, reasons };
  });
}
