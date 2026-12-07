import "server-only";
import { PAID_AI_APIS_ALLOWED } from "../ai-policy";
import { eq } from "drizzle-orm";
import { findGenre, genreById } from "@/engine/genres";
import type { GenerationRequest, IdentityProfile, PlaylistDraft, PlaylistItem, Track } from "@/lib/playlist-types";
import type { StageReporter } from "@/lib/generation-stages";
import { clampCurationState, curationStateSchema, type CurationState } from "@/lib/curation-state";
import type { CatalogSource } from "@/providers/types";
import { createAiInterpreter, disabledInterpreter, type AiInterpreter } from "@/curation/intent/ai";
import type { CurationControls } from "@/curation/intent/merge";
import { CONTEXT_RULES } from "@/curation/intent/lexicon";
import { parseText } from "@/curation/intent/parse";
import { brainzProvider } from "@/curation/metadata/brainz";
import { cachedProvider } from "@/curation/metadata/cache";
import type { MetadataProvider } from "@/curation/metadata/types";
import { curate, rankPool, type CurationResult } from "@/curation/pipeline";
import { applyPreferences, CONTEXT_KEYS, emptyProfile, recordNotForMe, sanitiseProfile, type PreferenceProfile } from "@/curation/preferences/profile";
import { planRefresh, type CurrentItem } from "@/curation/refresh/plan";
import { scoreAll } from "@/curation/rank/score";
import { sequence as orderByJourney } from "@/curation/sequence/journey";
import { featuresFrom } from "@/curation/metadata/features";
import { CircuitBreaker } from "@/curation/reliability";
import { fromUserInput } from "@/curation/user-text";
import type { ArtistCredit, IntentProfile, Recording } from "@/curation/types";
import { db, schema } from "../db";
import { anthropicConfigured, env, isDemoMode } from "../env";
import type { FeatureFlags } from "../settings";
import type { AiCall } from "@/curation/intent/ai";
import { dbAiBudget } from "./ai-budget";
import { dbMetadataCache } from "./cache";
import { demoMbid, demoMetadataProvider } from "./demo-metadata";
import { catalogueMatcher } from "./match";

/*
  Server side of curation v2 (docs/CURATION_ENGINE.md): builds the providers, turns the create
  form's request into a v2 request, runs the pipeline, matches on the catalogue and returns the
  same draft shape the editor already uses. Spotify-sourced references (tracks, albums, playlists
  or artists picked from Spotify search) are deliberately not used as musical input.
*/

const MBID = /^[0-9a-f-]{36}$/;
const AI_BREAKER = new CircuitBreaker("AI interpreter", { failureThreshold: 3, cooldownMs: 5 * 60_000 });
let liveProvider: MetadataProvider | null = null;

export const ATTRIBUTION = "Music data: MusicBrainz and ListenBrainz (CC0); genre tags from MusicBrainz (CC BY-NC-SA 3.0).";

export function metadataProvider(): MetadataProvider {
  if (isDemoMode()) return demoMetadataProvider();
  liveProvider ??= cachedProvider(brainzProvider(), dbMetadataCache);
  return liveProvider;
}

function aiInterpreter(flags: FeatureFlags): AiInterpreter {
  // The owner's policy: no paid AI APIs, whatever the flags or environment say (src/server/ai-policy.ts).
  if (!PAID_AI_APIS_ALLOWED) return disabledInterpreter;
  const key = env().ANTHROPIC_API_KEY;
  if (!flags.curationV2 || !flags.aiInterpreter || !key || !anthropicConfigured() || flags.aiDailyBudgetUsd <= 0) return disabledInterpreter;
  // The SDK is loaded only when this path can run (paid AI is off by policy), so it costs nothing
  // on the pages that use the curation engine.
  let call: Promise<AiCall> | null = null;
  const lazyCall: AiCall = async (args) => {
    call ??= import("./anthropic").then((m) => m.anthropicCall(key));
    return (await call)(args);
  };
  return createAiInterpreter({ call: lazyCall, budget: dbAiBudget(flags.aiDailyBudgetUsd), model: env().AFTERIMAGE_AI_MODEL, breaker: AI_BREAKER });
}

