import "server-only";
import type { CatalogSource } from "@/providers/types";
import { ProviderError } from "@/providers/types";
import type { AdvancedControls, GenerationRequest, PlaylistDraft, PlaylistItem, Track } from "@/lib/playlist-types";
import type { Recording } from "@/curation/types";
import { matchRecording, normaliseArtist, type CatalogueCandidate } from "@/curation/match/catalogue";
import { buildIdentity, summarise } from "@/engine/operations";
import { trackKey } from "@/engine/track-text";
import type { ParsedAnswer, Suggestion } from "@/lib/creative/answer";
import { GenerationInputError } from "@/engine/pipeline";

/*
  Turns a ChatGPT answer the person pasted (src/lib/creative/answer.ts) into playlist tracks.

  Direction of data: ChatGPT's words (artist and title) go INTO the music service's search, as a
  person typing them would; nothing from the music service goes back to ChatGPT or any AI. A
  suggestion counts only when the catalogue has a track with the same normalised title and a
  matching artist (src/curation/match/catalogue.ts): no match is better than a wrong match, and
  unmatched suggestions are listed for the person, never guessed or invented.

  The person's own rules are applied here, locally: excluded artists (including those picked from
  Spotify, which never went into the request), explicit tracks when they asked to avoid them, the
  most tracks per artist, duplicates, and the length.
*/

const AVG_MS = 210_000;

export interface MatchContext {
  source: CatalogSource;
  /** Most catalogue searches for one answer. */
  maxCalls?: number;
  concurrency?: number;
}

export interface Matched {
  /** In ChatGPT's order; null where no catalogue track matched. */
  tracks: (Track | null)[];
  calls: number;
  stoppedEarly: boolean;
}

const plainQuery = (s: Suggestion) => `${s.title} ${s.artist}`.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
const fieldQuery = (s: Suggestion) => {
  const c = (x: string) => x.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  return `track:"${c(s.title)}" artist:"${c(s.artist)}"`;
};

const toCandidate = (t: Track): CatalogueCandidate => ({ id: t.id, title: t.title, artistNames: t.artists.map((a) => a.name), isrc: t.isrc, durationMs: t.durationMs, explicit: t.explicit });

/** A suggestion in the shape the catalogue matcher reads (no ISRC or length: ChatGPT gives neither). */
const asRecording = (s: Suggestion, i: number): Recording => ({ mbid: `suggestion-${i}`, title: s.title, artists: [{ mbid: "", name: s.artist }], isrcs: [], lengthMs: null, year: null });

/** Finds the catalogue track for each suggestion, a few at a time, within a search budget. */
export async function matchSuggestions(ctx: MatchContext, suggestions: Suggestion[], opts: { avoidExplicit: boolean }): Promise<Matched> {
  const maxCalls = ctx.maxCalls ?? 90;
  const out: (Track | null)[] = suggestions.map(() => null);
  let calls = 0;
  let stopped = false;
  const demo = ctx.source.id === "demo";

  const one = async (s: Suggestion, i: number, q: string) => {
    if (stopped || calls >= maxCalls) {
      stopped = true;
      return;
    }
    calls++;
    let found: Track[];
    try {
      found = (await ctx.source.search(q, ["track"], { limit: 5, lane: "bulk" })).tracks;
    } catch (err) {
      if (err instanceof ProviderError && (err.kind === "rate_limited" || err.kind === "quota")) stopped = true;
      if (err instanceof ProviderError && err.kind === "auth") throw err;
      return;
    }
    const m = matchRecording(asRecording(s, i), found.map(toCandidate), opts);
    const t = m ? found.find((x) => x.id === m.catalogueId) : undefined;
    if (t) out[i] = t;
  };

  const pass = async (query: (s: Suggestion) => string, which: number[]) => {
    const queue = which.slice();
    const worker = async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) await one(suggestions[i]!, i, query(suggestions[i]!));
    };
    await Promise.all(Array.from({ length: Math.max(1, ctx.concurrency ?? 4) }, worker));
  };
  // The demo catalogue searches plain words. Spotify understands field filters: one filtered search
  // for every suggestion first, so a long list is looked up in full, then plain words for the misses.
  const all = suggestions.map((_, i) => i);
  if (demo) await pass(plainQuery, all);
  else {
    await pass(fieldQuery, all);
    const misses = all.filter((i) => !out[i]);
    if (misses.length && !stopped) await pass(plainQuery, misses);
  }
  return { tracks: out, calls, stoppedEarly: stopped };
}

/** The person's exclusions, by catalogue id or by name (a name catches an artist picked from either source). */
function exclusionTest(advanced: AdvancedControls | undefined) {
  const ids = new Set((advanced?.excludedArtists ?? []).map((a) => a.id));
  const names = new Set((advanced?.excludedArtists ?? []).map((a) => normaliseArtist(a.name)));
  return (t: Track) => t.artists.some((a) => ids.has(a.id) || names.has(normaliseArtist(a.name)));
}

export interface Selection {
  items: PlaylistItem[];
  unmatched: Suggestion[];
  /** Matched, but left out by the person's own rules or as a duplicate. */
  filtered: number;
  /** Matched and allowed, but not needed to reach the length. */
  spare: number;
}

/**
 * Picks matched tracks in ChatGPT's order: skips excluded artists, duplicates (also of `keep`) and
 * artists at their cap, and stops once `targetMs` (or `maxCount`) is reached.
 */
