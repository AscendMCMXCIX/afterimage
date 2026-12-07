"use server";

import "server-only";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import type { IdentityProfile, PlaylistItem } from "@/lib/playlist-types";
import { generationRequestSchema, identitySchema, itemsSchema, uuid } from "@/lib/validation";
import { buildIdentity, diffPlaylists, type PlaylistDiff } from "@/engine/operations";
import { rebuildPlaylist, refreshPlaylist } from "@/engine/pipeline";
import { sequence } from "@/engine/sequence";
import { trackKey } from "@/engine/track-text";
import { hashString } from "@/engine/random";
import { db, schema } from "../db";
import { requireUser } from "../auth/guards";
import { enforceRateLimit, LIMITS } from "../rate-limit";
import { isUniqueViolation } from "../db/errors";
import { entitlementFor, LimitError, recordUsage, releaseAllowance, reserveAllowance, savedPlaylistCount, withAllowance } from "../entitlements";
import { activeProvider, catalogFor, libraryFor } from "../providers";
import { ConflictError, NotFoundError, addVersion, adoptRemote, createPlaylistWithinLimit, currentItems, getOwnedPlaylist, getVersionItems, markSynced, readRemote, rotationMemory, userFeedback } from "../playlists";
import { run, type ActionResult } from "./result";

async function member() {
  const user = await requireUser();
  await enforceRateLimit(LIMITS.mutate, user.id);
  return user;
}

const saveInput = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(300),
  targetDurationMs: z.number().int().min(60_000).max(10 * 60 * 60_000),
  items: itemsSchema.min(1),
  identity: identitySchema,
  request: generationRequestSchema.optional(),
});

/** Saves a generated draft to the user's AFTERIMAGE library (not yet to Spotify). */
export async function saveDraftAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  return run("action.saveDraft", async () => {
    const user = await member();
    const data = saveInput.parse(input);
    const ent = await entitlementFor(user);
    if (!ent.unlimited && (await savedPlaylistCount(user.id)) >= ent.limits.savedPlaylists) throw new LimitError(`Your plan keeps up to ${ent.limits.savedPlaylists} playlists. Delete one or upgrade to keep more.`, ent.plan === "free");
    const p = await createPlaylistWithinLimit({ userId: user.id, name: data.name, description: data.description, origin: "generated", targetDurationMs: data.targetDurationMs, items: data.items as PlaylistItem[], identity: data.identity as IdentityProfile, request: data.request ?? null, reason: "generated" }, ent.unlimited ? null : ent.limits.savedPlaylists, ent.plan === "free");
    revalidatePath("/playlists");
    return { id: p.id };
  });
}

const updateInput = z.object({
  id: uuid,
  expectedVersion: z.number().int().min(1),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(300),
  targetDurationMs: z.number().int().min(60_000).max(10 * 60 * 60_000),
  items: itemsSchema,
  reason: z.enum(["edited", "optimised"]),
});

