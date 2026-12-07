import { describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { backoffMs, claim, complete, enqueue, fail, retryJob } from "@/server/jobs/queue";
import { unique } from "./helpers";

async function job(id: string) {
  const [row] = await db().select().from(schema.jobs).where(eq(schema.jobs.id, id));
  return row!;
}

describe("job queue", () => {
  it("enqueue is idempotent by key: the same key yields one job", async () => {
    const key = unique("idem:");
    const a = await enqueue("noop", { n: 1 }, { idempotencyKey: key });
    const b = await enqueue("noop", { n: 2 }, { idempotencyKey: key });
    const [c, d] = await Promise.all([enqueue("noop", { n: 3 }, { idempotencyKey: key }), enqueue("noop", { n: 4 }, { idempotencyKey: key })]);
    expect(a.created).toBe(true);
    expect(b).toEqual({ id: a.id, created: false });
    expect(c.id).toBe(a.id);
    expect(d.id).toBe(a.id);
    const rows = await db().select().from(schema.jobs).where(eq(schema.jobs.idempotencyKey, key));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.payload).toEqual({ n: 1 });
  });

  it("jobs without a key are never collapsed", async () => {
    const a = await enqueue("noop", {});
    const b = await enqueue("noop", {});
    expect(a.id).not.toBe(b.id);
    expect(a.created && b.created).toBe(true);
  });

  it("concurrent claims from several workers never hand the same job to two of them", async () => {
    const type = unique("race");
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) ids.push((await enqueue(type, { i }, { runAt: new Date(Date.now() - 1000) })).id);
    const workers = Array.from({ length: 8 }, (_, w) => `worker-${w}`);
    const claimedBy = new Map<string, string>();
    let rounds = 0;
    while (claimedBy.size < ids.length && rounds < 20) {
      rounds++;
      const results = await Promise.all(workers.map(async (w) => ({ w, jobs: await claim(w, 3, 600) })));
      for (const { w, jobs } of results) {
        for (const j of jobs) {
          if (!ids.includes(j.id)) continue;
          expect(claimedBy.has(j.id), `job claimed twice (by ${claimedBy.get(j.id)} and ${w})`).toBe(false);
          claimedBy.set(j.id, w);
          expect(j.lockedBy).toBe(w);
          expect(j.status).toBe("running");
          expect(j.attempts).toBe(1);
        }
      }
    }
    expect(claimedBy.size).toBe(ids.length);
    const rows = await db().select().from(schema.jobs).where(inArray(schema.jobs.id, ids));
    for (const r of rows) {
      expect(r.attempts).toBe(1);
      expect(r.lockedBy).toBe(claimedBy.get(r.id));
    }
    // Leased jobs are not claimable again while the lease holds.
    expect((await claim("late-worker", 50, 600)).filter((j) => ids.includes(j.id))).toHaveLength(0);
  });

  it("does not claim jobs that are not yet due", async () => {
    const { id } = await enqueue(unique("future"), {}, { runAt: new Date(Date.now() + 3_600_000) });
    const claimed = await claim("w-future", 100);
    expect(claimed.map((j) => j.id)).not.toContain(id);
  });

  it("an expired lease makes a running job claimable again", async () => {
    const { id } = await enqueue(unique("lease"), {}, { runAt: new Date(Date.now() - 1000) });
    const first = await claim("w-crash", 100, 600);
    expect(first.map((j) => j.id)).toContain(id);
    await db().update(schema.jobs).set({ lockedUntil: new Date(Date.now() - 1000) }).where(eq(schema.jobs.id, id));
    const second = await claim("w-rescue", 100, 600);
    const again = second.find((j) => j.id === id);
    expect(again?.lockedBy).toBe("w-rescue");
    expect(again?.attempts).toBe(2);
    // The crashed worker can no longer complete it.
    await complete(first.find((j) => j.id === id)!, "w-crash");
    expect((await job(id)).status).toBe("running");
    await complete(again!, "w-rescue");
    expect((await job(id)).status).toBe("succeeded");
  });

  it("backs off exponentially, honours Retry-After, and dies after maxAttempts", async () => {
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(2)).toBe(4 * 60_000);
    expect(backoffMs(3)).toBe(16 * 60_000);
    expect(backoffMs(4)).toBe(60 * 60_000);
    expect(backoffMs(9)).toBe(60 * 60_000);
    expect(backoffMs(1, 600)).toBe(600_000);

    const { id } = await enqueue(unique("flaky"), {}, { runAt: new Date(Date.now() - 1000), maxAttempts: 3 });
    for (let attempt = 1; attempt <= 3; attempt++) {
      const claimed = (await claim("w-flaky", 100, 600)).find((j) => j.id === id);
      expect(claimed, `attempt ${attempt} claimable`).toBeDefined();
      expect(claimed!.attempts).toBe(attempt);
      const before = Date.now();
      const res = await fail(claimed!, "w-flaky", "boom".repeat(200), { retryable: true });
      const row = await job(id);
      expect(row.lastError!.length).toBeLessThanOrEqual(500);
      expect(row.lockedBy).toBeNull();
      if (attempt < 3) {
        expect(res).toBe("retry");
        expect(row.status).toBe("queued");
        expect(row.runAt.getTime()).toBeGreaterThanOrEqual(before + backoffMs(attempt) - 1000);
        // Make it due again for the next round.
        await db().update(schema.jobs).set({ runAt: new Date(Date.now() - 1000) }).where(eq(schema.jobs.id, id));
      } else {
        expect(res).toBe("dead");
        expect(row.status).toBe("dead");
        expect(row.finishedAt).not.toBeNull();
      }
    }
    expect((await claim("w-flaky", 100)).map((j) => j.id)).not.toContain(id);
  });

  it("a non-retryable failure is final", async () => {
    const { id } = await enqueue(unique("fatal"), {}, { runAt: new Date(Date.now() - 1000) });
    const claimed = (await claim("w-fatal", 100)).find((j) => j.id === id)!;
    expect(await fail(claimed, "w-fatal", "bad input", { retryable: false })).toBe("failed");
    expect((await job(id)).status).toBe("failed");
  });

  it("only the worker holding the lease can fail a job", async () => {
    const { id } = await enqueue(unique("lease-fail"), {}, { runAt: new Date(Date.now() - 1000) });
    const claimed = (await claim("w-owner", 100)).find((j) => j.id === id)!;
    await fail(claimed, "w-intruder", "nope", { retryable: false });
    expect((await job(id)).status).toBe("running");
  });

  it("retryJob re-queues only failed or dead jobs and resets attempts", async () => {
    const { id } = await enqueue(unique("retry"), {}, { runAt: new Date(Date.now() - 1000), maxAttempts: 1 });
    expect(await retryJob(id)).toBe(false); // queued: nothing to retry
    const claimed = (await claim("w-retry", 100)).find((j) => j.id === id)!;
    expect(await retryJob(id)).toBe(false); // running
    expect(await fail(claimed, "w-retry", "x", { retryable: true })).toBe("dead");
    expect(await retryJob(id)).toBe(true);
    const row = await job(id);
    expect(row.status).toBe("queued");
    expect(row.attempts).toBe(0);
    expect(row.lastError).toBeNull();
    expect(row.finishedAt).toBeNull();
    expect(row.runAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(await retryJob(id)).toBe(false); // already queued again
    expect(await retryJob("00000000-0000-4000-8000-000000000000")).toBe(false);
  });
});