export function selectMatched(suggestions: Suggestion[], matched: (Track | null)[], opts: { advanced?: AdvancedControls; keep?: PlaylistItem[]; targetMs?: number; maxCount?: number }): Selection {
  const excluded = exclusionTest(opts.advanced);
  const cap = opts.advanced?.maxPerArtist ?? 3;
  const keys = new Set((opts.keep ?? []).map((i) => trackKey(i.track)));
  const ids = new Set((opts.keep ?? []).map((i) => i.track.id));
  const perArtist = new Map<string, number>();
  for (const i of opts.keep ?? []) {
    const a = i.track.artists[0]?.id;
    if (a) perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
  }
  const items: PlaylistItem[] = [];
  const unmatched: Suggestion[] = [];
  let filtered = 0;
  let spare = 0;
  let total = (opts.keep ?? []).reduce((s, i) => s + i.track.durationMs, 0);
  suggestions.forEach((s, i) => {
    const t = matched[i];
    if (!t) return void unmatched.push(s);
    const key = trackKey(t);
    const artist = t.artists[0]?.id ?? "";
    if (excluded(t) || ids.has(t.id) || keys.has(key) || (perArtist.get(artist) ?? 0) >= cap) return void filtered++;
    if ((opts.targetMs !== undefined && total >= opts.targetMs) || (opts.maxCount !== undefined && items.length >= opts.maxCount)) return void spare++;
    keys.add(key);
    ids.add(t.id);
    perArtist.set(artist, (perArtist.get(artist) ?? 0) + 1);
    total += t.durationMs;
    items.push({ track: t, locked: false, pinned: false, reason: s.why ? `Suggested by ChatGPT: ${s.why}` : "Suggested by ChatGPT." });
  });
  return { items, unmatched, filtered, spare };
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function unmatchedNote(unmatched: Suggestion[]): string | null {
  if (!unmatched.length) return null;
  const shown = unmatched.slice(0, 8).map((s) => `${s.artist} – ${s.title}`);
  const more = unmatched.length > shown.length ? `, and ${unmatched.length - shown.length} more` : "";
  return `${plural(unmatched.length, "suggestion wasn't", "suggestions weren't")} found on the music service and ${unmatched.length === 1 ? "was" : "were"} left out: ${shown.join("; ")}${more}.`;
}

export const HANDOFF_LIMITATION = "These tracks were suggested by ChatGPT in your own ChatGPT account and pasted here by you. AFTERIMAGE only matched them on the music service; it did not send anything to ChatGPT.";

/** A draft from a pasted answer, ready for the editor. Reference tracks the person picked stay at the top, locked. */
export async function draftFromAnswer(ctx: MatchContext, request: GenerationRequest, answer: ParsedAnswer): Promise<PlaylistDraft> {
  const advanced = request.advanced;
  const keep: PlaylistItem[] = [];
  if (advanced?.includeReferenceTracks !== false) {
    const excluded = exclusionTest(advanced);
    for (const r of request.references.filter((x) => x.kind === "track" && x.id).slice(0, 12)) {
      const t = await ctx.source.getTrack(r.id!).catch(() => null);
      if (t && !excluded(t) && !keep.some((k) => k.track.id === t.id)) keep.push({ track: t, locked: true, pinned: false, reason: "You chose this track." });
    }
  }
  const avoidExplicit = advanced?.explicit === "avoid";
  const matched = await matchSuggestions(ctx, answer.tracks, { avoidExplicit });
  const sel = selectMatched(answer.tracks, matched.tracks, { advanced, keep, targetMs: request.targetDurationMs });
  const items = [...keep, ...sel.items];
  if (!items.length) throw new GenerationInputError(matched.stoppedEarly ? "The music service's search limit was reached before any suggestion could be looked up. Try again in a few minutes." : "None of ChatGPT's suggestions were found on the music service. Ask ChatGPT for well-known releases with their official titles, then paste the new answer.");
  const notes: string[] = [`${plural(sel.items.length, "track", "tracks")} from ChatGPT's ${plural(answer.tracks.length, "suggestion", "suggestions")}, matched on the music service by title and artist.`];
  if (keep.length) notes.push(`${plural(keep.length, "reference track is", "reference tracks are")} included and locked.`);
  const missing = unmatchedNote(sel.unmatched);
  if (missing) notes.push(missing);
  if (sel.filtered) notes.push(`${plural(sel.filtered, "matched track was", "matched tracks were")} left out by your settings (excluded artists, explicit tracks, tracks per artist) or as a repeat.`);
  if (answer.format === "lines") notes.push("ChatGPT's answer wasn't in the requested format, so its track list was read line by line.");
  const durationMs = items.reduce((s, i) => s + i.track.durationMs, 0);
  const summary = summarise(items, request.targetDurationMs, notes);
  const limitations = [HANDOFF_LIMITATION];
  if (durationMs < request.targetDurationMs - AVG_MS) limitations.push("The playlist is shorter than the length you chose: ask ChatGPT for more tracks and paste the answer again, or add tracks in the editor.");
  if (matched.stoppedEarly) limitations.push("The music service's search limit was reached, so some suggestions could not be looked up.");
  limitations.push("Release years, energy and mood were asked of ChatGPT; AFTERIMAGE does not check them on the tracks.");
  return {
    name: request.name,
    description: answer.description ?? "Suggested by ChatGPT, matched and saved with AFTERIMAGE.",
    targetDurationMs: request.targetDurationMs,
    items,
    request: { name: request.name, targetDurationMs: request.targetDurationMs, references: request.references, ...(request.advanced ? { advanced: request.advanced } : {}) },
    identity: buildIdentity(items, null),
    summary: { ...summary, limitations },
    provider: ctx.source.id,
  };
}
