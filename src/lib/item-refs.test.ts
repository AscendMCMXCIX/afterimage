import { describe, expect, it } from "vitest";
import type { PlaylistItem, Track } from "./playlist-types";
import { isItemRef, resolveItemRefs, StaleItemRefError, toItemRefs, withBaseRefs, type ItemOrRef } from "./item-refs";
import { itemsOrRefsSchema, MAX_ITEMS } from "./validation";
import { moveItem, removeAt, toggleFlag, insertAt } from "./editor-ops";

/* A Spotify-sized track: ids, links and artwork as Spotify gives them. */
function track(n: number, over: Partial<Track> = {}): Track {
  const id = `4uLU6hMCjMI75M1A2t${String(n).padStart(4, "0")}`;
  return {
    id,
    provider: "spotify",
    title: `A fairly ordinary track title ${n}`,
    artists: [
      { id: `0OdUWJ0sBjDrqHygGU${String(n % 97).padStart(4, "0")}`, name: "Some Artist" },
      { id: `1dfeR4HaWDbWqFHLkx${String(n % 89).padStart(4, "0")}`, name: "Featured Artist" },
    ],
    album: { id: `6akEvsycLGftJxYudP${String(n % 50).padStart(4, "0")}`, name: "An album with a name", releaseYear: 2019, imageUrl: "https://i.scdn.co/image/ab67616d0000b273e8b066f70c206551210d902b", type: "album" },
    durationMs: 200_000 + n,
    explicit: n % 7 === 0,
    isrc: `USUM7${String(n).padStart(7, "0")}`,
    popularity: 50,
    genres: [],
    genreSource: "none",
    externalUrl: `https://open.spotify.com/track/${id}`,
    ...over,
  };
}
const item = (t: Track, extra: Partial<PlaylistItem> = {}): PlaylistItem => ({ track: t, locked: false, pinned: false, reason: "An artist close to Melodic house.", ...extra });

describe("compact track lists (toItemRefs / resolveItemRefs)", () => {
  // A stored version holding one track twice (two copies, as an import keeps them).
  const base = [item(track(1)), item(track(2)), item(track(3)), item(track(1)), item(track(4), { reason: undefined })];

  it("references every stored track and rebuilds exactly the list that was edited", () => {
    let edited = removeAt(base, 1);
    edited = moveItem(edited, 3, 0);
    edited = toggleFlag(edited, 1, "locked");
    edited = toggleFlag(edited, 2, "pinned");
    const added = item(track(99), { reason: "You added it" });
    edited = insertAt(edited, 2, added);
    const sent = toItemRefs(edited, base);
    expect(sent.filter(isItemRef)).toHaveLength(edited.length - 1);
    expect(sent.find((x) => !isItemRef(x))).toBe(added);
    expect(resolveItemRefs(sent, base)).toEqual(edited);
  });

  it("keeps both copies of a repeated track, in order", () => {
    const edited = [base[3]!, base[0]!, base[2]!];
    const out = resolveItemRefs(toItemRefs(edited, base), base);
    expect(out.map((i) => i.track.id)).toEqual([track(1).id, track(1).id, track(3).id]);
    expect(out).toEqual(edited);
  });

  it("matches by value when the objects are copies (unsaved edits restored from storage)", () => {
    const restored = JSON.parse(JSON.stringify(base)) as PlaylistItem[];
    const sent = toItemRefs(restored, base);
    expect(sent.every(isItemRef)).toBe(true);
    expect(resolveItemRefs(sent, base)).toEqual(restored);
  });

  it("sends a track whole when its metadata or reason differs from the stored copy", () => {
    const changedTitle = item({ ...track(2), title: "Renamed" });
    const changedReason = { ...base[2]!, reason: "Another reason" };
    const sent = toItemRefs([changedTitle, changedReason], base);
    expect(sent.some(isItemRef)).toBe(false);
  });

  it("an item without a reason stays without one", () => {
    const out = resolveItemRefs(toItemRefs([base[4]!], base), base);
    expect(out[0]).toEqual({ track: base[4]!.track, locked: false, pinned: false });
    expect("reason" in out[0]!).toBe(false);
  });

  it("refuses a reference outside the stored version or naming another track", () => {
    const bad: ItemOrRef[][] = [
      [{ ref: 5, id: track(1).id, locked: false, pinned: false }],
      [{ ref: -1, id: track(1).id, locked: false, pinned: false }],
      [{ ref: 1.5, id: track(1).id, locked: false, pinned: false }],
      [{ ref: 1, id: track(1).id, locked: false, pinned: false }],
      [{ ref: 0, id: "someone-elses-track", locked: false, pinned: false }],
    ];
    for (const sent of bad) expect(() => resolveItemRefs(sent, base)).toThrow(StaleItemRefError);
    expect(() => resolveItemRefs([{ ref: 0, id: track(1).id, locked: false, pinned: false }], [])).toThrow(StaleItemRefError);
  });

  it("the schema reads a reference strictly: a whole item is never taken for one", () => {
    const parsed = itemsOrRefsSchema.parse([{ ref: 0, id: track(1).id, locked: true, pinned: false }, base[0]]);
    expect(parsed[0]).toEqual({ ref: 0, id: track(1).id, locked: true, pinned: false });
    expect(parsed[1]).toMatchObject({ track: { id: track(1).id } });
    // With a track it is a whole item (its own track), never a reference to the stored one.
    const both = itemsOrRefsSchema.parse([{ ref: 0, id: track(1).id, locked: true, pinned: false, track: track(5) }]);
    expect(isItemRef(both[0] as ItemOrRef)).toBe(false);
    expect(both[0]).toMatchObject({ track: { id: track(5).id } });
    expect(itemsOrRefsSchema.safeParse([{ ref: MAX_ITEMS, id: "x", locked: false, pinned: false }]).success).toBe(false);
  });

  it("a 1,000-track save is a small fraction of the whole list", () => {
    const stored = Array.from({ length: MAX_ITEMS }, (_, n) => item(track(n)));
    // A typical edit: one removed, a few moved, two added.
    let edited = removeAt(stored, 10);
    edited = moveItem(edited, 900, 3);
    edited = insertAt(edited, 50, item(track(5000)));
    edited = insertAt(edited, 60, item(track(5001)));
    const whole = JSON.stringify(edited).length;
    const compact = JSON.stringify(toItemRefs(edited, stored)).length;
    expect(whole).toBeGreaterThan(600_000);
    expect(compact).toBeLessThan(80_000);
    expect(resolveItemRefs(toItemRefs(edited, stored), stored)).toEqual(edited);
  });

  it("withBaseRefs sends the positions a proposal marked", () => {
    const proposed = [base[2]!, item(track(50)), base[0]!];
    const sent = withBaseRefs(proposed, [2, null, 0]);
    expect(sent[1]).toBe(proposed[1]);
    expect(resolveItemRefs(sent, base)).toEqual(proposed);
    expect(withBaseRefs(proposed, undefined)).toEqual(proposed);
  });
});
