import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { IdentityProfile, PlaylistItem, Track } from "@/lib/playlist-types";
import { trackKey } from "@/engine/track-text";
import { diffPlaylists, type RotationMemory } from "@/engine/operations";
import type { UserLibrary } from "@/providers/types";
import { db, lockFor, schema, type Tx } from "./db";
import { LimitError, savedPlaylistLimitError } from "./allowances";
import { MAX_ITEMS } from "@/lib/validation";
import { formatCount } from "@/lib/format";
import { hasItemRefs, resolveItemRefs, StaleItemRefError, type ItemOrRef } from "@/lib/item-refs";

/*
  Playlist storage. Every read and write is scoped by user id: a playlist id from the browser is
  never trusted on its own (no insecure direct object references).
*/

export type PlaylistRow = typeof schema.playlists.$inferSelect;
export type VersionRow = typeof schema.playlistVersions.$inferSelect;
type Reason = VersionRow["reason"];

export class NotFoundError extends Error {
  constructor(what = "Playlist") {
    super(`${what} not found.`);
  }
}

export async function getOwnedPlaylist(userId: string, playlistId: string): Promise<PlaylistRow> {
  const rows = await db()
    .select()
    .from(schema.playlists)
    .where(and(eq(schema.playlists.id, playlistId), eq(schema.playlists.userId, userId)))
    .limit(1);
  if (!rows[0]) throw new NotFoundError();
  return rows[0];
}

export async function currentItems(playlist: PlaylistRow): Promise<PlaylistItem[]> {
  const rows = await db()
    .select({ items: schema.playlistVersions.items })
    .from(schema.playlistVersions)
    .where(and(eq(schema.playlistVersions.playlistId, playlist.id), eq(schema.playlistVersions.version, playlist.currentVersion)))
    .limit(1);
  return rows[0]?.items ?? [];
}

export async function listPlaylists(userId: string) {
  return db()
    .select({
      id: schema.playlists.id,
      name: schema.playlists.name,
      origin: schema.playlists.origin,
      provider: schema.playlists.provider,
      providerPlaylistId: schema.playlists.providerPlaylistId,
      updatedAt: schema.playlists.updatedAt,
      targetDurationMs: schema.playlists.targetDurationMs,
      currentVersion: schema.playlists.currentVersion,
      automationEnabled: schema.automations.enabled,
      automationPaused: schema.automations.paused,
      nextRunAt: schema.automations.nextRunAt,
      lastStatus: schema.automations.lastStatus,
      trackCount: sql<number>`coalesce(jsonb_array_length(${schema.playlistVersions.items}), 0)`,
      durationMs: sql<number>`coalesce((select sum((x->'track'->>'durationMs')::bigint) from jsonb_array_elements(${schema.playlistVersions.items}) x), 0)`,
      artwork: sql<string | null>`${schema.playlistVersions.items}->0->'track'->'album'->>'imageUrl'`,
    })
    .from(schema.playlists)
    .leftJoin(schema.automations, eq(schema.automations.playlistId, schema.playlists.id))
    .leftJoin(schema.playlistVersions, and(eq(schema.playlistVersions.playlistId, schema.playlists.id), eq(schema.playlistVersions.version, schema.playlists.currentVersion)))
    .where(eq(schema.playlists.userId, userId))
    .orderBy(desc(schema.playlists.updatedAt))
    .limit(500);
}

/**
 * Creates a playlist within the limit on saved playlists. The count and the insert run in
 * one transaction under a per-user lock, so concurrent saves can't exceed the limit together.
 */
export async function createPlaylistWithinLimit(input: Parameters<typeof createPlaylist>[1], limit: number | null): Promise<PlaylistRow> {
  return db().transaction(async (tx) => {
    await lockFor(tx, `playlists:${input.userId}`);
    if (limit !== null) {
      const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.playlists).where(eq(schema.playlists.userId, input.userId));
      if ((row?.n ?? 0) >= limit) throw savedPlaylistLimitError(limit);
    }
    return createPlaylist(tx, input);
  });
}

