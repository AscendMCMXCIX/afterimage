/*
  Curation engine v2: shared types (docs/CURATION_ENGINE.md).

  Everything in src/curation is built from independent data (MusicBrainz, ListenBrainz, our own
  genre taxonomy) and the user's own input. Nothing here may import Spotify modules or the
  provider `Track` type: tests/unit/curation-boundary.test.ts enforces it. Spotify enters only in
  match/, as plain catalogue candidates to choose between, after the musical choices are made.
*/

/** How sure we are about a value, and where it came from. */
export type ValueStatus = "verified" | "estimated" | "unavailable";

export interface Provenance {
  /** "musicbrainz" | "listenbrainz" | "wikidata" | "afterimage-taxonomy" | "user" | "demo" | … */
  source: string;
  /** Licence of the source data, e.g. "CC0-1.0" or "CC-BY-NC-SA-3.0"; "n/a" for the user's own input. */
  licence: string;
  /** 0..1. Verified values from a source are usually 1; estimates are lower. */
  confidence: number;
  status: ValueStatus;
  /** ISO time the value was fetched or computed. */
  fetchedAt: string;
}

/** A value with its provenance. An unavailable value has value null and is treated as unknown. */
export interface Sourced<T> extends Provenance {
  value: T | null;
}

export function unavailable<T>(source: string, fetchedAt = new Date().toISOString()): Sourced<T> {
  return { value: null, source, licence: "n/a", confidence: 0, status: "unavailable", fetchedAt };
}

export interface ArtistCredit {
  /** MusicBrainz artist id (or a demo id). */
  mbid: string;
  name: string;
  /** MusicBrainz's note that tells two artists with the same name apart. Display only. */
  disambiguation?: string;
}

/** A recording chosen from independent data. Identity is the MusicBrainz recording id. */
export interface Recording {
  mbid: string;
  title: string;
  artists: ArtistCredit[];
  /** ISRCs known to MusicBrainz; the strongest key for matching on a streaming service. */
  isrcs: string[];
  lengthMs: number | null;
  /** First release year, when known. */
  year: number | null;
}

export interface WeightedTag {
  /** A genre id from our taxonomy (src/engine/genres.ts) when it maps, else the normalised tag. */
  id: string;
  /** Relative weight 0..1 within this recording. */
  weight: number;
  known: boolean;
}

/** What AFTERIMAGE knows about a recording, each value with provenance. */
export interface RecordingFeatures {
  genres: Sourced<WeightedTag[]>;
  /** Independent popularity: ListenBrainz listener count (never Spotify's popularity). */
  listeners: Sourced<number>;
  /** 1 calm … 5 intense. Always an estimate from genres unless a verified source exists. */
  energy: Sourced<number>;
  /** 0 instrumental … 1 vocal. Estimate from genres, or verified when MusicBrainz says instrumental. */
  vocal: Sourced<number>;
  /** Beats per minute. Unavailable unless a verified source supplies it; never estimated. */
  tempo: Sourced<number>;
  /** Musical key as "C major", "A minor"… Unavailable unless verified; never estimated. */
  key: Sourced<string>;
}

export interface Candidate {
  recording: Recording;
  features: RecordingFeatures;
  /** How the candidate was found, for explanations: "tag:shoegaze", "near-artist:<mbid>", "anchor". */
  via: string[];
}

export type EnergyJourney = "steady" | "build" | "wind-down" | "peak" | "wave";

export type Vocals = "any" | "vocal" | "instrumental";

/** Where a request value came from; explicit controls always beat inferred values. */
export type IntentOrigin = "explicit" | "parsed" | "ai" | "preference" | "default";

export interface Weighted<T> {
  value: T;
  origin: IntentOrigin;
}

/**
 * A validated request profile. Built from explicit controls, the deterministic parser and,
 * optionally, the AI interpreter (user text only), merged by intent/merge.ts.
 */
export interface IntentProfile {
  /** Wanted genres (taxonomy ids) with weight 0..1 and origin. */
  genres: Record<string, Weighted<number>>;
  /** Genres the user said no to. Hard exclusion. */
  avoidGenres: Record<string, IntentOrigin>;
  moods: Weighted<string>[];
  /** Target energy 1..5, or null when nothing implies one. */
  energy: Weighted<number> | null;
  journey: Weighted<EnergyJourney>;
  vocals: Weighted<Vocals>;
  years: { from: number | null; to: number | null; origin: IntentOrigin; hard: boolean };
  /** Prefer recent releases (soft): "new music", "latest". Never a hard filter on its own. */
  preferRecent: boolean;
  /** Artists the user named in AFTERIMAGE (resolved to independent ids). */
  anchorArtists: ArtistCredit[];
  /** Recordings the user asked to include. */
  anchorRecordings: Recording[];
  excludedArtists: ArtistCredit[];
  /** Recording mbids the user removed or blocked. */
  excludedRecordings: string[];
  /** 0 familiar … 1 adventurous: steers popularity, never derived from listening activity. */
  discovery: Weighted<number>;
  maxPerArtist: number;
  maxPerArtistOrigin: IntentOrigin;
  explicit: "allow" | "avoid";
  explicitOrigin: IntentOrigin;
  /** Contexts and activities recognised ("focus", "workout", "dinner"). */
  contexts: string[];
  /** Words we could not interpret, kept for the explanation, never guessed. */
  unknownTerms: string[];
  notes: string[];
}

/** A track in a v2 draft: the recording, why it was chosen, and its catalogue match (if any). */
export interface CuratedItem {
  recording: Recording;
  features: RecordingFeatures;
  score: number;
  reasons: string[];
  locked: boolean;
  pinned: boolean;
}
