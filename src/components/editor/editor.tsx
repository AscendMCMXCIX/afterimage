"use client";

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
import { setUnsaved } from "./unsaved";
import { callAction, newIdempotencyKey } from "@/lib/call-action";
import { describeError, isTransient, type AppError } from "@/lib/errors";
import { useOperation } from "@/components/ui/use-operation";
import { ErrorLine } from "@/components/ui/op-status";
import { TrackRow, type RowActions } from "./track-row";
import { CatalogSearch } from "./catalog-search";
import { DURATION_PRESETS, durationOptions } from "./durations";
import { cn } from "@/lib/cn";

/*
  The playlist editor, used for fresh drafts (guest or signed in) and for saved playlists.
  Every change to the track list is one undoable step. Pinned tracks keep their position through
  drags, moves and "optimise order"; locked tracks are kept through refreshes and can't be
  removed or replaced until unlocked. Nothing is written until the user saves.

  Changes that wait on the server (Fill, Not for me) are applied to the latest list when their
  answer arrives, so edits made meanwhile are kept. Unsaved edits to a saved playlist are kept in
  this tab (sessionStorage), and a link that would leave them asks first.
*/

const editsKey = (playlistId: string) => `afterimage:edits:${playlistId}`;
interface StoredEdits {
  version: number;
  name: string;
  description: string;
  list: { items: PlaylistItem[]; targetDurationMs: number };
}