export async function createPlaylist(
  tx: Tx,
  input: { userId: string; name: string; description: string; origin: PlaylistRow["origin"]; targetDurationMs: number; items: PlaylistItem[]; identity: IdentityProfile | null; request?: PlaylistRow["request"]; provider?: PlaylistRow["provider"]; providerPlaylistId?: string | null; providerSnapshotId?: string | null; reason: Reason },
): Promise<PlaylistRow> {
  const [p] = await tx
    .insert(schema.playlists)
    .values({
      userId: input.userId,
      name: input.name,
      description: input.description,
      origin: input.origin,
      targetDurationMs: input.targetDurationMs,
      identity: input.identity,
      request: input.request ?? null,
      provider: input.provider ?? null,
      providerPlaylistId: input.providerPlaylistId ?? null,
      providerSnapshotId: input.providerSnapshotId ?? null,
      lastSyncedAt: input.providerSnapshotId ? new Date() : null,
      currentVersion: 1,
    })
    .returning();
  await tx.insert(schema.playlistVersions).values({ playlistId: p!.id, version: 1, items: input.items, reason: input.reason });
  await recordTrackEvents(tx, p!.id, [], input.items);
  return p!;
}

/**
 * Adds a new version and makes it current. Concurrency: the update is conditional on the version
 * the caller read, so two writers can't silently overwrite each other (optimistic locking).
 */
export async function addVersion(
  tx: Tx,
  playlist: PlaylistRow,
  items: PlaylistItem[],
  opts: { reason: Reason; author?: "user" | "automation"; note?: string; keep: number; patch?: Partial<typeof schema.playlists.$inferInsert>; /** Also require this stored snapshot (null: none). */ expectSnapshot?: string | null; before?: PlaylistItem[] },
): Promise<number> {
  // The current version's items, when the caller has already read them (resolveSentItems).
  const before = opts.before ?? (await currentItems(playlist));
  const next = playlist.currentVersion + 1;
  // All or nothing: a connection lost (or a time limit hit) between moving current_version and
  // inserting that version would leave the playlist pointing at a version that doesn't exist.
  // Inside a caller's transaction this is a savepoint.
  await tx.transaction(async (t) => {
    const updated = await t
      .update(schema.playlists)
      .set({ currentVersion: next, updatedAt: new Date(), ...(opts.patch ?? {}) })
      .where(
        and(
          eq(schema.playlists.id, playlist.id),
          eq(schema.playlists.currentVersion, playlist.currentVersion),
          opts.expectSnapshot === undefined ? undefined : opts.expectSnapshot === null ? isNull(schema.playlists.providerSnapshotId) : eq(schema.playlists.providerSnapshotId, opts.expectSnapshot),
        ),
      )
      .returning({ id: schema.playlists.id });
    if (updated.length === 0) throw new ConflictError();
    await t.insert(schema.playlistVersions).values({ playlistId: playlist.id, version: next, items, reason: opts.reason, author: opts.author ?? "user", note: opts.note ?? null });
    await recordTrackEvents(t, playlist.id, before, items);
    if (opts.keep > 0) {
      await t.delete(schema.playlistVersions).where(and(eq(schema.playlistVersions.playlistId, playlist.id), lt(schema.playlistVersions.version, next - opts.keep + 1)));
    }
  });
  return next;
}

export class ConflictError extends Error {
  constructor(message = "This playlist changed in another tab or by an automatic refresh. Reload to see the latest version.") {
    super(message);
  }
}

async function recordTrackEvents(tx: Tx, playlistId: string, before: PlaylistItem[], after: PlaylistItem[]) {
  const d = diffPlaylists(before, after);
  const rows = [...d.added.map((t) => ({ playlistId, trackKey: trackKey(t), event: "added" as const })), ...d.removed.map((t) => ({ playlistId, trackKey: trackKey(t), event: "removed" as const }))];
  if (rows.length) await tx.insert(schema.trackHistory).values(rows);
}

