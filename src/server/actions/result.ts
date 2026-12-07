import "server-only";
import { ZodError } from "zod";
import { AuthError } from "../auth/guards";
import { RateLimitError } from "../rate-limit";
import { LimitError } from "../allowances";
import { ProviderError } from "@/providers/types";
import { ConflictError, NotFoundError } from "../playlists";
import { GenerationInputError } from "@/engine/pipeline";
import { ProviderUnavailableError } from "../providers";
import { recordAppError } from "../audit";
import { recordOp } from "../metrics";
import { StillRunningError } from "../idempotency";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; ref?: string; retryAfterSeconds?: number };

/** A short reference for one failure, shown to the person and logged with the error, so the two can be matched. */
export function newRef(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 10);
}

/** Runs an action body and converts failures into safe, readable messages (no stack traces or internals). */
export async function run<T>(source: string, body: () => Promise<T>): Promise<ActionResult<T>> {
  const t0 = performance.now();
  const res = await settle(source, body);
  recordOp(source, res.ok ? "ok" : (res.code ?? "internal"), performance.now() - t0);
  return res;
}

async function settle<T>(source: string, body: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await body() };
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, error: err.message, code: err.code };
    if (err instanceof RateLimitError) return { ok: false, error: err.message, code: "rate_limited", retryAfterSeconds: err.retryAfterSeconds };
    if (err instanceof LimitError) return { ok: false, error: err.message, code: "limit" };
    if (err instanceof ProviderError) return { ok: false, error: err.message, code: `provider_${err.kind}`, ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}) };
    if (err instanceof ProviderUnavailableError) return { ok: false, error: err.message, code: "provider_unconfigured" };
    if (err instanceof NotFoundError) return { ok: false, error: err.message, code: "not_found" };
    if (err instanceof ConflictError) return { ok: false, error: err.message, code: "conflict" };
    if (err instanceof GenerationInputError) return { ok: false, error: err.message, code: "input" };
    if (err instanceof StillRunningError) return { ok: false, error: err.message, code: "in_progress" };
    if (err instanceof ZodError) return { ok: false, error: err.issues[0]?.message && !err.issues[0].message.startsWith("Invalid") ? err.issues[0].message : "Some of the details weren't valid. Please check and try again.", code: "invalid" };
    const ref = newRef();
    await recordAppError(source, err, { ref });
    return { ok: false, error: "Something went wrong on our side. Please try again.", code: "internal", ref };
  }
}
