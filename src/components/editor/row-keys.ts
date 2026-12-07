import type { PlaylistItem } from "@/lib/playlist-types";

/*
  A key for each row that stays unique when a playlist holds the same track more than once
  (Spotify allows it, and imports keep it): the track's id for its first appearance, then
  `id~2`, `id~3`. Rows, drag and drop and the row actions use it, so acting on the second copy
  acts on that copy, not the first.
*/
export function rowKeys(items: readonly PlaylistItem[]): string[] {
  const seen = new Map<string, number>();
  return items.map((i) => {
    const n = (seen.get(i.track.id) ?? 0) + 1;
    seen.set(i.track.id, n);
    return n === 1 ? i.track.id : `${i.track.id}~${n}`;
  });
}