export async function loadPreferences(userId: string | null): Promise<PreferenceProfile | null> {
  if (!userId) return null;
  const [row] = await db().select({ profile: schema.userPreferences.profile }).from(schema.userPreferences).where(eq(schema.userPreferences.userId, userId)).limit(1);
  return row ? sanitiseProfile(row.profile) : null;
}

/** The words the person typed or picked from our genre and mood chips. */
export function requestText(request: GenerationRequest): string {
  return request.references
    .filter((r) => r.kind === "text" || r.kind === "genre" || r.kind === "mood")
    .map((r) => r.label)
    .join(", ")
    .slice(0, 500);
}

const isIndependentId = (id: string | undefined, demo: boolean) => !!id && (MBID.test(id) || (demo && id.startsWith("dart_")));

export function toControls(request: GenerationRequest, demo: boolean): { controls: CurationControls; ignoredReferences: number; catalogueExclusions: Set<string> } {
  const a = request.advanced ?? {};
  const anchorArtists: ArtistCredit[] = [];
  let ignored = 0;
  for (const r of request.references) {
    if (r.kind === "artist" && (r.source === "musicbrainz" || demo) && isIndependentId(r.id, demo)) anchorArtists.push({ mbid: demo && !MBID.test(r.id!) ? demoMbid(r.id!) : r.id!, name: r.label });
    else if (r.kind !== "text" && r.kind !== "genre" && r.kind !== "mood") ignored++;
  }
  const excludedArtists: ArtistCredit[] = [];
  const catalogueExclusions = new Set<string>();
  for (const x of a.excludedArtists ?? []) {
    if (MBID.test(x.id)) excludedArtists.push({ mbid: x.id, name: x.name });
    else if (demo) excludedArtists.push({ mbid: demoMbid(x.id), name: x.name });
    else catalogueExclusions.add(x.id);
  }
  const genres = (a.genres ?? []).map((g) => findGenre(g)?.id).filter((g): g is string => !!g);
  return {
    controls: {
      genres,
      moods: a.moods,
      energy: a.energy ?? null,
      vocals: a.vocals,
      discovery: a.discovery === undefined ? null : a.discovery / 100,
      maxPerArtist: a.maxPerArtist,
      explicit: a.explicit,
      yearFrom: a.yearFrom ?? null,
      yearTo: a.yearTo ?? null,
      anchorArtists,
      excludedArtists,
    },
    ignoredReferences: ignored,
    catalogueExclusions,
  };
}

function contextOf(text: string): string | null {
  const contexts = parseText(text).contexts;
  return contexts.find((c) => (CONTEXT_KEYS as readonly string[]).includes(c)) ?? null;
}

const AVG_MS = 210_000;

/** A v1-shaped identity built from v2 data only, so the editor and its tools keep working. */
export function identityFrom(intent: IntentProfile, items: { recording: Recording; energy: number | null; explicit: boolean }[], now: Date): IdentityProfile {
  const genres: Record<string, number> = {};
  const entries = Object.entries(intent.genres).filter(([g]) => genreById(g));
  const total = entries.reduce((s, [, w]) => s + w.value, 0) || 1;
  for (const [g, w] of entries) genres[g] = Math.round((w.value / total) * 1000) / 1000;
  const energies = items.map((i) => i.energy).filter((e): e is number => e !== null);
  const mean = energies.length ? energies.reduce((a, b) => a + b, 0) / energies.length : 3;
  const spread = energies.length ? Math.sqrt(energies.reduce((s, e) => s + (e - mean) ** 2, 0) / energies.length) : 1;
  const years = items.map((i) => i.recording.year).filter((y): y is number => y !== null).sort((a, b) => a - b);
  return {
    genres,
    anchorArtists: [],
    energy: { mean: Math.round(mean * 100) / 100, spread: Math.round(spread * 100) / 100 },
    years: { median: years.length ? years[Math.floor(years.length / 2)]! : null, from: intent.years.from, to: intent.years.to },
    explicitShare: items.length ? items.filter((i) => i.explicit).length / items.length : 0,
    vocals: intent.vocals.value,
    avgDurationMs: items.length ? Math.round(items.reduce((s, i) => s + (i.recording.lengthMs ?? AVG_MS), 0) / items.length) : AVG_MS,
    createdAt: now.toISOString(),
    version: 1,
  };
}

