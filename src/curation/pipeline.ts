/*
  Curation v2 pipeline: request → intent → candidates from independent data → features with
  provenance → adaptive ranking with constraints and variety → sequencing → catalogue matching.
  Pure orchestration over injected providers, so the same code runs on live MetaBrainz data, the
  demo catalogue and the evaluation harness. No Spotify import: matching is injected as `match`.
*/

import { GENRES, genreById, genrePairSimilarity } from "@/engine/genres";
import { mergeIntent, type CurationControls } from "./intent/merge";
import { parseText } from "./intent/parse";
import { disabledInterpreter, type AiInterpreter, type AiResult } from "./intent/ai";
import type { Match } from "./match/catalogue";
import { featuresFrom } from "./metadata/features";
import type { CandidateRef, MetadataProvider } from "./metadata/types";
import { applyPreferences, type PreferenceProfile } from "./preferences/profile";
import { scoreAll, type Scored } from "./rank/score";
import { applyConstraints, selectDiverse, type Rejection } from "./rank/select";
import { sequence } from "./sequence/journey";
import type { Candidate, CuratedItem, IntentProfile, Recording } from "./types";
import type { UserText } from "./user-text";

export interface CurationRequest {
  text: UserText;
  controls: CurationControls;
  targetMs: number;
  /** Context key for per-context preferences ("focus", "workout"); null for none. */
  context?: string | null;
}

export type MatchFn = (recordings: Recording[], opts: { avoidExplicit: boolean }) => Promise<Map<string, Match>>;

export interface CurationDeps {
  metadata: MetadataProvider;
  ai?: AiInterpreter;
  match?: MatchFn;
  preferences?: PreferenceProfile | null;
  now?: () => Date;
  /** Told as each stage starts (shown to the person as progress; same names as src/lib/generation-stages.ts). */
  onStage?: (stage: "understand" | "find" | "match" | "build" | "finish") => void;
}

export interface MatchedItem extends CuratedItem {
  match: Match | null;
}

export interface CurationSummary {
  durationMs: number;
  targetMs: number;
  trackCount: number;
  uniqueArtists: number;
  /** Plain-language notes about how the request was read. */
  notes: string[];
  /** What AFTERIMAGE could not do or know, stated honestly. */
  limitations: string[];
  /** How many items carry each kind of value, for the "how this was made" panel. */
  provenance: { genresVerified: number; energyEstimated: number; energyUnavailable: number; tempoVerified: number; listenersVerified: number };
  ai: AiResult["status"];
  rejected: Record<Rejection["reason"], number>;
  unmatched: number;
}

export interface CurationResult {
  /** The intent used for this run: the request with the person's music profile applied. */
  intent: IntentProfile;
  /**
   * The request alone, without the music profile. This is what a playlist stores, so that later
   * refreshes apply the profile as it is then (switched off, reset or deleted means not used).
   */
  requestIntent: IntentProfile;
  items: MatchedItem[];
  summary: CurationSummary;
  /** Ranked recordings not used, for replacements and refresh (mbids only). */
  reserve: string[];
}

const AVG_MS = 210_000;

/** MusicBrainz tag words for our genre ids (labels are what MusicBrainz uses for most genres). */
export function tagsFor(ids: string[]): string[] {
  return ids.map((id) => genreById(id)?.label.toLowerCase() ?? id.replace(/-/g, " "));
}

function popularityBand(discovery: number): [number, number] {
  if (discovery >= 0.7) return [0, 65];
  if (discovery <= 0.3) return [35, 100];
  return [0, 100];
}

/** Genres implied by moods when the request names none (e.g. "something for a rainy day"). */
function genresForMoods(intent: IntentProfile): string[] {
  const moods = intent.moods.map((m) => m.value);
  if (!moods.length) return [];
  const target = intent.energy?.value ?? null;
  return GENRES.filter((g) => !(g.id in intent.avoidGenres))
    .map((g) => ({ id: g.id, hits: g.moods.filter((m) => moods.includes(m)).length, e: target === null ? 0 : Math.abs(g.energy - target) }))
    .filter((g) => g.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.e - b.e)
    .slice(0, 4)
    .map((g) => g.id);
}

