import { describe, expect, it } from "vitest";
import type { PlaylistItem } from "./playlist-types";
import { durationStatus, moveItem, neighbourSlot, replaceAt, safeFileName, toCsv, toPlainText, totalDuration, trimToTarget } from "./editor-ops";

function item(id: string, opts: Partial<PlaylistItem> = {}, durationMs = 200_000): PlaylistItem {
  return {
    track: { id, provider: "demo", title: `Song ${id}`, artists: [{ id: `a${id}`, name: `Artist ${id}` }], album: { id: `al${id}`, name: "Album", releaseYear: 2020, imageUrl: null }, durationMs, explicit: false, isrc: null, popularity: null, genres: [], genreSource: "none", externalUrl: null },
    locked: false,
    pinned: false,
    ...opts,
  };
}
const ids = (xs: PlaylistItem[]) => xs.map((x) => x.track.id).join("");

describe("moveItem", () => {
  it("moves a free item and shifts the others", () => {
    expect(ids(moveItem(["a", "b", "c", "d"].map((x) => item(x)), 0, 2))).toBe("bcad");
    expect(ids(moveItem(["a", "b", "c", "d"].map((x) => item(x)), 3, 0))).toBe("dabc");
  });
  it("keeps pinned items at their index", () => {
    const xs = [item("a"), item("b", { pinned: true }), item("c"), item("d")];
    const out = moveItem(xs, 3, 0);
    expect(ids(out)).toBe("dbac");
    expect(out[1]!.pinned).toBe(true);
  });
  it("refuses to drop onto a pinned slot", () => {
    const xs = [item("a"), item("b", { pinned: true }), item("c")];
    expect(moveItem(xs, 0, 1)).toBe(xs);
  });
  it("re-pins a pinned item at its new position", () => {
    const xs = [item("a", { pinned: true }), item("b"), item("c")];
    const out = moveItem(xs, 0, 2);
    expect(ids(out)).toBe("bca");
    expect(out[2]!.pinned).toBe(true);
  });
  it("ignores out-of-range moves", () => {
    const xs = [item("a"), item("b")];
    expect(moveItem(xs, 0, 5)).toBe(xs);
  });
});

describe("neighbourSlot", () => {
  it("skips pinned slots", () => {
    const xs = [item("a"), item("b", { pinned: true }), item("c")];
    expect(neighbourSlot(xs, 0, 1)).toBe(2);
    expect(neighbourSlot(xs, 2, -1)).toBe(0);
    expect(neighbourSlot(xs, 0, -1)).toBeNull();
  });
});

describe("replaceAt", () => {
  it("keeps the slot's pin but not the lock", () => {
    const xs = [item("a", { pinned: true, locked: true })];
    const out = replaceAt(xs, 0, item("z"));
    expect(out[0]!.track.id).toBe("z");
    expect(out[0]!.pinned).toBe(true);
    expect(out[0]!.locked).toBe(false);
  });
});

describe("trimToTarget", () => {
  it("removes unlocked tracks from the end until near the target", () => {
    const xs = ["a", "b", "c", "d", "e"].map((x) => item(x));
    const { items, removed } = trimToTarget(xs, 600_000);
    expect(removed).toBe(2);
    expect(totalDuration(items)).toBe(600_000);
  });
  it("never removes locked or pinned tracks", () => {
    const xs = [item("a"), item("b"), item("c", { locked: true }), item("d", { pinned: true })];
    const { items } = trimToTarget(xs, 200_000);
    expect(ids(items)).toBe("cd");
  });
});

describe("durationStatus", () => {
  it("allows a tolerance", () => {
    expect(durationStatus(60 * 60_000, 60 * 60_000)).toBe("on");
    expect(durationStatus(57.5 * 60_000, 60 * 60_000)).toBe("on");
    expect(durationStatus(50 * 60_000, 60 * 60_000)).toBe("short");
    expect(durationStatus(70 * 60_000, 60 * 60_000)).toBe("long");
  });
});

describe("exports", () => {
  it("writes quoted CSV and neutralises formulas", () => {
    const xs = [item("a")];
    xs[0]!.track.title = '=HYPERLINK("x")';
    const csv = toCsv(xs);
    expect(csv.split("\r\n")[0]).toContain('"Title"');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
  it("writes a numbered plain-text list", () => {
    expect(toPlainText("Mix", [item("a")])).toBe("Mix\n\n1. Artist a - Song a\n");
  });
  it("makes safe file names", () => {
    expect(safeFileName("Late night / drive: vol 2!")).toBe("late-night-drive-vol-2");
    expect(safeFileName("///")).toBe("playlist");
  });
});
