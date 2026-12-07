import "server-only";
import type { Track } from "@/lib/playlist-types";
import { genreById } from "@/engine/genres";
import type { AlbumInfo, ArtistInfo, CatalogSource, SearchResults } from "@/providers/types";
import { TtlCache } from "./cache";
import { spotifyFetch } from "./http";
import { mapAlbum, mapArtist, mapTrack, type SpAlbum, type SpArtist, type SpTrack } from "./map";

/*
  Spotify catalogue reads, with the limits that apply to new apps since February 2026: search at
  most 10 per page, artist albums at most 10 per page, single-item lookups only (no batch "get
  several"), no top tracks, related artists or recommendations, and artist genres often empty.
  Results are cached in memory briefly to avoid repeated calls.
*/
const H = 60 * 60 * 1000;
const artistCache = new TtlCache<ArtistInfo>();
const albumListCache = new TtlCache<AlbumInfo[]>();
const albumTracksCache = new TtlCache<Track[]>();
const trackCache = new TtlCache<Track>();
const searchCache = new TtlCache<SearchResults>(500);

export class SpotifyCatalog implements CatalogSource {
  readonly id = "spotify" as const;
  constructor(private readonly token: () => Promise<string>, private readonly onUnauthorized?: () => Promise<string>) {}

  private async get<T>(path: string, operation: string): Promise<T> {
    return spotifyFetch<T>(path, { token: await this.token(), operation, onUnauthorized: this.onUnauthorized });
  }

  async search(query: string, types: ("track" | "artist" | "album")[], opts: { limit?: number; offset?: number } = {}): Promise<SearchResults> {
    const q = query.trim().slice(0, 200);
    const empty: SearchResults = { tracks: [], artists: [], albums: [], playlists: [] };
    if (!q) return empty;
    const limit = Math.min(10, Math.max(1, opts.limit ?? 10));
    const offset = Math.max(0, Math.min(990, opts.offset ?? 0));
    const key = `${types.join(",")}|${limit}|${offset}|${q.toLowerCase()}`;
    const hit = searchCache.get(key);
    if (hit) return hit;
    const params = new URLSearchParams({ q, type: types.join(","), limit: String(limit), offset: String(offset) });
    const json = await this.get<{ tracks?: { items: SpTrack[] }; artists?: { items: SpArtist[] }; albums?: { items: SpAlbum[] } }>(`/search?${params}`, "search");
    const res: SearchResults = {
      tracks: (json.tracks?.items ?? []).map((t) => mapTrack(t)).filter((t): t is Track => !!t),
      artists: (json.artists?.items ?? []).filter(Boolean).map(mapArtist),
      albums: (json.albums?.items ?? []).filter(Boolean).map(mapAlbum),
      playlists: [],
    };
    searchCache.set(key, res, 10 * 60 * 1000);
    return res;
  }

  async getTrack(id: string): Promise<Track | null> {
    const hit = trackCache.get(id);
    if (hit) return hit;
    const t = mapTrack(await this.get<SpTrack>(`/tracks/${encodeURIComponent(id)}`, "track"));
    if (t) trackCache.set(id, t, 6 * H);
    return t;
  }

  async getArtist(id: string): Promise<ArtistInfo | null> {
    const hit = artistCache.get(id);
    if (hit) return hit;
    const a = mapArtist(await this.get<SpArtist>(`/artists/${encodeURIComponent(id)}`, "artist"));
    artistCache.set(id, a, 12 * H);
    return a;
  }

  async getArtistAlbums(id: string, opts: { limit?: number } = {}): Promise<AlbumInfo[]> {
    const hit = albumListCache.get(id);
    if (hit) return hit;
    const out: AlbumInfo[] = [];
    // Two pages of 10 at most: the newest releases plus older ones, enough to pick representative albums.
    const pages = Math.min(2, Math.ceil((opts.limit ?? 20) / 10));
    for (let p = 0; p < pages; p++) {
      const params = new URLSearchParams({ include_groups: "album,single", limit: "10", offset: String(p * 10) });
      const json = await this.get<{ items: SpAlbum[]; next: string | null }>(`/artists/${encodeURIComponent(id)}/albums?${params}`, "artist_albums");
      out.push(...json.items.map(mapAlbum));
      if (!json.next) break;
    }
    albumListCache.set(id, out, 6 * H);
    return out;
  }

  async getAlbumTracks(id: string): Promise<Track[]> {
    const hit = albumTracksCache.get(id);
    if (hit) return hit;
    const album = await this.get<SpAlbum>(`/albums/${encodeURIComponent(id)}`, "album");
    const tracks = (album.tracks?.items ?? []).map((t) => mapTrack(t, album)).filter((t): t is Track => !!t);
    albumTracksCache.set(id, tracks, 12 * H);
    return tracks;
  }

  async artistsForGenre(genreId: string, opts: { limit?: number; offset?: number } = {}): Promise<ArtistInfo[]> {
    const label = genreById(genreId)?.id ?? genreId;
    // Spotify's genre: filter; artists without genre data simply don't match, so results can be sparse.
    const res = await this.search(`genre:"${label.replace(/"/g, "")}"`, ["artist"], opts);
    return res.artists.map((a) => (a.genres.length ? a : { ...a, genres: [genreId] }));
  }

  async enrichGenres(tracks: Track[]): Promise<Track[]> {
    const out: Track[] = [];
    const lookups = new Map<string, ArtistInfo | null>();
    for (const t of tracks) {
      if (t.genres.length) {
        out.push(t);
        continue;
      }
      const aid = t.artists[0]?.id;
      if (!aid) {
        out.push(t);
        continue;
      }
      if (!lookups.has(aid) && lookups.size < 25) lookups.set(aid, await this.getArtist(aid).catch(() => null));
      const genres = lookups.get(aid)?.genres ?? [];
      out.push(genres.length ? { ...t, genres, genreSource: "artist" } : t);
    }
    return out;
  }
}
