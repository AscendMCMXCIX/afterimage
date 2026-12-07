/*
  Catalogue wrappers for the quality harness (scripts/eval/run.ts). They change nothing in the
  engine: they sit between it and the demo catalogue to
    - count every CatalogSource method call (budgeted or not),
    - optionally add a seeded 5-40 ms delay per call (network-like latency, responses out of order),
    - optionally make the demo catalogue look more like Spotify for new apps ("spotify-like" mode):
      no similarArtists, popularity null, tracks returned without genres (genreSource "none"), and
      genres blanked on about 40% of artists (seeded). Blanked artists also drop out of genre search,
      as artists without genre data do on Spotify, and enrichGenres looks artists up one call each
      (first 25 distinct primary artists), as src/server/spotify/catalog.ts does.
*/
import type { Track } from "../../src/lib/playlist-types";
import type { AlbumInfo, ArtistInfo, CatalogSource, SearchResults } from "../../src/providers/types";
import { DemoCatalog, demoDb } from "../../src/providers/demo/catalog";
import { hashString, rng } from "../../src/engine/random";
import { normaliseText } from "../../src/engine/track-text";

export type CatalogMode = "demo" | "spotify-like";

export interface SourceOptions {
  mode: CatalogMode;
  /** Seed for the simulated latency; omit for no latency. */
  latencySeed?: number;
  /** Seed for which artists lose their genres in spotify-like mode. */
  blankSeed?: number;
  /** Share of artists whose genres are blanked in spotify-like mode. */
  blankShare?: number;
}

export const METHODS = ["search", "getTrack", "getArtist", "getArtistAlbums", "getAlbumTracks", "artistsForGenre", "similarArtists", "enrichGenres"] as const;
export type Method = (typeof METHODS)[number];

/** True when an artist's genres are blanked in spotify-like mode (stable per artist and seed). */
export function isBlanked(artistId: string, blankSeed = 1, share = 0.4): boolean {
  return (hashString(`${blankSeed}:${artistId}`) % 1000) / 1000 < share;
}

function matches(text: string, q: string): boolean {
  const t = normaliseText(text);
  return normaliseText(q)
    .split(" ")
    .every((w) => t.includes(w));
}

/** A CatalogSource over the demo catalogue that counts calls and can add latency and Spotify-like gaps. */
export class EvalSource implements CatalogSource {
  readonly id = "demo" as const;
  readonly counts: Record<Method, number> = { search: 0, getTrack: 0, getArtist: 0, getArtistAlbums: 0, getAlbumTracks: 0, artistsForGenre: 0, similarArtists: 0, enrichGenres: 0 };
  /** getArtist calls made from inside enrichGenres (outside the engine's budget by construction). */
  enrichLookups = 0;
  similarArtists?: (id: string) => Promise<ArtistInfo[]>;
  private readonly inner = new DemoCatalog();
  private readonly delay: (() => number) | null;
  private readonly spotifyLike: boolean;
  private readonly blankSeed: number;
  private readonly blankShare: number;

  constructor(opts: SourceOptions) {
    this.spotifyLike = opts.mode === "spotify-like";
    this.blankSeed = opts.blankSeed ?? 1;
    this.blankShare = opts.blankShare ?? 0.4;
    this.delay = opts.latencySeed === undefined ? null : rng(opts.latencySeed);
    if (!this.spotifyLike) this.similarArtists = (id) => this.call("similarArtists", () => this.inner.similarArtists(id));
  }

  get totalCalls(): number {
    // enrichGenres itself is not a provider request; the lookups it makes are counted under getArtist.
    return METHODS.filter((m) => m !== "enrichGenres").reduce((s, m) => s + this.counts[m], 0);
  }

  private async call<T>(method: Method, fn: () => Promise<T>): Promise<T> {
    this.counts[method]++;
    if (this.delay) {
      const ms = 5 + Math.floor(this.delay() * 36);
      await new Promise((r) => setTimeout(r, ms));
    }
    return fn();
  }

