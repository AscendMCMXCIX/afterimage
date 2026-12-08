"use server";

import "server-only";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import type { IdentityProfile, PlaylistItem } from "@/lib/playlist-types";
import { generationRequestSchema, identitySchema, itemsOrRefsSchema, itemsSchema, MAX_ITEMS, targetDurationSchema, uuid } from "@/lib/validation";
import { toItemRefs, isItemRef, type ItemOrRef } from "@/lib/item-refs";
import { formatCount } from "@/lib/format";
import { buildIdentity, diffPlaylists, type PlaylistDiff } from "@/engine/operations";
import { GenerationInputError, rebuildPlaylist, refreshPlaylist } from "@/engine/pipeline";
import { MAX_ANSWER_CHARS, parseAnswer } from "@/lib/creative/answer";
import { matchSuggestions, selectMatched, unmatchedNote } from "../creative/handoff";
import { sequence } from "@/engine/sequence";
import { trackKey } from "@/engine/track-text";
import { hashString } from "@/engine/random";
import { db, schema } from "../db";
import { AuthError, requireUser } from "../auth/guards";
import { localWorkOwner } from "../crypto";
import { enforceRateLimit, LIMITS } from "../rate-limit";
import { isUniqueViolation } from "../db/errors";
import { allowanceFor, LimitError, savedPlaylistLimitError, recordUsage, releaseAllowance, reserveAllowance, savedPlaylistCount, withAllowance } from "../allowances";
import { activeProvider, catalogFor, libraryFor } from "../providers";
import { withWriteLease, type WriteLease } from "../write-lease";
import { ConflictError, NotFoundError, addVersion, adoptRemote, createPlaylistWithinLimit, currentItems, getOwnedPlaylist, getVersionItems, markPushing, markSynced, readRemote, resolveSentItems, rotationMemory, userFeedback } from "../playlists";
import { run, type ActionResult } from "./result";
import { once } from "../idempotency";
import { log } from "../log";
import { ProviderError } from "@/providers/types";
import { getFeatureFlags } from "../settings";
import { nextCurationState, recordNotForMeV2, refreshV2, reorderV2 } from "../curation/engine";
import { curationStateSchema } from "@/lib/curation-state";

async function member() {
  const user = await requireUser();
  await enforceRateLimit(LIMITS.mutate, user.id);
  return user;
}

/** One press of a write button: a retry of the same press sends the same key (src/server/idempotency.ts). */
const idempotencyKey = z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional();
/** What a request asks for, without its key: the same key with a different request is refused. */
const asked = <T extends { idempotencyKey?: string }>({ idempotencyKey: _key, ...rest }: T) => rest;

/**
 * A playlist's target length is bounded by the member's allowance, as on Create, except for a
 * length the playlist already has: an imported playlist (its own length, which can be longer)
 * keeps it through edits, and a target the tracks already fill is never refused. Without this,
 * a hand-made request could set a far longer target that rebuilds and scheduled refreshes then
 * fill towards.
 */
function checkTarget(targetDurationMs: number, allowance: Awaited<ReturnType<typeof allowanceFor>>, items: PlaylistItem[], stored?: number): void {
  if (allowance.unlimited || targetDurationMs <= allowance.limits.maxDurationMinutes * 60_000 || targetDurationMs === stored) return;
  const filled = items.reduce((sum, i) => sum + i.track.durationMs, 0);
  if (targetDurationMs <= filled) return;
  throw new LimitError(`Playlists can be up to ${Math.round(allowance.limits.maxDurationMinutes / 60)} hours long.`);
}

const saveInput = z.object({
  idempotencyKey,
  name: z.string().trim().min(1).max(100),
  description: z.string().max(300),
  targetDurationMs: targetDurationSchema,
  items: itemsSchema.min(1),
  identity: identitySchema,
  request: generationRequestSchema.optional(),
});

