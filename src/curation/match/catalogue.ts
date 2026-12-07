/*
  Deterministic catalogue matching (curation v2). The ONLY place in src/curation that sees
  streaming-catalogue results, and only to answer one question: which catalogue track is this
  recording AFTERIMAGE already chose from independent data? No AI is involved, nothing is scored
  for musical fit, and nothing seen here feeds back into ranking, preferences or any model.

  Order: ISRC equality, then normalised title and artist equality with a length check. No match is
  better than a wrong match: an unmatched recording is dropped and the slot refilled.
*/

import type { Recording } from "../types";

/** A catalogue search result, reduced to what matching needs. Built by the server adapter. */
export interface CatalogueCandidate {
  id: string;
  title: string;
  artistNames: string[];
  isrc: string | null;
  durationMs: number;
  explicit: boolean;
}

export interface Match {
  catalogueId: string;
  method: "isrc" | "title-artist";
  confidence: number;
  explicit: boolean;
}

const VERSION_WORDS = /\b(live|acoustic|remix|instrumental|karaoke|demo|edit|version|mix|cover)\b/;

export function normaliseTitle(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s*[([](feat|ft|with)\.?[^)\]]*[)\]]/g, "")
    .replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|mono|stereo|single version|radio edit)\b.*$/g, "")
    .replace(/\s*[([](\d{4}\s+)?(remaster(ed)?|mono|stereo)[^)\]]*[)\]]/g, "")
    .replace(/&/g, "and")
    // Letters and digits of any script, so non-Latin titles keep their words (and never normalise to "").
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
}

export function normaliseArtist(s: string): string {
  return normaliseTitle(s).replace(/^the /, "");
}

/** Search queries to send to the catalogue, strongest first. Quotes are stripped from names. */
export function matchQueries(rec: Recording): string[] {
  const clean = (s: string) => s.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  const q: string[] = rec.isrcs.slice(0, 2).map((i) => `isrc:${i}`);
  const artist = rec.artists[0]?.name;
  if (artist) q.push(`track:"${clean(rec.title)}" artist:"${clean(artist)}"`);
  return q;
}

export function matchRecording(rec: Recording, candidates: CatalogueCandidate[], opts: { avoidExplicit: boolean }): Match | null {
  const usable = candidates.filter((c) => !(opts.avoidExplicit && c.explicit));
  const isrcs = new Set(rec.isrcs.map((i) => i.toUpperCase()));
  const byIsrc = usable.find((c) => c.isrc && isrcs.has(c.isrc.toUpperCase()));
  if (byIsrc) return { catalogueId: byIsrc.id, method: "isrc", confidence: 1, explicit: byIsrc.explicit };

  const title = normaliseTitle(rec.title);
  const ourVersion = VERSION_WORDS.test(title);
  const artists = new Set(rec.artists.map((a) => normaliseArtist(a.name)).filter(Boolean));
  // Nothing left to compare (only punctuation or symbols): no match is better than a wrong match.
  if (!title || !artists.size) return null;
  let best: { c: CatalogueCandidate; conf: number } | null = null;
  for (const c of usable) {
    const ct = normaliseTitle(c.title);
    if (ct !== title) continue;
    if (!ourVersion && VERSION_WORDS.test(ct)) continue;
    if (!c.artistNames.some((a) => artists.has(normaliseArtist(a)))) continue;
    let conf = 0.8;
    if (rec.lengthMs !== null) {
      const diff = Math.abs(rec.lengthMs - c.durationMs);
      if (diff > 20_000) continue;
      conf = diff <= 7_000 ? 0.9 : 0.8;
    }
    if (!best || conf > best.conf) best = { c, conf };
  }
  return best ? { catalogueId: best.c.id, method: "title-artist", confidence: best.conf, explicit: best.c.explicit } : null;
}
