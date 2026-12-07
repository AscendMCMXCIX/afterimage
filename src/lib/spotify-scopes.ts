/** Spotify scopes AFTERIMAGE requests (docs/SECURITY.md → Least privilege). */
export const SPOTIFY_BASE_SCOPES = ["playlist-read-private", "playlist-read-collaborative", "playlist-modify-private", "playlist-modify-public"];
/*
  These four are the only scopes AFTERIMAGE ever requests. Listening-history scopes (top tracks,
  recently played, saved tracks) are deliberately absent: AFTERIMAGE never reads or analyses a
  person's Spotify listening activity (docs/CURATION_ENGINE.md, "Spotify boundary").
*/