function itemsFrom(result: CurationResult, tracks: Map<string, Track>): { items: PlaylistItem[]; recordings: Record<string, string> } {
  const items: PlaylistItem[] = [];
  const recordings: Record<string, string> = {};
  for (const i of result.items) {
    const t = i.match ? tracks.get(i.match.catalogueId) : undefined;
    if (!t || recordings[t.id]) continue;
    recordings[t.id] = i.recording.mbid;
    items.push({ track: t, locked: false, pinned: false, reason: i.reasons.slice(0, 2).join("; ").slice(0, 300) || "Fits your request." });
  }
  return { items, recordings };
}

export interface V2Context {
  source: CatalogSource;
  userId: string | null;
  flags: FeatureFlags;
}

/** Drop genre ids that are not in the taxonomy (a draft's state comes back from the browser). */
function knownGenresOnly(intent: IntentProfile): IntentProfile {
  const keep = <V>(r: Record<string, V>) => Object.fromEntries(Object.entries(r).filter(([g]) => genreById(g)));
  return { ...intent, genres: keep(intent.genres), avoidGenres: keep(intent.avoidGenres) };
}

/** Clamp to the schema's limits, then validate, so what is stored can always be saved and sent back. */
export function checkedState(s: CurationState): CurationState {
  const parsed = curationStateSchema.safeParse(clampCurationState(s));
  if (!parsed.success) throw new Error("Curation state failed validation after clamping.");
  return parsed.data;
}

export async function generateV2(ctx: V2Context, request: GenerationRequest, onStage?: StageReporter): Promise<PlaylistDraft> {
  const demo = ctx.source.id === "demo";
  const now = new Date();
  const text = requestText(request);
  const { controls, ignoredReferences, catalogueExclusions } = toControls(request, demo);
  const matcher = catalogueMatcher(ctx.source, { maxCalls: 70, excludedCatalogueArtistIds: catalogueExclusions });
  const preferences = await loadPreferences(ctx.userId);
  const context = contextOf(text);
  const result = await curate(
    { metadata: metadataProvider(), ai: aiInterpreter(ctx.flags), match: matcher.match, preferences, now: () => now, onStage },
    { text: fromUserInput(text), controls, targetMs: request.targetDurationMs, context },
  );
  const { items, recordings } = itemsFrom(result, matcher.tracks);
  const limitations = [...result.summary.limitations];
  if (ignoredReferences) limitations.unshift(`${ignoredReferences} reference${ignoredReferences === 1 ? " was" : "s were"} picked from Spotify and not used: this engine takes artists from the open music database search, so Spotify data never shapes its choices.`);
  if (matcher.stoppedEarly()) limitations.push("Spotify's search limit was reached, so some chosen tracks could not be looked up.");
  const durationMs = items.reduce((s, i) => s + i.track.durationMs, 0);
  const energyArc = result.items.filter((i) => i.match && recordings[i.match.catalogueId]).map((i) => i.features.energy.value ?? 3);
  const state = checkedState({ version: 2, intent: result.requestIntent, recordings, recentlyRemoved: [], text, context });
  const identity = identityFrom(
    result.intent,
    result.items.filter((i) => i.match).map((i) => ({ recording: i.recording, energy: i.features.energy.value, explicit: i.match!.explicit })),
    now,
  );
  const p = result.summary.provenance;
  return {
    name: request.name,
    description: "Made with AFTERIMAGE from open music data.",
    targetDurationMs: request.targetDurationMs,
    items,
    request: { ...request, curation: state },
    identity,
    summary: {
      trackCount: items.length,
      durationMs,
      targetDurationMs: request.targetDurationMs,
      uniqueArtists: new Set(items.map((i) => i.track.artists[0]?.id)).size,
      topGenres: Object.entries(result.intent.genres)
        .sort((a, b) => b[1].value - a[1].value)
        .slice(0, 4)
        .map(([g]) => genreById(g)?.label ?? g),
      energyArc,
      notes: [...result.summary.notes, `Genres verified from MusicBrainz tags for ${p.genresVerified} of ${result.items.length} tracks; energy is estimated from genres; tempo and key are not known.`],
      limitations: [...limitations, ATTRIBUTION],
    },
    provider: ctx.source.id,
  };
}

