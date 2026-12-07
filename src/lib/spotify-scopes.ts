/** Spotify scopes AFTERIMAGE requests (docs/SECURITY.md → Least privilege). */
export const SPOTIFY_BASE_SCOPES = ["playlist-read-private", "playlist-read-collaborative", "playlist-modify-private", "playlist-modify-public"];
/** Optional, requested only when the user turns on familiarity ("known vs new music"). */
export const SPOTIFY_HISTORY_SCOPES = ["user-top-read", "user-read-recently-played", "user-library-read"];
