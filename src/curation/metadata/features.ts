/*
  From raw metadata to features with provenance (curation v2). Rules:
  - genres come from MusicBrainz tags mapped onto our taxonomy; a tag that does not map is kept as
    an unknown tag (never forced into a genre);
  - energy and vocal level are ESTIMATES from those genres, labelled as such, with low confidence;
  - "instrumental" tagged on the recording itself counts as verified for the vocal level;
  - tempo and key are unavailable: no source we use supplies them, and we never estimate them.
*/

import { findGenre, genreEnergy, genreVocal } from "@/engine/genres";
import type { RecordingFeatures, Sourced, WeightedTag } from "../types";
import type { RawTag, RecordingMetadata } from "./types";

const LEVEL_WEIGHT: Record<RawTag["level"], number> = { recording: 1, "release-group": 0.8, artist: 0.6 };
const NON_GENRE = new Set(["instrumental", "vocal", "female vocalists", "male vocalists", "seen live", "favorites", "favourites"]);

export function weightTags(tags: RawTag[]): WeightedTag[] {
  const totals = new Map<string, { weight: number; known: boolean }>();
  for (const t of tags) {
    if (NON_GENRE.has(t.name)) continue;
    const g = findGenre(t.name);
    const id = g?.id ?? t.name;
    const w = LEVEL_WEIGHT[t.level] * Math.log2(1 + Math.max(1, t.count));
    const prev = totals.get(id);
    totals.set(id, { weight: (prev?.weight ?? 0) + w, known: !!g });
  }
  const max = Math.max(0, ...[...totals.values()].map((v) => v.weight));
  return [...totals.entries()]
    .map(([id, v]) => ({ id, weight: max ? Math.round((v.weight / max) * 1000) / 1000 : 0, known: v.known }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 12);
}

export function featuresFrom(meta: RecordingMetadata): RecordingFeatures {
  const at = meta.fetchedAt;
  const tags = weightTags(meta.tags);
  const known = tags.filter((t) => t.known);
  const votes = meta.tags.reduce((s, t) => s + t.count, 0);
  const genres: Sourced<WeightedTag[]> = tags.length
    ? { value: tags, source: meta.source, licence: meta.tagLicence, confidence: Math.min(1, 0.4 + votes / 10), status: "verified", fetchedAt: at }
    : { value: null, source: meta.source, licence: meta.tagLicence, confidence: 0, status: "unavailable", fetchedAt: at };

  // Weighted average over the strongest known genres.
  const top = known.slice(0, 4).map((t) => t.id);
  const energyEst = genreEnergy(top);
  const energy: Sourced<number> =
    energyEst !== null
      ? { value: Math.round(energyEst * 10) / 10, source: "afterimage-taxonomy", licence: "n/a", confidence: 0.35, status: "estimated", fetchedAt: at }
      : { value: null, source: "afterimage-taxonomy", licence: "n/a", confidence: 0, status: "unavailable", fetchedAt: at };

  const instrumentalTag = meta.tags.find((t) => t.name === "instrumental");
  const vocalEst = genreVocal(top);
  const vocal: Sourced<number> =
    instrumentalTag && instrumentalTag.level === "recording"
      ? { value: 0, source: meta.source, licence: meta.tagLicence, confidence: 0.8, status: "verified", fetchedAt: at }
      : instrumentalTag
        ? { value: 0.2, source: meta.source, licence: meta.tagLicence, confidence: 0.5, status: "estimated", fetchedAt: at }
        : vocalEst !== null
          ? { value: Math.round(vocalEst * 100) / 100, source: "afterimage-taxonomy", licence: "n/a", confidence: 0.3, status: "estimated", fetchedAt: at }
          : { value: null, source: "afterimage-taxonomy", licence: "n/a", confidence: 0, status: "unavailable", fetchedAt: at };

  const listeners: Sourced<number> =
    meta.listeners !== null ? { value: meta.listeners, source: meta.source, licence: meta.licence, confidence: 1, status: "verified", fetchedAt: at } : { value: null, source: meta.source, licence: meta.licence, confidence: 0, status: "unavailable", fetchedAt: at };

  const none = <T>(): Sourced<T> => ({ value: null, source: "none", licence: "n/a", confidence: 0, status: "unavailable", fetchedAt: at });
  return { genres, listeners, energy, vocal, tempo: none<number>(), key: none<string>() };
}
