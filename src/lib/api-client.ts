import type { Result } from "./call-action";
import { reportReachable, reportUnreachable } from "./connectivity";
import type { GenerationStage } from "./generation-stages";

/*
  Requests to AFTERIMAGE's own route handlers (search, generation), returning the same result shape
  as server actions and never throwing: offline, network failure, timeout, an aborted request and
  an unexpected answer (an HTML error page, the preview gate's 401) each become a coded failure.
  Browser-safe.
*/

function failureFor(err: unknown, signal?: AbortSignal): Result<never> {
  if (signal?.aborted) return { ok: false, code: "cancelled", error: "Cancelled." };
  if (err instanceof DOMException && err.name === "TimeoutError") return { ok: false, code: "timeout", error: "No answer in time." };
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  if (!offline) reportUnreachable();
  return { ok: false, code: offline ? "offline" : "network", error: offline ? "You're offline." : "Couldn't reach AFTERIMAGE." };
}

function httpFailure(status: number): Result<never> {
  if (status === 401) return { ok: false, code: "unauthenticated", error: "Sign in to continue." };
  if (status === 403) return { ok: false, code: "forbidden", error: "You don't have permission to do that." };
  if (status === 429) return { ok: false, code: "rate_limited", error: "Too many requests. Please wait a moment and try again." };
  if (status === 504) return { ok: false, code: "timeout", error: "No answer in time." };
  return { ok: false, code: "internal", error: "Something went wrong on our side. Please try again." };
}

function isResult<T>(x: unknown): x is Result<T> {
  return !!x && typeof x === "object" && "ok" in x;
}

/**
 * Ask a route that answers with a result: a GET, or a POST of `body` as JSON (for what the person
 * typed, which then stays out of addresses and request logs). `signal` cancels it (an outdated
 * search).
 */
export async function getResult<T>(url: string, opts: { signal?: AbortSignal; timeoutMs?: number; body?: unknown } = {}): Promise<Result<T>> {
  const signals = [AbortSignal.timeout(opts.timeoutMs ?? 20_000), ...(opts.signal ? [opts.signal] : [])];
  const post = opts.body !== undefined;
  try {
    const res = await fetch(url, {
      method: post ? "POST" : "GET",
      body: post ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.any(signals),
      cache: "no-store",
      headers: post ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" },
    });
    reportReachable();
    const body: unknown = await res.json().catch(() => null);
    if (isResult<T>(body)) return body;
    return httpFailure(res.status);
  } catch (err) {
    return failureFor(err, opts.signal);
  }
}

/**
 * POST /api/generate and read its progress stream: `onStage` is called as each stage really
 * starts on the server; resolves to the final result.
 */
export async function generateWithProgress<T>(input: unknown, onStage: (stage: GenerationStage) => void, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Result<T>> {
  const signals = [AbortSignal.timeout(opts.timeoutMs ?? 90_000), ...(opts.signal ? [opts.signal] : [])];
  try {
    const res = await fetch("/api/generate", { method: "POST", body: JSON.stringify(input), signal: AbortSignal.any(signals), headers: { "Content-Type": "application/json" } });
    reportReachable();
    if (!res.ok || !res.body) {
      const body: unknown = await res.json().catch(() => null);
      return isResult<T>(body) ? body : httpFailure(res.status);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let msg: { stage?: GenerationStage; result?: unknown };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          continue;
        }
        if (msg.stage) onStage(msg.stage);
        if (msg.result !== undefined) return isResult<T>(msg.result) ? msg.result : httpFailure(500);
      }
    }
    // The stream ended without a result: the function was stopped (a platform time limit).
    return { ok: false, code: "timeout", error: "No answer in time." };
  } catch (err) {
    return failureFor(err, opts.signal);
  }
}
