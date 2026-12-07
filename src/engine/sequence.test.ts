import { describe, expect, it } from "vitest";
import type { PlaylistItem } from "@/lib/playlist-types";
import { demoDb } from "@/providers/demo/catalog";
import { rng, shuffle } from "./random";
import { sequence, sequenceCost, sequenceNodes, swapDelta } from "./sequence";

/*
  The local search judges each swap from the few positions it affects (swapDelta) instead of
  recomputing the whole order's cost. These tests hold it to the whole-order computation: the delta
  matches a full recompute, and the search picks exactly the order the full recompute would.
*/

const catalogue = [...demoDb().tracks.values()];

/** n items drawn from the demo catalogue; repeats (the same track under new ids) when `distinct` is small. */
function playlist(n: number, seed: number, opts: { distinct?: number; pinEvery?: number; chosenEvery?: number } = {}): PlaylistItem[] {
  const random = rng(seed);
  const pool = shuffle(catalogue, random).slice(0, opts.distinct ?? n);
  return Array.from({ length: n }, (_, k) => {
    const t = pool[k % pool.length]!;
    return {
      track: { ...t, id: `${t.id}_${k}` },
      locked: false,
      pinned: opts.pinEvery ? k % opts.pinEvery === 3 : false,
      reason: opts.chosenEvery && k % opts.chosenEvery === 0 ? "You chose this artist" : "Fits the playlist",
    };
  });
}

describe("incremental sequencing cost", () => {
  it("a swap's delta equals the change in the whole order's cost", () => {
    for (const [n, seed, distinct] of [
      [5, 1, 5],
      [12, 2, 12],
      [60, 3, 60],
      [200, 4, 200],
      [150, 5, 6],
    ] as const) {
      const { nodes, arc } = sequenceNodes(playlist(n, seed, { distinct, chosenEvery: 4 }));
      const random = rng(seed * 31);
      const order = shuffle(nodes, random);
      for (let k = 0; k < 400; k++) {
        const a = Math.floor(random() * n);
        // Neighbours and near neighbours too, where the affected positions overlap.
        const b = k % 3 === 0 ? Math.min(n - 1, a + 1 + Math.floor(random() * 4)) : Math.floor(random() * n);
        if (a === b) continue;
        const before = sequenceCost(order, arc);
        const { delta, same } = swapDelta(order, a, b, arc);
        [order[a], order[b]] = [order[b]!, order[a]!];
        const after = sequenceCost(order, arc);
        expect(delta).toBeCloseTo(after - before, 9);
        if (same) expect(after).toBe(before);
        // Keep about half of the swaps, so the orders drift.
        if (random() < 0.5) [order[a], order[b]] = [order[b]!, order[a]!];
      }
    }
  });

  it("orders exactly as recomputing the whole cost for each swap would", () => {
    const cases: PlaylistItem[][] = [
      playlist(40, 11),
      playlist(120, 12, { pinEvery: 9 }),
      playlist(90, 13, { chosenEvery: 5 }),
      // The shape of a long playlist built from a few tracks: many swaps leave the cost unchanged.
      playlist(400, 14, { distinct: 7 }),
      playlist(300, 15, { distinct: 40, pinEvery: 25 }),
    ];
    for (const items of cases)
      for (const seed of [1, 7, 2024]) {
        const fast = sequence(items, { seed }).map((i) => i.track.id);
        const reference = sequence(items, { seed, fullRecompute: true }).map((i) => i.track.id);
        expect(fast).toEqual(reference);
      }
  });

  it("optimises 1,000 tracks quickly", () => {
    const items = playlist(1000, 21, { pinEvery: 50 });
    const t0 = performance.now();
    const out = sequence(items, { seed: 5 });
    const ms = performance.now() - t0;
    expect(out).toHaveLength(1000);
    expect(new Set(out.map((i) => i.track.id)).size).toBe(1000);
    // About 50 ms on a laptop; recomputing the whole order for each of the 6,000 swaps took seconds.
    expect(ms).toBeLessThan(1500);
  });
});
