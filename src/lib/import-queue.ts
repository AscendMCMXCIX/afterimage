import { callAction, newIdempotencyKey, type Result } from "./call-action";
import { backoffMs } from "./connectivity";
import { describeError, type AppError } from "./errors";
import { plural } from "./format";
import { hasPendingWork } from "./import-queue-storage";

/*
  The Import page's queue: press Import on as many playlists as you like and they import one at a
  time, in the order they were pressed. Browser-safe, no React; the page reads it with
  useSyncExternalStore (src/components/playlist/import-button.tsx). It lives in the module, not in a
  component, so it carries on, and is shown again, after leaving the page and coming back.

  One import at a time, and never two server actions of ours in Next's queue at once. Next.js runs
  a page's server actions one after another, so an action sent while another is still waiting for
  its answer waits behind it, and its own timer would run out while it waits. So the "slot" is held
  until the action's promise settles, even after the person stopped waiting for it ("Stop
  waiting" only changes what the row says: the import may still finish, and a late answer is
  shown when it comes). A ceiling (ABANDON_AFTER_MS) frees the slot if an answer never comes.

  Every item keeps one idempotency key for its whole life, through automatic retries and "Try
  again", so a retry can never import the same playlist twice (src/server/idempotency.ts).

  When Spotify (or our own limit) says to slow down, the queue pauses for as long as it was asked
  and then carries on by itself, instead of sending the rest into the limit.

  Imports don't revalidate anything themselves (each revalidation re-renders the page the action
  was sent from, which for the Import page means reading the Spotify list again). Once the queue
  has emptied and at least one playlist was added, it calls `libraryChanged` once, which refreshes
  the library and the pages kept for back/forward.

  While the device is offline nothing is sent: the item goes back to the front and the queue waits
  for the connection (`wake`, called on "online"). When the account's allowance has run out (saved
  playlists, today's imports), the rest aren't sent into the same refusal: they are marked with
  it, and Try again sends them once there's room.

  Kept across reloads and relaunches by src/lib/import-queue-sync.ts: `snapshot` is what it
  stores, `adopt` takes a stored queue back ("mirror" to show another tab's run, "lead" to carry it
  on here), and only a queue that is leading sends anything.
*/

export type ImportStatus = "queued" | "importing" | "stopped" | "done" | "failed";

export interface ImportItem {
  providerPlaylistId: string;
  name: string;
  /** One key for this item's whole life: automatic retries and "Try again" reuse it. */
  key: string;
  status: ImportStatus;
  /** Importing for longer than SLOW_AFTER_MS. */
  slow: boolean;
  /** Automatic retries used by the current attempt (0 on the first try). */
  retries: number;
  result: { id: string; existing: boolean } | null;
  error: AppError | null;
  /** When it last changed (ms since the epoch): a finished row is forgotten a while after this. */
  updatedAt: number;
}

export interface ImportQueueState {
  items: Readonly<Record<string, ImportItem>>;
  /** Waiting to start, in the order they were pressed. */
  queue: readonly string[];
  /** Everything pressed since the queue was last idle, for the summary line. */
  batch: readonly string[];
  /** The item whose action is in flight (including one the person stopped waiting for). */
  active: string | null;
  /** Paused after a rate limit: since when and until when (ms since the epoch). */
  paused: { at: number; until: number } | null;
  /** The one revalidation after a run of imports is in flight. */
  refreshing: boolean;
}

export type ImportResult = Result<{ id: string; existing: boolean }>;

/** What is kept between page loads (src/lib/import-queue-storage.ts). */
export interface ImportQueueSnapshot {
  items: Readonly<Record<string, ImportItem>>;
  queue: readonly string[];
  batch: readonly string[];
  active: string | null;
  paused: { at: number; until: number } | null;
  /** A playlist was added and the library hasn't been revalidated since. */
  libraryDirty: boolean;
}


export interface ImportQueueDeps {
  importPlaylist: (input: { providerPlaylistId: string; idempotencyKey: string }) => Promise<ImportResult>;
  /** Revalidates the library once after a run of imports. */
  libraryChanged?: () => Promise<Result<unknown>>;
  /** The server said the queue belongs to another account than the one signed in now. */
  onSessionChanged?: () => void;
  /** A request whose answer was lost (for the owner's Diagnostics page). */
  onLostAnswer?: (code: "timeout" | "network") => void;
  newKey?: () => string;
  now?: () => number;
  /** The device says it has no connection (default: navigator.onLine is false). */
  isOffline?: () => boolean;
}

export const SLOW_AFTER_MS = 8000;
/** Longer than any import may run on the platform: an answer this late is never coming. */
export const ABANDON_AFTER_MS = 5 * 60_000;
export const MAX_AUTO_RETRIES = 2;
/** When a rate limit doesn't say how long to wait. */
export const DEFAULT_PAUSE_SECONDS = 30;

