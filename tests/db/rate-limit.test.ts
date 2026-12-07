import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { checkRateLimit, enforceRateLimit, purgeRateLimits, RateLimitError, type Limit } from "@/server/rate-limit";
import { truncateAll, unique } from "./helpers";

function limit(max = 3, windowSeconds = 60): Limit {
  return { bucket: unique("b"), max, windowSeconds };
}

describe("fixed-window rate limits", () => {
  beforeEach(truncateAll);

  it("counts requests in the window and refuses past the maximum", async () => {
    const l = limit(3, 60);
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await checkRateLimit(l, "user-1"));
    expect(results.map((r) => r.ok)).toEqual([true, true, true, false, false]);
    for (const r of results) {
      expect(r.retryAfter).toBeGreaterThanOrEqual(1);
      expect(r.retryAfter).toBeLessThanOrEqual(60);
    }
    const [row] = await db().select().from(schema.rateLimits).where(eq(schema.rateLimits.key, `${l.bucket}:user-1`));
    expect(row!.count).toBe(5);
  });

  it("keys are per bucket and per subject", async () => {
    const l = limit(1);
    expect((await checkRateLimit(l, "a")).ok).toBe(true);
    expect((await checkRateLimit(l, "a")).ok).toBe(false);
    expect((await checkRateLimit(l, "b")).ok).toBe(true);
    expect((await checkRateLimit(limit(1), "a")).ok).toBe(true);
  });

  it("starts a new window once the old one has passed", async () => {
    const l = limit(2, 60);
    await checkRateLimit(l, "s");
    await checkRateLimit(l, "s");
    expect((await checkRateLimit(l, "s")).ok).toBe(false);
    await db().update(schema.rateLimits).set({ windowStart: new Date(Date.now() - 61_000) }).where(eq(schema.rateLimits.key, `${l.bucket}:s`));
    const fresh = await checkRateLimit(l, "s");
    expect(fresh.ok).toBe(true);
    const [row] = await db().select().from(schema.rateLimits).where(eq(schema.rateLimits.key, `${l.bucket}:s`));
    expect(row!.count).toBe(1);
    expect(Date.now() - row!.windowStart.getTime()).toBeLessThan(10_000);
    expect(fresh.retryAfter).toBeGreaterThan(55);
  });

  it("is exact under concurrency", async () => {
    const l = limit(10, 60);
    const results = await Promise.all(Array.from({ length: 25 }, () => checkRateLimit(l, "burst")));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
  });

  it("enforceRateLimit throws RateLimitError and records a security event", async () => {
    const l = limit(1);
    await enforceRateLimit(l, "x");
    const err = await enforceRateLimit(l, "x").catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).retryAfterSeconds).toBeGreaterThanOrEqual(1);
    const events = await db().select().from(schema.securityEvents).where(eq(schema.securityEvents.kind, "rate_limited"));
    expect(events).toHaveLength(1);
    expect(events[0]!.details).toEqual({ bucket: l.bucket });
  });

  it("purgeRateLimits drops windows older than a day", async () => {
    await db().insert(schema.rateLimits).values([
      { key: "old:x", windowStart: new Date(Date.now() - 2 * 86_400_000), count: 4 },
      { key: "new:x", windowStart: new Date(), count: 1 },
    ]);
    await purgeRateLimits();
    expect((await db().select().from(schema.rateLimits)).map((r) => r.key)).toEqual(["new:x"]);
  });
});
