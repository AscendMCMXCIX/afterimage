"use server";

import "server-only";
import { z } from "zod";
import type { PlaylistDraft, PlaylistItem, Reference } from "@/lib/playlist-types";
import { generationRequestSchema, identitySchema, itemsOrRefsSchema, MAX_ITEMS, targetDurationSchema } from "@/lib/validation";
import { hasItemRefs, type ItemOrRef } from "@/lib/item-refs";
import { GenerationInputError, generatePlaylist, replacementsFor } from "@/engine/pipeline";
import { getCurrentUser } from "../auth/session";
import { currentPreviewPass, passStillValid } from "../auth/preview";
import { AuthError } from "../auth/guards";
import { previewIsPrivate } from "../env";
import { enforceRateLimit, LIMITS, type Limit } from "../rate-limit";
import { guestIpKey } from "../audit";
import { allowanceFor, LimitError, withAllowance } from "../allowances";
import { catalogFor, libraryFor, activeProvider } from "../providers";
import { getOwnedPlaylist, resolveSentItems, userFeedback } from "../playlists";
import { guestKey } from "../guest";
import { getFeatureFlags } from "../settings";
import { run, type ActionResult } from "./result";
import { NotKeptError, once } from "../idempotency";

/** One press of Generate: a retry with the same key collects the first result (src/server/idempotency.ts). */
const idempotencyKey = z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional();
import { curationStateSchema } from "@/lib/curation-state";
import { generateV2, metadataProvider, replacementsV2 } from "../curation/engine";
import type { Track } from "@/lib/playlist-types";
import type { StageReporter } from "@/lib/generation-stages";
import { MAX_ANSWER_CHARS, parseAnswer } from "@/lib/creative/answer";
import { draftFromAnswer } from "../creative/handoff";

/** Who is asking: a signed-in user, or a guest admitted by the preview (verified first, before any other work). */
async function caller() {
  const user = await getCurrentUser();
  if (user) {
    // Age eligibility (Terms §2): an account that hasn't confirmed it is 16+ does nothing as a
    // member until it does (/confirm-age), and isn't treated as a guest either.
    if (!user.ageConfirmedAt) throw new AuthError("age");
    return { user, subject: { userId: user.id }, rateKey: user.id };
  }
  if (previewIsPrivate() && !(await passStillValid(await currentPreviewPass()))) throw new AuthError("unauthenticated");
  if (!(await getFeatureFlags()).guestMode) throw new AuthError("unauthenticated");
  const g = await guestKey();
  return { user: null, subject: { guestKey: g }, rateKey: `g:${g}`, ipKey: await guestIpKey() };
}

/**
 * Rate limits for the caller. A guest's cookie is free to discard, so guests are also limited per
 * hashed IP: a short-window cap on every call, and a daily cap on generations and replacements.
 */
async function limitCaller(who: Awaited<ReturnType<typeof caller>>, limit: Limit, daily?: Limit) {
  await enforceRateLimit(limit, who.rateKey);
  if (who.user) return;
  if (!who.ipKey) return;
  await enforceRateLimit(LIMITS.guestIp, who.ipKey);
  if (daily) await enforceRateLimit(daily, who.ipKey);
}

export interface SearchHit {
  kind: Reference["kind"];
  id: string;
  label: string;
  sublabel: string;
  imageUrl: string | null;
  track?: Track;
}

/** Catalogue search for references and for adding tracks (Spotify returns at most 10 per type). */
/**
 * Artist search for curation v2, from MusicBrainz (an open music database), so the artists a
 * playlist is built around never come from Spotify. Cached for a week; kept to a few calls a minute.
 */
export async function searchOpenArtistsAction(query: string): Promise<ActionResult<SearchHit[]>> {
  return run("action.search_open", async () => {
    const who = await caller();
    await limitCaller(who, LIMITS.openSearch);
    if (!(await getFeatureFlags()).curationV2) return [];
    const q = z.string().max(120).parse(query).trim();
    if (q.length < 2) return [];
    const artists = await metadataProvider().searchArtists(q, 6);
    return artists.map((a) => ({ kind: "artist" as const, id: a.mbid, label: a.name, sublabel: a.disambiguation ? `Artist · ${a.disambiguation}` : "Artist", imageUrl: null }));
  });
}

