import type { GenerationRequest, PlaylistDraft, PlaylistItem, Track } from "@/lib/playlist-types";
import type { StageReporter } from "@/lib/generation-stages";
import type { CatalogSource } from "@/providers/types";
import { gatherCandidates } from "./gather";
import { buildIntent, intentFromIdentity, type Intent, type ResolvedReferences } from "./intent";
import { fullRebuild, generate, smartRefresh, suggestReplacements, type RotationMemory } from "./operations";
import type { Candidate, Feedback, ScoredCandidate } from "./select";
import { looksLikeFiller } from "./track-text";
import { hashString } from "./random";
import type { IdentityProfile } from "@/lib/playlist-types";

/*
  The I/O around the pure engine: resolve references through the provider, gather candidates,
  then generate / replace / refresh. The same code runs against Spotify and the demo catalogue.
*/

export interface PipelineContext {
  source: CatalogSource;
  /** Reads a playlist's tracks (needs the user's library for Spotify). */
  playlistTracks?: (id: string) => Promise<Track[]>;
  feedback?: Feedback;
  maxCalls?: number;
  /** Told as each stage of a generation starts (shown to the person as progress). */
  onStage?: StageReporter;
}

export async function resolveReferences(ctx: PipelineContext, request: GenerationRequest): Promise<ResolvedReferences & { warnings: string[] }> {
  const out: ResolvedReferences & { warnings: string[] } = { tracks: [], artists: [], contextTracks: [], texts: [], warnings: [] };
  type Part = { tracks?: Track[]; artists?: ResolvedReferences["artists"]; contextTracks?: Track[]; texts?: string[]; warnings?: string[] };
  // References are read in parallel and merged in the order they were given.
  const readOne = async (ref: GenerationRequest["references"][number]): Promise<Part> => {
    try {
      if (ref.kind === "track" && ref.id) {
        const t = await ctx.source.getTrack(ref.id);
        return t ? { tracks: [t] } : { warnings: [`"${ref.label}" is no longer available and was skipped.`] };
      } else if (ref.kind === "artist" && ref.id) {
        const a = await ctx.source.getArtist(ref.id);
        return a ? { artists: [{ id: a.id, name: a.name, genres: a.genres }] } : {};
      } else if (ref.kind === "album" && ref.id) {
        const tracks = await ctx.source.getAlbumTracks(ref.id);
        const usable = tracks.filter((t) => !looksLikeFiller(t.title, t.durationMs));
        // Representative tracks, not the whole album: they inform the direction and the album's artist becomes an anchor.
        const lead = usable[0]?.artists[0];
        const a = lead ? await ctx.source.getArtist(lead.id) : null;
        return { contextTracks: usable.slice(0, 6), artists: a ? [{ id: a.id, name: a.name, genres: a.genres }] : [] };
      } else if (ref.kind === "playlist" && ref.id) {
        if (!ctx.playlistTracks) return { warnings: [`Connect Spotify to use the playlist "${ref.label}" as a reference.`] };
        const tracks = await ctx.playlistTracks(ref.id);
        return { contextTracks: tracks.slice(0, 60) };
      } else if (ref.kind === "genre" || ref.kind === "mood" || ref.kind === "text") {
        return ref.label.trim() ? { texts: [ref.label.trim().slice(0, 300)] } : {};
      }
      return {};
    } catch (err) {
      if (err instanceof Error && "kind" in err && (err as { kind: string }).kind === "rate_limited") throw err;
      return { warnings: [`"${ref.label}" couldn't be read and was skipped.`] };
    }
  };
  const parts = await Promise.all(request.references.slice(0, 12).map(readOne));
  for (const part of parts) {
    out.tracks.push(...(part.tracks ?? []));
    for (const a of part.artists ?? []) if (!out.artists.some((x) => x.id === a.id)) out.artists.push(a);
    out.contextTracks.push(...(part.contextTracks ?? []));
    out.texts.push(...(part.texts ?? []));
    out.warnings.push(...(part.warnings ?? []));
  }
  const [contextTracks, tracks] = await Promise.all([
    out.contextTracks.length ? ctx.source.enrichGenres(out.contextTracks) : out.contextTracks,
    out.tracks.length ? ctx.source.enrichGenres(out.tracks) : out.tracks,
  ]);
  out.contextTracks = contextTracks;
  out.tracks = tracks;
  return out;
}

