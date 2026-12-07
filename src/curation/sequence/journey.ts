/*
  Sequencing (curation v2). Orders the chosen recordings along an energy journey: steady, build,
  wind-down, peak or wave. Energy is the genre-based estimate (labelled as such). Tempo and key
  shape transitions only when both neighbours have verified values; none of our current sources
  supply them, so today they are not used, and they are never estimated. Same-artist tracks are
  kept at least three places apart where the list allows. Pinned items keep their positions.
*/

import type { EnergyJourney } from "../types";
import type { Scored } from "../rank/score";

export function journeyCurve(journey: EnergyJourney, n: number, centre: number): number[] {
  const lo = Math.max(1, centre - 1.2);
  const hi = Math.min(5, centre + 1.2);
  return Array.from({ length: n }, (_, i) => {
    const t = n <= 1 ? 0.5 : i / (n - 1);
    switch (journey) {
      case "build":
        return lo + (hi - lo) * t;
      case "wind-down":
        return hi - (hi - lo) * t;
      case "peak":
        return lo + (hi - lo) * Math.sin(Math.PI * t);
      case "wave":
        return centre + 1 * Math.sin(2 * Math.PI * 1.5 * t);
      default:
        return centre;
    }
  });
}

const energyOf = (s: Scored) => s.candidate.features.energy.value;
const artistsOf = (s: Scored) => s.candidate.recording.artists.map((a) => a.mbid);

function transitionCost(a: Scored, b: Scored): number {
  let cost = 0;
  const ta = a.candidate.features.tempo;
  const tb = b.candidate.features.tempo;
  if (ta.status === "verified" && tb.status === "verified" && ta.value && tb.value) cost += Math.min(1, Math.abs(ta.value - tb.value) / 40);
  if (artistsOf(a).some((x) => artistsOf(b).includes(x))) cost += 2;
  return cost;
}

export interface SequenceInput {
  items: Scored[];
  journey: EnergyJourney;
  /** Target energy for "steady" and the centre of the other journeys; defaults to the items' median. */
  centre: number | null;
  /** Fixed positions: index in the output → mbid. */
  pinned?: Map<number, string>;
}

export function sequence(input: SequenceInput): { ordered: Scored[]; note: string | null } {
  const n = input.items.length;
  if (n <= 2) return { ordered: input.items.slice(), note: null };
  const pinned = input.pinned ?? new Map<number, string>();
  const pinnedIds = new Set(pinned.values());
  const free = input.items.filter((s) => !pinnedIds.has(s.candidate.recording.mbid));
  const known = free.filter((s) => energyOf(s) !== null);
  const energies = known.map((s) => energyOf(s)!).sort((a, b) => a - b);
  const median = energies.length ? energies[Math.floor(energies.length / 2)]! : 3;
  const centre = input.centre ?? median;

  const slots: number[] = [];
  for (let i = 0; i < n; i++) if (!pinned.has(i)) slots.push(i);
  const curve = journeyCurve(input.journey, n, centre);
  let note: string | null = null;

  const placed = new Array<Scored | undefined>(n);
  for (const [i, mbid] of pinned) placed[i] = input.items.find((s) => s.candidate.recording.mbid === mbid);

  if (known.length < free.length / 2) {
    // Too little to shape a journey honestly: keep the best fit first.
    note = "Most tracks have no energy estimate, so they are ordered by fit, not by an energy journey.";
    const byScore = free.slice().sort((a, b) => b.score - a.score);
    slots.forEach((slot, k) => (placed[slot] = byScore[k]));
  } else {
    if (input.journey === "steady") {
      // Steady: start with a strong fit near the centre, then always take the closest energy to the
      // previous track, pulled toward the centre, so the list neither builds nor sags.
      const left = free.slice();
      const e = (s: Scored) => energyOf(s) ?? centre;
      let prev = centre;
      for (const slot of slots) {
        let bestIdx = 0;
        let best = Infinity;
        left.forEach((s, i) => {
          const cost = Math.abs(e(s) - prev) + 0.6 * Math.abs(e(s) - centre) - 1.5 * s.score;
          if (cost < best) [best, bestIdx] = [cost, i];
        });
        const [next] = left.splice(bestIdx, 1);
        placed[slot] = next;
        prev = next ? e(next) : prev;
      }
    } else {
      // Pair slots sorted by target energy with tracks sorted by energy (unknown energy takes the centre).
      const slotOrder = slots.slice().sort((a, b) => curve[a]! - curve[b]!);
      const trackOrder = free.slice().sort((a, b) => (energyOf(a) ?? centre) - (energyOf(b) ?? centre) || b.score - a.score);
      slotOrder.forEach((slot, k) => (placed[slot] = trackOrder[k]));
    }
  }

  // Artist spacing: swap a clash with the nearest free slot that removes it.
  const out = placed as Scored[];
  const clash = (i: number) => {
    for (let d = 1; d <= 3; d++) {
      const j = i - d;
      if (j >= 0 && artistsOf(out[i]!).some((a) => artistsOf(out[j]!).includes(a))) return true;
    }
    return false;
  };
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < n; i++) {
      if (pinned.has(i) || !clash(i)) continue;
      for (let d = 1; d < n; d++) {
        const j = i + d < n ? i + d : i - d;
        if (j < 0 || j >= n || pinned.has(j)) continue;
        [out[i], out[j]] = [out[j]!, out[i]!];
        if (!clash(i) && !clash(j)) break;
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
    }
  }
  return { ordered: out, note };
}

export function sequenceCost(items: Scored[]): number {
  let c = 0;
  for (let i = 1; i < items.length; i++) c += transitionCost(items[i - 1]!, items[i]!);
  return c;
}