export async function searchCatalogAction(query: string, types: ("track" | "artist" | "album" | "playlist")[] = ["track", "artist", "album"]): Promise<ActionResult<SearchHit[]>> {
  return run("action.search", async () => {
    const who = await caller();
    await limitCaller(who, LIMITS.search);
    const q = z.string().max(120).parse(query).trim();
    if (q.length < 2) return [];
    const wanted = z.array(z.enum(["track", "artist", "album", "playlist"])).max(4).parse(types);
    const hits: SearchHit[] = [];
    const catalogTypes = wanted.filter((t): t is "track" | "artist" | "album" => t !== "playlist");
    if (catalogTypes.length) {
      const source = await catalogFor(who.user?.id ?? null);
      const res = await source.search(q, catalogTypes, { limit: 6 });
      for (const a of res.artists.slice(0, 4)) hits.push({ kind: "artist", id: a.id, label: a.name, sublabel: "Artist", imageUrl: a.imageUrl });
      for (const t of res.tracks.slice(0, 6)) hits.push({ kind: "track", id: t.id, label: t.title, sublabel: `${t.artists.map((a) => a.name).join(", ")}`, imageUrl: t.album.imageUrl, track: t });
      for (const al of res.albums.slice(0, 3)) hits.push({ kind: "album", id: al.id, label: al.name, sublabel: `Album · ${al.artists.map((a) => a.name).join(", ")}`, imageUrl: al.imageUrl });
    }
    if (wanted.includes("playlist") && who.user) {
      // The user's own playlists (searching other people's playlists isn't useful: their items can't be read in development mode).
      try {
        const lib = await libraryFor(who.user.id);
        const own = await lib.listPlaylists({ limit: 50 });
        const needle = q.toLowerCase();
        for (const p of own.items.filter((p) => p.editable && p.name.toLowerCase().includes(needle)).slice(0, 4)) hits.push({ kind: "playlist", id: p.id, label: p.name, sublabel: `Your playlist · ${p.trackCount} tracks`, imageUrl: p.imageUrl });
      } catch {
        // Not connected: playlists simply aren't offered.
      }
    }
    return hits;
  });
}

/**
 * `onStage` is only ever passed on the server (POST /api/generate streams the stages to the
 * browser); a function can't arrive from the browser, and anything else there is ignored.
 */
export async function generateAction(input: unknown, onStage?: unknown): Promise<ActionResult<PlaylistDraft>> {
  const report: StageReporter | undefined = typeof onStage === "function" ? (onStage as StageReporter) : undefined;
  return run("action.generate", async () => {
    const who = await caller();
    await limitCaller(who, LIMITS.generate, LIMITS.guestGenerateDay);
    const request = generationRequestSchema.parse(input);
    const allowance = await allowanceFor(who.user);
    if (request.targetDurationMs > allowance.limits.maxDurationMinutes * 60_000) throw new LimitError(`Playlists can be up to ${Math.round(allowance.limits.maxDurationMinutes / 60)} hours long.`);
    /*
      A signed-in person's result is kept under the request's key for a day: when the browser loses
      the stream (iOS suspends a page in the background), asking again with the same key collects
      this result, or waits for it while it is still being made, instead of generating again and
      using another of the day's generations.
    */
    const key = idempotencyKey.safeParse((input as { idempotencyKey?: unknown } | null)?.idempotencyKey);
    // `collect`: a page reloaded (or killed by iOS) mid-generation asks only for the result kept
    // under its key, and never generates: nothing kept (or a guest, who has nothing kept) is "not_kept".
    const collectOnly = (input as { collect?: unknown } | null)?.collect === true;
    if (who.user && key.success && key.data) return once(who.user.id, key.data, "generate", () => generateOnce(who, allowance, request, report), { request, waitMs: 100_000, collectOnly });
    if (collectOnly) throw new NotKeptError();
    return generateOnce(who, allowance, request, report);
  });
}

async function generateOnce(who: Awaited<ReturnType<typeof caller>>, allowance: Awaited<ReturnType<typeof allowanceFor>>, request: z.infer<typeof generationRequestSchema>, report: StageReporter | undefined): Promise<PlaylistDraft> {
  const flags = await getFeatureFlags();
  const draft = await withAllowance(allowance, who.subject, "generate", async () => {
    const source = await catalogFor(who.user?.id ?? null);
    // Curation engine v2 (docs/CURATION_ENGINE.md): independent data chooses, Spotify only matches.
    if (flags.curationV2) return generateV2({ source, userId: who.user?.id ?? null, flags }, request, report);
    let playlistTracks: ((id: string) => Promise<Track[]>) | undefined;
    if (who.user && request.references.some((r) => r.kind === "playlist")) {
      const lib = await libraryFor(who.user.id).catch(() => null);
      if (lib) playlistTracks = (id) => lib.getPlaylistTracks(id);
    }
    const feedback = who.user ? await userFeedback(who.user.id) : undefined;
    return (await generatePlaylist({ source, feedback, playlistTracks, maxCalls: 60, onStage: report }, { ...request, seed: Math.floor(Math.random() * 2 ** 31) })).draft;
  });
  report?.("finish");
  if (activeProvider() === "demo") draft.summary.limitations.unshift("Demo mode: these tracks come from a fictional demo catalogue, not a real music service.");
  return draft;
}

