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
  /** Set on nodes made together by this module: their genre list's number in a memo they share. */
  memo?: GenreMemo;
  genreList?: number;
}

interface GenreMemo {
  lists: Map<string, number>;
  distances: Map<number, number>;
}

function nodeOf(item: PlaylistItem, fallbackEnergy: number, memo?: GenreMemo): Node {
  const f = features(item.track, fallbackEnergy);
  const node: Node = { item, energy: f.energy, vocal: f.vocal, genres: item.track.genres, artist: item.track.artists[0]?.id ?? item.track.id, year: f.year };
  if (memo) {
    const key = item.track.genres.join("\n");
    let id = memo.lists.get(key);
    if (id === undefined) {
      id = memo.lists.size;
      memo.lists.set(key, id);
    }
    node.memo = memo;
    node.genreList = id;
  }
  return node;
}

/** Nodes made together share one memo, the genre distance between two genre lists being worked out once (most tracks in a playlist share a few lists). */
function genreMemo(): GenreMemo {
  return { lists: new Map(), distances: new Map() };
}

/** The target energy at relative position p (0..1), scaled to the playlist's own energy range. */
export function arcTarget(p: number, lo: number, hi: number): number {
  // Opens at ~40%, peaks ~100% at p≈0.65, closes at ~50%.
  const shape = p < 0.65 ? 0.4 + 0.6 * Math.sin((p / 0.65) * (Math.PI / 2)) : 1 - 0.5 * ((p - 0.65) / 0.35) ** 1.4;
  return lo + (hi - lo) * shape;
}

function genreDistance(a: Node, b: Node): number {
  if (a.genres.length === 0 || b.genres.length === 0) return 0.4;
  // The distance depends only on the two lists' contents, so the memo never changes a result.
  const memo = a.memo !== undefined && a.memo === b.memo ? a.memo : null;
  const key = memo ? a.genreList! * 4_194_304 + b.genreList! : 0;
  if (memo) {
    const known = memo.distances.get(key);
    if (known !== undefined) return known;
  }
  let best = 0;
  for (const x of a.genres) for (const y of b.genres) best = Math.max(best, genrePairSimilarity(x, y));
  memo?.distances.set(key, 1 - best);
  return 1 - best;
}

export function transitionCost(a: Node, b: Node): number {
  let cost = genreDistance(a, b) * 0.9 + (Math.abs(a.energy - b.energy) / 4) * 1.1;
  if (Math.abs(a.vocal - b.vocal) > 0.6) cost += 0.1;
  if (a.year !== null && b.year !== null && Math.abs(a.year - b.year) > 25) cost += 0.1;
  return cost;
}

/** Pushes onto `out` what position i adds to the order's cost, in the order sequenceCost adds it. */
function positionAddends(order: Node[], i: number, arc: number[], out: number[]): void {
  const node = order[i]!;
  out.push(Math.abs(node.energy - arc[i]!) * 0.35);
  if (i > 0) out.push(transitionCost(order[i - 1]!, node));
  // Artist spacing: the same artist back to back is strongly avoided; within three places, mildly.
  for (let d = 1; d <= 3 && i - d >= 0; d++) if (order[i - d]!.artist === node.artist) out.push(d === 1 ? 3 : d === 2 ? 1 : 0.4);
}

// A strong opener: the user's own references or high-fit tracks open better than an outlier.
const opens = (node: Node) => node.item.reason?.startsWith("You chose") ?? false;

/** The arc's target energy at each position of an order of n. */
function arcTargets(n: number, lo: number, hi: number): number[] {
  return Array.from({ length: n }, (_, i) => arcTarget(n === 1 ? 0 : i / (n - 1), lo, hi));
}

/** The whole order's cost (lower is better). */
export function sequenceCost(order: Node[], arc: number[]): number {
  const n = order.length;
  if (n === 0) return 0;
  let cost = 0;
  const addends: number[] = [];
  for (let i = 0; i < n; i++) {
    addends.length = 0;
    positionAddends(order, i, arc, addends);
    for (const x of addends) cost += x;
  }
  if (opens(order[0]!)) cost -= 0.2;
  return cost;
}

/*
  Swapping positions a and b changes only what positions a..a+3 and b..b+3 add (their own energy,
  the transition into them, and artist spacing up to three places back), and the opener when one of
  them is 0. So a swap is judged from those few positions instead of the whole order.
*/
const scratchOld: number[] = [];
const scratchNew: number[] = [];

function affectedAddends(order: Node[], a: number, b: number, arc: number[], out: number[]): void {
  const n = order.length;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (let i = lo; i <= Math.min(lo + 3, n - 1); i++) positionAddends(order, i, arc, out);
  for (let i = Math.max(hi, lo + 4); i <= Math.min(hi + 3, n - 1); i++) positionAddends(order, i, arc, out);
}