export interface RefreshV2Input {
  items: PlaylistItem[];
  state: CurationState;
  targetDurationMs: number;
  rotationPercent: number;
}

export async function refreshV2(ctx: V2Context, input: RefreshV2Input): Promise<{ items: PlaylistItem[]; notes: string[]; state: CurationState }> {
  const now = new Date();
  const preferences = await loadPreferences(ctx.userId);
  let intent = input.state.intent as IntentProfile;
  if (preferences) intent = applyPreferences(intent, preferences, input.state.context);
  const metadata = metadataProvider();
  const byMbid = new Map<string, PlaylistItem>();
  const current: CurrentItem[] = input.items.map((it) => {
    const mbid = input.state.recordings[it.track.id];
    // A track added outside AFTERIMAGE has no recording: it is kept where it is, never judged.
    const key = mbid ?? `catalogue:${it.track.id}`;
    byMbid.set(key, it);
    return { mbid: key, artistMbids: [], locked: it.locked || !mbid, pinned: it.pinned };
  });
  const known = current.filter((c) => !c.mbid.startsWith("catalogue:")).map((c) => c.mbid);
  const pool = await rankPool({ metadata, now: () => now }, intent, input.targetDurationMs, now, known);
  const scoredCurrent = new Map(pool.scored.filter((s) => known.includes(s.candidate.recording.mbid)).map((s) => [s.candidate.recording.mbid, s]));
  for (const c of current) c.artistMbids = scoredCurrent.get(c.mbid)?.candidate.recording.artists.map((a) => a.mbid) ?? [];
  const lengths = new Map(pool.scored.map((s) => [s.candidate.recording.mbid, s.candidate.recording.lengthMs ?? AVG_MS]));
  const plan = planRefresh(intent, current, scoredCurrent, pool.kept, {
    rotation: input.rotationPercent / 100,
    recentlyUsed: input.state.recentlyRemoved,
    targetMs: input.targetDurationMs,
    lengthOf: (m) => byMbid.get(m)?.track.durationMs ?? lengths.get(m) ?? AVG_MS,
  });
  if (plan.unchanged) return { items: input.items, notes: plan.explanation, state: input.state };

  const added = plan.changes.filter((c) => c.kind === "added").map((c) => c.mbid);
  const recs = pool.kept.filter((s) => added.includes(s.candidate.recording.mbid)).map((s) => s.candidate.recording);
  const matcher = catalogueMatcher(ctx.source, { maxCalls: 40 });
  const matches = await matcher.match(recs, { avoidExplicit: intent.explicit === "avoid" });
  const reasons = new Map(plan.changes.filter((c) => c.kind === "added").map((c) => [c.mbid, c.reason]));
  const recordings: Record<string, string> = {};
  const items: PlaylistItem[] = [];
  let unmatched = 0;
  for (const m of plan.order) {
    const existing = byMbid.get(m);
    if (existing) {
      items.push(existing);
      if (!m.startsWith("catalogue:")) recordings[existing.track.id] = m;
      continue;
    }
    const match = matches.get(m);
    const t = match ? matcher.tracks.get(match.catalogueId) : undefined;
    if (!t || recordings[t.id]) {
      unmatched++;
      continue;
    }
    recordings[t.id] = m;
    items.push({ track: t, locked: false, pinned: false, reason: (reasons.get(m) ?? "Added: fits this playlist.").replace(/^Added: /, "").slice(0, 300) });
  }
  const removed = plan.changes.filter((c) => c.kind === "removed").map((c) => c.mbid);
  const notes = [...plan.explanation];
  if (unmatched) notes.push(`${unmatched} new picks were not found on Spotify, so the playlist is a little shorter this time.`);
  const state = checkedState({ ...input.state, recordings, recentlyRemoved: [...input.state.recentlyRemoved.filter((r) => !removed.includes(r)), ...removed] });
  return { items, notes, state };
}

