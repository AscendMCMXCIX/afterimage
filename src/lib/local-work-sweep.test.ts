import { describe, expect, it } from "vitest";
import { sweepLocalWork } from "./local-work-sweep";
import { encodeImportQueue, importQueueKey, QUEUE_TTL_MS } from "./import-queue-storage";
import { PENDING_GENERATION_KEY } from "./local-work";
import type { ImportQueueSnapshot } from "./import-queue";

/*
  Regression (review, December 2026): the import queue's playlist names stayed in localStorage
  for good when nobody opened Import again (an entry older than 12 hours was ignored, never
  removed), and a pending generation was read by whoever signed in next.
*/

function fakeStorage(entries: Record<string, string>): Storage & { map: Map<string, string> } {
  const map = new Map(Object.entries(entries));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}

const now = 1_800_000_000_000;
const snap: ImportQueueSnapshot = {
  items: { abc: { providerPlaylistId: "abc", name: "Someone's playlist", key: "key-0001-abcd", status: "queued", slow: false, retries: 0, result: null, error: null, updatedAt: now } },
  queue: ["abc"],
  batch: ["abc"],
  active: null,
  paused: null,
  libraryDirty: false,
};
const pending = (owner?: string) => JSON.stringify({ key: "gen-key-0001", request: { name: "x" }, startedAt: now, ...(owner ? { owner } : {}) });

describe("sweepLocalWork", () => {
  it("signed out: every import queue and the pending generation go; session drafts and other keys stay", () => {
    const s = fakeStorage({ [importQueueKey("ownerA")]: encodeImportQueue(snap, now), [`${importQueueKey("ownerA")}:lease`]: "{}", [PENDING_GENERATION_KEY]: pending("ownerA"), unrelated: "1" });
    sweepLocalWork(null, now, s);
    expect([...s.map.keys()]).toEqual(["unrelated"]);
  });

  it("signed in: another person's queue, lease and generation go; this person's fresh queue and generation stay", () => {
    const s = fakeStorage({
      [importQueueKey("ownerA")]: encodeImportQueue(snap, now),
      [`${importQueueKey("ownerA")}:lease`]: "{}",
      [importQueueKey("ownerB")]: encodeImportQueue(snap, now),
      [PENDING_GENERATION_KEY]: pending("ownerB"),
    });
    sweepLocalWork("ownerB", now, s);
    expect([...s.map.keys()].sort()).toEqual([importQueueKey("ownerB"), PENDING_GENERATION_KEY].sort());
  });

  it("this person's queue goes once it is too old to restore", () => {
    const s = fakeStorage({ [importQueueKey("ownerA")]: encodeImportQueue(snap, now - QUEUE_TTL_MS - 1) });
    sweepLocalWork("ownerA", now, s);
    expect(s.map.size).toBe(0);
  });

  it("a pending generation from another person, or without a tag, goes", () => {
    for (const p of [pending("ownerA"), pending()]) {
      const s = fakeStorage({ [PENDING_GENERATION_KEY]: p });
      sweepLocalWork("ownerB", now, s);
      expect(s.map.size).toBe(0);
    }
  });

  it("never throws when storage is blocked", () => {
    const blocked = { get length(): number { throw new Error("SecurityError"); } } as unknown as Storage;
    expect(() => sweepLocalWork("ownerA", now, blocked)).not.toThrow();
  });
});