/** Saves a generated draft to the user's AFTERIMAGE library (not yet to Spotify). */
export async function saveDraftAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  return run("action.saveDraft", async () => {
    const user = await member();
    const data = saveInput.parse(input);
    const out = await once(user.id, data.idempotencyKey, "saveDraft", async () => {
      const allowance = await allowanceFor(user);
      checkTarget(data.targetDurationMs, allowance, data.items as PlaylistItem[]);
      if (!allowance.unlimited && (await savedPlaylistCount(user.id)) >= allowance.limits.savedPlaylists) throw savedPlaylistLimitError(allowance.limits.savedPlaylists);
      const p = await createPlaylistWithinLimit({ userId: user.id, name: data.name, description: data.description, origin: "generated", targetDurationMs: data.targetDurationMs, items: data.items as PlaylistItem[], identity: data.identity as IdentityProfile, request: data.request ?? null, reason: "generated" }, allowance.unlimited ? null : allowance.limits.savedPlaylists);
      return { id: p.id };
    }, { request: asked(data) });
    revalidatePath("/playlists");
    return out;
  });
}

const updateInput = z.object({
  idempotencyKey,
  id: uuid,
  expectedVersion: z.number().int().min(1),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(300),
  targetDurationMs: targetDurationSchema,
  // Tracks already in version `expectedVersion` may come as references to it (src/lib/item-refs.ts).
  items: itemsOrRefsSchema,
  reason: z.enum(["edited", "optimised"]),
});

/** Saves edits as a new version (optimistic concurrency on the version the editor loaded). */
export async function updatePlaylistAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  return run("action.update", async () => {
    const user = await member();
    const data = updateInput.parse(input);
    // A repeat of the same press gets the first answer back instead of a version conflict.
    const out = await once(user.id, data.idempotencyKey, "update", async () => {
      const playlist = await getOwnedPlaylist(user.id, data.id);
      if (playlist.currentVersion !== data.expectedVersion) throw new ConflictError();
      const { items, base } = await resolveSentItems(playlist, data.expectedVersion, data.items as ItemOrRef[]);
      const allowance = await allowanceFor(user);
      checkTarget(data.targetDurationMs, allowance, items, playlist.targetDurationMs);
      const version = await addVersion(db(), playlist, items, { reason: data.reason, keep: allowance.limits.versionsKept, patch: { name: data.name, description: data.description, targetDurationMs: data.targetDurationMs }, before: base ?? undefined });
      return { version };
    }, { request: asked(data) });
    revalidatePath(`/playlists/${data.id}`);
    return out;
  });
}

export interface ExportResult {
  providerPlaylistId: string;
  externalUrl: string | null;
}

/**
 * Writes the current version to the music service: as a new playlist, or over the linked one.
 * Before overwriting, the remote snapshot is compared; if the playlist was edited outside
 * AFTERIMAGE the write is refused (unless the user explicitly chose to overwrite).
 */
export async function exportPlaylistAction(input: unknown): Promise<ActionResult<ExportResult>> {
  return run("action.export", async () => {
    const user = await member();
    const data = z.object({ idempotencyKey, id: uuid, target: z.enum(["new", "linked"]), overwrite: z.boolean().default(false), isPublic: z.boolean().default(false) }).parse(input);
    // Never create the same Spotify playlist twice for one press, even if the answer was lost.
    return once(user.id, data.idempotencyKey, "export", async () => {
      // Ownership first, so nobody can hold another person's playlist; then the write lease, so a
      // scheduled refresh can't write between this Sync's read and its write (src/server/write-lease.ts).
      await getOwnedPlaylist(user.id, data.id);
      return withWriteLease(data.id, "sync", (lease) => exportOnce(user.id, data, lease));
    }, { request: asked(data) });
  });
}