/** Saves edits as a new version (optimistic concurrency on the version the editor loaded). */
export async function updatePlaylistAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  return run("action.update", async () => {
    const user = await member();
    const data = updateInput.parse(input);
    const playlist = await getOwnedPlaylist(user.id, data.id);
    if (playlist.currentVersion !== data.expectedVersion) throw new ConflictError();
    const ent = await entitlementFor(user);
    const version = await addVersion(db(), playlist, data.items as PlaylistItem[], { reason: data.reason, keep: ent.limits.versionsKept, patch: { name: data.name, description: data.description, targetDurationMs: data.targetDurationMs } });
    revalidatePath(`/playlists/${playlist.id}`);
    return { version };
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
    const data = z.object({ id: uuid, target: z.enum(["new", "linked"]), overwrite: z.boolean().default(false), isPublic: z.boolean().default(false) }).parse(input);
    const playlist = await getOwnedPlaylist(user.id, data.id);
    const items = await currentItems(playlist);
    if (items.length === 0) throw new z.ZodError([]);
    const provider = activeProvider();
    if (items.some((i) => i.track.provider !== provider)) throw new LimitError("Some tracks come from a different music service and can't be saved there.", false);
    const library = await libraryFor(user.id);
    if (data.target === "linked" && playlist.providerPlaylistId) {
      const remote = await readRemote(library, playlist);
      if (remote.remoteMissing) throw new LimitError("The linked playlist no longer exists on the music service. Save it as a new playlist instead.", false);
      if (remote.externalChange && !data.overwrite) throw new LimitError("This playlist was changed outside AFTERIMAGE since it was last synced. Review the changes or choose to overwrite them.", false);
      const res = await library.replaceItems(playlist.providerPlaylistId, items.map((i) => i.track.id));
      await library.updateDetails(playlist.providerPlaylistId, { name: playlist.name, description: playlist.description });
      const fresh = await library.getPlaylist(playlist.providerPlaylistId);
      await markSynced(db(), playlist.id, fresh?.snapshotId ?? res.snapshotId);
      await recordUsage({ userId: user.id }, "export");
      revalidatePath(`/playlists/${playlist.id}`);
      return { providerPlaylistId: playlist.providerPlaylistId, externalUrl: fresh?.externalUrl ?? null };
    }
    const created = await library.createPlaylist({ name: playlist.name, description: playlist.description, isPublic: data.isPublic });
    const res = await library.replaceItems(created.id, items.map((i) => i.track.id));
    await markSynced(db(), playlist.id, res.snapshotId, created.id, library.id);
    await recordUsage({ userId: user.id }, "export");
    revalidatePath(`/playlists/${playlist.id}`);
    return { providerPlaylistId: created.id, externalUrl: created.externalUrl };
  });
}

