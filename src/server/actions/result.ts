import "server-only";
import { ZodError } from "zod";
import { unstable_rethrow } from "next/navigation";
import { AuthError } from "../auth/guards";
import { RateLimitError } from "../rate-limit";
import { LimitError } from "../allowances";
import { ProviderError } from "@/providers/types";
import { ConflictError, NotFoundError } from "../playlists";
import { GenerationInputError } from "@/engine/pipeline";
import { ProviderUnavailableError } from "../providers";
import { recordAppError } from "../audit";
import { recordOp } from "../metrics";
import { NotKeptError, StillRunningError } from "../idempotency";
import { BusyError, LeaseLostError } from "../write-lease";
import { isDbTimeout } from "../db/errors";

/** `allowance` (with code "limit"): the account's allowance ran out, so the same kind of request is refused until it frees up (src/server/allowances.ts). */
export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; ref?: string; retryAfterSeconds?: number; allowance?: true };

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
    // A redirect() (or notFound()) inside an action is Next.js's own control flow, not a failure.
    unstable_rethrow(err);
    if (err instanceof AuthError) return { ok: false, error: err.message, code: err.code };
    if (err instanceof RateLimitError) return { ok: false, error: err.message, code: "rate_limited", retryAfterSeconds: err.retryAfterSeconds };
    if (err instanceof LimitError) return { ok: false, error: err.message, code: "limit", ...(err.allowance ? { allowance: true as const } : {}) };
    if (err instanceof ProviderError) return { ok: false, error: err.message, code: `provider_${err.kind}`, ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}) };
    if (err instanceof ProviderUnavailableError) return { ok: false, error: err.message, code: "provider_unconfigured" };
    if (err instanceof NotFoundError) return { ok: false, error: err.message, code: "not_found" };
    if (err instanceof ConflictError) return { ok: false, error: err.message, code: "conflict" };
    if (err instanceof GenerationInputError) return { ok: false, error: err.message, code: "input" };
    if (err instanceof StillRunningError) return { ok: false, error: err.message, code: "in_progress" };
    if (err instanceof NotKeptError) return { ok: false, error: err.message, code: "not_kept" };
    if (err instanceof ZodError) return { ok: false, error: readableIssue(err), code: "invalid" };
    if (err instanceof BusyError) return { ok: false, error: err.message, code: "busy", retryAfterSeconds: err.retryAfterSeconds };
    if (err instanceof LeaseLostError) return { ok: false, error: err.message, code: "busy" };
    const ref = newRef();
    if (isDbTimeout(err)) {
      // Recorded (route and code only), so slow queries show in Admin → Errors.
      await recordAppError(source, err, { ref });
      return { ok: false, error: "AFTERIMAGE's database took too long to answer, so this was stopped. Try again in a moment.", code: "busy", ref, retryAfterSeconds: 5 };
    }
    await recordAppError(source, err, { ref });
    return { ok: false, error: "Something went wrong on our side. Please try again.", code: "internal", ref };
  }
}

/*
  A message written for people (a schema's own message, or a custom issue) is shown as it is;
  zod's built-in wording ("Too big: expected number to be <=36000000") never reaches the screen.
*/
const BUILT_IN = /^(Invalid|Too (big|small)|Unrecognized|Expected|Required|Input|String must|Number must|Array must)/;
export function readableIssue(err: ZodError): string {
  const message = err.issues[0]?.message;
  return message && !BUILT_IN.test(message) ? message : "Some of the details weren't valid. Please check and try again.";
}
