import { searchCatalogAction, searchOpenArtistsAction } from "@/server/actions/create";

/*
  Search as a plain GET, so the browser can cancel an outdated query and searches never wait in
  the one-at-a-time queue Next.js keeps for server actions (a search typed while a playlist is
  being made answers at once). Runs exactly the search actions: same caller checks, rate limits
  and results. Read-only; never cached by the browser or shared caches.

    /api/search?q=night&types=artist,track      catalogue (Spotify or demo)
    /api/search?q=night&source=open             open music data (curation v2)
*/
const TYPES = new Set(["track", "artist", "album", "playlist"]);

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").slice(0, 120);
  const types = (url.searchParams.get("types") ?? "track,artist,album")
    .split(",")
    .filter((t): t is "track" | "artist" | "album" | "playlist" => TYPES.has(t))
    .slice(0, 4);
  const result = url.searchParams.get("source") === "open" ? await searchOpenArtistsAction(q) : await searchCatalogAction(q, types);
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