/** Imports one of the user's own playlists from the music service into AFTERIMAGE. */
export async function importPlaylistAction(input: unknown): Promise<ActionResult<{ id: string; existing: boolean }>> {
  return run("action.import", async () => {
    const user = await member();
    const { providerPlaylistId } = z.object({ providerPlaylistId: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/) }).parse(input);
    const ent = await entitlementFor(user);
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
    const reservation = await reserveAllowance(ent, { userId: user.id }, "import");
    let p: { id: string };
    try {
      if (!ent.unlimited && (await savedPlaylistCount(user.id)) >= ent.limits.savedPlaylists) throw new LimitError(`Your plan keeps up to ${ent.limits.savedPlaylists} playlists.`, ent.plan === "free");
      const info = await library.getPlaylist(providerPlaylistId);
      if (!info) throw new NotFoundError();
      if (!info.editable) throw new LimitError("Only playlists you own or collaborate on can be imported (a Spotify restriction for this app).", false);
      const catalog = await catalogFor(user.id);
      const tracks = await catalog.enrichGenres(await library.getPlaylistTracks(providerPlaylistId));
      if (tracks.length === 0) throw new LimitError("That playlist is empty, so there's nothing to import yet.", false);
      const items: PlaylistItem[] = tracks.map((t) => ({ track: t, locked: false, pinned: false }));
      const identity = buildIdentity(items, null);
      const duration = items.reduce((s, i) => s + i.track.durationMs, 0);
      p = await createPlaylistWithinLimit({ userId: user.id, name: info.name, description: info.description, origin: "imported", targetDurationMs: duration, items, identity, provider: library.id, providerPlaylistId, providerSnapshotId: info.snapshotId, reason: "imported" }, ent.unlimited ? null : ent.limits.savedPlaylists, ent.plan === "free");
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
    revalidatePath("/playlists");
    return { id: p.id, existing: false };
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
    let items = await currentItems(playlist);
    let externalChange = false;
    const notes: string[] = [];
    if (playlist.providerPlaylistId) {
      const library = await libraryFor(user.id).catch(() => null);
      if (library) {
        const remote = await readRemote(library, playlist);
        if (remote.externalChange && remote.remoteTracks) {
          externalChange = true;
          items = adoptRemote(items, remote.remoteTracks);
          notes.push("This playlist was edited outside AFTERIMAGE; the proposal starts from that latest version.");
        }
      }
    }
    const seed = hashString(`${playlist.id}:${Date.now()}`);
    const identity = playlist.identity ?? buildIdentity(items, null);
    let proposed: PlaylistItem[];
    if (data.mode === "preserve") {
      proposed = sequence(items, { seed });
      notes.push("Track selection unchanged; only the order was optimised. Pinned tracks stay where they are.");
    } else {
      const ent = await entitlementFor(user);
      proposed = await withAllowance(ent, { userId: user.id }, "generate", async () => {
        const catalog = await catalogFor(user.id);
        const feedback = await userFeedback(user.id);
        if (data.mode === "smart") {
          const out = await refreshPlaylist({ source: catalog, feedback, maxCalls: 40 }, { items, identity, targetDurationMs: playlist.targetDurationMs, rotationPercent: data.rotationPercent, memory: await rotationMemory(playlist.id), seed });
          notes.push(...out.notes);
          return out.items;
        }
        const out = await rebuildPlaylist({ source: catalog, feedback, maxCalls: 60 }, { items, identity, targetDurationMs: playlist.targetDurationMs, seed });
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
      notes,
      externalChange,
    };
  });
}

/** Applies a reviewed proposal: as a new version of this playlist, or as a new playlist. */
export async function applyProposalAction(input: unknown): Promise<ActionResult<{ id: string; version: number }>> {
  return run("action.apply", async () => {
    const user = await member();
    const data = z.object({ id: uuid, baseVersion: z.number().int().min(1), mode: z.enum(["preserve", "smart", "rebuild"]), items: itemsSchema.min(1), target: z.enum(["this", "new"]), name: z.string().trim().min(1).max(100).optional() }).parse(input);
    const playlist = await getOwnedPlaylist(user.id, data.id);
    const ent = await entitlementFor(user);
    const reason = data.mode === "preserve" ? "optimised" : data.mode === "smart" ? "refreshed" : "rebuilt";
    if (data.target === "new") {
      if (!ent.unlimited && (await savedPlaylistCount(user.id)) >= ent.limits.savedPlaylists) throw new LimitError(`Your plan keeps up to ${ent.limits.savedPlaylists} playlists.`, ent.plan === "free");
      const p = await createPlaylistWithinLimit({ userId: user.id, name: data.name ?? `${playlist.name} (${data.mode === "rebuild" ? "rebuilt" : "refreshed"})`, description: playlist.description, origin: "generated", targetDurationMs: playlist.targetDurationMs, items: data.items as PlaylistItem[], identity: playlist.identity, request: playlist.request, reason: "generated" }, ent.unlimited ? null : ent.limits.savedPlaylists, ent.plan === "free");
      revalidatePath("/playlists");
      return { id: p.id, version: 1 };
    }
    if (playlist.currentVersion !== data.baseVersion) throw new ConflictError();
    const version = await addVersion(db(), playlist, data.items as PlaylistItem[], { reason, keep: ent.limits.versionsKept });
    revalidatePath(`/playlists/${playlist.id}`);
    return { id: playlist.id, version };
  });
}

export async function restoreVersionAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  return run("action.restore", async () => {
    const user = await member();
    const data = z.object({ id: uuid, version: z.number().int().min(1) }).parse(input);
    const playlist = await getOwnedPlaylist(user.id, data.id);
    const items = await getVersionItems(playlist.id, data.version);
    if (!items) throw new NotFoundError("Version");
    const ent = await entitlementFor(user);
    const version = await addVersion(db(), playlist, items, { reason: "restored", note: `Restored version ${data.version}.`, keep: ent.limits.versionsKept });
    revalidatePath(`/playlists/${playlist.id}`);
    return { version };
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
    const data = z.object({ kind: z.enum(["dislike_track", "dislike_artist", "like_track"]), subjectKey: z.string().min(1).max(400), label: z.string().max(300), playlistId: uuid.optional() }).parse(input);
    if (data.playlistId) await getOwnedPlaylist(user.id, data.playlistId);
    await db()
      .insert(schema.feedback)
      .values({ userId: user.id, kind: data.kind, subjectKey: data.subjectKey, label: data.label, playlistId: data.playlistId ?? null })
      .onConflictDoNothing();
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