async function exportOnce(userId: string, data: { id: string; target: "new" | "linked"; overwrite: boolean; isPublic: boolean }, lease: WriteLease): Promise<ExportResult> {
  // Read under the lease: a refresh that finished just before may have saved a newer version.
  const playlist = await getOwnedPlaylist(userId, data.id);
  const items = await currentItems(playlist);
  if (items.length === 0) throw new z.ZodError([]);
  const provider = activeProvider();
  if (items.some((i) => i.track.provider !== provider)) throw new LimitError("Some tracks come from a different music service and can't be saved there.");
  const library = await libraryFor(userId);
  if (data.target === "linked" && playlist.providerPlaylistId) {
    const remote = await readRemote(library, playlist);
    if (remote.remoteMissing) throw new LimitError("The linked playlist no longer exists on the music service. Save it as a new playlist instead.");
    if (remote.externalChange && !data.overwrite) throw new ConflictError("This playlist was changed outside AFTERIMAGE since it was last synced. Review the changes or choose to overwrite them.");
    await lease.confirm();
    await markPushing(db(), playlist.id, playlist.currentVersion);
    const res = await library.replaceItems(playlist.providerPlaylistId, items.map((i) => i.track.id));
    await library.updateDetails(playlist.providerPlaylistId, { name: playlist.name, description: playlist.description });
    const fresh = await library.getPlaylist(playlist.providerPlaylistId);
    await markSynced(db(), playlist.id, fresh?.snapshotId ?? res.snapshotId);
    await recordUsage({ userId }, "export");
    revalidatePath(`/playlists/${playlist.id}`);
    return { providerPlaylistId: playlist.providerPlaylistId, externalUrl: fresh?.externalUrl ?? null };
  }
  await lease.confirm();
  const created = await library.createPlaylist({ name: playlist.name, description: playlist.description, isPublic: data.isPublic });
  // The playlist now exists on Spotify. Whatever fails from here, a retry with this key must not
  // create another: the failure is stored as an unknown outcome (the key stays claimed), and the
  // playlist is linked, so the next Sync (a new key) updates it instead.
  try {
    await markSynced(db(), playlist.id, created.snapshotId, created.id, library.id);
    await markPushing(db(), playlist.id, playlist.currentVersion);
    const res = await library.replaceItems(created.id, items.map((i) => i.track.id));
    await markSynced(db(), playlist.id, res.snapshotId, created.id, library.id);
  } catch {
    log.warn("export: created on the provider, finishing failed", { stage: "after-create" });
    throw new ProviderError("The playlist was created on Spotify, but its tracks may not have been added. Reload this page, then use Sync to update it.", "uncertain");
  }
  await recordUsage({ userId }, "export");
  revalidatePath(`/playlists/${playlist.id}`);
  return { providerPlaylistId: created.id, externalUrl: created.externalUrl };
}

/** Imports one of the user's own playlists from the music service into AFTERIMAGE. */
export async function importPlaylistAction(input: unknown): Promise<ActionResult<{ id: string; existing: boolean }>> {
  return run("action.import", async () => {
    const user = await member();
    const { owner, ...data } = z.object({ idempotencyKey, providerPlaylistId: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/), owner: z.string().max(64).optional() }).parse(input);
    // A queue kept in this browser for another account (a tab left open while someone else signed
    // in) must not import its playlists into the account signed in now (src/lib/import-queue-sync.ts).
    if (owner !== undefined && owner !== localWorkOwner(user.id)) throw new AuthError("session_changed");
    const { providerPlaylistId } = data;
    // "Try again" after a lost answer sends the same key: it gets the first import's answer instead
    // of reading the whole playlist from Spotify a second time (possibly while the first still runs).
    return once(user.id, data.idempotencyKey, "import", () => importOnce(user, providerPlaylistId), { request: asked(data), waitMs: 20_000 });
  });
}

