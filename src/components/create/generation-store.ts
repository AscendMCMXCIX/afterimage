import type { PlaylistDraft } from "@/lib/playlist-types";
import type { GenerationStage } from "@/lib/generation-stages";
import type { Result } from "@/lib/call-action";
import { newIdempotencyKey } from "@/lib/call-action";
import { generateWithProgress } from "@/lib/api-client";
import { toast } from "@/components/ui/toaster";
import type { StoredDraft } from "@/components/editor/editor";
import { PENDING_GENERATION_KEY, onLocalWorkCleared } from "@/lib/local-work";

/*
  The playlist being generated, kept outside the Create page so that leaving the page doesn't
  lose it. Before, a generation that finished after the person had tapped elsewhere was thrown
  away (the page's operation ignored late answers), though it had used one of the day's
  generations.

  - One generation at a time, with its own idempotency key. The server keeps a signed-in
    person's result under that key (src/server/actions/create.ts), so asking again with the same
    key collects the result instead of generating (and charging) again.
  - When it finishes and the Create page isn't showing it, the draft is written where the Create
    page restores drafts from (sessionStorage, DRAFT_STORAGE_KEY) and a note offers to open it.
  - If the connection drops mid-stream (iOS suspends a page that goes to the background, such as
    when switching to Spotify), a signed-in person's generation is collected once the page is
    visible and online again, with the same key.
  - A signed-in person's generation is also kept on the device ({key, request, startedAt}), so a
    reload, or iOS killing the page or the Home Screen app, doesn't lose its key. On the next load
    (the app shell, and the Create page) one started in the last ten minutes is collected with the
    same key and request, asking the server only to collect (`collect`), never to generate; if the
    server has nothing under the key, it is dropped without a word. Guests have nothing kept on
    the server, so nothing is kept for them here either.
    It is in localStorage, not sessionStorage: iOS loses a Home Screen app's sessionStorage when it
    kills the app, the case this is for. localStorage outlives the tab, so the entry is removed
    when the generation finishes, fails for good or is cancelled, when a load finds it more than
    ten minutes old, and at sign-out (clearLocalWork, src/lib/local-work.ts). The tabs share it,
    so a Web Lock per key (where the browser has Web Locks) lets only one tab collect it.
    It carries the person's tag (src/server/crypto.ts → localWorkOwner): a load signed in as
    someone else, or signed out, drops it unread (src/lib/local-work-sweep.ts).
  - A collection that finds nothing kept within NOT_KEPT_GRACE_MS of the start asks once more
    after NOT_KEPT_RETRY_MS: a page reloaded within a second of Generate may ask before the first
    request has claimed its key on the server.

  Browser-only module state; no React.
*/

/** Must equal DRAFT_STORAGE_KEY in src/components/editor/editor.tsx (a unit test checks). Kept here so the shell needn't load the editor. */
export const DRAFT_KEY = "afterimage:draft:v1";
export const GENERATE_TIMEOUT_MS = 120_000;
/** A generation kept on the device is collected on the next load only if it started this recently (the server keeps results for a day). */
export const RESUME_WITHIN_MS = 10 * 60_000;
export const NOT_KEPT_GRACE_MS = 30_000;
export const NOT_KEPT_RETRY_MS = 5_000;

type Listener = () => void;
interface Current {
  key: string;
  stage: GenerationStage | null;
  promise: Promise<Result<PlaylistDraft>>;
  controller: AbortController;
}

let current: Current | null = null;
/** The last request started, so "Try again" on a Create page that rejoined a generation (and so has no request of its own to send) repeats it. */
let lastRequest: object | null = null;
/** The last generation that finished well, for a Create page that stopped waiting before it did. */
let finished: { seq: number; draft: PlaylistDraft | null } = { seq: 0, draft: null };
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export const getGenerationStage = () => current?.stage ?? null;
export const getFinishedGeneration = () => finished;
export const generationRunning = () => current !== null;
export function subscribeGeneration(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The Create page opens a finished draft itself; anywhere else, a note offers to. */
const onCreatePage = () => typeof location !== "undefined" && location.pathname === "/create";

export function toStoredDraft(d: PlaylistDraft): StoredDraft {
  return { name: d.name, description: d.description, targetDurationMs: d.targetDurationMs, items: d.items, identity: d.identity, request: d.request, notes: d.summary.notes, limitations: d.summary.limitations };
}

function keepDraft(d: PlaylistDraft) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(toStoredDraft(d)));
  } catch {
    // Storage full or blocked: the Create page, if open, still shows it.
  }
}

