import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/env", () => ({ env: () => ({ DATABASE_URL: "postgres://u:p@127.0.0.1:1/none" }) }));

const { db, rawSql, poolState, IDLE_RECYCLE_MS, RETIRE_AFTER_MS } = await import("@/server/db");

afterEach(() => vi.useRealTimers());

describe("database pool after an idle spell", () => {
  it("reuses the pool while in use, and starts a fresh one after the instance has been idle", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T08:00:00Z"));
    const first = db();
    vi.advanceTimersByTime(IDLE_RECYCLE_MS - 1000);
    expect(db()).toBe(first);
    vi.advanceTimersByTime(IDLE_RECYCLE_MS - 1000);
    expect(db()).toBe(first); // each use resets the idle clock
    vi.advanceTimersByTime(IDLE_RECYCLE_MS + 1);
    const fresh = db();
    expect(fresh).not.toBe(first);
    expect(db()).toBe(fresh);
  });

  it("ends the replaced pool shortly after, not at once", () => {
    // Regression (production, 8 December 2026): ending the old pool at once refused a query that
    // another request had just started, which drizzle hands to the driver a few ticks later.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
    vi.advanceTimersByTime(IDLE_RECYCLE_MS + 1);
    const old = rawSql();
    const end = vi.spyOn(old, "end").mockResolvedValue(undefined);
    vi.advanceTimersByTime(IDLE_RECYCLE_MS + 1);
    expect(rawSql()).not.toBe(old);
    expect(end).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RETIRE_AFTER_MS - 1);
    expect(end).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(end).toHaveBeenCalledWith({ timeout: 30 });
    // Short, so replaced pools don't pile up while an instance's timers stand still.
    expect(RETIRE_AFTER_MS).toBeLessThanOrEqual(5_000);
  });

  it("reports the pool's age in whole seconds and why it was started", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T13:00:00Z"));
    vi.advanceTimersByTime(IDLE_RECYCLE_MS + 1);
    db();
    vi.advanceTimersByTime(4_400);
    expect(poolState()).toEqual({ poolAgeS: 4, poolStartedFor: "idle" });
  });
});