  private blank(artistId: string): boolean {
    return this.spotifyLike && isBlanked(artistId, this.blankSeed, this.blankShare);
  }

  private artist(a: ArtistInfo): ArtistInfo {
    return this.blank(a.id) ? { ...a, genres: [] } : a;
  }

  private track(t: Track): Track {
    if (!this.spotifyLike) return t;
    return { ...t, genres: [], genreSource: "none", popularity: null };
  }

  search(query: string, types: ("track" | "artist" | "album")[], opts: { limit?: number; offset?: number } = {}): Promise<SearchResults> {
    return this.call("search", async () => {
      if (!this.spotifyLike) return this.inner.search(query, types, opts);
      const res = await this.inner.search(query, types.filter((t) => t !== "artist"), opts);
      const out: SearchResults = { ...res, tracks: res.tracks.map((t) => this.track(t)) };
      if (types.includes("artist")) {
        const limit = Math.min(10, opts.limit ?? 10);
        const offset = opts.offset ?? 0;
        const q = query.trim();
        out.artists = q
          ? [...demoDb().artists.values()]
              .map((a) => this.artist({ id: a.id, name: a.name, genres: a.genres, imageUrl: null, externalUrl: null }))
              .filter((a) => matches(a.name, q) || a.genres.some((g) => matches(g, q)))
              .slice(offset, offset + limit)
          : [];
      }
      return out;
    });
  }

  getTrack(id: string): Promise<Track | null> {
    return this.call("getTrack", async () => {
      const t = await this.inner.getTrack(id);
      return t ? this.track(t) : null;
    });
  }

  getArtist(id: string): Promise<ArtistInfo | null> {
    return this.call("getArtist", async () => {
      const a = await this.inner.getArtist(id);
      return a ? this.artist(a) : null;
    });
  }

  getArtistAlbums(id: string, opts: { limit?: number } = {}): Promise<AlbumInfo[]> {
    return this.call("getArtistAlbums", () => this.inner.getArtistAlbums(id, opts));
  }

  getAlbumTracks(id: string): Promise<Track[]> {
    return this.call("getAlbumTracks", async () => (await this.inner.getAlbumTracks(id)).map((t) => this.track(t)));
  }

  artistsForGenre(genreId: string, opts: { limit?: number; offset?: number } = {}): Promise<ArtistInfo[]> {
    return this.call("artistsForGenre", async () => {
      if (!this.spotifyLike) return this.inner.artistsForGenre(genreId, opts);
      // Artists without genre data never match a genre search.
      const db = demoDb();
      const ids = (db.byGenre.get(genreId) ?? []).filter((id) => !this.blank(id));
      const offset = opts.offset ?? 0;
      return ids.slice(offset, offset + Math.min(10, opts.limit ?? 10)).map((id) => {
        const a = db.artists.get(id)!;
        return { id: a.id, name: a.name, genres: a.genres, imageUrl: null, externalUrl: null };
      });
    });
  }

  async enrichGenres(tracks: Track[]): Promise<Track[]> {
    this.counts.enrichGenres++;
    if (!this.spotifyLike) return this.inner.enrichGenres(tracks);
    const ids: string[] = [];
    for (const t of tracks) {
      const aid = t.artists[0]?.id;
      if (!t.genres.length && aid && !ids.includes(aid) && ids.length < 25) ids.push(aid);
    }
    this.enrichLookups += ids.length;
    const found = await Promise.all(ids.map((id) => this.getArtist(id)));
    const lookups = new Map(ids.map((id, i) => [id, found[i]] as const));
    return tracks.map((t) => {
      if (t.genres.length) return t;
      const genres = lookups.get(t.artists[0]?.id ?? "")?.genres ?? [];
      return genres.length ? { ...t, genres, genreSource: "artist" as const } : t;
    });
  }
}