/** Failures worth trying again by themselves, with the same key: the answer was lost or the service hiccuped. */
const AUTO_RETRY = new Set(["network", "internal", "provider_unavailable", "in_progress", "busy"]);
const RATE_LIMITED = new Set(["provider_rate_limited", "rate_limited"]);
/** Refusals made in the browser, before sending, that a reload fixes (src/lib/call-action.ts). */
const RELOAD_FIXES = new Set(["blocked", "stale_version"]);

const EMPTY: ImportQueueState = { items: {}, queue: [], batch: [], active: null, paused: null, refreshing: false };

const deviceOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

export function createImportQueue(deps: ImportQueueDeps) {
  const newKey = deps.newKey ?? newIdempotencyKey;
  const now = deps.now ?? Date.now;
  const isOffline = deps.isOffline ?? deviceOffline;
  let state: ImportQueueState = EMPTY;
  let libraryDirty = false;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  // Only a leading queue sends anything: another tab may be running this person's queue.
  let leading = true;
  // Bumped whenever the state is replaced (adopt, reset): work started before then no longer applies.
  let generation = 0;
  const listeners = new Set<() => void>();

  function set(next: Partial<ImportQueueState>) {
    state = { ...state, ...next };
    for (const l of listeners) l();
  }
  function patch(id: string, change: Partial<ImportItem>) {
    const item = state.items[id];
    if (item) set({ items: { ...state.items, [id]: { ...item, ...change, updatedAt: now() } } });
  }
  // Still working through a run (the revalidation after it doesn't count: a press then starts a new run).
  const running = () => state.active !== null || state.queue.length > 0 || state.paused !== null;

  function enqueue(providerPlaylistId: string, name: string) {
    const existing = state.items[providerPlaylistId];
    if (existing && existing.status !== "failed") return;
    // A new run starts the summary afresh; rows from the last run keep showing how they ended.
    const batch = running() ? state.batch : [];
    const at = now();
    const item: ImportItem = existing ? { ...existing, status: "queued", error: null, slow: false, retries: 0, updatedAt: at } : { providerPlaylistId, name, key: newKey(), status: "queued", slow: false, retries: 0, result: null, error: null, updatedAt: at };
    set({
      items: { ...state.items, [providerPlaylistId]: item },
      queue: [...state.queue, providerPlaylistId],
      batch: batch.includes(providerPlaylistId) ? batch : [...batch, providerPlaylistId],
    });
    pump();
  }

  /** Takes a queued item out of the queue (it hasn't started, so nothing was sent). */
  function remove(providerPlaylistId: string) {
    if (state.items[providerPlaylistId]?.status !== "queued") return;
    const { [providerPlaylistId]: _gone, ...items } = state.items;
    set({ items, queue: state.queue.filter((id) => id !== providerPlaylistId), batch: state.batch.filter((id) => id !== providerPlaylistId) });
    if (state.queue.length === 0 && state.paused !== null) resume();
  }

  /** Stops waiting for the import under way. Its action may still finish, so it keeps the slot until it does. */
  function stop(providerPlaylistId: string) {
    if (state.active === providerPlaylistId && state.items[providerPlaylistId]?.status === "importing") patch(providerPlaylistId, { status: "stopped", slow: false });
  }

  /** Ends a rate-limit pause now. */
  function resume() {
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = null;
    if (state.paused !== null) set({ paused: null });
    pump();
  }

  /** Takes everything still waiting out of the queue (the import under way, if any, carries on). */
  function cancelQueued() {
    const waiting = new Set(state.queue);
    const items = Object.fromEntries(Object.entries(state.items).filter(([id]) => !waiting.has(id)));
    set({ items, queue: [], batch: state.batch.filter((id) => !waiting.has(id)) });
    resume();
  }

  function pause(seconds: number | undefined) {
    const wait = Math.max(5, Math.min(600, seconds && seconds > 0 ? seconds : DEFAULT_PAUSE_SECONDS)) * 1000;
    const at = now();
    set({ paused: { at, until: at + wait } });
    schedulePauseEnd();
  }

  /** Ends the pause at its `until` (a pause restored after a reload keeps its original end). */
  function schedulePauseEnd() {
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = null;
    if (state.paused === null || !leading) return;
    resumeTimer = setTimeout(resume, Math.max(0, state.paused.until - now()));
  }

  function pump() {
    if (!leading || state.active !== null || state.refreshing || state.paused !== null) return;
    // Nothing goes out while the device is offline; `wake` carries on once it's back.
    if (isOffline()) return;
    const [next, ...rest] = state.queue;
    if (next === undefined) {
      if (libraryDirty && deps.libraryChanged) void refreshLibrary(deps.libraryChanged);
      else libraryDirty = false;
      return;
    }
    set({ queue: rest, active: next });
    patch(next, { status: "importing", slow: false, retries: 0, error: null });
    void runItem(next);
  }

  /** Sends the action and waits for its promise to settle (or the ceiling). Never throws. */
  async function send<T>(fn: () => Promise<Result<T>>, onSlow?: () => void): Promise<Result<T>> {
    const slow = onSlow ? setTimeout(onSlow, SLOW_AFTER_MS) : null;
    try {
      return await callAction(fn, { timeoutMs: ABANDON_AFTER_MS });
    } finally {
      if (slow) clearTimeout(slow);
    }
  }

  async function runItem(id: string) {
    const gen = generation;
    for (;;) {
      const item = state.items[id];
      if (!item) break;
      const res = await send(
        () => deps.importPlaylist({ providerPlaylistId: item.providerPlaylistId, idempotencyKey: item.key }),
        () => {
          if (gen === generation && state.items[id]?.status === "importing") patch(id, { slow: true });
        },
      );
      // The state was replaced meanwhile (signed out, or another tab took the queue over).
      if (gen !== generation) return;
      const current = state.items[id];
      if (!current) break;
      const stopped = current.status === "stopped";
      if (res.ok && res.data) {
        if (!res.data.existing) libraryDirty = true;
        patch(id, { status: "done", result: res.data, error: null, slow: false });
        break;
      }
      if (res.ok) {
        // An answer without the playlist (it shouldn't happen): a failure, not a success with nothing to open.
        patch(id, { status: "failed", error: describeError({ ok: false, code: "internal", error: "" }, { write: true }), slow: false });
        break;
      }
      const code = res.code ?? "internal";
      if (code === "timeout" || code === "network") deps.onLostAnswer?.(code);
      if (!stopped && RATE_LIMITED.has(code)) {
        // Back to the front of the queue; nothing else is sent until the wait is over.
        patch(id, { status: "queued", slow: false });
        set({ queue: [id, ...state.queue] });
        pause(res.retryAfterSeconds);
        break;
      }
      if (!stopped && code === "offline") {
        // Back to the front, to go once the device is online again. It may have reached the server
        // before the connection went; its key is kept, so sending it again can't import it twice.
        patch(id, { status: "queued", slow: false, retries: 0 });
        set({ queue: [id, ...state.queue] });
        break;
      }
      if (code === "session_changed") {
        // The queue was kept for another account than the one signed in now (a tab left open while
        // someone else signed in): nothing more of it is sent, and this tab lets it go.
        const error = describeError(res, { write: true });
        const at = now();
        const items = { ...state.items };
        for (const other of [id, ...state.queue]) {
          const it = items[other];
          if (it) items[other] = { ...it, status: "failed", error, slow: false, updatedAt: at };
        }
        set({ items, queue: [], active: null });
        deps.onSessionChanged?.();
        return;
      }
      if (code === "limit" && res.allowance) {
        // The account's allowance ran out: the rest would get the same answer, so they aren't sent.
        // Try again sends them once there's room (a playlist deleted, or tomorrow's allowance).
        const error: AppError = { ...describeError(res, { write: true }), retryable: true };
        const at = now();
        const items = { ...state.items };
        for (const other of [id, ...state.queue]) {
          const it = items[other];
          if (it) items[other] = { ...it, status: "failed", error, slow: false, updatedAt: at };
        }
        set({ items, queue: [] });
        break;
      }
      if (!stopped && AUTO_RETRY.has(code) && current.retries < MAX_AUTO_RETRIES) {
        patch(id, { retries: current.retries + 1, slow: false });
        await new Promise((r) => setTimeout(r, code === "in_progress" ? 4000 : backoffMs(current.retries, 1500, 10_000)));
        if (gen !== generation) return;
        if (state.items[id]?.status !== "importing") break;
        continue;
      }
      patch(id, { status: "failed", error: describeError(res, { write: true }), slow: false });
      break;
    }
    set({ active: null });
    pump();
  }

  async function refreshLibrary(fn: () => Promise<Result<unknown>>) {
    const gen = generation;
    libraryDirty = false;
    set({ refreshing: true });
    await send(fn);
    if (gen !== generation) return;
    set({ refreshing: false });
    pump();
  }

  /** What to keep between page loads. */
  function snapshot(): ImportQueueSnapshot {
    const { items, queue, batch, active, paused } = state;
    return { items, queue, batch, active, paused, libraryDirty: libraryDirty || state.refreshing };
  }

  /**
   * Takes over a stored queue. "mirror": shown as it is (another tab is running it). "lead": carried
   * on here. An import that was under way when its page went is sent again, first, with its own key
   * (the server answers with the first attempt's result, or that it is still running); one the
   * person stopped waiting for stays stopped; a pause ends when it was going to.
   */
  function adopt(saved: ImportQueueSnapshot | null, how: "mirror" | "lead") {
    generation++;
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = null;
    libraryDirty = saved?.libraryDirty ?? false;
    if (!saved) return set(EMPTY);
    if (how === "mirror") return set({ items: saved.items, queue: saved.queue, batch: saved.batch, active: saved.active, paused: saved.paused, refreshing: false });
    const items = { ...saved.items };
    const importing = Object.keys(items).filter((id) => items[id]!.status === "importing");
    const resend = [...importing.filter((id) => id === saved.active), ...importing.filter((id) => id !== saved.active)];
    // Refused by this browser before being sent, with "reload to carry on" (the old page's queue was
    // stuck, or the page was out of date): this is that reload, so they go now.
    const unsent = saved.batch.filter((id) => items[id]?.status === "failed" && RELOAD_FIXES.has(items[id]!.error?.code ?? ""));
    const queue = [...resend, ...saved.queue.filter((id) => !resend.includes(id) && items[id]?.status === "queued"), ...unsent];
    for (const id of unsent) items[id] = { ...items[id]!, error: null };
    for (const id of queue) items[id] = { ...items[id]!, status: "queued", slow: false, retries: 0 };
    const paused = saved.paused && saved.paused.until > now() ? saved.paused : null;
    set({ items, queue, batch: saved.batch, active: null, paused, refreshing: false });
    schedulePauseEnd();
    pump();
  }

  /** Whether this queue sends anything (false while another tab runs it). */
  function setLeading(on: boolean) {
    leading = on;
    if (!on && resumeTimer) {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  }

  /** Back in view, online again, or restored from the back/forward cache: carries on where it can. */
  function wake() {
    if (!leading) return;
    if (state.paused !== null && state.paused.until <= now()) resume();
    else {
      schedulePauseEnd();
      pump();
    }
  }

  return {
    getState: () => state,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    enqueue,
    /** "Try again" on a failed row: back to the end of the queue, with the same key. */
    retry: (providerPlaylistId: string) => enqueue(providerPlaylistId, state.items[providerPlaylistId]?.name ?? ""),
    remove,
    stop,
    resume,
    cancelQueued,
    snapshot,
    adopt,
    /** Back to empty (signed out): nothing started before carries on changing the state. */
    reset: () => adopt(null, "mirror"),
    setLeading,
    wake,
    /** Something is still to do here, the revalidation after a run included. */
    busy: () => state.refreshing || hasPendingWork(snapshot()),
  };
}

export type ImportQueue = ReturnType<typeof createImportQueue>;

export const EMPTY_IMPORT_QUEUE: ImportQueueState = EMPTY;

export interface ImportSummary {
  /** Something is still to do (importing, queued, paused, or waiting for a stopped import's answer). */
  active: boolean;
  /** Announced to screen readers when it changes. */
  text: string;
  /** A countdown shown beside it while paused (not announced every second). */
  detail?: string;
}

/** The line above the list: progress while the queue runs, the outcome once it's done; null when there's nothing to say. */
export function summarize(state: ImportQueueState, at: number = Date.now()): ImportSummary | null {
  const items = state.batch.map((id) => state.items[id]).filter((i): i is ImportItem => !!i);
  if (items.length === 0) return null;
  const count = (s: ImportStatus) => items.filter((i) => i.status === s).length;
  const added = items.filter((i) => i.status === "done" && !i.result?.existing).length;
  const already = items.filter((i) => i.status === "done" && i.result?.existing).length;
  const failed = count("failed");
  const stopped = count("stopped");
  const active = state.active !== null || state.queue.length > 0 || state.paused !== null;
  if (active) {
    if (state.paused !== null) {
      const seconds = Math.max(1, Math.ceil((state.paused.until - Math.max(at, state.paused.at)) / 1000));
      return { active, text: "Spotify is busy, so the rest are waiting.", detail: `Carrying on in ${plural(seconds, "second")}.` };
    }
    if (state.active !== null && state.items[state.active]?.status === "stopped" && state.queue.length > 0) return { active, text: "Waiting for the stopped import to finish before the next one…" };
    if (items.length === 1) return { active, text: "Importing 1 playlist…" };
    const position = Math.min(items.length, added + already + failed + stopped + 1);
    return { active, text: `Importing ${position} of ${items.length}…` };
  }
  const parts: string[] = [];
  if (added || !already) parts.push(`${added} imported`);
  if (already) parts.push(`${already} already in your library`);
  if (failed) parts.push(`${failed} failed`);
  if (stopped) parts.push(`${stopped} stopped`);
  return { active, text: parts.join(" · ") };
}
