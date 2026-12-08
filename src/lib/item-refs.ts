import type { PlaylistItem, Track } from "./playlist-types";

/*
  Compact track lists for writes to a saved playlist (Save, Replace, Fill, applying a refresh).

  A long playlist sent whole is about 500-800 bytes a track: 1,000 tracks come close to the
  server-action body limit (next.config.ts) and take seconds to upload on a phone. Most of a list
  being saved is already stored, so a track the server holds at the same place in the version the
  editor loaded (the base) is sent as a reference: its position there, its id (checked), and its
  lock and pin, which the editor can change. Every other track (added, replaced, or changed) is
  sent whole, as before.

  The server rebuilds the list from its own copy of the base (resolveItemRefs): the stored track and
  reason, with the lock and pin sent. A reference outside the base, or whose id isn't the base's
  track there, is refused. The base is always a version of the caller's own playlist, read by the
  server; nothing is looked up by a reference alone.
*/

export interface ItemRef {
  /** Position of the track in the base version. */
  ref: number;
  /** The track's id, checked against the base's track at `ref`. */
  id: string;
  locked: boolean;
  pinned: boolean;
}

export type ItemOrRef = PlaylistItem | ItemRef;

export function isItemRef(x: ItemOrRef): x is ItemRef {
  return typeof (x as ItemRef).ref === "number";
}

/** Same track metadata: by identity (the editor keeps the objects it was given), else by value. */
function sameTrack(a: Track, b: Track): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Encodes `items` against `base`: each item whose track and reason are the base's at some position
 * becomes a reference to that position; any other is sent whole. Deterministic for the same input.
 */
export function toItemRefs(items: readonly PlaylistItem[], base: readonly PlaylistItem[]): ItemOrRef[] {
  const byTrack = new Map<Track, number>();
  let byId: Map<string, number[]> | null = null;
  base.forEach((it, i) => {
    if (!byTrack.has(it.track)) byTrack.set(it.track, i);
  });
  return items.map((it) => {
    let at = byTrack.get(it.track);
    if (at === undefined) {
      // Not the same object (unsaved edits restored from this tab's storage): match by value.
      if (!byId) {
        byId = new Map();
        base.forEach((b, i) => {
          const list = byId!.get(b.track.id);
          if (list) list.push(i);
          else byId!.set(b.track.id, [i]);
        });
      }
      at = byId.get(it.track.id)?.find((i) => sameTrack(base[i]!.track, it.track));
    }
    if (at === undefined || base[at]!.reason !== it.reason) return it;
    return { ref: at, id: it.track.id, locked: it.locked, pinned: it.pinned };
  });
}

/** A reference that doesn't point at the track it names in the base. */
export class StaleItemRefError extends Error {
  constructor() {
    super("A track in the list doesn't match the saved version it refers to.");
  }
}

/**
 * Rebuilds a full list from `sent` and the stored `base`. References take the base's track and
 * reason with the lock and pin sent; whole items are kept as they are. Throws StaleItemRefError for
 * a reference outside the base or naming another track.
 */
export function resolveItemRefs(sent: readonly ItemOrRef[], base: readonly PlaylistItem[]): PlaylistItem[] {
  return sent.map((x) => {
    if (!isItemRef(x)) return x;
    const b = Number.isInteger(x.ref) && x.ref >= 0 ? base[x.ref] : undefined;
    if (!b || b.track.id !== x.id) throw new StaleItemRefError();
    const item: PlaylistItem = { track: b.track, locked: x.locked, pinned: x.pinned };
    if (b.reason !== undefined) item.reason = b.reason;
    return item;
  });
}

export function hasItemRefs(sent: readonly ItemOrRef[]): boolean {
  return sent.some(isItemRef);
}

/** `items` with those the server marked as unchanged base tracks (a refresh's Proposal.baseRefs) sent as references. */
export function withBaseRefs(items: readonly PlaylistItem[], refs: readonly (number | null)[] | undefined): ItemOrRef[] {
  return items.map((it, k) => {
    const ref = refs?.[k];
    return typeof ref === "number" ? { ref, id: it.track.id, locked: it.locked, pinned: it.pinned } : it;
  });
}
