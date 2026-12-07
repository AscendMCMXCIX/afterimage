import type { PlaylistItem, Track } from "@/lib/playlist-types";
import { genrePairSimilarity } from "./genres";
import { features } from "./features";
import { rng } from "./random";

/*
  Sequencing: playlists are meant to be heard in order. Without audio analysis, the order is built
  from transparent signals: estimated energy (from genres and version), genre closeness between
  neighbours, artist spacing and vocal/instrumental balance, shaped along an arc that opens
  moderately, builds to a peak around two-thirds of the way, and settles towards a natural close.
  Pinned items keep their positions. Deterministic for a seed.
*/

interface Node {
  item: PlaylistItem;
  energy: number;
  vocal: number;
  genres: string[];
  artist: string;
  year: number | null;
}

function nodeOf(item: PlaylistItem, fallbackEnergy: number): Node {
  const f = features(item.track, fallbackEnergy);
  return { item, energy: f.energy, vocal: f.vocal, genres: item.track.genres, artist: item.track.artists[0]?.id ?? item.track.id, year: f.year };
}

/** The target energy at relative position p (0..1), scaled to the playlist's own energy range. */
export function arcTarget(p: number, lo: number, hi: number): number {
  // Opens at ~40%, peaks ~100% at p≈0.65, closes at ~50%.
  const shape = p < 0.65 ? 0.4 + 0.6 * Math.sin((p / 0.65) * (Math.PI / 2)) : 1 - 0.5 * ((p - 0.65) / 0.35) ** 1.4;
  return lo + (hi - lo) * shape;
}

function genreDistance(a: Node, b: Node): number {
  if (a.genres.length === 0 || b.genres.length === 0) return 0.4;
  let best = 0;
  for (const x of a.genres) for (const y of b.genres) best = Math.max(best, genrePairSimilarity(x, y));
  return 1 - best;
}

export function transitionCost(a: Node, b: Node): number {
  let cost = genreDistance(a, b) * 0.9 + (Math.abs(a.energy - b.energy) / 4) * 1.1;
  if (Math.abs(a.vocal - b.vocal) > 0.6) cost += 0.1;
  if (a.year !== null && b.year !== null && Math.abs(a.year - b.year) > 25) cost += 0.1;
  return cost;
}

function sequenceCost(order: Node[], lo: number, hi: number): number {
  const n = order.length;
  if (n === 0) return 0;
  let cost = 0;
  for (let i = 0; i < n; i++) {
    const node = order[i]!;
    const p = n === 1 ? 0 : i / (n - 1);
    cost += Math.abs(node.energy - arcTarget(p, lo, hi)) * 0.35;
    if (i > 0) cost += transitionCost(order[i - 1]!, node);
    // Artist spacing: the same artist back to back is strongly avoided; within three places, mildly.
    for (let d = 1; d <= 3 && i - d >= 0; d++) if (order[i - d]!.artist === node.artist) cost += d === 1 ? 3 : d === 2 ? 1 : 0.4;
  }
  // A strong opener: the user's own references or high-fit tracks open better than an outlier.
  if (order[0]!.item.reason?.startsWith("You chose")) cost -= 0.2;
  return cost;
}

export interface SequenceOptions {
  seed: number;
  /** Local-search effort. */
  iterations?: number;
}