/**
  The change in sequenceCost from swapping positions a and b, computed from the positions it
  affects. `same` is true when every affected addend is unchanged, in which case the whole cost
  is bit-for-bit the same.
*/
export function swapDelta(order: Node[], a: number, b: number, arc: number[]): { delta: number; same: boolean } {
  scratchOld.length = 0;
  scratchNew.length = 0;
  const touchesOpener = a === 0 || b === 0;
  const openedBefore = touchesOpener && opens(order[0]!);
  affectedAddends(order, a, b, arc, scratchOld);
  [order[a], order[b]] = [order[b]!, order[a]!];
  affectedAddends(order, a, b, arc, scratchNew);
  const openedAfter = touchesOpener && opens(order[0]!);
  [order[a], order[b]] = [order[b]!, order[a]!];
  let same = openedBefore === openedAfter && scratchOld.length === scratchNew.length;
  let delta = 0;
  for (let k = 0; k < scratchNew.length; k++) {
    delta += scratchNew[k]!;
    if (same && scratchNew[k] !== scratchOld[k]) same = false;
  }
  for (const x of scratchOld) delta -= x;
  if (openedBefore !== openedAfter) delta += openedAfter ? -0.2 : 0.2;
  return { delta, same };
}

/** Below this, a swap's change is too small to judge from the delta; the whole cost is compared instead. */
const NEAR_TIE = 1e-6;

export interface SequenceOptions {
  seed: number;
  /** Local-search effort. */
  iterations?: number;
  /** Tests only: judge every swap by recomputing the whole order's cost (the reference the incremental search must match). */
  fullRecompute?: boolean;
}

export type SequenceNode = Node;

/** The items as the sequencer sees them, and the playlist's own energy range (10th to 90th percentile). */
export function sequenceNodes(items: PlaylistItem[]): { nodes: Node[]; lo: number; hi: number; arc: number[] } {
  const n = items.length;
  const known = items.map((i) => features(i.track).energy);
  const mean = known.reduce((s, e) => s + e, 0) / n;
  const memo = genreMemo();
  const nodes = items.map((i) => nodeOf(i, mean, memo));
  const energies = nodes.map((x) => x.energy).sort((a, b) => a - b);
  const lo = energies[Math.floor(n * 0.1)]!;
  const hi = energies[Math.floor(n * 0.9)]!;
  return { nodes, lo, hi, arc: arcTargets(n, lo, hi) };
}

/** Orders items for listening. Pinned items stay at their index; everything else may move. */
export function sequence(items: PlaylistItem[], opts: SequenceOptions): PlaylistItem[] {
  const n = items.length;
  if (n <= 2) return items.slice();
  const { nodes, lo, hi, arc } = sequenceNodes(items);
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

  // Local search: swaps of free items, kept when the total cost doesn't rise. Each swap is judged
  // from the positions it affects (swapDelta), which decides exactly as comparing whole-order costs
  // would: an unchanged cost is kept, and a change too small to judge reliably from the delta
  // falls back to the whole-order comparison.
  const seq = order as Node[];
  const freeIdx = seq.map((node, i) => (node.item.pinned ? -1 : i)).filter((i) => i >= 0);
  // The whole-order cost of `seq`, exactly as sequenceCost gives it while `exact` is true.
  let cost = sequenceCost(seq, arc);
  let exact = true;
  const iterations = opts.iterations ?? Math.min(6000, 60 * n);
  for (let it = 0; it < iterations && freeIdx.length > 1; it++) {
    const a = freeIdx[Math.floor(random() * freeIdx.length)]!;
    const b = freeIdx[Math.floor(random() * freeIdx.length)]!;
    if (a === b) continue;
    if (opts.fullRecompute) {
      [seq[a], seq[b]] = [seq[b]!, seq[a]!];
      const next = sequenceCost(seq, arc);
      if (next <= cost) cost = next;
      else [seq[a], seq[b]] = [seq[b]!, seq[a]!];
      continue;
    }
    const { delta, same } = swapDelta(seq, a, b, arc);
    if (same) {
      // Bit-for-bit the same total: kept, as `next <= cost` would keep it.
      [seq[a], seq[b]] = [seq[b]!, seq[a]!];
    } else if (delta > NEAR_TIE) {
      continue;
    } else if (delta < -NEAR_TIE) {
      [seq[a], seq[b]] = [seq[b]!, seq[a]!];
      cost += delta;
      exact = false;
    } else {
      if (!exact) cost = sequenceCost(seq, arc);
      [seq[a], seq[b]] = [seq[b]!, seq[a]!];
      const next = sequenceCost(seq, arc);
      exact = true;
      if (next <= cost) cost = next;
      else [seq[a], seq[b]] = [seq[b]!, seq[a]!];
    }
  }
  return seq.map((node) => node.item);
}

/** Cost-based measures for tests and the summary (lower transition cost = smoother). */
export function sequenceMetrics(items: PlaylistItem[]): { avgTransition: number; adjacentSameArtist: number; energyArc: number[] } {
  const memo = genreMemo();
  const nodes = items.map((i) => nodeOf(i, 3, memo));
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
  const memo = genreMemo();
  const nodes = items.map((i) => nodeOf(i, 3, memo));
  const x = nodeOf({ track, locked: false, pinned: false }, 3, memo);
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
