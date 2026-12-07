"use client";

import * as React from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Lock, MoreHorizontal, Pin } from "lucide-react";
import type { PlaylistItem } from "@/lib/playlist-types";
import { formatTrackTime } from "@/lib/format";
import { Artwork } from "@/components/ui/misc";
import { Menu, type MenuItem } from "@/components/ui/overlay";
import { cn } from "@/lib/cn";

export interface RowActions {
  toggle: (index: number, flag: "locked" | "pinned") => void;
  move: (index: number, to: "up" | "down" | "top" | "bottom") => void;
  remove: (index: number) => void;
  replace: (index: number) => void;
  feedback?: (index: number, kind: "dislike_track" | "dislike_artist") => void;
}

// cn() doesn't merge conflicting utilities, so the display value is kept out of the shared base:
// a "hidden sm:inline-flex" button would otherwise also get "inline-flex" and show on phones.
const iconBase = "h-9 w-9 items-center justify-center rounded-md transition-colors";
const iconButton = `inline-flex ${iconBase}`;

export const TrackRow = React.memo(function TrackRow({ item, index, count, actions, showReason, highlight }: { item: PlaylistItem; index: number; count: number; actions: RowActions; showReason: boolean; highlight?: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.track.id, disabled: item.pinned });
  const t = item.track;
  const artists = t.artists.map((a) => a.name).join(", ");
  const menu: (MenuItem | "separator")[] = [
    { label: item.locked ? "Unlock" : "Lock", hint: item.locked ? undefined : "Keep through refreshes", onSelect: () => actions.toggle(index, "locked") },
    { label: item.pinned ? "Unpin position" : "Pin position", hint: item.pinned ? undefined : "Keep at #" + (index + 1), onSelect: () => actions.toggle(index, "pinned") },
    { label: "Replace…", onSelect: () => actions.replace(index), disabled: item.locked, hint: item.locked ? "Locked" : undefined },
    "separator",
    { label: "Move up", onSelect: () => actions.move(index, "up"), disabled: index === 0 || item.pinned },
    { label: "Move down", onSelect: () => actions.move(index, "down"), disabled: index === count - 1 || item.pinned },
    { label: "Move to top", onSelect: () => actions.move(index, "top"), disabled: index === 0 || item.pinned },
    { label: "Move to bottom", onSelect: () => actions.move(index, "bottom"), disabled: index === count - 1 || item.pinned },
    "separator",
  ];
  if (t.externalUrl) menu.push({ label: "Open in Spotify", href: t.externalUrl, onSelect: () => undefined });
  if (actions.feedback) {
    menu.push({ label: "Not for me", hint: "Avoid this track", onSelect: () => actions.feedback!(index, "dislike_track") });
    menu.push({ label: "Less of this artist", onSelect: () => actions.feedback!(index, "dislike_artist") });
  }
  menu.push({ label: "Remove", tone: "danger", onSelect: () => actions.remove(index), disabled: item.locked, hint: item.locked ? "Locked" : undefined });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("group relative flex items-center gap-2 border-b border-border px-1 py-1.5 first:rounded-t-panel last:rounded-b-panel last:border-b-0 sm:gap-3 sm:px-2", isDragging ? "z-10 bg-surface-3 shadow-xl" : "bg-surface", highlight && "bg-accent/5")}
      data-testid="track-row"
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={item.pinned ? `${t.title}: pinned at position ${index + 1}` : `Reorder ${t.title}, position ${index + 1} of ${count}`}
        aria-disabled={item.pinned || undefined}
        className={cn(iconButton, "shrink-0 touch-none", item.pinned ? "cursor-not-allowed text-fg-disabled" : "cursor-grab text-fg-subtle hover:text-fg active:cursor-grabbing")}
      >
        <GripVertical size={16} aria-hidden />
      </button>
      <span className="tabular hidden w-6 shrink-0 text-right text-xs text-fg-subtle sm:block">{index + 1}</span>
      <Artwork src={t.album.imageUrl} alt={t.album.name ? `${t.album.name} cover` : ""} size={40} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-sm text-fg">
          {t.externalUrl ? (
            <a href={t.externalUrl} target="_blank" rel="noopener noreferrer" className="truncate hover:underline">
              {t.title}
            </a>
          ) : (
            <span className="truncate">{t.title}</span>
          )}
          {t.explicit ? (
            <span className="shrink-0 rounded-sm bg-surface-3 px-1 text-2xs font-semibold text-fg-subtle" title="Explicit" aria-label="Explicit">
              E
            </span>
          ) : null}
        </p>
        <p className="truncate text-xs text-fg-subtle">
          {artists}
          <span className="hidden lg:inline">
            {t.album.name ? ` · ${t.album.name}` : ""}
            {t.album.releaseYear ? ` · ${t.album.releaseYear}` : ""}
          </span>
        </p>
        {showReason && item.reason ? <p className="mt-0.5 truncate text-xs text-fg-subtle italic">{item.reason}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {/* Phones: state shown as small marks; changed through the menu. */}
        <span className="flex items-center gap-1 pr-1 text-accent sm:hidden">
          {item.locked ? <Lock size={13} aria-label="Locked" /> : null}
          {item.pinned ? <Pin size={13} aria-label="Pinned" /> : null}
        </span>
        <button type="button" aria-pressed={item.locked} aria-label={item.locked ? `Unlock ${t.title}` : `Lock ${t.title}`} title={item.locked ? "Locked: kept through refreshes" : "Lock: keep through refreshes"} onClick={() => actions.toggle(index, "locked")} className={cn(iconBase, "hidden sm:inline-flex", item.locked ? "text-accent" : "text-fg-disabled hover:text-fg-muted")}>
          <Lock size={15} aria-hidden />
        </button>
        <button type="button" aria-pressed={item.pinned} aria-label={item.pinned ? `Unpin ${t.title}` : `Pin ${t.title} at position ${index + 1}`} title={item.pinned ? "Pinned to this position" : "Pin to this position"} onClick={() => actions.toggle(index, "pinned")} className={cn(iconBase, "hidden sm:inline-flex", item.pinned ? "text-accent" : "text-fg-disabled hover:text-fg-muted")}>
          <Pin size={15} aria-hidden />
        </button>
        <span className="tabular w-11 text-right text-xs text-fg-subtle">{formatTrackTime(t.durationMs)}</span>
        <Menu label={`Actions for ${t.title}`} items={menu} trigger={<MoreHorizontal size={18} aria-hidden />} triggerClassName={cn(iconButton, "text-fg-subtle hover:bg-surface-2 hover:text-fg")} />
      </div>
    </li>
  );
});
