import type { PlaylistItem, Track } from "./playlist-types";

/*
  Pure list operations behind the editor, kept here so they are unit tested apart from the UI.
  Pinned items keep their index through moves made by other items: a move of a free item skips
  over pinned slots, and pinned items can only be moved deliberately (after unpinning).
*/

export function totalDuration(items: PlaylistItem[]): number {
  return items.reduce((s, i) => s + i.track.durationMs, 0);
}

/** Moves one item from `from` to `to`, keeping every other pinned item at its index. */
export function moveItem(items: PlaylistItem[], from: number, to: number): PlaylistItem[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const moving = items[from]!;
  const pinnedAt = new Map<number, PlaylistItem>();
  items.forEach((it, i) => {
    if (it.pinned && i !== from) pinnedAt.set(i, it);
  });
  if (pinnedAt.has(to)) return items; // can't drop onto a pinned slot
  const free = items.filter((it, i) => i !== from && !pinnedAt.has(i));
  // Position among free items that corresponds to `to`.
  let freeIndex = 0;
  for (let i = 0; i < to; i++) if (!pinnedAt.has(i)) freeIndex++;
  free.splice(freeIndex, 0, { ...moving, pinned: false });
  const out: PlaylistItem[] = [];
  let k = 0;
  for (let i = 0; i < items.length; i++) out.push(pinnedAt.get(i) ?? free[k++]!);
  // Re-apply the moved item's own pin flag (moving a pinned item re-pins it at its new position).
  if (moving.pinned) out[to] = { ...out[to]!, pinned: true };
  return out;
}

/** The nearest index in a direction that a free item can move to (skipping pinned slots). */
export function neighbourSlot(items: PlaylistItem[], index: number, direction: -1 | 1): number | null {
  for (let i = index + direction; i >= 0 && i < items.length; i += direction) if (!items[i]!.pinned) return i;
  return null;
}

export function removeAt(items: PlaylistItem[], index: number): PlaylistItem[] {
  return items.filter((_, i) => i !== index);
}

export function replaceAt(items: PlaylistItem[], index: number, next: PlaylistItem): PlaylistItem[] {
  const prev = items[index];
  if (!prev) return items;
  return items.map((it, i) => (i === index ? { ...next, pinned: prev.pinned, locked: false } : it));
}

export function toggleFlag(items: PlaylistItem[], index: number, flag: "locked" | "pinned"): PlaylistItem[] {
  return items.map((it, i) => (i === index ? { ...it, [flag]: !it[flag] } : it));
}

export function insertAt(items: PlaylistItem[], index: number, item: PlaylistItem): PlaylistItem[] {
  const out = items.slice();
  out.splice(Math.max(0, Math.min(index, items.length)), 0, item);
  return out;
}

export function containsTrack(items: PlaylistItem[], track: Track): boolean {
  return items.some((i) => i.track.id === track.id);
}

/**
 * Trims to the target duration by removing unlocked, unpinned tracks from the end, stopping
 * as soon as the total is within one average track of the target. Returns the removed count.
 */
export function trimToTarget(items: PlaylistItem[], targetMs: number): { items: PlaylistItem[]; removed: number } {
  const out = items.slice();
  let total = totalDuration(out);
  let removed = 0;
  for (let i = out.length - 1; i >= 0 && total > targetMs; i--) {
    const it = out[i]!;
    if (it.locked || it.pinned) continue;
    // Stop if removing this one would undershoot by more than it would overshoot.
    if (total - it.track.durationMs < targetMs && total - targetMs < targetMs - (total - it.track.durationMs)) break;
    out.splice(i, 1);
    total -= it.track.durationMs;
    removed++;
  }
  return { items: out, removed };
}

/** Within ±5 % (minimum ±3 minutes) of the target counts as on target. */
export function durationStatus(totalMs: number, targetMs: number): "short" | "on" | "long" {
  const tolerance = Math.max(3 * 60_000, targetMs * 0.05);
  if (totalMs < targetMs - tolerance) return "short";
  if (totalMs > targetMs + tolerance) return "long";
  return "on";
}

function csvCell(v: string): string {
  // Quote every cell; neutralise spreadsheet formulas (CSV injection).
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(items: PlaylistItem[]): string {
  const header = ["#", "Title", "Artists", "Album", "Year", "Duration (s)", "Spotify link"];
  const rows = items.map((it, i) => [String(i + 1), it.track.title, it.track.artists.map((a) => a.name).join(", "), it.track.album.name, it.track.album.releaseYear ? String(it.track.album.releaseYear) : "", String(Math.round(it.track.durationMs / 1000)), it.track.externalUrl ?? ""]);
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function toPlainText(name: string, items: PlaylistItem[]): string {
  return [name, "", ...items.map((it, i) => `${i + 1}. ${it.track.artists.map((a) => a.name).join(", ")} - ${it.track.title}`)].join("\n") + "\n";
}

export function safeFileName(name: string): string {
  return (name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "playlist").toLowerCase();
}