export function shouldAskAi(parsed: ReturnType<typeof parseText>, text: string): boolean {
  // The AI is only consulted when the deterministic reading leaves gaps: words it did not know,
  // or no genre and no context at all. A request the parser fully understands never costs a call.
  return text.trim().length >= 3 && (parsed.unknownTerms.length > 0 || (!Object.keys(parsed.genres).length && !parsed.contexts.length));
}

export interface RankedPool {
  kept: Scored[];
  /** Every candidate with its score, before the hard constraints (refresh checks current tracks against them). */
  scored: Scored[];
  rejected: Rejection[];
  limitations: string[];
}

/** Candidates from independent data, with features, scores and the request's hard constraints applied. */
export async function rankPool(deps: CurationDeps, intent: IntentProfile, targetMs: number, now: Date, extraRecordings: string[] = []): Promise<RankedPool> {
  const limitations: string[] = [];
  // The stored intent is reused across refreshes: never add the same note twice.
  const note = (n: string) => {
    if (!intent.notes.includes(n)) intent.notes.push(n);
  };
  const needed = Math.max(5, Math.ceil(targetMs / AVG_MS));
  const poolTarget = Math.min(300, needed * 5);
  const band = popularityBand(intent.discovery.value);
  const failures: string[] = [];
  type Meta = Awaited<ReturnType<MetadataProvider["recordings"]>> extends Map<string, infer V> ? V : never;
  const meta = new Map<string, Meta>();
  const fetchMeta = async (ids: string[]) => {
    const missing = [...new Set(ids)].filter((id) => !meta.has(id)).slice(0, Math.max(0, 400 - meta.size));
    if (!missing.length) return;
    try {
      for (const [k, v] of await deps.metadata.recordings(missing)) meta.set(k, v);
    } catch {
      failures.push("recordings");
    }
  };

  // Tracks the user named are anchors too: their artists seed candidates, and when no style was
  // named their own MusicBrainz genres stand in for one.
  const anchorIds = [...intent.anchorRecordings.map((r) => r.mbid), ...extraRecordings];
  await fetchMeta(intent.anchorRecordings.map((r) => r.mbid).slice(0, 20));
  const anchorTrackMeta = intent.anchorRecordings.map((r) => meta.get(r.mbid)).filter((m): m is Meta => !!m);
  const seedArtists = [...new Set([...intent.anchorArtists.map((a) => a.mbid), ...anchorTrackMeta.flatMap((m) => m.recording.artists.map((a) => a.mbid))])].slice(0, 4);

  let scoringIntent = intent;
  let genreIds = Object.entries(intent.genres)
    .sort((a, b) => b[1].value - a[1].value)
    .map(([g]) => g);
  if (!genreIds.length && anchorTrackMeta.length) {
    const weights = new Map<string, number>();
    for (const m of anchorTrackMeta) for (const t of featuresFrom(m).genres.value ?? []) if (t.known && !(t.id in intent.avoidGenres)) weights.set(t.id, (weights.get(t.id) ?? 0) + t.weight);
    genreIds = [...weights.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);
    if (genreIds.length) {
      scoringIntent = { ...intent, genres: Object.fromEntries(genreIds.map((g) => [g, { value: 0.6, origin: "default" as const }])) };
      note(`Styles taken from the tracks you named (MusicBrainz): ${genreIds.map((g) => genreById(g)?.label ?? g).join(", ")}.`);
    }
  }
  if (!genreIds.length && !seedArtists.length) {
    genreIds = genresForMoods(intent);
    if (genreIds.length) note(`No style was named, so these fit the mood: ${genreIds.map((g) => genreById(g)?.label ?? g).join(", ")}.`);
  }

  const refs: CandidateRef[] = [];
  const gather = async (fn: () => Promise<CandidateRef[]>) => {
    try {
      refs.push(...(await fn()));
    } catch {
      failures.push("candidates");
    }
  };
  const evaluate = async () => {
    const via = new Map<string, string[]>();
    for (const r of refs) via.set(r.mbid, [...(via.get(r.mbid) ?? []), r.via]);
    await fetchMeta([...anchorIds, ...via.keys()]);
    const wanted = new Set([...anchorIds, ...via.keys()]);
    const candidates: Candidate[] = [...meta.values()].filter((m) => wanted.has(m.recording.mbid)).map((m) => ({ recording: m.recording, features: featuresFrom(m), via: via.get(m.recording.mbid) ?? ["anchor"] }));
    const scored = scoreAll(candidates, scoringIntent, { thisYear: now.getUTCFullYear() });
    return { scored, ...applyConstraints(scored, intent) };
  };

  for (const a of seedArtists) await gather(() => deps.metadata.candidatesNearArtist(a, { count: Math.ceil(poolTarget / Math.max(1, seedArtists.length)), popularity: [0, 100] }));
  for (let i = 0; i < Math.min(genreIds.length, 4); i += 2) await gather(() => deps.metadata.candidatesForTags(tagsFor(genreIds.slice(i, i + 2)), { count: Math.min(100, poolTarget), popularity: band }));
  let res = await evaluate();
  // Widen when the pool can't fill the playlist once the artist cap is applied (counting
  // recordings alone misses a pool from three artists): the popularity band, then neighbours.
  if (usableCount(res.kept, intent.maxPerArtist) < needed * 1.5 && genreIds.length) {
    // A popularity the user asked for ("deep cuts", "hits") is kept while widening.
    const wideBand: [number, number] = intent.discovery.origin === "default" ? [0, 100] : band;
    await gather(() => deps.metadata.candidatesForTags(tagsFor(genreIds.slice(0, 3)), { count: 100, popularity: wideBand }));
    // Neighbours are styles nobody asked for: leave out any close to one the user ruled out.
    const avoided = Object.keys(intent.avoidGenres);
    const neighbours = genreIds.flatMap((g) => genreById(g)?.neighbours ?? []).filter((g) => !genreIds.includes(g) && !avoided.some((a) => genrePairSimilarity(g, a) >= 0.75));
    const uniqueNeighbours = [...new Set(neighbours)];
    for (let i = 0; i < Math.min(uniqueNeighbours.length, 6); i += 3) await gather(() => deps.metadata.candidatesForTags(tagsFor(uniqueNeighbours.slice(i, i + 3)), { count: 100, popularity: wideBand }));
    res = await evaluate();
    if (uniqueNeighbours.length) note(`Few tracks matched exactly, so neighbouring styles were added: ${uniqueNeighbours.slice(0, 6).map((g) => genreById(g)?.label ?? g).join(", ")}.`);
  }
  if (failures.includes("candidates")) limitations.push("An open music database did not answer in time, so fewer candidates were considered.");
  if (failures.includes("recordings")) limitations.push("Some track details could not be fetched from the open music databases.");
  if (!genreIds.length && !seedArtists.length) limitations.push("The request named no style, mood or artist AFTERIMAGE could use. Add a genre, a mood or an artist.");
  return { kept: res.kept, scored: res.scored, rejected: res.rejected, limitations };
}