export async function listVersions(playlistId: string) {
  return db()
    .select({ version: schema.playlistVersions.version, reason: schema.playlistVersions.reason, author: schema.playlistVersions.author, note: schema.playlistVersions.note, createdAt: schema.playlistVersions.createdAt, trackCount: sql<number>`jsonb_array_length(${schema.playlistVersions.items})` })
    .from(schema.playlistVersions)
    .where(eq(schema.playlistVersions.playlistId, playlistId))
    .orderBy(desc(schema.playlistVersions.version))
    .limit(200);
}

/**
 * The full track list a write sent, with its references (src/lib/item-refs.ts) resolved against
 * version `version` of this playlist, which the caller has already checked is the user's own.
 * Returns the base it read too (or null when the list held no references). A reference outside
 * that version, or naming another track, or a version that is no longer kept, is refused as a
 * conflict: the list was made from something the server doesn't hold.
 */
export async function resolveSentItems(playlist: PlaylistRow, version: number, sent: ItemOrRef[]): Promise<{ items: PlaylistItem[]; base: PlaylistItem[] | null }> {
  if (!hasItemRefs(sent)) return { items: sent as PlaylistItem[], base: null };
  const base = version === playlist.currentVersion ? await currentItems(playlist) : await getVersionItems(playlist.id, version);
  if (!base) throw new ConflictError();
  try {
    return { items: resolveItemRefs(sent, base), base };
  } catch (err) {
    if (err instanceof StaleItemRefError) throw new ConflictError();
    throw err;
  }
}

export async function getVersionItems(playlistId: string, version: number): Promise<PlaylistItem[] | null> {
  const rows = await db()
    .select({ items: schema.playlistVersions.items })
    .from(schema.playlistVersions)
    .where(and(eq(schema.playlistVersions.playlistId, playlistId), eq(schema.playlistVersions.version, version)))
    .limit(1);
  return rows[0]?.items ?? null;
}

/** Rotation memory for refreshes: recently removed tracks (cool-down), add dates and churned tracks. */
export async function rotationMemory(playlistId: string, cooldownDays = 90): Promise<RotationMemory> {
  const since = new Date(Date.now() - 365 * 86_400_000);
  const rows = await db()
    .select({ key: schema.trackHistory.trackKey, event: schema.trackHistory.event, at: schema.trackHistory.at })
    .from(schema.trackHistory)
    .where(and(eq(schema.trackHistory.playlistId, playlistId), gte(schema.trackHistory.at, since)))
    .orderBy(asc(schema.trackHistory.at));
  const cooldown = Date.now() - cooldownDays * 86_400_000;
  const recentlyRemoved = new Set<string>();
  const removals = new Map<string, number>();
  const addedAt = new Map<string, string>();
  for (const r of rows) {
    if (r.event === "removed") {
      removals.set(r.key, (removals.get(r.key) ?? 0) + 1);
      if (r.at.getTime() >= cooldown) recentlyRemoved.add(r.key);
    } else addedAt.set(r.key, r.at.toISOString());
  }
  return { recentlyRemoved, addedAt, churned: new Set([...removals].filter(([, n]) => n > 1).map(([k]) => k)) };
}

export async function userFeedback(userId: string) {
  const rows = await db().select({ kind: schema.feedback.kind, key: schema.feedback.subjectKey }).from(schema.feedback).where(eq(schema.feedback.userId, userId));
  return {
    dislikedTrackKeys: new Set(rows.filter((r) => r.kind === "dislike_track").map((r) => r.key)),
    dislikedArtistIds: new Set(rows.filter((r) => r.kind === "dislike_artist").map((r) => r.key)),
    likedTrackKeys: new Set(rows.filter((r) => r.kind === "like_track").map((r) => r.key)),
  };
}

/* ------------------------------------------------------------ provider sync ---- */

export interface SyncState {
  linked: boolean;
  externalChange: boolean;
  remoteMissing: boolean;
  remoteTracks: Track[] | null;
  snapshotId: string | null;
  /** The playlist holds the start of the version we were writing when a write was cut off. */
  unfinishedWrite?: boolean;
}

