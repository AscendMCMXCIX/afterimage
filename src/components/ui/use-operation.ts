"use client";

import * as React from "react";
import { callAction, DEFAULT_TIMEOUT_MS, type Result } from "@/lib/call-action";
import { backoffMs } from "@/lib/connectivity";
import { describeError, isTransient, type AppError } from "@/lib/errors";
import { reportClientEvent } from "@/lib/client-events";

/*
  One asynchronous operation, from click to outcome. Every operation ends in "done", "failed" or
  "cancelled"; none can stay "pending" (callAction never throws and always times out).

    idle → pending → (slow) → done | failed | cancelled
                   ↘ retrying → …

  - pending: shown at once, in the same frame as the click (the request has been accepted).
  - slow: still waiting after `slowAfterMs`; say so ("Taking longer than usual…").
  - retrying: an operation that changes nothing (`retries` > 0) is tried again after a transient
    failure, with exponential backoff and jitter.
  - done: `onSuccess` ran; if it navigated (router.push/refresh inside it), the operation stays
    pending until the new page has arrived, so the button can't be pressed again in between.
  - failed: `error` says what happened in people's words (src/lib/errors.ts).
  - cancelled: the person stopped waiting; a late answer is ignored.

  While pending, `run` ignores further calls, so a double click submits once.
*/

export type Phase = "idle" | "pending" | "slow" | "retrying" | "done" | "failed" | "cancelled";

export interface OperationOptions {
  /** Changes data: affects what a timeout or lost connection is said to mean. Default true. */
  write?: boolean;
  slowAfterMs?: number;
  timeoutMs?: number;
  /** false when the work is a plain fetch, not a server action (src/lib/call-action.ts). */
  queued?: boolean;
  /** Automatic retries after a transient failure; only for operations that change nothing. */
  retries?: number;
}

export interface Operation<T> {
  phase: Phase;
  /** pending, slow or retrying: the operation is under way. */
  busy: boolean;
  error: AppError | null;
  data: T | undefined;
  attempt: number;
  /** `fn` gets a signal that cancel() aborts (route-handler requests stop; server actions can't be stopped and their late answer is ignored). */
  run: (fn: (signal: AbortSignal) => Promise<Result<T>>, handlers?: { onSuccess?: (data: T) => void | Promise<void>; onError?: (err: AppError) => void }) => Promise<Result<T>>;
  /** Run the last operation again. */
  retry: () => void;
  cancel: () => void;
  reset: () => void;
}

export function useOperation<T = unknown>(opts: OperationOptions = {}): Operation<T> {
  const { write = true, slowAfterMs = 6000, timeoutMs = DEFAULT_TIMEOUT_MS, retries = 0, queued = true } = opts;
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [error, setError] = React.useState<AppError | null>(null);
  const [data, setData] = React.useState<T | undefined>(undefined);
  const [attempt, setAttempt] = React.useState(0);
  const [navigating, startTransition] = React.useTransition();
  const inFlight = React.useRef(false);
  const generation = React.useRef(0);
  const mounted = React.useRef(true);
  const last = React.useRef<Parameters<Operation<T>["run"]> | null>(null);
  const controller = React.useRef<AbortController | null>(null);
  // A navigation started by onSuccess still counts as in flight: a second press waits for it.
  const navigatingRef = React.useRef(false);
  React.useEffect(() => {
    navigatingRef.current = navigating;
  }, [navigating]);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = React.useCallback<Operation<T>["run"]>(
    async (fn, handlers) => {
      if (inFlight.current || navigatingRef.current) return { ok: false, code: "busy", error: "Already working on it." };
      inFlight.current = true;
      last.current = [fn, handlers];
      const mine = ++generation.current;
      const ac = new AbortController();
      controller.current = ac;
      const live = () => mounted.current && mine === generation.current;
      setPhase("pending");
      setError(null);
      setAttempt(0);
      const slowTimer = setTimeout(() => {
        if (live()) setPhase((p) => (p === "pending" ? "slow" : p));
      }, slowAfterMs);
      try {
        let res: Result<T> = await callAction(() => fn(ac.signal), { timeoutMs, queued });
        for (let i = 0; i < retries && !res.ok && isTransient(res.code) && live(); i++) {
          setAttempt(i + 1);
          setPhase("retrying");
          await new Promise((r) => setTimeout(r, backoffMs(i, 800, 8000)));
          if (!live()) break;
          res = await callAction(() => fn(ac.signal), { timeoutMs, queued });
        }
        if (!live()) return res;
        if (!res.ok && res.code === "cancelled") {
          setPhase("cancelled");
          return res;
        }
        if (res.ok) {
          setData(res.data);
          const after = handlers?.onSuccess;
          if (after) {
            // Navigation inside onSuccess keeps the operation pending until the new page is shown.
            await new Promise<void>((resolve) => {
              startTransition(async () => {
                try {
                  await after(res.data);
                } catch (err) {
                  // The operation itself succeeded; a mistake in what follows mustn't turn it into a
                  // failure (or a broken page) and invite a second write.
                  console.error("after a successful operation", err);
                } finally {
                  resolve();
                }
              });
            });
          }
          if (live()) setPhase("done");
        } else {
          if (res.code === "timeout" || res.code === "network") reportClientEvent(res.code === "timeout" ? "action_timeout" : "action_network", { code: res.code });
          const err = describeError(res, { write });
          setError(err);
          setPhase("failed");
          handlers?.onError?.(err);
        }
        return res;
      } finally {
        clearTimeout(slowTimer);
        if (mine === generation.current) inFlight.current = false;
      }
    },
    [retries, slowAfterMs, timeoutMs, write, queued],
  );

  const retry = React.useCallback(() => {
    if (last.current) void run(...last.current);
  }, [run]);

  const cancel = React.useCallback(() => {
    controller.current?.abort();
    generation.current++;
    inFlight.current = false;
    setPhase("cancelled");
  }, []);

  const reset = React.useCallback(() => {
    controller.current?.abort();
    generation.current++;
    inFlight.current = false;
    setPhase("idle");
    setError(null);
  }, []);

  const busy = phase === "pending" || phase === "slow" || phase === "retrying" || navigating;
  return { phase: navigating && phase === "done" ? "pending" : phase, busy, error, data, attempt, run, retry, cancel, reset };
}
