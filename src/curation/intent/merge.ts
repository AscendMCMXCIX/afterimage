/*
  Merge rules (curation v2). Precedence, highest first:
    1. explicit controls the person set in the form;
    2. the deterministic parser's reading of their text;
    3. the optional AI interpreter's reading of the same text (soft hints only);
    4. defaults.
  The AI can add soft genre, mood, energy, journey and vocal hints where nothing above set them. It
  can never set years, exclusions, anchors or the explicit-content rule, never name artists or
  recordings, and never re-add a genre the person said no to.
*/

import { genreById } from "@/engine/genres";
import type { ArtistCredit, EnergyJourney, IntentProfile, Recording, Vocals } from "../types";
import type { ParsedText } from "./parse";

export interface CurationControls {
  genres?: string[];
  avoidGenres?: string[];
  moods?: string[];
  energy?: number | null;
  journey?: EnergyJourney | null;
  vocals?: Vocals;
  /** 0 familiar … 1 adventurous. */
  discovery?: number | null;
  maxPerArtist?: number;
  explicit?: "allow" | "avoid";
  yearFrom?: number | null;
  yearTo?: number | null;
  anchorArtists?: ArtistCredit[];
  anchorRecordings?: Recording[];
  excludedArtists?: ArtistCredit[];
  excludedRecordings?: string[];
}

/** What the AI interpreter may contribute, already validated against our vocabulary (intent/ai.ts). */
export interface AiHints {
  genres: Record<string, number>;
  moods: string[];
  energy: number | null;
  journey: EnergyJourney | null;
  vocals: Vocals | null;
}

const clampEnergy = (e: number) => Math.min(5, Math.max(1, e));
const known = (id: string) => !!genreById(id);

export function mergeIntent(controls: CurationControls, parsed: ParsedText, ai: AiHints | null): IntentProfile {
  const notes: string[] = [];
  const avoidGenres: IntentProfile["avoidGenres"] = {};
  for (const g of controls.avoidGenres ?? []) if (known(g)) avoidGenres[g] = "explicit";
  for (const g of parsed.avoidGenres) if (!(g in avoidGenres)) avoidGenres[g] = "parsed";

  const genres: IntentProfile["genres"] = {};
  for (const g of controls.genres ?? []) if (known(g) && !(g in avoidGenres)) genres[g] = { value: 1, origin: "explicit" };
  const explicitGenres = Object.keys(genres).length > 0;
  for (const [g, w] of Object.entries(parsed.genres)) {
    if (g in avoidGenres || g in genres) continue;
    // With explicit genres, parsed context suggestions stay as light seasoning.
    genres[g] = { value: explicitGenres ? Math.min(w, 0.3) : w, origin: "parsed" };
  }
  if (ai) {
    let dropped = 0;
    for (const [g, w] of Object.entries(ai.genres)) {
      if (!known(g) || g in avoidGenres || parsed.softAvoidGenres.includes(g)) {
        dropped++;
        continue;
      }
      if (g in genres) continue;
      genres[g] = { value: Math.min(0.6, Math.max(0, w)), origin: "ai" };
    }
    if (dropped) notes.push("Some suggested styles were left out because they conflict with your request.");
  }
  // "less X": kept only as a light weight if something else wanted it.
  for (const g of parsed.softAvoidGenres) if (genres[g]) genres[g] = { ...genres[g], value: Math.min(genres[g].value, 0.15) };

  const moods: IntentProfile["moods"] = [];
  const pushMood = (m: string, origin: IntentProfile["moods"][number]["origin"]) => {
    if (!parsed.avoidMoods.includes(m) && !moods.some((x) => x.value === m)) moods.push({ value: m, origin });
  };
  (controls.moods ?? []).forEach((m) => pushMood(m, "explicit"));
  parsed.moods.forEach((m) => pushMood(m, "parsed"));
  ai?.moods.forEach((m) => pushMood(m, "ai"));

  const energy: IntentProfile["energy"] =
    controls.energy != null ? { value: clampEnergy(controls.energy), origin: "explicit" } : parsed.energy != null ? { value: clampEnergy(parsed.energy), origin: "parsed" } : ai?.energy != null ? { value: clampEnergy(ai.energy), origin: "ai" } : null;

  const journey: IntentProfile["journey"] = controls.journey ? { value: controls.journey, origin: "explicit" } : parsed.journey ? { value: parsed.journey, origin: "parsed" } : ai?.journey ? { value: ai.journey, origin: "ai" } : { value: "steady", origin: "default" };

  const vocals: IntentProfile["vocals"] =
    controls.vocals && controls.vocals !== "any" ? { value: controls.vocals, origin: "explicit" } : parsed.vocals ? { value: parsed.vocals, origin: "parsed" } : ai?.vocals ? { value: ai.vocals, origin: "ai" } : { value: "any", origin: "default" };

  const explicitYears = controls.yearFrom != null || controls.yearTo != null;
  const years: IntentProfile["years"] = explicitYears
    ? { from: controls.yearFrom ?? null, to: controls.yearTo ?? null, origin: "explicit", hard: true }
    : parsed.years
      ? { from: parsed.years.from, to: parsed.years.to, origin: "parsed", hard: parsed.years.hard }
      : { from: null, to: null, origin: "default", hard: false };
  if (years.from !== null && years.to !== null && years.from > years.to) [years.from, years.to] = [years.to, years.from];

  const discovery: IntentProfile["discovery"] = controls.discovery != null ? { value: Math.min(1, Math.max(0, controls.discovery)), origin: "explicit" } : parsed.discovery != null ? { value: parsed.discovery, origin: "parsed" } : { value: 0.5, origin: "default" };

  if (parsed.unknownTerms.length) notes.push(`Not recognised, so not used: ${parsed.unknownTerms.map((t) => `"${t}"`).join(", ")}.`);

  return {
    genres,
    avoidGenres,
    moods,
    energy,
    journey,
    vocals,
    years,
    preferRecent: parsed.preferRecent && !explicitYears,
    anchorArtists: controls.anchorArtists ?? [],
    anchorRecordings: controls.anchorRecordings ?? [],
    excludedArtists: controls.excludedArtists ?? [],
    excludedRecordings: controls.excludedRecordings ?? [],
    discovery,
    maxPerArtist: Math.min(10, Math.max(1, controls.maxPerArtist ?? 2)),
    maxPerArtistOrigin: controls.maxPerArtist != null ? "explicit" : "default",
    explicit: controls.explicit ?? parsed.explicit ?? "allow",
    explicitOrigin: controls.explicit ? "explicit" : parsed.explicit ? "parsed" : "default",
    contexts: parsed.contexts,
    unknownTerms: parsed.unknownTerms,
    notes,
  };
}