async function importOnce(user: Awaited<ReturnType<typeof member>>, providerPlaylistId: string): Promise<{ id: string; existing: boolean }> {
  const allowance = await allowanceFor(user);
  const library = await libraryFor(user.id);
  const findExisting = async () =>
    (
      await db()
        .select({ id: schema.playlists.id })
        .from(schema.playlists)
        .where(and(eq(schema.playlists.userId, user.id), eq(schema.playlists.provider, library.id), eq(schema.playlists.providerPlaylistId, providerPlaylistId)))
        .limit(1)
    )[0];
  const existing = await findExisting();
  if (existing) return { id: existing.id, existing: true };
  const reservation = await reserveAllowance(allowance, { userId: user.id }, "import");
  let p: { id: string };
  try {
    if (!allowance.unlimited && (await savedPlaylistCount(user.id)) >= allowance.limits.savedPlaylists) throw savedPlaylistLimitError(allowance.limits.savedPlaylists);
    const info = await library.getPlaylist(providerPlaylistId);
    if (!info) throw new NotFoundError();
    if (!info.editable) throw new LimitError("Only playlists you own or collaborate on can be imported (a Spotify restriction for this app).");
    // No genre lookups here: in Spotify's development mode artist genres come back empty (in
    // production none of 1,440 imported tracks got one), so they cost up to 25 calls per import
    // and most of the rate limiting for nothing. Generation enriches what it uses itself.
    const tooLong = () => new LimitError(`AFTERIMAGE can hold playlists of up to ${formatCount(MAX_ITEMS)} tracks, and this one is longer. Importing part of it could remove the rest from Spotify later, so it wasn't imported.`);
    // The total Spotify reports refuses it before reading every page (up to 21 calls).
    if (info.trackCount > MAX_ITEMS) throw tooLong();
    const tracks = await library.getPlaylistTracks(providerPlaylistId);
    if (tracks.length === 0) throw new LimitError("That playlist is empty, so there's nothing to import yet.");
    if (tracks.length > MAX_ITEMS) throw tooLong();
    const items: PlaylistItem[] = tracks.map((t) => ({ track: t, locked: false, pinned: false }));
    const identity = buildIdentity(items, null);
    const duration = items.reduce((s, i) => s + i.track.durationMs, 0);
    p = await createPlaylistWithinLimit({ userId: user.id, name: info.name, description: info.description, origin: "imported", targetDurationMs: duration, items, identity, provider: library.id, providerPlaylistId, providerSnapshotId: info.snapshotId, reason: "imported" }, allowance.unlimited ? null : allowance.limits.savedPlaylists);
  } catch (e) {
    await releaseAllowance(reservation).catch(() => undefined);
    // A parallel import of the same playlist won the unique link (playlists_provider_link), or took
    // the last free slot first (a LimitError under the per-user lock): use its copy.
    if (isUniqueViolation(e, "playlists_provider_link") || e instanceof LimitError) {
      const winner = await findExisting();
      if (winner) return { id: winner.id, existing: true };
    }
    throw e;
  }
  // No revalidatePath here: in a server action it makes Next.js re-render the page the action was
  // sent from (the Import page, which reads the Spotify list again) with every import. The
  // library pages are dynamic, so nothing is cached on the server for them; the Import page's
  // queue calls libraryChangedAction once after a run of imports, which clears the browser's
  // copies (back/forward) for the lot (src/lib/import-queue.ts).
  return { id: p.id, existing: false };
}

/** Once after a run of imports from the Import page: the library and the pages kept for back/forward show the new playlists. */
export async function libraryChangedAction(): Promise<ActionResult<null>> {
  return run("action.libraryChanged", async () => {
    await member();
    revalidatePath("/playlists");
    return null;
  });
}

export interface Proposal {
  mode: "preserve" | "smart" | "rebuild";
  baseVersion: number;
  items: PlaylistItem[];
  diff: { added: number; removed: number; moved: number; kept: number };
  addedKeys: string[];
  removedItems: PlaylistItem[];
  notes: string[];
  externalChange: boolean;
  /**
   * The music service's snapshot the proposal started from, when it started from the copy edited
   * there. Applying it to this playlist stores that snapshot: those edits are now part of the
   * version, so the next refresh mustn't take them for new outside edits (and replace the applied
   * changes with them).
   */
  remoteSnapshotId?: string;
  /** The snapshot AFTERIMAGE had stored when the proposal was made: the remote one is stored on apply only if it still is. */
  baseSnapshotId?: string | null;
  /**
   * For each proposed item, its position in version `baseVersion` when it is that version's track
   * unchanged (src/lib/item-refs.ts), else null. Applying sends those as references.
   */
  baseRefs: (number | null)[];
  /** v2 only: the track-to-recording map and rotation memory after this proposal, saved on apply. */
  curation?: { recordings: Record<string, string>; recentlyRemoved: string[] };
}