/** Context labels for the preferences page. */
export const CONTEXT_LABELS: Record<string, string> = Object.fromEntries(CONTEXT_RULES.filter((r) => (CONTEXT_KEYS as readonly string[]).includes(r.id)).map((r) => [r.id, r.phrases[0] ?? r.id]));

/** Replacement suggestions for one slot, from the playlist's stored intent (v2 only). */
export async function replacementsV2(ctx: V2Context, input: { items: PlaylistItem[]; index: number; state: CurationState; targetDurationMs: number }): Promise<{ track: Track; reason: string }[]> {
  const now = new Date();
  const preferences = await loadPreferences(ctx.userId);
  let intent = knownGenresOnly(input.state.intent as IntentProfile);
  if (preferences) intent = applyPreferences(intent, preferences, input.state.context);
  const inPlaylist = new Set(input.items.map((i) => input.state.recordings[i.track.id]).filter((m): m is string => !!m));
  const pool = await rankPool({ metadata: metadataProvider(), now: () => now }, intent, input.targetDurationMs, now, [...inPlaylist]);
  const replacing = input.state.recordings[input.items[input.index]?.track.id ?? ""];
  const perArtist = new Map<string, number>();
  for (const s of pool.scored) if (inPlaylist.has(s.candidate.recording.mbid) && s.candidate.recording.mbid !== replacing) for (const a of s.candidate.recording.artists) perArtist.set(a.mbid, (perArtist.get(a.mbid) ?? 0) + 1);
  const picks = pool.kept
    .filter((s) => !inPlaylist.has(s.candidate.recording.mbid) && !input.state.recentlyRemoved.includes(s.candidate.recording.mbid))
    .filter((s) => s.candidate.recording.artists.every((a) => (perArtist.get(a.mbid) ?? 0) < intent.maxPerArtist))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
  const matcher = catalogueMatcher(ctx.source, { maxCalls: 16 });
  const matches = await matcher.match(
    picks.map((p) => p.candidate.recording),
    { avoidExplicit: intent.explicit === "avoid" },
  );
  const out: { track: Track; reason: string }[] = [];
  const have = new Set(input.items.map((i) => i.track.id));
  for (const p of picks) {
    const m = matches.get(p.candidate.recording.mbid);
    const t = m ? matcher.tracks.get(m.catalogueId) : undefined;
    if (t && !have.has(t.id)) out.push({ track: t, reason: p.reasons[0] ?? "Fits this playlist." });
    if (out.length >= 5) break;
  }
  return out;
}

/**
 * The curation state after a reviewed proposal is applied: the stored intent is kept as it was, and
 * the recordings map keeps only tracks that are in the new list (old entries first, then the proposal's).
 */
export function nextCurationState(stored: CurationState, items: PlaylistItem[], proposed: { recordings: Record<string, string>; recentlyRemoved: string[] }): CurationState {
  const recordings: Record<string, string> = {};
  for (const it of items) {
    const mbid = stored.recordings[it.track.id] ?? proposed.recordings[it.track.id];
    if (mbid) recordings[it.track.id] = mbid;
  }
  // Newest last, as refreshV2 builds it: the stored entries first, then what this change rotated out.
  const recentlyRemoved = [...new Set([...stored.recentlyRemoved, ...proposed.recentlyRemoved])];
  return checkedState({ ...stored, recordings, recentlyRemoved });
}

