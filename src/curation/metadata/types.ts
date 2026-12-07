import type { ArtistCredit, Recording } from "../types";

/*
  Independent metadata providers (curation v2). Every response keeps its source and licence so
  each feature value can carry provenance (docs/CURATION_ENGINE.md §2).
*/

export interface RawTag {
  /** Tag text as the source gives it, lowercase. */
  name: string;
  /** Votes for the tag at the source. */
  count: number;
  /** Where on the source it was attached. */
  level: "recording" | "release-group" | "artist";
}

export interface RecordingMetadata {
  recording: Recording;
  tags: RawTag[];
  /** Total listeners on ListenBrainz; null when the source has no figure. */
  listeners: number | null;
  source: string;
  /** Licence of the core fields (CC0 for MusicBrainz and ListenBrainz data). */
  licence: string;
  /** Licence of the tags (MusicBrainz tags are CC BY-NC-SA 3.0). */
  tagLicence: string;
  fetchedAt: string;
}

export interface CandidateRef {
  mbid: string;
  /** How it was found: "tag:shoegaze", "near-artist:<mbid>". */
  via: string;
}

export interface MetadataProvider {
  readonly source: string;
  /** Recordings tagged with any of the tags, within a popularity band (0..100 percentiles). */
  candidatesForTags(tags: string[], opts: { count: number; popularity: [number, number] }): Promise<CandidateRef[]>;
  /** Recordings by an artist and by artists similar to them. */
  candidatesNearArtist(artistMbid: string, opts: { count: number; popularity: [number, number] }): Promise<CandidateRef[]>;
  /** Metadata for many recordings at once. Unknown ids are left out of the result. */
  recordings(mbids: string[]): Promise<Map<string, RecordingMetadata>>;
  /** Artists matching what the person typed, for picking anchors. */
  searchArtists(query: string, limit?: number): Promise<ArtistCredit[]>;
}

export class ProviderUnavailableError extends Error {
  constructor(source: string, cause?: unknown) {
    super(`${source} is unavailable`);
    this.name = "ProviderUnavailableError";
    this.cause = cause;
  }
}
