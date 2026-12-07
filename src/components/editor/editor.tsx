"use client";

import type { CurationState } from "@/lib/curation-state";
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Announcements,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "./modifiers";
import { Download, Plus, Redo2, Shuffle, Undo2 } from "lucide-react";
import type {
  GenerationRequest,
  IdentityProfile,
  PlaylistItem,
  ProviderId,
} from "@/lib/playlist-types";
import {
  containsTrack,
  durationStatus,
  insertAt,
  moveItem,
  neighbourSlot,
  removeAt,
  replaceAt,
  safeFileName,
  toCsv,
  toPlainText,
  toggleFlag,
  totalDuration,
  trimToTarget,
} from "@/lib/editor-ops";
import { formatDuration, plural } from "@/lib/format";
import {
  sequence,
  bestInsertionIndex,
  sequenceMetrics,
} from "@/engine/sequence";
import { trackKey } from "@/engine/track-text";
import {
  suggestReplacementsAction,
  type Suggestion,
} from "@/server/actions/create";
import {
  feedbackAction,
  saveDraftAction,
  updatePlaylistAction,
} from "@/server/actions/playlists";
import { Button, buttonClass } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/field";
import { Artwork, Notice } from "@/components/ui/misc";
import { Dialog, Menu } from "@/components/ui/overlay";
import { useHistory } from "./use-history";
import { TrackRow, type RowActions } from "./track-row";
import { CatalogSearch } from "./catalog-search";
import { DURATION_PRESETS, durationOptions } from "./durations";
import { cn } from "@/lib/cn";

/*
  The playlist editor, used for fresh drafts (guest or signed in) and for saved playlists.
  Every change to the track list is one undoable step. Pinned tracks keep their position through
  drags, moves and "optimise order"; locked tracks are kept through refreshes and can't be
  removed or replaced until unlocked. Nothing is written until the user saves.
*/

export const DRAFT_STORAGE_KEY = "afterimage:draft:v1";

export interface StoredDraft {
  name: string;
  description: string;
  targetDurationMs: number;
  items: PlaylistItem[];
  identity: IdentityProfile;
  request?: GenerationRequest;
  notes?: string[];
  limitations?: string[];
}

interface Base {
  name: string;
  description: string;
  targetDurationMs: number;
  items: PlaylistItem[];
  identity: IdentityProfile;
  provider: ProviderId;
  maxDurationMinutes: number;
  signedIn: boolean;
  /** Curation v2 state of a saved playlist (drafts carry it in request.curation). */
  curation?: CurationState;
}

export type EditorProps = Base &
  (
    | {
        mode: "draft";
        request?: GenerationRequest;
        notes?: string[];
        limitations?: string[];
        onDiscard?: () => void;
      }
    | { mode: "saved"; playlistId: string; version: number; linked: boolean }
  );

interface ListState {
  items: PlaylistItem[];
  targetDurationMs: number;
}

