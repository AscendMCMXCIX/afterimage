import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "./db";

/*
  One writer per playlist on the music service at a time.

  A Sync (exportPlaylistAction), a scheduled or "refresh now" refresh (src/server/jobs/refresh.ts)
  and a refresh resuming an unfinished write each read the Spotify playlist, decide, then replace
  its tracks. Before this lease they were kept apart only by snapshot comparisons, so two of them
  could read the same snapshot and both write: the second write silently replaced the first.

  - Taking the lease is one atomic statement: a row is inserted, or taken over only if its holder's
    time is up. Nothing waits: a writer that finds the playlist busy says so (BusyError) and the
    refresh job retries later.
  - The lease lasts LEASE_MS, longer than any function may run (300 s on Vercel), so a holder that
    was cut off frees the playlist by itself. `confirm()` renews it right before each write and
    stops the write if the lease was lost (it outlived its time and someone else took it).
  - Released in `finally`, only by its own holder.
*/

export const LEASE_MS = 330_000;

export type WriteOperation = "sync" | "refresh";

const LABEL: Record<string, string> = { sync: "a Sync", refresh: "an automatic refresh" };

/** The playlist is being written to the music service by something else right now. */
export class BusyError extends Error {
  constructor(
    public readonly operation: string,
    public readonly retryAfterSeconds: number,
  ) {
    super(`This playlist is being updated on Spotify by ${LABEL[operation] ?? "another change"} right now. Try again ${retryAfterSeconds > 90 ? "in a few minutes" : "in a minute"}.`);
  }
}

/** The lease ran out and another writer took the playlist: this one must not write. */
export class LeaseLostError extends Error {
  constructor() {
    super("Another change to this playlist on Spotify started before this one finished, so this one stopped without writing.");
  }
}

export interface WriteLease {
  readonly holder: string;
  /** Renews the lease; throws LeaseLostError if this holder no longer has it. Call right before each write. */
  confirm(): Promise<void>;
}

/** Takes the lease, or returns who holds it. */
export async function acquireWriteLease(playlistId: string, operation: WriteOperation, holder = randomUUID()): Promise<{ ok: true; lease: WriteLease } | { ok: false; operation: string; retryAfterSeconds: number }> {
  const t = schema.playlistWriteLeases;
  const until = sql`now() + make_interval(secs => ${LEASE_MS / 1000})`;
  const taken = await db()
    .insert(t)
    .values({ playlistId, holder, operation, expiresAt: until })
    .onConflictDoUpdate({ target: t.playlistId, set: { holder, operation, expiresAt: until }, setWhere: sql`${t.expiresAt} < now()` })
    .returning({ holder: t.holder });
  if (taken[0]?.holder === holder) {
    return {
      ok: true,
      lease: {
        holder,
        async confirm() {
          const renewed = await db()
            .update(t)
            .set({ expiresAt: until })
            .where(and(eq(t.playlistId, playlistId), eq(t.holder, holder)))
            .returning({ holder: t.holder });
          if (renewed.length === 0) throw new LeaseLostError();
        },
      },
    };
  }
  const [other] = await db()
    .select({ operation: t.operation, left: sql<number>`greatest(1, ceil(extract(epoch from (${t.expiresAt} - now()))))::int` })
    .from(t)
    .where(eq(t.playlistId, playlistId))
    .limit(1);
  // Released between the two statements: say "busy" anyway with a short wait; the caller retries.
  return { ok: false, operation: other?.operation ?? "sync", retryAfterSeconds: Math.min(60, other?.left ?? 5) };
}

export async function releaseWriteLease(playlistId: string, holder: string): Promise<void> {
  const t = schema.playlistWriteLeases;
  await db()
    .delete(t)
    .where(and(eq(t.playlistId, playlistId), eq(t.holder, holder)));
}

/** Runs `fn` holding the playlist's write lease; throws BusyError if another writer has it. */
export async function withWriteLease<T>(playlistId: string, operation: WriteOperation, fn: (lease: WriteLease) => Promise<T>): Promise<T> {
  const got = await acquireWriteLease(playlistId, operation);
  if (!got.ok) throw new BusyError(got.operation, got.retryAfterSeconds);
  try {
    return await fn(got.lease);
  } finally {
    // A failed release leaves the lease to run out by itself (at most LEASE_MS).
    await releaseWriteLease(playlistId, got.lease.holder).catch(() => undefined);
  }
}
