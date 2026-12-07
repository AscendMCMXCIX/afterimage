import type { Track } from "@/lib/playlist-types";
import { genreEnergy, genreVocal } from "./genres";
import { versionOf } from "./track-text";

/*
  Per-track estimates. AFTERIMAGE cannot analyse audio (Spotify's audio features are not available
  to new apps), so energy and vocal presence are estimated from the track's genres and title — a
  transparent heuristic, labelled as an estimate wherever it is shown.
*/

const VERSION_ENERGY: Partial<Record<ReturnType<typeof versionOf>, number>> = {
  acoustic: -1.2,
  slowed: -1,
  orchestral: -0.6,
  live: 0,
  remix: 0.3,
  vip: 0.5,
  "sped-up": 0.6,
  extended: 0.1,
};

export function estimateEnergy(t: Track): number | null {
  const base = genreEnergy(t.genres);
  if (base === null) return null;
  const v = versionOf(t.title);
  return Math.max(1, Math.min(5, base + (VERSION_ENERGY[v] ?? 0)));
}

/** 0 instrumental … 1 vocal. */
export function estimateVocal(t: Track): number | null {
  const v = versionOf(t.title);
  if (v === "instrumental") return 0;
  const base = genreVocal(t.genres);
  return base;
}

export interface TrackFeatures {
  energy: number;
  energyKnown: boolean;
  vocal: number;
  year: number | null;
}

export function features(t: Track, fallbackEnergy = 3): TrackFeatures {
  const e = estimateEnergy(t);
  return { energy: e ?? fallbackEnergy, energyKnown: e !== null, vocal: estimateVocal(t) ?? 0.6, year: t.album.releaseYear };
}
