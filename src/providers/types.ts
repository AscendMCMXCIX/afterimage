import type { ProviderId, Track } from "@/lib/playlist-types";

/*
  Music provider interfaces (docs/ARCHITECTURE.md → Providers). The engine depends only on these,
  so Spotify can be replaced or joined by another service without touching the engine.
*/

export interface ArtistInfo {
  id: string;
  name: string;
  /** Normalised known genre ids (src/engine/genres.ts). */
  genres: string[];
  imageUrl: string | null;
  externalUrl: string | null;
}

export interface AlbumInfo {
  id: string;
  name: string;
  artists: { id: string; name: string }[];
  releaseYear: number | null;
  type: "album" | "single" | "compilation";
  imageUrl: string | null;
  totalTracks: number;
  externalUrl: string | null;
}

export interface PlaylistInfo {
  id: string;
  name: string;
  description: string;
  ownerName: string;
  ownerId: string;
  imageUrl: string | null;
  trackCount: number;
  snapshotId: string;
  externalUrl: string | null;
  /** Whether the signed-in user owns (or collaborates on) it, i.e. AFTERIMAGE may read its items and modify it. */
  editable: boolean;
}

export interface SearchResults {
  tracks: Track[];
  artists: ArtistInfo[];
  albums: AlbumInfo[];
  playlists: PlaylistInfo[];
}

/** Catalogue reads (no user data). Available to guests through an app token where the provider allows it. */
export interface CatalogSource {
  readonly id: ProviderId;
  /**
   * `lane: "bulk"` for the many searches a generation makes, so a person's own search, an import or
   * a Sync is never queued behind them (src/server/spotify/http.ts, lanes). Default "interactive".
   */
  search(query: string, types: ("track" | "artist" | "album")[], opts?: { limit?: number; offset?: number; lane?: "interactive" | "bulk" }): Promise<SearchResults>;
  getTrack(id: string): Promise<Track | null>;
  getArtist(id: string): Promise<ArtistInfo | null>;
  getArtistAlbums(id: string, opts?: { limit?: number }): Promise<AlbumInfo[]>;
  /** An album's tracks with full album context. */
  getAlbumTracks(id: string): Promise<Track[]>;
  /** Artists associated with a genre (provider genre search). */
  artistsForGenre(genreId: string, opts?: { limit?: number; offset?: number }): Promise<ArtistInfo[]>;
  /** Similar artists, when the provider offers them (Spotify no longer does for new apps). */
  similarArtists?(id: string): Promise<ArtistInfo[]>;
  /** Attaches artist genres to tracks that lack them (cached per artist). */
  enrichGenres(tracks: Track[]): Promise<Track[]>;
}

export interface WriteResult {
  snapshotId: string;
}

/** A signed-in user's library on a provider. */
export interface UserLibrary {
  readonly id: ProviderId;
  listPlaylists(opts?: { limit?: number; offset?: number }): Promise<{ items: PlaylistInfo[]; total: number }>;
  getPlaylist(id: string): Promise<PlaylistInfo | null>;
  getPlaylistTracks(id: string): Promise<Track[]>;
  createPlaylist(input: { name: string; description: string; isPublic: boolean }): Promise<PlaylistInfo>;
  /** Tracks per write request: a write cut off partway leaves a multiple of this behind. */
  readonly writeChunk: number;
  /** Replaces all items (chunked); returns the final snapshot. */
  replaceItems(playlistId: string, trackIds: string[]): Promise<WriteResult>;
  updateDetails(playlistId: string, input: { name?: string; description?: string }): Promise<void>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    /** "uncertain": a write whose answer was lost; it may or may not have been carried out. */
    public readonly kind: "auth" | "rate_limited" | "not_found" | "forbidden" | "unavailable" | "invalid" | "quota" | "uncertain",
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}