/** The tracks a proposal starts from: the latest version, or the music service's copy if it was edited there. */
async function startingPoint(userId: string, playlist: Awaited<ReturnType<typeof getOwnedPlaylist>>): Promise<{ items: PlaylistItem[]; stored: PlaylistItem[]; externalChange: boolean; notes: string[]; remoteSnapshotId?: string }> {
  const stored = await currentItems(playlist);
  let items = stored;
  let externalChange = false;
  let remoteSnapshotId: string | undefined;
  const notes: string[] = [];
  if (playlist.providerPlaylistId) {
    const library = await libraryFor(userId).catch(() => null);
    if (library) {
      const remote = await readRemote(library, playlist);
      if (remote.externalChange && remote.remoteTracks) {
        externalChange = true;
        remoteSnapshotId = remote.snapshotId ?? undefined;
        items = adoptRemote(items, remote.remoteTracks);
        notes.push("This playlist was edited outside AFTERIMAGE; the proposal starts from that latest version.");
      }
    }
  }
  return { items, stored, externalChange, notes, ...(remoteSnapshotId ? { remoteSnapshotId } : {}) };
}

/** Positions in the stored version of the proposed items that are its tracks unchanged (Proposal.baseRefs). */
function baseRefsOf(proposed: PlaylistItem[], stored: PlaylistItem[]): (number | null)[] {
  return toItemRefs(proposed, stored).map((x) => (isItemRef(x) ? x.ref : null));
}

/**
 * Proposes a modification without applying it: Preserve & optimise (order only), Smart Refresh
 * (rotate a share) or Full Rebuild (substantially new). The user reviews the diff, then applies.
 */
export async function proposeChangeAction(input: unknown): Promise<ActionResult<Proposal>> {
  return run("action.propose", async () => {
    const user = await member();
    await enforceRateLimit(LIMITS.generate, user.id);
    const data = z.object({ id: uuid, mode: z.enum(["preserve", "smart", "rebuild"]), rotationPercent: z.number().int().min(5).max(60).default(15) }).parse(input);
    const playlist = await getOwnedPlaylist(user.id, data.id);
    const { items, stored, externalChange, notes, remoteSnapshotId } = await startingPoint(user.id, playlist);
    const seed = hashString(`${playlist.id}:${Date.now()}`);
    const flags = await getFeatureFlags();
    const state = flags.curationV2 ? playlist.request?.curation : undefined;
    // v2 builds nothing from Spotify genres; the v1 identity is only computed for v1 playlists.
    const identity = () => playlist.identity ?? buildIdentity(items, null);
    let proposed: PlaylistItem[];
    let curation: Proposal["curation"];
    if (data.mode === "preserve" && state) {
      const out = await reorderV2({ items, state });
      proposed = out.items;
      notes.push(...out.notes);
    } else if (data.mode === "preserve") {
      proposed = sequence(items, { seed });
      notes.push("Track selection unchanged; only the order was optimised. Pinned tracks stay where they are.");
    } else {
      const allowance = await allowanceFor(user);
      proposed = await withAllowance(allowance, { userId: user.id }, "generate", async () => {
        const catalog = await catalogFor(user.id);
        if (state) {
          // v2: refresh rotates a share; rebuild rotates everything that is not locked or pinned.
          const out = await refreshV2({ source: catalog, userId: user.id, flags }, { items, state, targetDurationMs: playlist.targetDurationMs, rotationPercent: data.mode === "smart" ? data.rotationPercent : 100 });
          if (data.mode === "rebuild") notes.push("A new selection from the same request. Locked and pinned tracks are kept.", ...out.notes.filter((n) => !n.startsWith("Refreshed:")));
          else notes.push(...out.notes);
          curation = { recordings: out.state.recordings, recentlyRemoved: out.state.recentlyRemoved };
          return out.items;
        }
        const feedback = await userFeedback(user.id);
        if (data.mode === "smart") {
          const out = await refreshPlaylist({ source: catalog, feedback, maxCalls: 40 }, { items, identity: identity(), targetDurationMs: playlist.targetDurationMs, rotationPercent: data.rotationPercent, memory: await rotationMemory(playlist.id), seed });
          notes.push(...out.notes);
          return out.items;
        }
        const out = await rebuildPlaylist({ source: catalog, feedback, maxCalls: 60 }, { items, identity: identity(), targetDurationMs: playlist.targetDurationMs, seed });
        notes.push("A new selection in the same direction. Locked tracks are kept.", ...out.summary.notes);
        return out.items;
      });
    }
    const d: PlaylistDiff = diffPlaylists(items, proposed);
    const removedKeys = new Set(d.removed.map((t) => trackKey(t)));
    return {
      mode: data.mode,
      baseVersion: playlist.currentVersion,
      items: proposed,
      diff: { added: d.added.length, removed: d.removed.length, moved: d.moved, kept: d.kept.length },
      addedKeys: d.added.map((t) => trackKey(t)),
      removedItems: items.filter((i) => removedKeys.has(trackKey(i.track))),
      baseRefs: baseRefsOf(proposed, stored),
      notes,
      externalChange,
      ...(remoteSnapshotId ? { remoteSnapshotId, baseSnapshotId: playlist.providerSnapshotId } : {}),
      ...(curation ? { curation } : {}),
    };
  });
}