const chatGptInput = z.object({ request: generationRequestSchema.omit({ curation: true }), answer: z.string().max(MAX_ANSWER_CHARS) });

/**
 * The manual ChatGPT handoff (docs/CHATGPT.md): turns an answer the person pasted from their own
 * ChatGPT into a draft, by matching each suggested track on the music service. Same guards, limits
 * and daily allowance as generating. AFTERIMAGE sends nothing to ChatGPT or any other AI here.
 */
export async function importChatGptAnswerAction(input: unknown): Promise<ActionResult<PlaylistDraft>> {
  return run("action.chatgpt_import", async () => {
    const who = await caller();
    await limitCaller(who, LIMITS.generate, LIMITS.guestGenerateDay);
    const { request, answer } = chatGptInput.parse(input);
    const parsed = parseAnswer(answer);
    if (!parsed.ok) throw new GenerationInputError(parsed.error);
    const allowance = await allowanceFor(who.user);
    if (request.targetDurationMs > allowance.limits.maxDurationMinutes * 60_000) throw new LimitError(`Playlists can be up to ${Math.round(allowance.limits.maxDurationMinutes / 60)} hours long.`);
    const draft = await withAllowance(allowance, who.subject, "generate", async () => draftFromAnswer({ source: await catalogFor(who.user?.id ?? null) }, request, parsed.answer));
    if (activeProvider() === "demo") draft.summary.limitations.unshift("Demo mode: these tracks come from a fictional demo catalogue, not a real music service.");
    return draft;
  });
}

/*
  For a saved playlist, tracks already in version `baseVersion` may come as references to it
  (src/lib/item-refs.ts); they are resolved against the member's own stored copy. A draft (or a
  guest) has no stored version, so it always sends whole items.
*/
const replaceInput = z.object({ items: itemsOrRefsSchema, index: z.number().int().min(0).max(MAX_ITEMS - 1), identity: identitySchema, targetDurationMs: targetDurationSchema, curation: curationStateSchema.optional(), playlistId: z.string().uuid().optional(), baseVersion: z.number().int().min(1).optional() });

export interface Suggestion {
  item: PlaylistItem;
}

export async function suggestReplacementsAction(input: unknown): Promise<ActionResult<Suggestion[]>> {
  return run("action.replace", async () => {
    const who = await caller();
    await limitCaller(who, LIMITS.generate, LIMITS.guestReplaceDay);
    const parsed = replaceInput.parse(input);
    if (parsed.index >= parsed.items.length) throw new z.ZodError([]);
    const sent = parsed.items as ItemOrRef[];
    const refs = hasItemRefs(sent);
    // References only point into a saved playlist of the caller's own, at a version it names.
    if (refs && (!who.user || !parsed.playlistId || parsed.baseVersion === undefined)) throw new z.ZodError([]);
    const flags = await getFeatureFlags();
    const owned = parsed.playlistId && who.user && (refs || flags.curationV2) ? await getOwnedPlaylist(who.user.id, parsed.playlistId) : null;
    const items = owned && refs ? (await resolveSentItems(owned, parsed.baseVersion!, sent)).items : (sent as PlaylistItem[]);
    const allowance = await allowanceFor(who.user);
    // A saved playlist's state is read from the database, never taken from the browser (review
    // finding 3). An unsaved draft has only the copy the server sent it, which replacementsV2
    // re-checks; it can only shape this person's own suggestions.
    let state = flags.curationV2 && !parsed.playlistId ? parsed.curation : undefined;
    if (flags.curationV2 && owned) state = owned.request?.curation;
    const suggestions = await withAllowance(allowance, who.subject, "replace", async () => {
      const source = await catalogFor(who.user?.id ?? null);
      if (state) return replacementsV2({ source, userId: who.user?.id ?? null, flags }, { items, index: parsed.index, state, targetDurationMs: parsed.targetDurationMs });
      const feedback = who.user ? await userFeedback(who.user.id) : undefined;
      return replacementsFor({ source, feedback, maxCalls: 24 }, { ...parsed, items, seed: Math.floor(Math.random() * 2 ** 31) });
    });
    return suggestions.map((s) => ({ item: { track: s.track, locked: false, pinned: false, reason: s.reason } }));
  });
}