/** How many of these recordings fit once no artist may appear more than `cap` times. */
export function usableCount(pool: Scored[], cap: number): number {
  const per = new Map<string, number>();
  let n = 0;
  for (const s of pool) {
    const artists = s.candidate.recording.artists.map((a) => a.mbid);
    if (artists.some((a) => (per.get(a) ?? 0) >= cap)) continue;
    for (const a of artists) per.set(a, (per.get(a) ?? 0) + 1);
    n++;
  }
  return n;
}

export async function curate(deps: CurationDeps, req: CurationRequest): Promise<CurationResult> {
  const now = (deps.now ?? (() => new Date()))();
  const limitations: string[] = [];
  deps.onStage?.("understand");
  const parsed = parseText(req.text, now);
  const ai = deps.ai ?? disabledInterpreter;
  const aiRes: AiResult = shouldAskAi(parsed, req.text) ? await ai.interpret(req.text) : { hints: null, status: "off", costUsd: 0 };
  const requestIntent = mergeIntent(req.controls, parsed, aiRes.hints);
  let intent = requestIntent;
  if (deps.preferences) intent = applyPreferences(structuredClone(requestIntent), deps.preferences, req.context ?? null);

  deps.onStage?.("find");
  const pool = await rankPool(deps, intent, req.targetMs, now);
  const { kept, rejected } = pool;
  limitations.push(...pool.limitations);
  const anchorIds = intent.anchorRecordings.map((r) => r.mbid);
  const required = kept.filter((s) => anchorIds.includes(s.candidate.recording.mbid));
  let { picked } = selectDiverse(kept, intent, { targetMs: req.targetMs, diversity: 0.6, required });
  const assumed = picked.filter((p) => p.candidate.recording.lengthMs === null).length;
  if (assumed) limitations.push(`${assumed} track lengths are unknown, so the total time is approximate.`);

  // Catalogue matching: unmatched recordings are dropped and the slot refilled from the reserve.
  let matches = new Map<string, Match>();
  let unmatched = 0;
  if (deps.match) {
    deps.onStage?.("match");
    const tried = new Set<string>();
    for (let round = 0; round < 3; round++) {
      const toTry = picked.filter((p) => !tried.has(p.candidate.recording.mbid));
      if (!toTry.length) break;
      toTry.forEach((p) => tried.add(p.candidate.recording.mbid));
      const found = await deps.match(
        toTry.map((p) => p.candidate.recording),
        { avoidExplicit: intent.explicit === "avoid" },
      );
      for (const [k, v] of found) matches.set(k, v);
      const keep = picked.filter((p) => matches.has(p.candidate.recording.mbid));
      unmatched += picked.length - keep.length;
      if (keep.length === picked.length) break;
      const pool = kept.filter((s) => !tried.has(s.candidate.recording.mbid));
      picked = selectDiverse(pool, intent, { targetMs: req.targetMs, diversity: 0.6, required: keep }).picked;
    }
    picked = picked.filter((p) => matches.has(p.candidate.recording.mbid));
    if (unmatched) limitations.push(`${unmatched} chosen tracks were not found on Spotify and were replaced.`);
  } else {
    matches = new Map();
  }
  if (intent.explicit === "avoid" && !deps.match) limitations.push("Explicit content can only be checked once tracks are matched on Spotify.");

  deps.onStage?.("build");
  const { ordered, note } = sequence({ items: picked, journey: intent.journey.value, centre: intent.energy?.value ?? null });
  if (note) limitations.push(note);
  if (intent.journey.value !== "steady") intent.notes.push(`Ordered to ${intent.journey.value === "wind-down" ? "wind down" : intent.journey.value === "build" ? "build up" : intent.journey.value === "peak" ? "peak in the middle" : "rise and fall"}, using energy estimated from genres.`);

  const durationMs = ordered.reduce((s, p) => s + (p.candidate.recording.lengthMs ?? AVG_MS), 0);
  if (durationMs < req.targetMs * 0.85) limitations.push("Not enough suitable tracks were found to fill the full length.");
  const items: MatchedItem[] = ordered.map((s) => ({ recording: s.candidate.recording, features: s.candidate.features, score: s.score, reasons: s.reasons, locked: false, pinned: false, match: matches.get(s.candidate.recording.mbid) ?? null }));
  const used = new Set(items.map((i) => i.recording.mbid));
  const reserve = kept
    .filter((s) => !used.has(s.candidate.recording.mbid))
    .sort((a, b) => b.score - a.score)
    .slice(0, 60)
    .map((s) => s.candidate.recording.mbid);
  const rejectedCounts = rejected.reduce(
    (acc, r) => ({ ...acc, [r.reason]: (acc[r.reason] ?? 0) + 1 }),
    {} as Record<Rejection["reason"], number>,
  );

  return {
    intent,
    requestIntent: { ...requestIntent, notes: [...intent.notes] },
    items,
    reserve,
    summary: {
      durationMs,
      targetMs: req.targetMs,
      trackCount: items.length,
      uniqueArtists: new Set(items.flatMap((i) => i.recording.artists.map((a) => a.mbid))).size,
      notes: intent.notes,
      limitations,
      provenance: {
        genresVerified: items.filter((i) => i.features.genres.status === "verified").length,
        energyEstimated: items.filter((i) => i.features.energy.status === "estimated").length,
        energyUnavailable: items.filter((i) => i.features.energy.status === "unavailable").length,
        tempoVerified: items.filter((i) => i.features.tempo.status === "verified").length,
        listenersVerified: items.filter((i) => i.features.listeners.status === "verified").length,
      },
      ai: aiRes.status,
      rejected: rejectedCounts,
      unmatched,
    },
  };
}

export type { Scored };