/**
 * Smart refresh from a ChatGPT answer the person pasted (docs/CHATGPT.md): swaps a share of the
 * tracks that are neither locked nor pinned for ChatGPT's suggestions that match on the music
 * service, at evenly spread positions. Returns an ordinary "smart" proposal, so the person reviews
 * and applies it exactly like the built-in refresh. Nothing is sent to ChatGPT from here.
 */
export async function proposeFromChatGptAction(input: unknown): Promise<ActionResult<Proposal>> {
  return run("action.propose_chatgpt", async () => {
    const user = await member();
    await enforceRateLimit(LIMITS.generate, user.id);
    const data = z.object({ id: uuid, answer: z.string().max(MAX_ANSWER_CHARS), rotationPercent: z.number().int().min(5).max(60).default(15) }).parse(input);
    const parsed = parseAnswer(data.answer);
    if (!parsed.ok) throw new GenerationInputError(parsed.error);
    const playlist = await getOwnedPlaylist(user.id, data.id);
    const { items, stored: storedItems, externalChange, notes, remoteSnapshotId } = await startingPoint(user.id, playlist);
    const swappable = items.map((it, i) => (it.locked || it.pinned ? -1 : i)).filter((i) => i >= 0);
    if (!swappable.length) throw new GenerationInputError("Every track in this playlist is locked or pinned, so there is nothing to swap.");
    const wanted = Math.max(1, Math.round((swappable.length * data.rotationPercent) / 100));
    const advanced = playlist.request?.advanced;
    const allowance = await allowanceFor(user);
    const sel = await withAllowance(allowance, { userId: user.id }, "generate", async () => {
      const catalog = await catalogFor(user.id);
      const matched = await matchSuggestions({ source: catalog }, parsed.answer.tracks, { avoidExplicit: advanced?.explicit === "avoid" });
      return { ...selectMatched(parsed.answer.tracks, matched.tracks, { advanced, keep: items, maxCount: wanted }), stoppedEarly: matched.stoppedEarly };
    });
    if (!sel.items.length) throw new GenerationInputError(sel.stoppedEarly ? "The music service's search limit was reached before any suggestion could be looked up. Try again in a few minutes." : "None of ChatGPT's suggestions could be used: they weren't found on the music service, are already in the playlist, or are left out by your settings. Ask ChatGPT for different tracks, then paste the new answer.");
    // Evenly spread positions among the swappable tracks, so the new tracks are woven through the list.
    const n = sel.items.length;
    const positions = Array.from({ length: n }, (_, k) => swappable[Math.floor(((k + 0.5) * swappable.length) / n)]!);
    const proposed = items.slice();
    positions.forEach((pos, k) => {
      proposed[pos] = sel.items[k]!;
    });
    notes.push(`Refreshed with ChatGPT: ${n} of ${swappable.length} unlocked tracks swapped for its suggestions, matched on the music service by title and artist. Locked and pinned tracks stay where they are.`);
    if (n < wanted) notes.push(`You asked to swap ${wanted}; only ${n} usable suggestion${n === 1 ? " was" : "s were"} found.`);
    const missing = unmatchedNote(sel.unmatched);
    if (missing) notes.push(missing);
    if (sel.filtered) notes.push(`${sel.filtered} matched suggestion${sel.filtered === 1 ? " was" : "s were"} already in the playlist or left out by your settings.`);
    const d: PlaylistDiff = diffPlaylists(items, proposed);
    const removedKeys = new Set(d.removed.map((t) => trackKey(t)));
    const removedItems = items.filter((i) => removedKeys.has(trackKey(i.track)));
    // A curation v2 playlist remembers what was rotated out, so a later refresh doesn't bring it straight back.
    const stored = playlist.request?.curation;
    const curation: Proposal["curation"] = stored ? { recordings: {}, recentlyRemoved: removedItems.map((i) => stored.recordings[i.track.id]).filter((m): m is string => !!m) } : undefined;
    return {
      mode: "smart",
      baseVersion: playlist.currentVersion,
      items: proposed,
      diff: { added: d.added.length, removed: d.removed.length, moved: d.moved, kept: d.kept.length },
      addedKeys: d.added.map((t) => trackKey(t)),
      removedItems,
      baseRefs: baseRefsOf(proposed, storedItems),
      notes,
      externalChange,
      ...(remoteSnapshotId ? { remoteSnapshotId, baseSnapshotId: playlist.providerSnapshotId } : {}),
      ...(curation ? { curation } : {}),
    };
  });
}

