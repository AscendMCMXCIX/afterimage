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

  it("retires the replaced pool: it ends it only after the statement limit, not at once", () => {
    // Regression (production, 8 December 2026): ending the old pool at once refused a query another
    // request had just handed it, and cut off whatever it was waiting on after 30 seconds.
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
    expect(RETIRE_AFTER_MS).toBeGreaterThan(20_000); // longer than the database's statement limit
  });

  it("reports the pool's age and idle time in whole seconds", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T13:00:00Z"));
    vi.advanceTimersByTime(IDLE_RECYCLE_MS + 1);
    db();
    vi.advanceTimersByTime(4_400);
    expect(poolState()).toEqual({ poolAgeS: 4, idleS: 4 });
  });
});