export const DRAFT_STORAGE_KEY = "afterimage:draft:v1";
/** The Create form's inputs (src/components/create/create-flow.tsx); cleared once its draft is saved. */
export const CREATE_FORM_STORAGE_KEY = "afterimage:create-form:v1";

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
  const saveOp = useOperation<{ id?: string; version?: number }>({ slowAfterMs: 8000 });
  const saving = saveOp.busy;
  // One key per press of Save; pressing again after a lost answer sends the same key.
  const saveKey = React.useRef<string | null>(null);
  const [restoredEdits, setRestoredEdits] = React.useState(false);
  const [showReasons, setShowReasons] = React.useState(false);
  const [detailsOpen, setDetailsOpen] = React.useState(props.mode === "draft");
  const [addOpen, setAddOpen] = React.useState(false);
  const [replace, setReplace] = React.useState<ReplaceState | null>(null);
  const replaceSeq = React.useRef(0);
  const fillOp = useOperation<PlaylistItem[]>({ write: false });
  const filling = fillOp.busy;
  const [feedbackBusy, setFeedbackBusy] = React.useState(false);
  const [confirmDiscard, setConfirmDiscard] = React.useState(false);
  const [recent, setRecent] = React.useState<string | null>(null);
  const kinds = React.useRef(new Set<string>());

  const dirty =
    history.value !== saved.list ||
    name !== saved.name ||
    description !== saved.description;
  const playlistId = props.mode === "saved" ? props.playlistId : null;

  // Tell the rest of the page (Sync) whether what's on screen is saved.
  React.useEffect(() => {
    if (!playlistId) return;
    setUnsaved(playlistId, dirty);
    return () => setUnsaved(playlistId, false);
  }, [playlistId, dirty]);

  // A newer version arrived from the server (a restore or refresh while this page was open).
  const propVersion = props.mode === "saved" ? props.version : 0;
  const [seenVersion, setSeenVersion] = React.useState(propVersion);
  if (propVersion !== seenVersion) {
    setSeenVersion(propVersion);
    if (propVersion !== version) {
      if (dirty) setConflict(true);
      else {
        const list = { items: props.items, targetDurationMs: props.targetDurationMs };
        history.reset(list);
        setSaved({ list, name: props.name, description: props.description });
        setName(props.name);
        setDescription(props.description);
        setVersion(propVersion);
      }
    }
  }

  // Unsaved edits to a saved playlist survive leaving by the browser's Back button or a reload.
  React.useEffect(() => {
    if (!playlistId) return;
    try {
      const raw = sessionStorage.getItem(editsKey(playlistId));
      const kept = raw ? (JSON.parse(raw) as StoredEdits) : null;
      if (kept && kept.version === propVersion && Array.isArray(kept.list?.items)) {
        // sessionStorage exists only in the browser, so kept edits come back once after hydration.
        /* eslint-disable react-hooks/set-state-in-effect */
        history.commit(kept.list, "unsaved edits");
        setName(kept.name);
        setDescription(kept.description);
        setRestoredEdits(true);
        /* eslint-enable react-hooks/set-state-in-effect */
      } else if (kept) sessionStorage.removeItem(editsKey(playlistId));
    } catch {
      // Unreadable: start from the saved version.
    }
    // Only when this playlist's editor first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlistId]);
  React.useEffect(() => {
    if (!playlistId) return;
    try {
      if (dirty) sessionStorage.setItem(editsKey(playlistId), JSON.stringify({ version, name, description, list: history.value } satisfies StoredEdits));
      else sessionStorage.removeItem(editsKey(playlistId));
    } catch {
      // Storage full or blocked: edits are only kept on this page.
    }
  }, [playlistId, dirty, version, name, description, history.value]);

  // Links that would leave unsaved edits ask first (a reload or closing the tab is handled below).
  React.useEffect(() => {
    if (!playlistId || !dirty) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.search === window.location.search)) return;
      if (window.confirm("You have unsaved changes to this playlist. Leave without saving? They stay in this tab if you come back.")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [playlistId, dirty]);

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
        void callAction(() => suggestReplacementsAction({
          items,
          index,
          identity: props.identity,
          targetDurationMs,
          ...(props.mode === "saved" ? { playlistId: props.playlistId } : { curation: props.request?.curation }),
        }), { timeoutMs: 30_000 }).then((res) => {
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
              error: describeError(res, { write: false }),
              suggestions: [],
            });
        });
      },
      feedback: props.signedIn
        ? async (index, kind) => {
            const it = items[index];
            if (!it || feedbackBusy) return;
            const artist = it.track.artists[0];
            setFeedbackBusy(true);
            setStatus({ tone: "info", text: "Saving your feedback…" });
            const res = await callAction(() => feedbackAction({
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
            }), { timeoutMs: 20_000 });
            setFeedbackBusy(false);
            if (!res.ok) {
              const err = describeError(res);
              return setStatus({ tone: "bad", text: `${err.title}: your feedback wasn't saved. ${err.message}` });
            }
            // Removed from the latest list by its track, so edits made while waiting are kept.
            if (!it.locked) {
              kinds.current.add("edit");
              history.update((v) => {
                const at = v.items.findIndex((x) => x.track.id === it.track.id);
                return at < 0 || v.items[at]!.locked ? v : { ...v, items: removeAt(v.items, at) };
              }, "remove track");
            }
            const what = kind === "dislike_track" ? "It won't be suggested again." : `${artist?.name ?? "This artist"} will be suggested less from now on.`;
            setStatus({
              tone: "info",
              text: it.locked ? `Noted. ${what} It stays here because it's locked.` : `Removed. ${what}`,
            });
          }
        : undefined,
    }),
    [items, commit, props, targetDurationMs, feedbackBusy, history],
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
    const res = await fillOp.run(async () => {
      let next = items;
      const found: PlaylistItem[] = [];
      for (let round = 0; round < 3 && totalDuration(next) < targetDurationMs - 2 * 60_000; round++) {
        const r = await callAction(
          () =>
            suggestReplacementsAction({
              items: next,
              index: next.length - 1,
              identity: props.identity,
              targetDurationMs,
              ...(props.mode === "saved" ? { playlistId: props.playlistId } : { curation: props.request?.curation }),
            }),
          { timeoutMs: 30_000 },
        );
        if (!r.ok) {
          // Keep what earlier rounds found; report the failure only if nothing was found.
          if (found.length) break;
          return r;
        }
        const fresh = r.data.map((x) => x.item).filter((x) => !containsTrack(next, x.track));
        if (fresh.length === 0) break;
        for (const x of fresh) {
          if (totalDuration(next) >= targetDurationMs - 60_000) break;
          next = insertAt(next, bestInsertionIndex(next, x.track), x);
          found.push(x);
        }
      }
      return { ok: true as const, data: found };
    });
    if (!res.ok) return;
    const found = res.data;
    // Added to the latest list, so edits made while Fill was working are kept.
    const fresh = found.filter((x) => !containsTrack(history.value.items, x.track));
    if (fresh.length === 0) {
      setStatus((st) => st ?? { tone: "info", text: "No more fitting tracks were found right now." });
      return;
    }
    kinds.current.add("edit");
    history.update((v) => {
      let list = v.items;
      for (const x of fresh) if (!containsTrack(list, x.track)) list = insertAt(list, bestInsertionIndex(list, x.track), x);
      return list === v.items ? v : { ...v, items: list };
    }, "fill to length");
    setStatus({ tone: "good", text: `Added ${plural(fresh.length, "track")} that fit the playlist's direction.` });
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
    setStatus(null);
    saveKey.current ??= newIdempotencyKey();
    const idempotencyKey = saveKey.current;
    const keepKeyFor = (err: AppError) => {
      // Trying again after a lost answer must send the same key; anything else is a new press.
      if (!isTransient(err.code) && err.code !== "in_progress") saveKey.current = null;
    };
    // What is being saved; edits made while the save is on its way stay unsaved, and on screen.
    const sent = { list: history.value, name, description };
    if (props.mode === "draft") {
      await saveOp.run(
        () =>
          saveDraftAction({
            idempotencyKey,
            name: name.trim(),
            description,
            targetDurationMs,
            items,
            identity: props.identity,
            request: props.request ? { ...props.request, name: name.trim() } : undefined,
          }),
        {
          onSuccess: (data) => {
            saveKey.current = null;
            try {
              sessionStorage.removeItem(DRAFT_STORAGE_KEY);
              sessionStorage.removeItem(CREATE_FORM_STORAGE_KEY);
            } catch {
              // ignore
            }
            // Stays "Saving…" until the playlist page has arrived, so it can't be saved twice.
            router.push(`/playlists/${data.id}?saved=1`);
          },
          onError: keepKeyFor,
        },
      );
      return;
    }
    const reason =
      kinds.current.size === 1 &&
      kinds.current.has("order") &&
      name === saved.name &&
      description === saved.description
        ? "optimised"
        : "edited";
    await saveOp.run(
      () =>
        updatePlaylistAction({
          idempotencyKey,
          id: props.playlistId,
          expectedVersion: version,
          name: name.trim(),
          description,
          targetDurationMs,
          items,
          reason,
        }),
      {
        onSuccess: (data) => {
          saveKey.current = null;
          setVersion(data.version!);
          setSeenVersion(data.version!);
          setSaved(sent);
          kinds.current.clear();
          setRestoredEdits(false);
          setStatus({
            tone: "good",
            text: props.linked ? "Saved in AFTERIMAGE. Sync to Spotify to update the playlist there." : "Saved.",
          });
          router.refresh();
        },
        onError: (err) => {
          keepKeyFor(err);
          if (err.code === "conflict") setConflict(true);
        },
      },
    );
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
                {filling ? "Finding tracks…" : "Fill to length"}
              </Button>
            )}
            {fillOp.phase === "slow" ? <span role="status">Still looking. This is taking longer than usual…</span> : null}
          </div>
        ) : null}
        {fillOp.phase === "failed" && fillOp.error ? <ErrorLine error={fillOp.error} onRetry={fillOp.error.retryable ? () => void fill() : undefined} className="mt-3" /> : null}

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

      {restoredEdits && dirty ? (
        <Notice tone="info" title="Your unsaved changes are back">
          They were kept in this tab. Save them, or undo to go back to the saved version.
        </Notice>
      ) : null}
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
        {saveOp.phase === "pending" ? "Saving…" : saveOp.phase === "slow" ? "Still saving. This is taking longer than usual." : (status?.text ?? "")}
      </p>
      {/* Save bar: always for a draft; for a saved playlist only while there is something to save or report. */}
      {props.mode === "draft" || dirty || status || saving || saveOp.error ? (
        <div className="sticky bottom-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+0.5rem)] z-20 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-border-strong bg-elevated/95 px-3 py-2.5 backdrop-blur lg:bottom-4">
          {saveOp.phase === "failed" && saveOp.error ? <ErrorLine error={saveOp.error} onRetry={saveOp.error.retryable ? () => void save() : undefined} className="w-full" /> : null}
          <p className="min-w-0 flex-1 text-sm text-fg-subtle">
            {confirmDiscard ? (
              <span className="text-fg-muted">Discard this draft? It can&apos;t be brought back.</span>
            ) : saveOp.phase === "pending" ? (
              <span className="text-fg-muted">Saving…</span>
            ) : saveOp.phase === "slow" ? (
              <span className="text-fg-muted">Still saving. This is taking longer than usual…</span>
            ) : status ? (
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
              confirmDiscard ? (
                <>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(false)}>
                    Keep it
                  </Button>
                  <Button size="sm" variant="danger" onClick={props.onDiscard} data-testid="confirm-discard">
                    Discard
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(true)} disabled={saving}>
                  Start over
                </Button>
              )
            ) : null}
            {props.mode === "draft" && !props.signedIn ? (
              <Button size="sm" variant="primary" onClick={signInToSave} className={confirmDiscard ? "hidden" : undefined}>
                Sign in to save
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                onClick={save}
                busy={saving}
                className={confirmDiscard ? "hidden" : undefined}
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
        onRetry={(index) => actions.replace(index)}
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
  error?: AppError;
  suggestions: Suggestion[];
}

function ReplaceDialog({
  state,
  items,
  onClose,
  onPick,
  onRetry,
}: {
  state: ReplaceState | null;
  items: PlaylistItem[];
  onClose: () => void;
  onRetry?: (index: number) => void;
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
        <ErrorLine error={state.error} onRetry={state.error.retryable && onRetry ? () => onRetry(state.index) : undefined} />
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
