import type { Track } from "@/lib/playlist-types";
import type { AlbumInfo, ArtistInfo, CatalogSource } from "@/providers/types";
import { genreById, widenGenres } from "./genres";
import type { Intent } from "./intent";
import type { Candidate } from "./select";
import { hashString, rng, shuffle } from "./random";

/*
  Candidate gathering: turns an intent into a pool of real catalogue tracks through the provider.
  Spotify's catalogue API no longer offers recommendations, related artists or top tracks to new
  apps, and caps search at 10 results per call, so the pool is built by browsing:
    1. the referenced artists' catalogues (albums → tracks);
    2. similar artists, where the provider offers them;
    3. artists the provider associates with the intent's genres and their close neighbours;
    4. free-text search terms the taxonomy doesn't recognise.
  Every call counts against a budget; results are cached by the provider adapter.
  Independent lookups run in parallel (the Spotify adapter caps how many are in flight), and their
  results are added in a fixed order, with each artist's album choice seeded from the artist, so a
  seed still gives the same pool whatever order the responses arrive in.
*/

export interface GatherOptions {
  seed: number;
  /** Maximum provider calls for this gathering. */
  maxCalls?: number;
  /** Tracks to aim for before stopping early. */
  wantTracks: number;
  /** Prefer recent releases (refreshes). */
  preferRecent?: boolean;
  /** Artist ids to skip (excluded or already saturated). */
  skipArtists?: Set<string>;
}

export interface GatherResult {
  candidates: Candidate[];
  calls: number;
  notes: string[];
}

class Budget {
  calls = 0;
  constructor(private readonly max: number) {}
  get left() {
    return this.max - this.calls;
  }
  async spend<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
    if (this.calls >= this.max) return fallback;
    this.calls++;
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Error && "kind" in err && (err as { kind: string }).kind === "rate_limited") throw err;
      return fallback;
    }
  }
}

function pickAlbums(albums: AlbumInfo[], n: number, random: () => number, preferRecent: boolean): AlbumInfo[] {
  const full = albums.filter((a) => a.type !== "compilation");
  const sorted = full.slice().sort((a, b) => (b.releaseYear ?? 0) - (a.releaseYear ?? 0));
  const out: AlbumInfo[] = [];
  // The newest release, one album-length release and a random older one: representative, not exhaustive.
  if (sorted[0]) out.push(sorted[0]);
  const longest = sorted.filter((a) => a.type === "album" && !out.includes(a));
  if (longest.length && out.length < n) out.push(preferRecent ? longest[0]! : longest[Math.floor(random() * longest.length)]!);
  const rest = shuffle(sorted.filter((a) => !out.includes(a)), random);
  while (out.length < n && rest.length) out.push(rest.shift()!);
  return out;
}

function withGenres(t: Track, genres: string[], source: Track["genreSource"]): Track {
  if (t.genres.length || genres.length === 0) return t;
  return { ...t, genres, genreSource: source };
}

