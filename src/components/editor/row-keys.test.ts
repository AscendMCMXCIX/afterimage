import { describe, expect, it } from "vitest";
import type { PlaylistItem } from "@/lib/playlist-types";
import { rowKeys } from "./row-keys";

const item = (id: string) => ({ track: { id }, locked: false, pinned: false }) as unknown as PlaylistItem;

/* Regression: a playlist holding a track twice (one in production) gave two rows the same key. */
describe("rowKeys", () => {
  it("is the track id, numbered from the second appearance of a repeated track", () => {
    expect(rowKeys([item("a"), item("b"), item("a"), item("a")])).toEqual(["a", "b", "a~2", "a~3"]);
  });
  it("keys are unique", () => {
    const keys = rowKeys(["x", "y", "x", "y", "x"].map(item));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
