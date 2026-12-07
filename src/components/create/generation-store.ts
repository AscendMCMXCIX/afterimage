import type { PlaylistDraft } from "@/lib/playlist-types";
import type { GenerationStage } from "@/lib/generation-stages";
import type { Result } from "@/lib/call-action";
import { newIdempotencyKey } from "@/lib/call-action";
import { generateWithProgress } from "@/lib/api-client";
import { toast } from "@/components/ui/toaster";
import type { StoredDraft } from "@/components/editor/editor";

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

  Browser-only module state; no React.
*/

/** Must equal DRAFT_STORAGE_KEY in src/components/editor/editor.tsx (a unit test checks). Kept here so the shell needn't load the editor. */
export const DRAFT_KEY = "afterimage:draft:v1";
export const GENERATE_TIMEOUT_MS = 120_000;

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

export interface StartOptions {
  /** Signed-in people's results are kept on the server under the key and can be collected again. */
  signedIn: boolean;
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
  lastRequest = req;
  const generate = opts.generate ?? generateWithProgress;
  const key = newIdempotencyKey();
  const controller = new AbortController();
  const body = { ...req, idempotencyKey: key };
  const onStage = (stage: GenerationStage) => {
    if (current?.key !== key) return;
    current.stage = stage;
    emit();
  };
  const work = async (): Promise<Result<PlaylistDraft>> => {
    let res = await generate<PlaylistDraft>(body, onStage, { signal: controller.signal, timeoutMs: GENERATE_TIMEOUT_MS });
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
  const promise = work().then((res) => {
    if (current?.key === key) current = null;
    if (res.ok && !controller.signal.aborted) {
      keepDraft(res.data);
      finished = { seq: finished.seq + 1, draft: res.data };
      if (!onCreatePage()) toast("Your playlist is ready.", "good", { href: "/create", label: "Open" });
    }
    emit();
    return res;
  });
  current = { key, stage: null, promise, controller };
  emit();
  return promise;
}

/** The person stopped waiting: the request is aborted and its result, if any, ignored. */
export function cancelGeneration(): void {
  if (!current) return;
  current.controller.abort();
  current = null;
  emit();
}
