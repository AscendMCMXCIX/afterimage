import { reportReachable, reportUnreachable } from "./connectivity";
import { markUpdateAvailable } from "./app-version";

/*
  Calls a server action (or any request that resolves to an ActionResult) so that it always
  resolves to a result, never throws and never waits forever:

  - An action that ends in redirect() resolves as ok (the router is navigating); an error thrown on
    the server (it carries a digest) is "internal", not a lost connection.
  - A request that fails on the network makes Next.js reject the action's promise. Here that becomes
    { ok: false, code: "offline" } (the device has no connection) or "network" (it does, but we
    didn't hear back), and the shared connectivity state is told.
  - A request with no answer after `timeoutMs` resolves as { code: "timeout" }. Server actions
    can't be aborted from the browser, so the request may still finish on the server: callers that
    change data say so (src/lib/errors.ts), and important writes carry an idempotency key so that
    trying again can't do the work twice.

  - Next.js sends a page's server actions one at a time: one that never answers holds up every
    later one, which would each wait out its own timer and say "This took too long". So an action
    still unanswered after its time limit is remembered until it settles, and while one is, a new
    call answers at once with code "blocked" (reload the page to carry on). A navigation drops the
    unanswered action from Next's queue, so the app shell calls `noteNavigation()` on every route
    change.

  Browser-safe; no React.
*/

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; ref?: string; retryAfterSeconds?: number; allowance?: boolean };

export const DEFAULT_TIMEOUT_MS = 45_000;

/** Calls past their time limit that haven't settled yet (see above). */
const unanswered = new Set<object>();

/** A route change: Next has dropped any unanswered action from its queue. */
export function noteNavigation(): void {
  unanswered.clear();
}

export const BLOCKED: Result<never> = { ok: false, code: "blocked", error: "An earlier request on this page hasn't answered yet." };

/**
 * `queued: false` for work that isn't a server action (a plain fetch, such as a generation's
 * stream): Next doesn't queue it, so it neither waits behind an unanswered action nor holds others up.
 */
export async function callAction<T>(fn: () => Promise<Result<T>>, opts: { timeoutMs?: number; queued?: boolean } = {}): Promise<Result<T>> {
  const queued = opts.queued ?? true;
  if (queued && unanswered.size > 0) return BLOCKED;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const call = {};
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Result<T>>((resolve) => {
    timer = setTimeout(() => {
      if (!settled && queued) unanswered.add(call);
      resolve({ ok: false, code: "timeout", error: "No answer in time." });
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([
      // Through a promise, so a function that throws before returning one is handled the same way.
      Promise.resolve()
        .then(fn)
        .then(
        (r) => {
          reportReachable();
          // A malformed answer (e.g. an HTML error page parsed as a result) is a failure, not a success.
          return r && typeof r === "object" && "ok" in r ? r : ({ ok: false, code: "internal", error: "Something went wrong on our side. Please try again." } as Result<T>);
        },
        (err: unknown): Result<T> => {
          // A server action that ends in redirect() rejects while the router navigates: accepted.
          const digest = err && typeof err === "object" && "digest" in err ? String((err as { digest: unknown }).digest) : "";
          if (digest.startsWith("NEXT_REDIRECT")) {
            reportReachable();
            return { ok: true, data: undefined as T };
          }
          // An error the server threw arrives with a digest: the server answered, so this is not a lost connection.
          if (digest) {
            reportReachable();
            return { ok: false, code: "internal", error: "Something went wrong on our side. Please try again.", ref: digest.slice(0, 12) };
          }
          // A page from an older deployment calling an action the new one doesn't have (Next's
          // UnrecognizedActionError). The server answered; only a reload helps.
          if (isUnrecognizedAction(err)) {
            reportReachable();
            markUpdateAvailable();
            return { ok: false, code: "stale_version", error: "AFTERIMAGE was updated." };
          }
          const offline = typeof navigator !== "undefined" && !navigator.onLine;
          if (!offline) reportUnreachable();
          return { ok: false, code: offline ? "offline" : "network", error: offline ? "You're offline." : "Couldn't reach AFTERIMAGE." };
        },
      )
        .finally(() => {
          settled = true;
          unanswered.delete(call);
        }),
      timeout,
    ]);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/** Next.js's error for a server action the server doesn't know (it names the class, so this survives minification). */
export function isUnrecognizedAction(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === "UnrecognizedActionError" || /Server Action "[^"]*" was not found on the server/.test(err.message);
}

/** A random key for one user intent (one click of Save), sent with writes so a retry can't repeat them. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