/** Orders items for listening. Pinned items stay at their index; everything else may move. */
export function sequence(items: PlaylistItem[], opts: SequenceOptions): PlaylistItem[] {
  const n = items.length;
  if (n <= 2) return items.slice();
  const known = items.map((i) => features(i.track).energy);
  const mean = known.reduce((s, e) => s + e, 0) / n;
  const nodes = items.map((i) => nodeOf(i, mean));
  const energies = nodes.map((x) => x.energy).sort((a, b) => a - b);
  const lo = energies[Math.floor(n * 0.1)]!;
  const hi = energies[Math.floor(n * 0.9)]!;
  const random = rng(opts.seed);

  const pinnedAt = new Map<number, Node>();
  nodes.forEach((node, i) => {
    if (node.item.pinned) pinnedAt.set(i, node);
  });
  const free = nodes.filter((node) => !node.item.pinned);

  // Greedy construction along the arc.
  const order: (Node | null)[] = new Array(n).fill(null);
  for (const [i, node] of pinnedAt) order[i] = node;
  const pool = free.slice();
  for (let i = 0; i < n; i++) {
    if (order[i]) continue;
    const p = i / (n - 1);
    const target = arcTarget(p, lo, hi);
    const prev = i > 0 ? order[i - 1] : null;
    let bestIdx = 0;
    let bestCost = Infinity;
    for (let k = 0; k < pool.length; k++) {
      const c = pool[k]!;
      let cost = Math.abs(c.energy - target) * 0.5;
      if (prev) {
        cost += transitionCost(prev, c);
        if (prev.artist === c.artist) cost += 3;
      }
      if (i > 1 && order[i - 2]?.artist === c.artist) cost += 1;
      if (cost < bestCost) {
        bestCost = cost;
        bestIdx = k;
      }
    }
    order[i] = pool.splice(bestIdx, 1)[0]!;
  }

  // Local search: swaps and relocations of free items, kept when the total cost falls.
  const seq = order as Node[];
  const freeIdx = seq.map((node, i) => (node.item.pinned ? -1 : i)).filter((i) => i >= 0);
  let cost = sequenceCost(seq, lo, hi);
  const iterations = opts.iterations ?? Math.min(6000, 60 * n);
  for (let it = 0; it < iterations && freeIdx.length > 1; it++) {
    const a = freeIdx[Math.floor(random() * freeIdx.length)]!;
    const b = freeIdx[Math.floor(random() * freeIdx.length)]!;
    if (a === b) continue;
    [seq[a], seq[b]] = [seq[b]!, seq[a]!];
    const next = sequenceCost(seq, lo, hi);
    if (next <= cost) cost = next;
    else [seq[a], seq[b]] = [seq[b]!, seq[a]!];
  }
  return seq.map((node) => node.item);
}

/** Cost-based measures for tests and the summary (lower transition cost = smoother). */
export function sequenceMetrics(items: PlaylistItem[]): { avgTransition: number; adjacentSameArtist: number; energyArc: number[] } {
  const nodes = items.map((i) => nodeOf(i, 3));
  let total = 0;
  let same = 0;
  for (let i = 1; i < nodes.length; i++) {
    total += transitionCost(nodes[i - 1]!, nodes[i]!);
    if (nodes[i - 1]!.artist === nodes[i]!.artist) same++;
  }
  const buckets = 8;
  const arc: number[] = [];
  for (let b = 0; b < buckets && nodes.length; b++) {
    const slice = nodes.slice(Math.floor((b * nodes.length) / buckets), Math.max(Math.floor(((b + 1) * nodes.length) / buckets), Math.floor((b * nodes.length) / buckets) + 1));
    arc.push(Math.round((slice.reduce((s, x) => s + x.energy, 0) / Math.max(1, slice.length)) * 10) / 10);
  }
  return { avgTransition: nodes.length > 1 ? total / (nodes.length - 1) : 0, adjacentSameArtist: same, energyArc: arc };
}

/** The best index to insert a track into an existing order (fewest added transition cost), skipping pinned slots' neighbours' constraints. */
export function bestInsertionIndex(items: PlaylistItem[], track: Track): number {
  if (items.length === 0) return 0;
  const nodes = items.map((i) => nodeOf(i, 3));
  const x = nodeOf({ track, locked: false, pinned: false }, 3);
  let best = items.length;
  let bestCost = Infinity;
  for (let i = 0; i <= nodes.length; i++) {
    const prev = nodes[i - 1];
    const next = nodes[i];
    let cost = 0;
    if (prev) cost += transitionCost(prev, x) + (prev.artist === x.artist ? 3 : 0);
    if (next) cost += transitionCost(x, next) + (next.artist === x.artist ? 3 : 0);
    if (prev && next) cost -= transitionCost(prev, next);
    if (cost < bestCost) {
      bestCost = cost;
      best = i;
    }
  }
  return best;
}