/** Applies a reviewed proposal: as a new version of this playlist, or as a new playlist. */
export async function applyProposalAction(input: unknown): Promise<ActionResult<{ id: string; version: number }>> {
  return run("action.apply", async () => {
    const user = await member();
    const data = z.object({ idempotencyKey, id: uuid, baseVersion: z.number().int().min(1), mode: z.enum(["preserve", "smart", "rebuild"]), items: itemsOrRefsSchema.min(1), target: z.enum(["this", "new"]), name: z.string().trim().min(1).max(100).optional(), curation: curationStateSchema.pick({ recordings: true, recentlyRemoved: true }).optional(), remoteSnapshotId: z.string().min(1).max(200).optional(), baseSnapshotId: z.string().max(200).nullable().optional() }).parse(input);
    // One press applies once: a lost answer retried must not add a second version or playlist.
    return once(user.id, data.idempotencyKey, "apply", async () => {
      const playlist = await getOwnedPlaylist(user.id, data.id);
      // Tracks kept from version `baseVersion` come as references to it (Proposal.baseRefs).
      const { items, base } = await resolveSentItems(playlist, data.baseVersion, data.items as ItemOrRef[]);
      // v2: the stored intent stays the server's; only the map for tracks in this list is taken from the proposal.
      const stored = playlist.request?.curation;
      const request = stored && data.curation && playlist.request ? { ...playlist.request, curation: nextCurationState(stored, items, data.curation) } : playlist.request;
      const allowance = await allowanceFor(user);
      const reason = data.mode === "preserve" ? "optimised" : data.mode === "smart" ? "refreshed" : "rebuilt";
      if (data.target === "new") {
        if (!allowance.unlimited && (await savedPlaylistCount(user.id)) >= allowance.limits.savedPlaylists) throw savedPlaylistLimitError(allowance.limits.savedPlaylists);
        const p = await createPlaylistWithinLimit({ userId: user.id, name: data.name ?? `${playlist.name} (${data.mode === "rebuild" ? "rebuilt" : "refreshed"})`, description: playlist.description, origin: "generated", targetDurationMs: playlist.targetDurationMs, items, identity: playlist.identity, request, reason: "generated" }, allowance.unlimited ? null : allowance.limits.savedPlaylists);
        revalidatePath("/playlists");
        return { id: p.id, version: 1 };
      }
      if (playlist.currentVersion !== data.baseVersion) throw new ConflictError();
      // Spotify's snapshot is stored only if the one stored when the proposal was made still is: a
      // Sync since then wrote over Spotify and stored a newer one, which must stay.
      const adopt = !!data.remoteSnapshotId && data.baseSnapshotId !== undefined && playlist.providerSnapshotId === data.baseSnapshotId;
      const patch = { ...(request !== playlist.request ? { request } : {}), ...(adopt ? { providerSnapshotId: data.remoteSnapshotId } : {}) };
      const version = await addVersion(db(), playlist, items, { reason, keep: allowance.limits.versionsKept, before: base ?? undefined, ...(Object.keys(patch).length ? { patch } : {}), ...(adopt ? { expectSnapshot: playlist.providerSnapshotId } : {}) });
      revalidatePath(`/playlists/${playlist.id}`);
      return { id: playlist.id, version };
    }, { request: asked(data) });
  });
}

