import "server-only";
import { and, eq, lt } from "drizzle-orm";
import { db, schema } from "./db";

/*
  Idempotent writes. The browser makes one random key per intent (one press of Save, Sync or
  Import) and sends it with the request; a retry of the same intent sends the same key.

  - The first request with a key claims it (insert, primary key per user and key) and runs.
  - A repeat while the first is still running waits briefly for its result, then answers "still
    working" rather than running the work a second time.
  - A repeat after it finished gets the first result back.
  - If the first request failed, its key is released, so trying again really tries again.

  Keys are scoped to the user and kept for a day (src/server/retention.ts).
*/

export class StillRunningError extends Error {
  constructor() {
    super("This is still being done from your earlier request. Give it a moment, then check before trying again.");
  }
}

const KEY = /^[A-Za-z0-9-]{8,64}$/;
/** Longer than any request may run on the platform, so a key this old with no result was abandoned. */
export const ABANDONED_MS = 6 * 60_000;

export function validKey(key: unknown): key is string {
  return typeof key === "string" && KEY.test(key);
}

export async function once<T>(userId: string, key: string | undefined, operation: string, fn: () => Promise<T>, opts: { waitMs?: number } = {}): Promise<T> {
  if (!key || !validKey(key)) return fn();
  const claimed = await db().insert(schema.idempotencyKeys).values({ userId, key, operation }).onConflictDoNothing().returning({ key: schema.idempotencyKeys.key });
  if (claimed.length) {
    try {
      const result = await fn();
      await db()
        .update(schema.idempotencyKeys)
        .set({ result: { value: result ?? null } })
        .where(and(eq(schema.idempotencyKeys.userId, userId), eq(schema.idempotencyKeys.key, key)));
      return result;
    } catch (err) {
      await db()
        .delete(schema.idempotencyKeys)
        .where(and(eq(schema.idempotencyKeys.userId, userId), eq(schema.idempotencyKeys.key, key)))
        .catch(() => {});
      throw err;
    }
  }
  // Someone already claimed this key: the same intent, sent again.
  const deadline = Date.now() + (opts.waitMs ?? 8000);
  for (;;) {
    const [row] = await db()
      .select({ result: schema.idempotencyKeys.result, operation: schema.idempotencyKeys.operation, createdAt: schema.idempotencyKeys.createdAt })
      .from(schema.idempotencyKeys)
      .where(and(eq(schema.idempotencyKeys.userId, userId), eq(schema.idempotencyKeys.key, key)))
      .limit(1);
    if (!row) return once(userId, key, operation, fn, opts); // the first attempt failed and released it
    if (row.operation !== operation) throw new Error("Idempotency key reused for a different operation.");
    if (row.result) return (row.result as { value: T }).value;
    // A first attempt that never finished (its function was stopped) is abandoned after a while,
    // so the key can't block the same intent forever.
    if (Date.now() - row.createdAt.getTime() > ABANDONED_MS) {
      await db()
        .delete(schema.idempotencyKeys)
        .where(and(eq(schema.idempotencyKeys.userId, userId), eq(schema.idempotencyKeys.key, key), eq(schema.idempotencyKeys.createdAt, row.createdAt)));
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
