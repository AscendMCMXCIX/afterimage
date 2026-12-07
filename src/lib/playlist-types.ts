/*
  Shared domain types. Browser-safe (no server imports). The engine, the providers, the editor and
  the database all speak these shapes.
*/

export type ProviderId = "spotify" | "demo";

export interface ArtistRef {
  id: string;
  name: string;
}

/** A track as the engine and the editor see it: provider metadata plus derived, labelled estimates. */
export interface Track {
  /** Provider track id (Spotify track id, or a demo id). */
  id: string;
  provider: ProviderId;
  title: string;
  artists: ArtistRef[];
  album: { id: string; name: string; releaseYear: number | null; imageUrl: string | null; type?: "album" | "single" | "compilation" };
  durationMs: number;
  explicit: boolean;
  /** International Standard Recording Code, when the provider gives one: the strongest duplicate signal. */
  isrc: string | null;
  /** Provider popularity 0-100 when available; null when the provider no longer exposes it. */
  popularity: number | null;
  /** Genre labels (normalised, lowercase) with where they came from. */
  genres: string[];
  genreSource: "artist" | "reference" | "inferred" | "none";
  /** Link to open the track in the provider's app (required attribution for Spotify content). */
  externalUrl: string | null;
}

export interface PlaylistItem {
  track: Track;
  /** Kept through refreshes and replacements. */
  locked: boolean;
  /** Kept at this exact position through optimisation and refreshes. */
  pinned: boolean;
  /** Why the engine picked it, in plain words (shown on request). */
  reason?: string;
}

export type ReferenceKind = "track" | "artist" | "album" | "playlist" | "genre" | "mood" | "text";

export interface Reference {
  kind: ReferenceKind;
  /** Provider id for track/artist/album/playlist; free text for genre/mood/text. */
  id?: string;
  label: string;
  /** Secondary line for display (artist names, owner). */
  sublabel?: string;
  /** Where the id comes from: the music service (default) or MusicBrainz (curation v2 artist picker). */
  source?: "musicbrainz";
  imageUrl?: string | null;
}

export interface AdvancedControls {
  genres?: string[];
  moods?: string[];
  /** 1 calm … 5 intense; null = infer. */
  energy?: number | null;
  vocals?: "any" | "vocal" | "instrumental";
  /** 0 = familiar, 100 = adventurous. Familiarity is only meaningful with listening data. */
  discovery?: number;
  /** Most tracks allowed from one artist. */
  maxPerArtist?: number;
  explicit?: "allow" | "avoid";
  yearFrom?: number | null;
  yearTo?: number | null;
  excludedArtists?: ArtistRef[];
  excludedTrackKeys?: string[];
  /** Include reference tracks as fixed inclusions (default true). */
  includeReferenceTracks?: boolean;
}

export interface GenerationRequest {
  name: string;
  targetDurationMs: number;
  references: Reference[];
  advanced?: AdvancedControls;
  /** Seed for reproducible results; set by the server. */
  seed?: number;
  /** Curation v2 state (src/lib/curation-state.ts); absent for playlists made by the v1 engine. */
  curation?: import("./curation-state").CurationState;
}

/** The musical identity a managed playlist keeps across refreshes (prevents genre drift). */
export interface IdentityProfile {
  /** Genre weights (sum ≈ 1). */
  genres: Record<string, number>;
  /** Artist ids from the original references / baseline. */
  anchorArtists: ArtistRef[];
  energy: { mean: number; spread: number };
  years: { median: number | null; from: number | null; to: number | null };
  explicitShare: number;
  vocals: "any" | "vocal" | "instrumental";
  avgDurationMs: number;
  /** When the profile was established. */
  createdAt: string;
  version: 1;
}

export interface GenerationSummary {
  trackCount: number;
  durationMs: number;
  targetDurationMs: number;
  uniqueArtists: number;
  topGenres: string[];
  energyArc: number[];
  notes: string[];
  limitations: string[];
}

export interface PlaylistDraft {
  name: string;
  description: string;
  targetDurationMs: number;
  items: PlaylistItem[];
  request: GenerationRequest;
  identity: IdentityProfile;
  summary: GenerationSummary;
  provider: ProviderId;
}