export async function restoreVersionAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  return run("action.restore", async () => {
    const user = await member();
    const data = z.object({ idempotencyKey, id: uuid, version: z.number().int().min(1) }).parse(input);
    // One press restores once: a lost answer retried must not add a second restored version.
    const out = await once(user.id, data.idempotencyKey, "restore", async () => {
      const playlist = await getOwnedPlaylist(user.id, data.id);
      const items = await getVersionItems(playlist.id, data.version);
      if (!items) throw new NotFoundError("Version");
      const allowance = await allowanceFor(user);
      const version = await addVersion(db(), playlist, items, { reason: "restored", note: `Restored version ${data.version}.`, keep: allowance.limits.versionsKept });
      return { version };
    }, { request: asked(data) });
    revalidatePath(`/playlists/${data.id}`);
    return out;
  });
}

/** Removes the playlist from AFTERIMAGE (the copy on the music service, if any, is left alone). */
export async function deletePlaylistAction(input: unknown): Promise<ActionResult<null>> {
  return run("action.delete", async () => {
    const user = await member();
    const { id } = z.object({ id: uuid }).parse(input);
    const playlist = await getOwnedPlaylist(user.id, id);
    await db().delete(schema.playlists).where(and(eq(schema.playlists.id, playlist.id), eq(schema.playlists.userId, user.id)));
    revalidatePath("/playlists");
    return null;
  });
}

/** "Not for me": a track or an artist, remembered for future recommendations. */
export async function feedbackAction(input: unknown): Promise<ActionResult<null>> {
  return run("action.feedback", async () => {
    const user = await member();
    const data = z.object({ kind: z.enum(["dislike_track", "dislike_artist", "like_track"]), subjectKey: z.string().min(1).max(400), label: z.string().max(300), playlistId: uuid.optional(), trackId: z.string().min(1).max(80).optional() }).parse(input);
    const playlist = data.playlistId ? await getOwnedPlaylist(user.id, data.playlistId) : null;
    await db()
      .insert(schema.feedback)
      .values({ userId: user.id, kind: data.kind, subjectKey: data.subjectKey, label: data.label, playlistId: data.playlistId ?? null })
      .onConflictDoNothing();
    // Curation v2 keeps "not for me" against the MusicBrainz recording or artist, in the music
    // profile the person can see and edit (Account → Music profile). Only for tracks v2 chose.
    const mbid = data.trackId ? playlist?.request?.curation?.recordings[data.trackId] : undefined;
    if (mbid && data.kind !== "like_track" && (await getFeatureFlags()).curationV2) await recordNotForMeV2(user.id, data.kind, mbid);
    return null;
  });
}

export async function removeFeedbackAction(input: unknown): Promise<ActionResult<null>> {
  return run("action.removeFeedback", async () => {
    const user = await member();
    const { id } = z.object({ id: uuid }).parse(input);
    await db().delete(schema.feedback).where(and(eq(schema.feedback.id, id), eq(schema.feedback.userId, user.id)));
    revalidatePath("/settings");
    return null;
  });
}
