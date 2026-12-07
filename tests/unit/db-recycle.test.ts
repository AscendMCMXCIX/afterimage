import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/env", () => ({ env: () => ({ DATABASE_URL: "postgres://u:p@127.0.0.1:1/none" }) }));

const { db, IDLE_RECYCLE_MS } = await import("@/server/db");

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
});