/** Reads the provider's current state for a linked playlist and reports whether it changed outside AFTERIMAGE. */
export async function readRemote(library: UserLibrary, playlist: PlaylistRow): Promise<SyncState> {
  if (!playlist.providerPlaylistId || playlist.provider !== library.id) return { linked: false, externalChange: false, remoteMissing: false, remoteTracks: null, snapshotId: null };
  const info = await library.getPlaylist(playlist.providerPlaylistId);
  if (!info) return { linked: true, externalChange: false, remoteMissing: true, remoteTracks: null, snapshotId: null };
  if (info.snapshotId === playlist.providerSnapshotId) return { linked: true, externalChange: false, remoteMissing: false, remoteTracks: null, snapshotId: info.snapshotId };
  // Snapshot differs: compare actual contents (a rename alone also changes the snapshot).
  // The total Spotify reports refuses an over-long playlist before reading all its pages.
  const tooLong = () => new LimitError(`This playlist now has more than ${formatCount(MAX_ITEMS)} tracks on Spotify, more than AFTERIMAGE can hold, so it can't be synced from here.`);
  if (info.trackCount > MAX_ITEMS) throw tooLong();
  const remoteTracks = await library.getPlaylistTracks(playlist.providerPlaylistId);
  if (remoteTracks.length > MAX_ITEMS) throw tooLong();
  const local = await currentItems(playlist);
  const same = remoteTracks.length === local.length && remoteTracks.every((t, i) => t.id === local[i]!.track.id);
  if (!same && playlist.pendingPushVersion) {
    // Our own write was cut off partway (Spotify takes 100 tracks per request): the playlist holds
    // the start of the version we were writing. That is not an edit made elsewhere: finishing the
    // write puts it right, where adopting it would drop the rest of the tracks.
    // A cut-off write leaves whole requests behind: a multiple of WRITE_CHUNK tracks, short of the
    // version (or all of it, when only the confirmation was lost). Anything else, such as the
    // person deleting a few tracks at the end on Spotify, is an edit made elsewhere.
    const pending = await getVersionItems(playlist.id, playlist.pendingPushVersion);
    const n = remoteTracks.length;
    const cutOff = n > 0 && n % library.writeChunk === 0 && n < (pending?.length ?? 0);
    const whole = n === pending?.length;
    if (pending && (cutOff || whole) && remoteTracks.every((t, i) => t.id === pending[i]!.track.id)) {
      return { linked: true, externalChange: false, remoteMissing: false, remoteTracks, snapshotId: info.snapshotId, unfinishedWrite: true };
    }
  }
  return { linked: true, externalChange: !same, remoteMissing: false, remoteTracks, snapshotId: info.snapshotId };
}

/** Notes the version about to be written to the music service; markSynced clears it once the write is confirmed. */
export async function markPushing(tx: Tx, playlistId: string, version: number) {
  await tx.update(schema.playlists).set({ pendingPushVersion: version }).where(eq(schema.playlists.id, playlistId));
}

/** Merges external edits into AFTERIMAGE's items, keeping our lock/pin flags for tracks that remain. */
export function adoptRemote(local: PlaylistItem[], remote: Track[]): PlaylistItem[] {
  const flags = new Map(local.map((i) => [i.track.id, i]));
  return remote.map((t) => {
    const prev = flags.get(t.id);
    return { track: prev ? { ...t, genres: prev.track.genres, genreSource: prev.track.genreSource } : t, locked: prev?.locked ?? false, pinned: prev?.pinned ?? false, reason: prev?.reason };
  });
}

export async function markSynced(tx: Tx, playlistId: string, snapshotId: string, providerPlaylistId?: string, provider?: PlaylistRow["provider"]) {
  await tx
    .update(schema.playlists)
    .set({ providerSnapshotId: snapshotId, lastSyncedAt: new Date(), pendingPushVersion: null, ...(providerPlaylistId ? { providerPlaylistId, provider } : {}) })
    .where(eq(schema.playlists.id, playlistId));
}

export async function deletePlaylistsForProvider(userId: string, provider: "spotify" | "demo") {
  const rows = await db().select({ id: schema.playlists.id }).from(schema.playlists).where(and(eq(schema.playlists.userId, userId), eq(schema.playlists.provider, provider)));
  if (rows.length) await db().delete(schema.playlists).where(inArray(schema.playlists.id, rows.map((r) => r.id)));
  return rows.length;
}
