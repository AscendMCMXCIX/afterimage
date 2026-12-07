"use client";

import * as React from "react";
import { newIdempotencyKey } from "@/lib/call-action";
import { isTransient } from "@/lib/errors";

/*
  One idempotency key per intent (src/server/idempotency.ts). The key is reused only to retry
  exactly the same request after its answer was lost (a lost connection, a timeout, "still
  working"); anything that changes the request (new edits, another choice, another version) gets
  a new key. Every definite answer, success or refusal, ends the intent.
*/
export function useIntentKey() {
  const current = React.useRef<{ key: string; request: string } | null>(null);
  /** The key for this request: the same one as last time only if the request is identical. */
  const keyFor = React.useCallback((request: unknown): string => {
    const fingerprint = JSON.stringify(request);
    if (current.current?.request !== fingerprint) current.current = { key: newIdempotencyKey(), request: fingerprint };
    return current.current.key;
  }, []);
  /** Call with the outcome: a lost answer keeps the key for a retry; any definite answer ends it. */
  const settle = React.useCallback((res: { ok: boolean; code?: string }) => {
    if (res.ok || !(isTransient(res.code) || res.code === "in_progress" || res.code === "cancelled")) current.current = null;
  }, []);
  const clear = React.useCallback(() => {
    current.current = null;
  }, []);
  return { keyFor, settle, clear };
}
