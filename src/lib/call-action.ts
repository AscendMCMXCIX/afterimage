import { reportReachable, reportUnreachable } from "./connectivity";

/*
  Calls a server action (or any request that resolves to an ActionResult) so that it always
  resolves to a result, never throws and never waits forever:

  - A request that fails on the network makes Next.js reject the action's promise. Here that becomes
    { ok: false, code: "offline" } (the device has no connection) or "network" (it does, but we
    didn't hear back), and the shared connectivity state is told.
  - A request with no answer after `timeoutMs` resolves as { code: "timeout" }. Server actions
    can't be aborted from the browser, so the request may still finish on the server: callers that
    change data say so (src/lib/errors.ts), and important writes carry an idempotency key so that
    trying again can't do the work twice.

  Browser-safe; no React.
*/

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; ref?: string; retryAfterSeconds?: number };

export const DEFAULT_TIMEOUT_MS = 45_000;

export async function callAction<T>(fn: () => Promise<Result<T>>, opts: { timeoutMs?: number } = {}): Promise<Result<T>> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Result<T>>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, code: "timeout", error: "No answer in time." }), timeoutMs);
  });
  try {
    const res = await Promise.race([
      fn().then(
        (r) => {
          reportReachable();
          // A malformed answer (e.g. an HTML error page parsed as a result) is a failure, not a success.
          return r && typeof r === "object" && "ok" in r ? r : ({ ok: false, code: "internal", error: "Something went wrong on our side. Please try again." } as Result<T>);
        },
        (): Result<T> => {
          const offline = typeof navigator !== "undefined" && !navigator.onLine;
          if (!offline) reportUnreachable();
          return { ok: false, code: offline ? "offline" : "network", error: offline ? "You're offline." : "Couldn't reach AFTERIMAGE." };
        },
      ),
      timeout,
    ]);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/** A random key for one user intent (one click of Save), sent with writes so a retry can't repeat them. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
