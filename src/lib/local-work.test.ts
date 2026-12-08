import { afterEach, describe, expect, it, vi } from "vitest";
import { clearLocalWork, onLocalWorkCleared } from "./local-work";

/* Signing out clears this browser's work in progress (src/lib/local-work.ts). */

function fakeStorage(entries: Record<string, string>): Storage {
  const data = new Map(Object.entries(entries));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    clear: () => data.clear(),
    get length() {
      return data.size;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("clearLocalWork", () => {
  it("clears session work and the import queue kept in localStorage, keeps other sites' keys, and drops what modules hold in memory", () => {
    const session = fakeStorage({ "afterimage:draft:v1": "{}", "other:thing": "1" });
    const local = fakeStorage({ "afterimage:import-queue:tagA": "{}", "afterimage:import-queue:tagA:lease": "{}", "unrelated": "1" });
    vi.stubGlobal("sessionStorage", session);
    vi.stubGlobal("localStorage", local);
    const order: string[] = [];
    const forget = vi.fn(() => order.push(`memory with ${local.length} stored`));
    const stop = onLocalWorkCleared(forget);
    clearLocalWork({ broadcast: false });
    expect(forget).toHaveBeenCalledTimes(1);
    // Memory first, so nothing writes its state back after the storage is cleared.
    expect(order).toEqual(["memory with 3 stored"]);
    expect(session.getItem("afterimage:draft:v1")).toBeNull();
    expect(session.getItem("other:thing")).toBe("1");
    expect(local.getItem("afterimage:import-queue:tagA")).toBeNull();
    expect(local.getItem("afterimage:import-queue:tagA:lease")).toBeNull();
    expect(local.getItem("unrelated")).toBe("1");
    stop();
    clearLocalWork({ broadcast: false });
    expect(forget).toHaveBeenCalledTimes(1);
  });

  it("does nothing harmful where storage can't be used", () => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => clearLocalWork({ broadcast: false })).not.toThrow();
  });
});
