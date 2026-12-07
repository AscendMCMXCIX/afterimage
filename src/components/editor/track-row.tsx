"use client";

import * as React from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Lock, Pin } from "lucide-react";
import type { PlaylistItem } from "@/lib/playlist-types";
import { formatTrackTime } from "@/lib/format";
import { Artwork } from "@/components/ui/misc";
import { Menu, type MenuItem } from "@/components/ui/overlay";
import { cn } from "@/lib/cn";

/**
  What a row's controls do, by track id. The editor keeps one object for its whole life (each action
  looks up the latest list when it runs), so a memoised row re-renders only when its own track, its
  position or the list's length changes.
*/
export interface RowActions {
  toggle: (trackId: string, flag: "locked" | "pinned") => void;
  move: (trackId: string, to: "up" | "down" | "top" | "bottom") => void;
  remove: (trackId: string) => void;
  replace: (trackId: string) => void;
  feedback?: (trackId: string, kind: "dislike_track" | "dislike_artist") => void;
}

// cn() doesn't merge conflicting utilities, so the display value is kept out of the shared base:
// a "hidden sm:inline-flex" button would otherwise also get "inline-flex" and show on phones.
const iconBase = "h-9 w-9 items-center justify-center rounded-md transition-colors";
const iconButton = `inline-flex ${iconBase}`;

/*
  Every row shows the same four icons (Lucide's grip-vertical, lock, pin and ellipsis; ISC licence).
  They are drawn once, in RowIconSprite beside the list, and each row points to them with <use>: a
  400-track list draws 1,600 of them, and this keeps each to two elements and a few bytes of markup
  instead of up to seven elements and 600 bytes. Same shapes, sizes, stroke and colour as the Lucide
  components.
*/
type RowIconName = "grip" | "lock" | "pin" | "more";
const iconId = (name: RowIconName) => `track-row-icon-${name}`;
const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function RowIconSprite() {
  return (
    <svg aria-hidden="true" focusable="false" className="pointer-events-none absolute size-0 overflow-hidden">
      <symbol id={iconId("grip")} viewBox="0 0 24 24">
        <g {...STROKE}>
          <circle cx="9" cy="12" r="1" />
          <circle cx="9" cy="5" r="1" />
          <circle cx="9" cy="19" r="1" />
          <circle cx="15" cy="12" r="1" />
          <circle cx="15" cy="5" r="1" />
          <circle cx="15" cy="19" r="1" />
        </g>
      </symbol>
      <symbol id={iconId("lock")} viewBox="0 0 24 24">
        <g {...STROKE}>
          <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </g>
      </symbol>
      <symbol id={iconId("pin")} viewBox="0 0 24 24">
        <g {...STROKE}>
          <path d="M12 17v5" />
          <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
        </g>
      </symbol>
      <symbol id={iconId("more")} viewBox="0 0 24 24">
        <g {...STROKE}>
          <circle cx="12" cy="12" r="1" />
          <circle cx="19" cy="12" r="1" />
          <circle cx="5" cy="12" r="1" />
        </g>
      </symbol>
    </svg>
  );
}

// Made once and shared by every row: no component per icon, and React skips them when a row updates.
const rowIcon = (name: RowIconName, size: number) => (
  <svg width={size} height={size} aria-hidden="true">
    <use href={`#${iconId(name)}`} />
  </svg>
);
const GRIP_ICON = rowIcon("grip", 16);
const LOCK_ICON = rowIcon("lock", 15);
const PIN_ICON = rowIcon("pin", 15);
const MORE_ICON = rowIcon("more", 18);