/**
 * "Preserve & optimise" for a v2 playlist: the same tracks, ordered by the stored journey using
 * independent features. Pinned tracks and tracks without a recording stay where they are.
 */
export async function reorderV2(input: { items: PlaylistItem[]; state: CurationState }): Promise<{ items: PlaylistItem[]; notes: string[] }> {
  const now = new Date();
  const intent = input.state.intent as IntentProfile;
  const mbids = input.items.map((it) => input.state.recordings[it.track.id]).filter((m): m is string => !!m);
  const metas = await metadataProvider().recordings([...new Set(mbids)]);
  const candidates = [...metas.values()].map((meta) => ({ recording: meta.recording, features: featuresFrom(meta), via: ["anchor"] }));
  const scored = new Map(scoreAll(candidates, intent, { thisYear: now.getUTCFullYear() }).map((s) => [s.candidate.recording.mbid, s]));
  const fixed = new Map<number, PlaylistItem>();
  const movable: { item: PlaylistItem; mbid: string }[] = [];
  input.items.forEach((it, i) => {
    const m = input.state.recordings[it.track.id];
    if (it.pinned || !m || !scored.has(m)) fixed.set(i, it);
    else movable.push({ item: it, mbid: m });
  });
  if (movable.length <= 2) return { items: input.items, notes: ["Too few tracks with independent data to reorder; the order was kept."] };
  const res = orderByJourney({ items: movable.map((x) => scored.get(x.mbid)!), journey: intent.journey.value, centre: intent.energy?.value ?? null });
  const byMbid = new Map(movable.map((x) => [x.mbid, x.item]));
  const queue = res.ordered.map((s) => byMbid.get(s.candidate.recording.mbid)).filter((x): x is PlaylistItem => !!x);
  const items: PlaylistItem[] = [];
  for (let i = 0; i < input.items.length; i++) {
    const it = fixed.get(i) ?? queue.shift();
    if (it) items.push(it);
  }
  const notes = ["Track selection unchanged; only the order was optimised. Pinned tracks stay where they are."];
  if (res.note) notes.push(res.note);
  return { items, notes };
}

/**
 * "Not for me" on a track v2 chose: the recording (or its MusicBrainz artists) goes into the person's
 * music profile. The profile is only ever written from their own actions; it is created if missing.
 */
export async function recordNotForMeV2(userId: string, kind: "dislike_track" | "dislike_artist", mbid: string): Promise<void> {
  // The artist look-up is a network call, so it happens before the row is locked.
  let artists: ArtistCredit[] = [];
  if (kind === "dislike_artist") {
    const meta = (await metadataProvider().recordings([mbid])).get(mbid);
    artists = (meta?.recording.artists ?? []).map((a) => ({ mbid: a.mbid, name: a.name }));
    if (!artists.length) return;
  }
  // Read, change and write under a row lock, so two taps at once both land (review finding 5).
  await db().transaction(async (tx) => {
    await tx.insert(schema.userPreferences).values({ userId, profile: emptyProfile(), updatedAt: new Date() }).onConflictDoNothing();
    const [row] = await tx.select({ profile: schema.userPreferences.profile }).from(schema.userPreferences).where(eq(schema.userPreferences.userId, userId)).for("update");
    const current = sanitiseProfile(row?.profile);
    const next =
      kind === "dislike_track"
        ? recordNotForMe(current, mbid, null)
        : sanitiseProfile({ ...current, permanent: { ...current.permanent, avoidArtists: [...current.permanent.avoidArtists.filter((a) => !artists.some((x) => x.mbid === a.mbid)), ...artists] } });
    await tx.update(schema.userPreferences).set({ profile: next, updatedAt: new Date() }).where(eq(schema.userPreferences.userId, userId));
  });
}