/** Resolves once the page is visible and the device online (a suspended iPhone page has neither). */
function backInForeground(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const ready = () => document.visibilityState === "visible" && navigator.onLine;
    if (ready()) return resolve();
    const check = () => {
      if (!ready() && !signal.aborted) return;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      resolve();
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    signal.addEventListener("abort", check, { once: true });
  });
}

const RECOLLECT = new Set(["network", "offline", "in_progress", "timeout"]);

interface Pending {
  key: string;
  request: object;
  startedAt: number;
  /** The signed-in person's tag; absent when the page didn't know it. */
  owner?: string;
}

function readPending(): Pending | null {
  try {
    const raw = localStorage.getItem(PENDING_GENERATION_KEY);
    if (!raw) return null;
    const p = parsePending(raw);
    if (!p) localStorage.removeItem(PENDING_GENERATION_KEY);
    return p;
  } catch {
    // Blocked: nothing to collect.
    return null;
  }
}

function parsePending(raw: string): Pending | null {
  try {
    const p = JSON.parse(raw) as Partial<Pending> | null;
    return p && typeof p.key === "string" && /^[A-Za-z0-9-]{8,64}$/.test(p.key) && p.request && typeof p.request === "object" && typeof p.startedAt === "number" ? (p as Pending) : null;
  } catch {
    return null;
  }
}

function keepPending(p: Pending) {
  try {
    localStorage.setItem(PENDING_GENERATION_KEY, JSON.stringify(p));
  } catch {
    // Storage full or blocked: a reload loses this generation's key, as before.
  }
}

/** Only this generation's entry: another tab may have started a newer one since. */
function dropPending(key: string) {
  try {
    if (readPending()?.key === key) localStorage.removeItem(PENDING_GENERATION_KEY);
  } catch {
    // Blocked: nothing was kept.
  }
}

/**
 * The Web Lock for one generation's key, held by the tab that is making or collecting it, so
 * another tab doesn't collect it too (safe on the server, but wasted). Resolves with its release,
 * or null if another tab holds it. Without Web Locks every tab may collect.
 */
function tryLock(key: string): Promise<(() => void) | null> {
  const locks = typeof navigator !== "undefined" ? (navigator.locks as LockManager | undefined) : undefined;
  if (typeof locks?.request !== "function") return Promise.resolve(() => {});
  return new Promise((resolve) => {
    locks
      .request(`${PENDING_GENERATION_KEY}:${key}`, { ifAvailable: true }, (lock) => (lock ? new Promise<void>((release) => resolve(release)) : resolve(null)))
      .catch(() => resolve(() => {}));
  });
}

export interface StartOptions {
  /** Signed-in people's results are kept on the server under the key and can be collected again. */
  signedIn: boolean;
  /** The signed-in person's tag (src/server/crypto.ts → localWorkOwner): a kept generation is collected only by the same person. */
  owner?: string;
  /** Injected in tests. */
  generate?: typeof generateWithProgress;
}

/**
 * Starts a generation, or joins the one already running (a Create page opened again while it
 * runs). The promise resolves with its result; it never rejects.
 */