export function seedFor(request: GenerationRequest): number {
  return request.seed ?? hashString(JSON.stringify(request.references) + request.name);
}

export async function generatePlaylist(ctx: PipelineContext, request: GenerationRequest): Promise<{ draft: PlaylistDraft; pool: ScoredCandidate[]; intent: Intent; calls: number }> {
  const seed = seedFor(request);
  ctx.onStage?.("understand");
  const refs = await resolveReferences(ctx, request);
  const intent = buildIntent(request, refs);
  if (intent.anchorArtists.length === 0 && Object.keys(intent.genres).length === 0 && intent.searchTerms.length === 0) {
    throw new GenerationInputError("Add at least one song, artist, album, genre or description so AFTERIMAGE knows what to aim for.");
  }
  const wantTracks = Math.ceil(request.targetDurationMs / 210_000);
  ctx.onStage?.("find");
  const gathered = await gatherCandidates(ctx.source, intent, { seed, wantTracks, maxCalls: ctx.maxCalls });
  const candidates: Candidate[] = [...refs.contextTracks.map((t) => ({ track: t, provenance: "context" as const })), ...gathered.candidates];
  ctx.onStage?.("build");
  const out = generate({ intent, candidates, targetDurationMs: request.targetDurationMs, seed, feedback: ctx.feedback });
  out.summary.notes.push(...refs.warnings, ...gathered.notes);
  const draft: PlaylistDraft = {
    name: request.name,
    description: describe(out.summary.topGenres),
    targetDurationMs: request.targetDurationMs,
    items: out.items,
    request: { ...request, seed },
    identity: out.identity,
    summary: out.summary,
    provider: ctx.source.id,
  };
  return { draft, pool: out.pool, intent, calls: gathered.calls };
}

function describe(topGenres: string[]): string {
  if (!topGenres.length) return "Curated with AFTERIMAGE.";
  return `${topGenres.slice(0, 3).join(", ")}. Curated with AFTERIMAGE.`;
}

export class GenerationInputError extends Error {}

export async function replacementsFor(ctx: PipelineContext, input: { items: PlaylistItem[]; index: number; identity: IdentityProfile; targetDurationMs: number; seed: number }) {
  const intent = intentFromIdentity(input.identity, { targetDurationMs: input.targetDurationMs });
  const gathered = await gatherCandidates(ctx.source, intent, { seed: input.seed, wantTracks: 10, maxCalls: Math.min(ctx.maxCalls ?? 24, 24) });
  return suggestReplacements({ items: input.items, index: input.index, intent, candidates: gathered.candidates, seed: input.seed, feedback: ctx.feedback, count: 6 });
}

export async function refreshPlaylist(ctx: PipelineContext, input: { items: PlaylistItem[]; identity: IdentityProfile; targetDurationMs: number; rotationPercent: number; memory: RotationMemory; seed: number; now?: Date }) {
  const intent = intentFromIdentity(input.identity, { targetDurationMs: input.targetDurationMs });
  const want = Math.max(6, Math.ceil((input.items.length * input.rotationPercent) / 100) * 3);
  const gathered = await gatherCandidates(ctx.source, intent, { seed: input.seed, wantTracks: want, maxCalls: ctx.maxCalls ?? 40, preferRecent: true });
  return smartRefresh({ ...input, intent, candidates: gathered.candidates, feedback: ctx.feedback });
}

export async function rebuildPlaylist(ctx: PipelineContext, input: { items: PlaylistItem[]; identity: IdentityProfile; targetDurationMs: number; seed: number }) {
  const intent = intentFromIdentity(input.identity, { targetDurationMs: input.targetDurationMs });
  const gathered = await gatherCandidates(ctx.source, intent, { seed: input.seed, wantTracks: Math.ceil(input.targetDurationMs / 210_000), maxCalls: ctx.maxCalls ?? 60 });
  return fullRebuild({ ...input, intent, candidates: gathered.candidates, feedback: ctx.feedback });
}
