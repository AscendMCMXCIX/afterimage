import { describe, expect, it } from "vitest";
import type { ImportItem, ImportQueueSnapshot } from "./import-queue";
import { decodeImportQueue, encodeImportQueue, FINISHED_TTL_MS, importQueueKey, importQueueOwnerOf, isSitePath, QUEUE_TTL_MS } from "./import-queue-storage";

/* The Import page's queue as stored between page loads (src/lib/import-queue-storage.ts). */

const T0 = Date.UTC(2026, 11, 8, 9, 0, 0);

function item(id: string, status: ImportItem["status"], updatedAt = T0, extra: Partial<ImportItem> = {}): ImportItem {
  return { providerPlaylistId: id, name: `Playlist ${id}`, key: `key-${id}-0000001`, status, slow: false, retries: 0, result: null, error: null, updatedAt, ...extra };
}

function snap(items: ImportItem[], rest: Partial<ImportQueueSnapshot> = {}): ImportQueueSnapshot {
  return { items: Object.fromEntries(items.map((i) => [i.providerPlaylistId, i])), queue: [], batch: items.map((i) => i.providerPlaylistId), active: null, paused: null, libraryDirty: false, ...rest };
}

describe("stored import queue", () => {
  it("reads back what it wrote: rows, keys, order, the import under way and a pause", () => {
    const s = snap([item("a", "done", T0, { result: { id: "p-a", existing: false } }), item("b", "importing", T0, { slow: true, retries: 1 }), item("c", "queued"), item("d", "queued")], { active: "b", queue: ["d", "c"], paused: { at: T0, until: T0 + 30_000 }, libraryDirty: true });
    const back = decodeImportQueue(encodeImportQueue(s, T0), T0 + 1000);
    expect(back).toMatchObject({ active: "b", queue: ["d", "c"], batch: ["a", "b", "c", "d"], paused: { at: T0, until: T0 + 30_000 }, libraryDirty: true });
    expect(back!.items.b).toMatchObject({ key: "key-b-0000001", status: "importing", slow: false, retries: 0 });
    expect(back!.items.a!.result).toEqual({ id: "p-a", existing: false });
  });

  it("forgets the whole queue after QUEUE_TTL_MS without a change, and a finished row FINISHED_TTL_MS after it ended", () => {
    const s = snap([item("a", "done", T0, { result: { id: "p-a", existing: true } }), item("b", "failed", T0 + FINISHED_TTL_MS), item("c", "queued", T0)], { queue: ["c"] });
    const raw = encodeImportQueue(s, T0 + FINISHED_TTL_MS);
    const later = decodeImportQueue(raw, T0 + FINISHED_TTL_MS + 1);
    expect(Object.keys(later!.items).sort()).toEqual(["b", "c"]);
    expect(later!.batch).toEqual(["b", "c"]);
    // Still waiting: kept, however long ago it was pressed (until the whole queue expires).
    expect(decodeImportQueue(raw, T0 + FINISHED_TTL_MS + QUEUE_TTL_MS)?.queue).toEqual(["c"]);
    expect(decodeImportQueue(raw, T0 + FINISHED_TTL_MS + QUEUE_TTL_MS + 1)).toBeNull();
    // Only finished rows, all old: nothing to restore.
    expect(decodeImportQueue(encodeImportQueue(snap([item("a", "done", T0, { result: { id: "p-a", existing: false } })]), T0), T0 + FINISHED_TTL_MS + 1)).toBeNull();
  });

  it("ignores anything it didn't write: another version, bad JSON, a malformed row, a link off the site", () => {
    const good = snap([item("a", "queued")], { queue: ["a"] });
    const raw = JSON.parse(encodeImportQueue(good, T0)) as Record<string, unknown>;
    expect(decodeImportQueue(JSON.stringify(raw), T0)).not.toBeNull();
    expect(decodeImportQueue(JSON.stringify({ ...raw, v: 2 }), T0)).toBeNull();
    expect(decodeImportQueue("{not json", T0)).toBeNull();
    expect(decodeImportQueue(null, T0)).toBeNull();
    expect(decodeImportQueue(JSON.stringify({ ...raw, items: { a: { ...item("a", "queued"), key: "x" } } }), T0)).toBeNull();
    expect(decodeImportQueue(JSON.stringify({ ...raw, items: { a: { ...item("a", "queued"), providerPlaylistId: "b" } } }), T0)).toBeNull();
    const error = { kind: "session", code: "unauthenticated", title: "You're signed out", message: "Sign in.", retryable: false };
    const withFix = (href: string) => JSON.stringify({ ...raw, items: { a: { ...item("a", "failed"), error: { ...error, fix: { label: "Sign in again", href } } } } });
    expect(decodeImportQueue(withFix("/signin?next=%2Fimport"), T0)?.items.a?.error?.fix?.href).toBe("/signin?next=%2Fimport");
    expect(decodeImportQueue(withFix("javascript:alert(1)"), T0)).toBeNull();
    expect(decodeImportQueue(withFix("//elsewhere.example/x"), T0)).toBeNull();
  });

  it("a queued row missing from the order is put back in it; ids that aren't rows are dropped", () => {
    const raw = encodeImportQueue(snap([item("a", "queued"), item("b", "queued")], { queue: ["b", "zzz", "b"], batch: ["a", "b", "zzz"], active: "gone" }), T0);
    expect(decodeImportQueue(raw, T0)).toMatchObject({ queue: ["b", "a"], batch: ["a", "b"], active: null });
  });

  it("keys each person's queue under their own tag", () => {
    expect(importQueueKey("tagA")).toBe("afterimage:import-queue:tagA");
    expect(importQueueOwnerOf("afterimage:import-queue:tagA")).toBe("tagA");
    expect(importQueueOwnerOf("afterimage:import-queue:tagA:lease")).toBe("tagA");
    expect(importQueueOwnerOf("afterimage:draft:v1")).toBeNull();
  });
});

describe("isSitePath (links kept in stored errors)", () => {
  it("accepts paths on this site", () => {
    for (const href of ["/", "/import", "/signin?next=%2Fimport", "/playlists/abc#x"]) expect(isSitePath(href)).toBe(true);
  });
  it("refuses anything a browser could read as another site, or not a path at all", () => {
    for (const href of ["//evil.example", "/\\evil.example", "/\tevil", "/a\\b", "/ evil", "/\u0000x", "https://evil.example", "javascript:alert(1)", "evil", ""]) expect(isSitePath(href)).toBe(false);
  });
});