export function runGeneration(request: unknown, opts: StartOptions): Promise<Result<PlaylistDraft>> {
  if (current) return current.promise;
  const req = request && typeof request === "object" ? request : lastRequest;
  if (!req) return Promise.resolve({ ok: false, code: "invalid", error: "Choose what the playlist should be, then press Generate." });
  return start(req, newIdempotencyKey(), opts, false);
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

/** `resumed`: collecting, with its key, a generation that an earlier load of the page started (at `startedAt`). */
function start(req: object, key: string, opts: StartOptions, resumed: boolean, startedAt = Date.now()): Promise<Result<PlaylistDraft>> {
  lastRequest = req;
  const generate = opts.generate ?? generateWithProgress;
  const controller = new AbortController();
  const body = { ...req, idempotencyKey: key, ...(resumed ? { collect: true } : {}) };
  const onStage = (stage: GenerationStage) => {
    if (current?.key !== key) return;
    current.stage = stage;
    emit();
  };
  // Kept on the device before the request goes, so a page killed at any point after it can collect it.
  if (opts.signedIn && !resumed) keepPending({ key, request: req, startedAt, ...(opts.owner ? { owner: opts.owner } : {}) });
  const work = async (): Promise<Result<PlaylistDraft>> => {
    let res = await generate<PlaylistDraft>(body, onStage, { signal: controller.signal, timeoutMs: GENERATE_TIMEOUT_MS });
    // Collected so soon after it started that the first request may not have claimed its key yet.
    if (resumed && !res.ok && res.code === "not_kept" && Date.now() - startedAt < NOT_KEPT_GRACE_MS) {
      await sleep(NOT_KEPT_RETRY_MS, controller.signal);
      if (!controller.signal.aborted) res = await generate<PlaylistDraft>(body, onStage, { signal: controller.signal, timeoutMs: GENERATE_TIMEOUT_MS });
    }
    // The stream was cut (the page was suspended, or the connection dropped), or the answer came
    // too late (a page suspended for longer than the timeout wakes up timed out): the server
    // carries on and keeps a signed-in person's result under the key, so ask for it again. The key
    // makes this safe: it collects the stored draft, or waits on the one still running, and never
    // generates or charges twice.
    for (let i = 0; i < 2 && !res.ok && opts.signedIn && RECOLLECT.has(res.code ?? "") && !controller.signal.aborted; i++) {
      await backInForeground(controller.signal);
      if (controller.signal.aborted) break;
      res = await generate<PlaylistDraft>(body, onStage, { signal: controller.signal, timeoutMs: GENERATE_TIMEOUT_MS });
    }
    return res;
  };
  const promise = work().then((res): Result<PlaylistDraft> => {
    if (current?.key === key) current = null;
    // Still kept only while the server may hold a result nobody has collected (the answer was
    // lost, as when the page is going away): the next load collects it.
    if (res.ok || controller.signal.aborted || !RECOLLECT.has(res.code ?? "")) dropPending(key);
    if (res.ok && !controller.signal.aborted) {
      keepDraft(res.data);
      finished = { seq: finished.seq + 1, draft: res.data };
      if (!onCreatePage()) toast("Your playlist is ready.", "good", { href: "/create", label: "Open" });
    }
    emit();
    // Nobody pressed anything for a collection on load, so what it couldn't collect isn't reported.
    if (resumed && !res.ok) return { ok: false, code: "cancelled", error: res.error };
    return res;
  });
  current = { key, stage: null, promise, controller };
  emit();
  if (opts.signedIn && !resumed) {
    void tryLock(key).then((release) => {
      if (release) void promise.finally(release);
    });
  }
  return promise;
}

let resuming: Promise<boolean> | null = null;

/**
 * On load (the app shell, and the Create page): collects a signed-in person's generation that an
 * earlier load started and didn't finish (a reload, or iOS killing the page), with its key and
 * request. Never starts a new generation. Once per load; resolves true if it is being collected.
 */
export function resumeGeneration(opts: StartOptions): Promise<boolean> {
  resuming ??= resume(opts);
  return resuming;
}

async function resume(opts: StartOptions): Promise<boolean> {
  const p = readPending();
  if (!p) return false;
  const age = Date.now() - p.startedAt;
  if (!opts.signedIn || age < 0 || age > RESUME_WITHIN_MS || p.owner !== opts.owner) {
    dropPending(p.key);
    return false;
  }
  if (current) return false;
  const release = await tryLock(p.key);
  // Another tab is making or collecting it.
  if (!release) return false;
  // While this waited for the lock, another tab may have finished it, or this tab started its own.
  if (current || readPending()?.key !== p.key) {
    release();
    return false;
  }
  void start(p.request, p.key, opts, true, p.startedAt).finally(release);
  return true;
}

/** The person stopped waiting: the request is aborted and its result, if any, ignored. */
export function cancelGeneration(): void {
  if (!current) return;
  current.controller.abort();
  dropPending(current.key);
  current = null;
  emit();
}

// Signed out in this tab or another: a generation still running is abandoned, not kept or announced.
onLocalWorkCleared(cancelGeneration);