export function Editor(props: EditorProps) {
  const router = useRouter();
  const history = useHistory<ListState>({
    items: props.items,
    targetDurationMs: props.targetDurationMs,
  });
  const { items, targetDurationMs } = history.value;
  const [name, setName] = React.useState(props.name);
  const [description, setDescription] = React.useState(props.description);
  const [saved, setSaved] = React.useState({
    list: history.value,
    name: props.name,
    description: props.description,
  });
  const [version, setVersion] = React.useState(
    props.mode === "saved" ? props.version : 0,
  );
  const [status, setStatus] = React.useState<{
    tone: "info" | "bad" | "good";
    text: string;
  } | null>(null);
  const [conflict, setConflict] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [showReasons, setShowReasons] = React.useState(false);
  const [detailsOpen, setDetailsOpen] = React.useState(props.mode === "draft");
  const [addOpen, setAddOpen] = React.useState(false);
  const [replace, setReplace] = React.useState<ReplaceState | null>(null);
  const replaceSeq = React.useRef(0);
  const [filling, setFilling] = React.useState(false);
  const [recent, setRecent] = React.useState<string | null>(null);
  const kinds = React.useRef(new Set<string>());

  const dirty =
    history.value !== saved.list ||
    name !== saved.name ||
    description !== saved.description;
  const total = totalDuration(items);
  const fit = durationStatus(total, targetDurationMs);
  const artists = new Set(items.map((i) => i.track.artists[0]?.id)).size;
  const arc = React.useMemo(() => sequenceMetrics(items).energyArc, [items]);

  // Short-lived status line (also announced politely).
  React.useEffect(() => {
    if (!status || status.tone === "bad") return;
    const t = setTimeout(() => setStatus(null), 5000);
    return () => clearTimeout(t);
  }, [status]);

  // Keep a guest/unsaved draft across reloads and the sign-in round trip.
  React.useEffect(() => {
    if (props.mode !== "draft") return;
    const stored: StoredDraft = {
      name,
      description,
      targetDurationMs,
      items,
      identity: props.identity,
      request: props.request,
      notes: props.notes,
      limitations: props.limitations,
    };
    try {
      sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // Storage full or blocked: the draft simply isn't kept across reloads.
    }
  }, [props, name, description, targetDurationMs, items]);

  // Warn before leaving with unsaved changes to a saved playlist.
  React.useEffect(() => {
    if (props.mode !== "saved" || !dirty) return;
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [props.mode, dirty]);

  const commit = React.useCallback(
    (next: Partial<ListState>, label: string, kind = "edit") => {
      kinds.current.add(kind);
      history.commit({ ...history.value, ...next }, label);
    },
    [history],
  );

  // Undo / redo from the keyboard when focus isn't in a text field.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true], dialog"))
        return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) history.redo();
        else history.undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history]);

  const actions: RowActions = React.useMemo(
    () => ({
      toggle: (index, flag) => {
        const it = items[index];
        if (!it) return;
        commit(
          { items: toggleFlag(items, index, flag) },
          `${flag === "locked" ? (it.locked ? "unlock" : "lock") : it.pinned ? "unpin" : "pin"} track`,
        );
      },
      move: (index, to) => {
        let dest: number | null = null;
        if (to === "up") dest = neighbourSlot(items, index, -1);
        else if (to === "down") dest = neighbourSlot(items, index, 1);
        else if (to === "top") dest = items.findIndex((i) => !i.pinned);
        else {
          for (let i = items.length - 1; i >= 0; i--)
            if (!items[i]!.pinned) {
              dest = i;
              break;
            }
        }
        if (dest === null || dest < 0 || dest === index) return;
        commit({ items: moveItem(items, index, dest) }, "move track", "order");
        setStatus({ tone: "info", text: `Moved to position ${dest + 1}.` });
        setRecent(items[index]!.track.id);
      },
      remove: (index) => {
        const it = items[index];
        if (!it || it.locked) return;
        commit({ items: removeAt(items, index) }, "remove track");
        setStatus({ tone: "info", text: `Removed “${it.track.title}”.` });
      },
      replace: (index) => {
        const req = ++replaceSeq.current;
        setReplace({ index, loading: true, suggestions: [] });
        void suggestReplacementsAction({
          items,
          index,
          identity: props.identity,
          targetDurationMs,
          curation: props.curation ?? (props.mode === "draft" ? props.request?.curation : undefined),
        }).then((res) => {
          if (req !== replaceSeq.current) return;
          if (res.ok)
            setReplace({
              index,
              loading: false,
              suggestions: res.data.filter(
                (s) => !items.some((i) => i.track.id === s.item.track.id),
              ),
            });
          else
            setReplace({
              index,
              loading: false,
              error: res.error,
              suggestions: [],
            });
        });
      },
      feedback: props.signedIn
        ? async (index, kind) => {
            const it = items[index];
            if (!it) return;
            const artist = it.track.artists[0];
            const res = await feedbackAction({
              kind,
              subjectKey:
                kind === "dislike_track"
                  ? trackKey(it.track)
                  : (artist?.id ?? ""),
              label:
                kind === "dislike_track"
                  ? `${it.track.title} · ${artist?.name ?? ""}`
                  : (artist?.name ?? ""),
              playlistId: props.mode === "saved" ? props.playlistId : undefined,
              trackId: it.track.id,
            });
            if (!res.ok) return setStatus({ tone: "bad", text: res.error });
            if (!it.locked)
              commit({ items: removeAt(items, index) }, "remove track");
            setStatus({
              tone: "info",
              text:
                kind === "dislike_track"
                  ? "Removed. It won't be suggested again."
                  : `Removed. ${artist?.name ?? "This artist"} will be suggested less from now on.`,
            });
          }
        : undefined,
    }),
    [items, commit, props, targetDurationMs],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const titleOf = (id: string | number) =>
    items.find((i) => i.track.id === id)?.track.title ?? "track";
  const indexOf = (id: string | number) =>
    items.findIndex((i) => i.track.id === id) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${titleOf(active.id)} at position ${indexOf(active.id)}. Use the arrow keys to move, space to drop, escape to cancel.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${titleOf(active.id)} is over position ${indexOf(over.id)}.`
        : `${titleOf(active.id)} is no longer over the list.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${titleOf(active.id)} dropped at position ${indexOf(over.id)}.`
        : `${titleOf(active.id)} dropped.`,
    onDragCancel: ({ active }) => `Moving ${titleOf(active.id)} was cancelled.`,
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = items.findIndex((i) => i.track.id === e.active.id);
    const to = items.findIndex((i) => i.track.id === e.over!.id);
    const next = moveItem(items, from, to);
    if (next === items)
      return setStatus({
        tone: "info",
        text: "Pinned tracks keep their position. Unpin it first to move another track there.",
      });
    commit({ items: next }, "move track", "order");
  };

  const optimise = () => {
    if (items.length < 3) return;
    const next = sequence(items, { seed: Math.floor(Math.random() * 2 ** 31) });
    commit({ items: next }, "optimise order", "order");
    setStatus({
      tone: "good",
      text: items.some((i) => i.pinned)
        ? "Order optimised for flow. Pinned tracks stayed in place."
        : "Order optimised for flow.",
    });
  };

  const trim = () => {
    const out = trimToTarget(items, targetDurationMs);
    if (out.removed === 0)
      return setStatus({
        tone: "info",
        text: "Nothing to trim: the remaining tracks are locked or pinned.",
      });
    commit({ items: out.items }, "trim to length");
    setStatus({
      tone: "info",
      text: `Removed ${plural(out.removed, "track")} from the end to fit ${formatDuration(targetDurationMs)}.`,
    });
  };

  const fill = async () => {
    if (items.length === 0) return;
    setFilling(true);
    let next = items;
    let added = 0;
    for (
      let round = 0;
      round < 3 && totalDuration(next) < targetDurationMs - 2 * 60_000;
      round++
    ) {
      const res = await suggestReplacementsAction({
        items: next,
        index: next.length - 1,
        identity: props.identity,
        targetDurationMs,
        curation: props.curation ?? (props.mode === "draft" ? props.request?.curation : undefined),
      });
      if (!res.ok) {
        setStatus({ tone: "bad", text: res.error });
        break;
      }
      const fresh = res.data
        .map((s) => s.item)
        .filter((s) => !containsTrack(next, s.track));
      if (fresh.length === 0) break;
      for (const s of fresh) {
        if (totalDuration(next) >= targetDurationMs - 60_000) break;
        next = insertAt(next, bestInsertionIndex(next, s.track), s);
        added++;
      }
    }
    setFilling(false);
    if (added > 0) {
      commit({ items: next }, "fill to length");
      setStatus({
        tone: "good",
        text: `Added ${plural(added, "track")} that fit the playlist's direction.`,
      });
    } else
      setStatus(
        (s) =>
          s ?? {
            tone: "info",
            text: "No more fitting tracks were found right now.",
          },
      );
  };

  const addTrack = (item: PlaylistItem) => {
    if (containsTrack(items, item.track)) return;
    const at = bestInsertionIndex(items, item.track);
    commit({ items: insertAt(items, at, item) }, "add track");
    setRecent(item.track.id);
    setStatus({
      tone: "good",
      text: `Added “${item.track.title}” at position ${at + 1}, where it fits best. Drag it anywhere.`,
    });
  };

  const save = async () => {
    if (!name.trim())
      return setStatus({
        tone: "bad",
        text: "Give the playlist a name before saving.",
      });
    setSaving(true);
    setStatus(null);
    try {
      if (props.mode === "draft") {
        const res = await saveDraftAction({
          name: name.trim(),
          description,
          targetDurationMs,
          items,
          identity: props.identity,
          request: props.request
            ? { ...props.request, name: name.trim() }
            : undefined,
        });
        if (!res.ok) return setStatus({ tone: "bad", text: res.error });
        try {
          sessionStorage.removeItem(DRAFT_STORAGE_KEY);
        } catch {
          // ignore
        }
        router.push(`/playlists/${res.data.id}?saved=1`);
        return;
      }
      const reason =
        kinds.current.size === 1 &&
        kinds.current.has("order") &&
        name === saved.name &&
        description === saved.description
          ? "optimised"
          : "edited";
      const res = await updatePlaylistAction({
        id: props.playlistId,
        expectedVersion: version,
        name: name.trim(),
        description,
        targetDurationMs,
        items,
        reason,
      });
      if (!res.ok) {
        if (/changed in another tab|automatic refresh/i.test(res.error))
          setConflict(true);
        return setStatus({ tone: "bad", text: res.error });
      }
      setVersion(res.data.version);
      setSaved({ list: history.value, name, description });
      kinds.current.clear();
      setStatus({
        tone: "good",
        text: props.linked
          ? "Saved in AFTERIMAGE. Sync to Spotify to update the playlist there."
          : "Saved.",
      });
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  const signInToSave = () => {
    // The draft is already in sessionStorage; come back to it after signing in.
    router.push(`/signin?next=${encodeURIComponent("/create?restore=1")}`);
  };

  const download = (kind: "csv" | "txt") => {
    const body = kind === "csv" ? toCsv(items) : toPlainText(name, items);
    const blob = new Blob([kind === "csv" ? "﻿" + body : body], {
      type:
        kind === "csv" ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeFileName(name)}.${kind}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(toPlainText(name, items));
      setStatus({ tone: "good", text: "Track list copied." });
    } catch {
      setStatus({ tone: "bad", text: "Couldn't copy. Use Download instead." });
    }
  };

  const durations = durationOptions(props.maxDurationMinutes, targetDurationMs);
  const lockedCount = items.filter((i) => i.locked).length;
  const pinnedCount = items.filter((i) => i.pinned).length;

  return (
    <section aria-label="Playlist editor" className="flex flex-col gap-4">
      {/* Details: open for a new draft; a saved playlist shows a compact line (its name is the page title). */}
      {detailsOpen ? (
        <div className="panel grid gap-4 p-4 sm:grid-cols-[1fr_12rem] sm:p-5">
          <div className="min-w-0">
            <Label htmlFor="pl-name">Name</Label>
            <Input
              id="pl-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              className="text-md font-medium"
              autoComplete="off"
            />
          </div>
          <div>
            <Label htmlFor="pl-target">Target length</Label>
            <Select
              id="pl-target"
              value={String(targetDurationMs)}
              onChange={(e) =>
                commit(
                  { targetDurationMs: Number(e.target.value) },
                  "change length",
                )
              }
            >
              {durations.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="pl-desc" hint={`${description.length}/300`}>
              Description
            </Label>
            <Textarea
              id="pl-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 300))}
              rows={2}
              className="min-h-16"
            />
          </div>
        </div>
      ) : (
        <div className="panel flex items-center gap-3 p-3 sm:p-4">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-fg-muted">
              {description || "No description"}
            </p>
            <p className="text-xs text-fg-subtle">
              Target {formatDuration(targetDurationMs)}
              {name !== saved.name || description !== saved.description
                ? " · edited"
                : ""}
            </p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setDetailsOpen(true)}
            aria-expanded={false}
          >
            Edit details
          </Button>
        </div>
      )}

      {/* Summary + toolbar */}
      <div className="panel p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
            <span className="tabular text-fg">
              {plural(items.length, "track")}
            </span>
            <span className="tabular">
              <span className={cn(fit === "on" ? "text-fg" : "text-warn")}>
                {formatDuration(total)}
              </span>
              <span className="text-fg-subtle">
                {" "}
                of {formatDuration(targetDurationMs)}
              </span>
            </span>
            <span className="tabular text-fg-subtle">
              {plural(artists, "artist")}
            </span>
            {lockedCount || pinnedCount ? (
              <span className="text-fg-subtle">
                {lockedCount ? `${lockedCount} locked` : ""}
                {lockedCount && pinnedCount ? " · " : ""}
                {pinnedCount ? `${pinnedCount} pinned` : ""}
              </span>
            ) : null}
          </div>
          <EnergyArc values={arc} />
        </div>
        <DurationMeter total={total} target={targetDurationMs} />
        {fit !== "on" && items.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-fg-subtle">
            <span>
              {fit === "long"
                ? `About ${formatDuration(total - targetDurationMs)} over the target.`
                : `About ${formatDuration(targetDurationMs - total)} short of the target.`}
            </span>
            {fit === "long" ? (
              <Button size="sm" variant="ghost" onClick={trim}>
                Trim to fit
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={fill} busy={filling}>
                Fill to length
              </Button>
            )}
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Button
            size="sm"
            variant="ghost"
            onClick={history.undo}
            disabled={!history.canUndo}
            title={history.undoLabel ? `Undo ${history.undoLabel}` : "Undo"}
            aria-label={
              history.undoLabel ? `Undo ${history.undoLabel}` : "Undo"
            }
          >
            <Undo2 size={15} aria-hidden />
            <span className="hidden sm:inline">Undo</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={history.redo}
            disabled={!history.canRedo}
            title={history.redoLabel ? `Redo ${history.redoLabel}` : "Redo"}
            aria-label={
              history.redoLabel ? `Redo ${history.redoLabel}` : "Redo"
            }
          >
            <Redo2 size={15} aria-hidden />
            <span className="hidden sm:inline">Redo</span>
          </Button>
          <span
            aria-hidden
            className="mx-1 hidden h-5 border-l border-border sm:block"
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={optimise}
            disabled={items.length < 3}
            title="Reorder for smoother transitions and a better energy arc. Pinned tracks stay put."
          >
            <Shuffle size={15} aria-hidden />
            Optimise order
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAddOpen(true)}>
            <Plus size={15} aria-hidden />
            Add tracks
          </Button>
          <Menu
            label="Export"
            trigger={
              <>
                <Download size={15} aria-hidden />
                <span className="hidden sm:inline">Export</span>
              </>
            }
            triggerClassName={buttonClass("ghost", "sm")}
            items={[
              { label: "Copy track list", onSelect: copyText },
              { label: "Download text file", onSelect: () => download("txt") },
              {
                label: "Download CSV",
                hint: "With Spotify links",
                onSelect: () => download("csv"),
              },
            ]}
          />
          <label className="ml-auto inline-flex h-8 cursor-pointer items-center gap-2 px-2 text-sm text-fg-subtle">
            <input
              type="checkbox"
              checked={showReasons}
              onChange={(e) => setShowReasons(e.target.checked)}
              className="accent-[var(--color-accent-fill)]"
            />
            Why each track
          </label>
        </div>
      </div>

      {conflict ? (
        <Notice tone="warn" title="This playlist changed elsewhere">
          It was changed in another tab or by an automatic refresh since you
          opened it. Reload to see the latest version (your unsaved edits here
          will be lost), or copy anything you need first.
          <div className="mt-2">
            <Button size="sm" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        </Notice>
      ) : null}

      {/* Tracks */}
      {items.length === 0 ? (
        <div className="panel p-6 text-sm text-fg-subtle">
          No tracks. Add some, or undo the last change.
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          modifiers={[restrictToVerticalAxis]}
          accessibility={{
            announcements,
            screenReaderInstructions: {
              draggable:
                "To reorder, press space or enter on the handle, use the arrow keys to move, and press space or enter again to drop. Each track's menu also has move options.",
            },
          }}
        >
          <SortableContext
            items={items.map((i) => i.track.id)}
            strategy={verticalListSortingStrategy}
          >
            {/* Not overflow-hidden: that would clip a row's action menu; the first and last rows round their own corners. */}
            <ol className="panel p-0" aria-label="Tracks">
              {items.map((item, i) => (
                <TrackRow
                  key={item.track.id}
                  item={item}
                  index={i}
                  count={items.length}
                  actions={actions}
                  showReason={showReasons}
                  highlight={recent === item.track.id}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}

      <p className="sr-only" aria-live="polite">
        {status?.text ?? ""}
      </p>
      {/* Save bar: always for a draft; for a saved playlist only while there is something to save or report. */}
      {props.mode === "draft" || dirty || status ? (
        <div className="sticky bottom-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+0.5rem)] z-20 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-border-strong bg-elevated/95 px-3 py-2.5 backdrop-blur lg:bottom-4">
          <p className="min-w-0 flex-1 text-sm text-fg-subtle">
            {status ? (
              <span
                className={cn(
                  status.tone === "bad"
                    ? "text-bad"
                    : status.tone === "good"
                      ? "text-good"
                      : "text-fg-muted",
                )}
              >
                {status.text}
              </span>
            ) : props.mode === "saved" ? (
              dirty ? (
                "Unsaved changes"
              ) : (
                `Version ${version}`
              )
            ) : props.signedIn ? (
              "Not saved yet"
            ) : (
              <>
                {/* Short on phones, where the bar has room for one line beside its buttons. */}
                <span className="sm:hidden">Not saved yet</span>
                <span className="hidden sm:inline">
                  Sign in with Spotify to save it and keep it fresh
                  automatically.
                </span>
              </>
            )}
          </p>
          <div className="flex items-center gap-2">
            {props.mode === "draft" && props.onDiscard ? (
              <Button size="sm" variant="ghost" onClick={props.onDiscard}>
                Start over
              </Button>
            ) : null}
            {props.mode === "draft" && !props.signedIn ? (
              <Button size="sm" variant="primary" onClick={signInToSave}>
                Sign in to save
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                onClick={save}
                busy={saving}
                disabled={props.mode === "saved" && !dirty}
                data-testid="save-playlist"
              >
                {props.mode === "draft" ? "Save playlist" : "Save changes"}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {props.mode === "draft" &&
      (props.notes?.length || props.limitations?.length) ? (
        <AboutDraft
          notes={props.notes ?? []}
          limitations={props.limitations ?? []}
        />
      ) : null}

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add tracks"
        description="Each track goes where it fits best. You can move it afterwards."
        wide
      >
        <CatalogSearch
          id="add-search"
          types={["track"]}
          label="Search for a track"
          placeholder="Search tracks"
          autoFocus
          isPicked={(hit) => !!hit.track && containsTrack(items, hit.track)}
          onPick={(hit) => {
            if (hit.track)
              addTrack({
                track: hit.track,
                locked: false,
                pinned: false,
                reason: "You added it",
              });
          }}
        />
      </Dialog>

      <ReplaceDialog
        state={replace}
        items={items}
        onClose={() => {
          replaceSeq.current++;
          setReplace(null);
        }}
        onPick={(index, s) => {
          const prev = items[index];
          commit({ items: replaceAt(items, index, s.item) }, "replace track");
          setRecent(s.item.track.id);
          replaceSeq.current++;
          setReplace(null);
          setStatus({
            tone: "good",
            text: `Replaced “${prev?.track.title}” with “${s.item.track.title}”.`,
          });
        }}
      />
    </section>
  );
}

interface ReplaceState {
  index: number;
  loading: boolean;
  error?: string;
  suggestions: Suggestion[];
}

function ReplaceDialog({
  state,
  items,
  onClose,
  onPick,
}: {
  state: ReplaceState | null;
  items: PlaylistItem[];
  onClose: () => void;
  onPick: (index: number, s: Suggestion) => void;
}) {
  const index = state?.index ?? null;
  const current = index !== null ? items[index] : null;
  return (
    <Dialog
      open={index !== null}
      onClose={onClose}
      title="Replace track"
      description={
        current
          ? `Alternatives to “${current.track.title}” that fit this playlist and its place in the order.`
          : undefined
      }
      wide
    >
      {state?.loading ? (
        <ul className="flex flex-col gap-2" aria-busy>
          {[0, 1, 2, 3].map((k) => (
            <li key={k} className="skeleton h-12 rounded-md" />
          ))}
        </ul>
      ) : state?.error ? (
        <p className="text-sm text-bad" role="alert">
          {state.error}
        </p>
      ) : state && state.suggestions.length === 0 ? (
        <p className="text-sm text-fg-subtle">
          No good alternatives were found right now. Try again later, or add a
          track by search.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {state?.suggestions.map((s) => (
            <li key={s.item.track.id} className="flex items-center gap-3 py-2">
              <Artwork src={s.item.track.album.imageUrl} alt="" size={40} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-fg">{s.item.track.title}</p>
                <p className="truncate text-xs text-fg-subtle">
                  {s.item.track.artists.map((a) => a.name).join(", ")}
                </p>
                {s.item.reason ? (
                  <p className="truncate text-xs italic text-fg-subtle">
                    {s.item.reason}
                  </p>
                ) : null}
              </div>
              <Button
                size="sm"
                onClick={() => index !== null && onPick(index, s)}
              >
                Use
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function DurationMeter({ total, target }: { total: number; target: number }) {
  const max = Math.max(total, target) * 1.05 || 1;
  return (
    <div
      className="relative mt-3 h-1.5 rounded-full bg-surface-3"
      role="img"
      aria-label={`${formatDuration(total)} of a ${formatDuration(target)} target`}
    >
      <div
        className="absolute inset-y-0 left-0 rounded-full bg-accent/80"
        style={{ width: `${Math.min(100, (total / max) * 100)}%` }}
      />
      <div
        className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-fg"
        style={{ left: `calc(${(target / max) * 100}% - 1px)` }}
      />
    </div>
  );
}

function EnergyArc({ values }: { values: number[] }) {
  // A flat line says nothing (one genre gives one estimate); hide it.
  if (values.length < 2 || Math.max(...values) - Math.min(...values) < 0.3)
    return null;
  const w = 96;
  const h = 24;
  const pts = values
    .map(
      (v, i) =>
        `${(i / (values.length - 1)) * w},${h - ((v - 1) / 4) * (h - 4) - 2}`,
    )
    .join(" ");
  return (
    <span
      className="flex items-center gap-2 text-xs text-fg-subtle"
      title="Estimated from genre and track metadata; not an audio analysis."
    >
      <span className="hidden sm:inline">Energy (est.)</span>
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`Estimated energy across the playlist: ${values.join(", ")} on a 1 to 5 scale`}
      >
        <polyline
          points={pts}
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

function AboutDraft({
  notes: rawNotes,
  limitations: rawLimitations,
}: {
  notes: string[];
  limitations: string[];
}) {
  // Each line once (they are also the list keys).
  const notes = [...new Set(rawNotes)];
  const limitations = [...new Set(rawLimitations)];
  return (
    <details className="panel group p-4 text-sm">
      <summary className="cursor-pointer select-none font-medium text-fg-muted marker:text-fg-subtle">
        How this playlist was made
      </summary>
      {notes.length ? (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-fg-subtle">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      {limitations.length ? (
        <>
          <p className="label-text mt-4">Limitations</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-fg-subtle">
            {limitations.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      ) : null}
    </details>
  );
}

export { DURATION_PRESETS };
