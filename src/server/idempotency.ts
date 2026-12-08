import "server-only";
import { createHash } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { ProviderError } from "@/providers/types";
import { db, schema } from "./db";
import { ConflictError } from "./playlists";
import { log } from "./log";

/*
  Idempotent writes. The browser makes one random key per intent (one press of Save, Sync or
  Import) and sends it with the request; a retry of exactly the same request sends the same key.

  - The first request with a key claims it (insert, primary key per user and key), with a hash of
    what it asks for, and runs.
  - A repeat while the first is still running waits briefly for its result, then answers "still
    working" rather than running the work a second time.
  - A repeat after it finished gets the first result back.
  - The same key with different details (new edits, another version) is refused as a conflict,
    never answered with the result of the earlier request.
  - If the first request failed, its key is released, so trying again really tries again; except
    when the outcome is unknown (a write to Spotify whose answer was lost): then the key stays and
    repeats get the same "check first" answer, so a retry can't do it a second time.
  - If the work succeeded but its result couldn't be stored (the database failed twice in a row),
    the key stays claimed, so a retry in the next ABANDONED_MS answers "still working" instead of
    redoing the work. After that the key counts as abandoned and a retry runs again: a rare
    double failure, logged as "idempotency result not stored".

  - A request that only collects (a page that was reloaded, or killed by iOS, picking up the
    generation it had started: src/components/create/generation-store.ts) never runs the work: a
    key nobody claimed, or one whose first attempt failed or was abandoned, answers NotKeptError.

  Keys are scoped to the user and kept for a day (src/server/retention.ts).
*/

export class StillRunningError extends Error {
  constructor() {
    super("This is still being done from your earlier request. Give it a moment, then check before trying again.");
  }
}

/** Asked only to collect a result, and nothing is kept (or still being made) under the key. */
export class NotKeptError extends Error {
  constructor() {
    super("There's nothing to collect from this request.");
  }
}

const KEY = /^[A-Za-z0-9-]{8,64}$/;
/** Longer than any request may run on the platform, so a key this old with no result was abandoned. */
export const ABANDONED_MS = 6 * 60_000;

export function validKey(key: unknown): key is string {
  return typeof key === "string" && KEY.test(key);
}

/** A stable hash of what a request asks for (object keys sorted). */
export function requestHash(request: unknown): string {
  const stable = (v: unknown): unknown => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v);
  return createHash("sha256").update(JSON.stringify(stable(request) ?? null)).digest("hex").slice(0, 32);
}

type Stored<T> = { value: T } | { uncertain: string };

const where = (userId: string, key: string) => and(eq(schema.idempotencyKeys.userId, userId), eq(schema.idempotencyKeys.key, key));

async function store<T>(userId: string, key: string, result: Stored<T>): Promise<void> {
  for (let i = 0; i < 2; i++) {
    try {
      await db().update(schema.idempotencyKeys).set({ result }).where(where(userId, key));
      return;
    } catch {
      // One more try; if storing still fails the key stays claimed (see above).
    }
  }
  log.warn("idempotency result not stored", { kind: "value" in result ? "value" : "uncertain" });
}

function replay<T>(result: unknown): T {
  const r = result as Stored<T>;
  if ("uncertain" in r) throw new ProviderError(r.uncertain, "uncertain");
  return r.value;
}

/**
 * Runs `fn` once per (user, key). `request` is what the request asks for, without the key; the
 * same key with a different request is refused.
 */
export async function once<T>(userId: string, key: string | undefined, operation: string, fn: () => Promise<T>, opts: { request?: unknown; waitMs?: number; collectOnly?: boolean } = {}): Promise<T> {
  if (!key || !validKey(key)) {
    if (opts.collectOnly) throw new NotKeptError();
    return fn();
  }
  const hash = requestHash({ operation, request: opts.request ?? null });
  const claimed = opts.collectOnly ? [] : await db().insert(schema.idempotencyKeys).values({ userId, key, operation, requestHash: hash }).onConflictDoNothing().returning({ key: schema.idempotencyKeys.key });
  if (claimed.length) {
    let result: T;
    try {
      result = await fn();
    } catch (err) {
      if (err instanceof ProviderError && err.kind === "uncertain") await store(userId, key, { uncertain: err.message });
      else await db().delete(schema.idempotencyKeys).where(where(userId, key)).catch(() => {});
      throw err;
    }
    await store(userId, key, { value: result ?? null });
    return result;
  }
  // Someone already claimed this key: the same intent, sent again.
  const deadline = Date.now() + (opts.waitMs ?? 8000);
  for (;;) {
    const [row] = await db()
      .select({ result: schema.idempotencyKeys.result, operation: schema.idempotencyKeys.operation, requestHash: schema.idempotencyKeys.requestHash, createdAt: schema.idempotencyKeys.createdAt })
      .from(schema.idempotencyKeys)
      .where(where(userId, key))
      .limit(1);
    if (!row) {
      // Never claimed, or the first attempt failed and released it.
      if (opts.collectOnly) throw new NotKeptError();
      return once(userId, key, operation, fn, opts);
    }
    // A key stored before request fingerprints were kept (request_hash null) is matched on its operation.
    if (row.operation !== operation || (row.requestHash !== null && row.requestHash !== hash)) throw new ConflictError("This was already sent with different details. Reload the page, then try again.");
    if (row.result) return replay<T>(row.result);
    // A first attempt that never finished (its function was stopped) is abandoned after a while,
    // so the key can't block the same intent forever.
    if (Date.now() - row.createdAt.getTime() > ABANDONED_MS) {
      if (opts.collectOnly) throw new NotKeptError();
      await db()
        .delete(schema.idempotencyKeys)
        .where(and(where(userId, key), eq(schema.idempotencyKeys.createdAt, row.createdAt)));
      return once(userId, key, operation, fn, opts);
    }
    if (Date.now() > deadline) throw new StillRunningError();
    await new Promise((r) => setTimeout(r, 400));
  }
}

export async function purgeIdempotencyKeys(olderThanMs = 86_400_000): Promise<number> {
  const gone = await db()
    .delete(schema.idempotencyKeys)
    .where(lt(schema.idempotencyKeys.createdAt, new Date(Date.now() - olderThanMs)))
    .returning({ key: schema.idempotencyKeys.key });
  return gone.length;
}