/*
  A row is split in two. TrackRow holds the sortable state (dnd-kit re-renders every sortable when a
  row is added or removed, a second time once its droppables settle) and draws only the row and its
  drag handle. RowBody, memoised, draws the rest; it re-renders only when its track, its position
  or whether it is last changes, so adding or removing one track redraws the bodies after it, once.
*/
export const TrackRow = React.memo(function TrackRow({ item, index, count, actions, showReason, highlight }: { item: PlaylistItem; index: number; count: number; actions: RowActions; showReason: boolean; highlight?: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.track.id, disabled: item.pinned });
  const t = item.track;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("track-row-skip group relative flex items-center gap-2 border-b border-border px-1 py-1.5 first:rounded-t-panel last:rounded-b-panel last:border-b-0 sm:gap-3 sm:px-2", isDragging ? "z-10 bg-surface-3 shadow-xl" : "bg-surface", highlight && "bg-accent/5")}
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
        {GRIP_ICON}
      </button>
      <RowBody item={item} index={index} last={index === count - 1} actions={actions} showReason={showReason} />
    </li>
  );
});

const RowBody = React.memo(function RowBody({ item, index, last, actions, showReason }: { item: PlaylistItem; index: number; last: boolean; actions: RowActions; showReason: boolean }) {
  const t = item.track;
  const artists = t.artists.map((a) => a.name).join(", ");
  const menu: (MenuItem | "separator")[] = [
    { label: item.locked ? "Unlock" : "Lock", hint: item.locked ? undefined : "Keep through refreshes", onSelect: () => actions.toggle(t.id, "locked") },
    { label: item.pinned ? "Unpin position" : "Pin position", hint: item.pinned ? undefined : "Keep at #" + (index + 1), onSelect: () => actions.toggle(t.id, "pinned") },
    { label: "Replace…", onSelect: () => actions.replace(t.id), disabled: item.locked, hint: item.locked ? "Locked" : undefined },
    "separator",
    { label: "Move up", onSelect: () => actions.move(t.id, "up"), disabled: index === 0 || item.pinned },
    { label: "Move down", onSelect: () => actions.move(t.id, "down"), disabled: last || item.pinned },
    { label: "Move to top", onSelect: () => actions.move(t.id, "top"), disabled: index === 0 || item.pinned },
    { label: "Move to bottom", onSelect: () => actions.move(t.id, "bottom"), disabled: last || item.pinned },
    "separator",
  ];
  if (t.externalUrl) menu.push({ label: "Open in Spotify", href: t.externalUrl, onSelect: () => undefined });
  if (actions.feedback) {
    menu.push({ label: "Not for me", hint: "Avoid this track", onSelect: () => actions.feedback!(t.id, "dislike_track") });
    menu.push({ label: "Less of this artist", onSelect: () => actions.feedback!(t.id, "dislike_artist") });
  }
  menu.push({ label: "Remove", tone: "danger", onSelect: () => actions.remove(t.id), disabled: item.locked, hint: item.locked ? "Locked" : undefined });

  return (
    <>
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
        <button type="button" aria-pressed={item.locked} aria-label={item.locked ? `Unlock ${t.title}` : `Lock ${t.title}`} title={item.locked ? "Locked: kept through refreshes" : "Lock: keep through refreshes"} onClick={() => actions.toggle(t.id, "locked")} className={cn(iconBase, "hidden sm:inline-flex", item.locked ? "text-accent" : "text-fg-disabled hover:text-fg-muted")}>
          {LOCK_ICON}
        </button>
        <button type="button" aria-pressed={item.pinned} aria-label={item.pinned ? `Unpin ${t.title}` : `Pin ${t.title} at position ${index + 1}`} title={item.pinned ? "Pinned to this position" : "Pin to this position"} onClick={() => actions.toggle(t.id, "pinned")} className={cn(iconBase, "hidden sm:inline-flex", item.pinned ? "text-accent" : "text-fg-disabled hover:text-fg-muted")}>
          {PIN_ICON}
        </button>
        <span className="tabular w-11 text-right text-xs text-fg-subtle">{formatTrackTime(t.durationMs)}</span>
        <Menu label={`Actions for ${t.title}`} items={menu} trigger={MORE_ICON} triggerClassName={cn(iconButton, "text-fg-subtle hover:bg-surface-2 hover:text-fg")} />
      </div>
    </>
  );
});