export async function gatherCandidates(source: CatalogSource, intent: Intent, opts: GatherOptions): Promise<GatherResult> {
  const budget = new Budget(opts.maxCalls ?? 60);
  const random = rng(opts.seed);
  const candidates: Candidate[] = [];
  const seenTracks = new Set<string>();
  const seenArtists = new Set<string>(opts.skipArtists ?? []);
  const notes: string[] = [];
  const poolArtists = new Set<string>();
  const add = (tracks: Track[], provenance: Candidate["provenance"], via?: string) => {
    for (const t of tracks) {
      if (seenTracks.has(t.id)) continue;
      seenTracks.add(t.id);
      candidates.push({ track: t, provenance, via });
      const primary = t.artists[0]?.id;
      if (primary) poolArtists.add(primary);
    }
  };
  // Enough tracks, from enough different artists: with at most maxPerArtist tracks each, a pool of
  // a few prolific artists can't fill the playlist however many tracks it holds.
  const artistsNeeded = Math.ceil((opts.wantTracks / Math.max(1, intent.maxPerArtist)) * 1.5);
  const enough = () => candidates.length >= opts.wantTracks * 4 && poolArtists.size >= artistsNeeded;

  /** An artist's own tracks from a few of its albums; the album lookups run in parallel. */
  const browseArtist = async (artist: ArtistInfo | { id: string; name: string; genres?: string[] }, albumsWanted: number): Promise<Track[]> => {
    seenArtists.add(artist.id);
    const albums = await budget.spend(() => source.getArtistAlbums(artist.id, { limit: 20 }), [] as AlbumInfo[]);
    const picked = pickAlbums(albums, albumsWanted, rng(opts.seed ^ hashString(artist.id)), !!opts.preferRecent);
    const lists = await Promise.all(picked.map((album) => budget.spend(() => source.getAlbumTracks(album.id), [] as Track[])));
    // Keep tracks where this artist is the primary artist (avoids features dominating).
    return lists.flatMap((tracks) => tracks.filter((t) => t.artists[0]?.id === artist.id || tracks.length <= 3).map((t) => withGenres(t, artist.genres ?? [], "artist")));
  };

  /** Several artists browsed in parallel, their tracks added in list order. */
  const browseMany = async (artists: ArtistInfo[], provenance: Candidate["provenance"], albumsWanted: number, via?: string) => {
    for (const a of artists) seenArtists.add(a.id);
    const results = await Promise.all(artists.map((a) => browseArtist(a, albumsWanted)));
    artists.forEach((a, i) => add(results[i]!, provenance, via ?? a.name));
  };

  // 1. Referenced artists, in parallel: each is looked up for its genres (cached), then browsed.
  const anchors = intent.anchorArtists.slice(0, 6);
  const anchorResults = await Promise.all(
    anchors.map(async (a) => {
      const info = (await budget.spend(() => source.getArtist(a.id), null)) ?? { id: a.id, name: a.name, genres: [], imageUrl: null, externalUrl: null };
      return { info, tracks: await browseArtist(info, anchors.length <= 2 ? 3 : 2) };
    }),
  );
  const anchorInfo: ArtistInfo[] = anchorResults.map((r) => r.info);
  for (const r of anchorResults) add(r.tracks, "reference-artist", r.info.name);

  // 2. Similar artists (provider-dependent).
  if (source.similarArtists) {
    for (const a of anchorInfo.slice(0, 4)) {
      if (enough()) break;
      const similar = await budget.spend(() => source.similarArtists!(a.id), [] as ArtistInfo[]);
      const fresh = shuffle(similar, random)
        .slice(0, 4)
        .filter((s) => !seenArtists.has(s.id) && !intent.excludedArtistIds.has(s.id));
      await browseMany(fresh, "similar-artist", 1, a.name);
    }
  }

  // 3. Genres: the intent's strongest genres first, then wider ones (docs/RECOMMENDATIONS.md).
  const genreOrder = Object.entries(intent.genres)
    .sort((a, b) => b[1] - a[1])
    .map(([g]) => g);
  const primaryGenres = genreOrder.slice(0, 4);
  const usable = (list: ArtistInfo[]) => list.filter((a) => !seenArtists.has(a.id) && !intent.excludedArtistIds.has(a.id));
  const browseGenre = async (g: string, artistsWanted: number, provenance: Candidate["provenance"]): Promise<number> => {
    const offset = Math.floor(random() * 2) * 10;
    let artists = await budget.spend(() => source.artistsForGenre(g, { limit: 10, offset }), [] as ArtistInfo[]);
    // A random second page varies results between playlists; fall back to the first page when it is thin.
    if (offset > 0 && usable(artists).length < 4) artists = [...artists, ...(await budget.spend(() => source.artistsForGenre(g, { limit: 10, offset: 0 }), [] as ArtistInfo[]))];
    if (enough()) return 0;
    // Each artist costs two calls (its albums, then one album's tracks): browse as many as the budget allows.
    const fresh = shuffle(usable(artists), random).slice(0, Math.min(artistsWanted, Math.floor(budget.left / 2)));
    const info = fresh.map((a) => (a.genres.length ? a : { ...a, genres: [g] }));
    await browseMany(info, provenance, 1, genreById(g)?.label);
    return info.length;
  };
  let primaryArtists = 0;
  for (const g of primaryGenres) {
    if (enough() || budget.left < 3) break;
    primaryArtists += await browseGenre(g, anchors.length === 0 ? 7 : 4, "similar-artist");
  }
  // Wider genres: always a couple for breadth; more, with more artists each, while the pool is thin
  // (an umbrella genre like "rock" may have few artists tagged with it directly).
  const thin = () => candidates.length < opts.wantTracks * 2.5 || poolArtists.size < artistsNeeded;
  const wider = widenGenres(primaryGenres, 10);
  for (const [i, g] of wider.entries()) {
    if (enough() || budget.left < 3) break;
    if (i >= 2 && !thin()) break;
    await browseGenre(g, thin() ? (primaryArtists < 3 ? 4 : 3) : 2, "genre");
  }

  // 4. Unknown terms: plain track search, in parallel.
  const empty = { tracks: [], artists: [], albums: [], playlists: [] };
  const searches = await Promise.all(intent.searchTerms.map((term) => budget.spend(() => source.search(term, ["track"], { limit: 10, lane: "bulk" }), empty)));
  for (const res of searches) add(res.tracks, "search");

  // Attach genres to anything still missing them (one artist lookup each, cached).
  const missing = candidates.filter((c) => c.track.genres.length === 0).map((c) => c.track);
  if (missing.length && budget.left > 0) {
    const enriched = await source.enrichGenres(missing);
    const byId = new Map(enriched.map((t) => [t.id, t]));
    for (const c of candidates) c.track = byId.get(c.track.id) ?? c.track;
  }

  if (candidates.length < opts.wantTracks) notes.push("The catalogue returned fewer matching tracks than hoped; the playlist may be shorter than requested.");
  return { candidates, calls: budget.calls, notes };
}
