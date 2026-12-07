import type { Track } from "@/lib/playlist-types";
import { genreById, GENRES } from "@/engine/genres";
import { hashString, rng } from "@/engine/random";
import { normaliseText } from "@/engine/track-text";
import type { AlbumInfo, ArtistInfo, CatalogSource, SearchResults } from "../types";

/*
  The demo catalogue: an entirely fictional music library generated deterministically, used for
  automated tests, engine quality evaluation and local demo mode. Every artist, album and track in
  it is invented; the interface always labels it "Demo catalogue". It is never shown as Spotify data.
*/

const DEMO_GENRES = [
  "melodic bass", "melodic dubstep", "dubstep", "riddim", "future bass", "color bass", "chillstep",
  "drum and bass", "liquid drum and bass", "neurofunk", "jump up",
  "metalcore", "melodic metalcore", "post-hardcore", "deathcore", "djent",
  "k-pop", "k-pop girl group", "k-pop boy group", "k-r&b",
  "house", "deep house", "melodic house", "melodic techno", "techno", "progressive house", "trance", "synthwave", "electronic", "downtempo",
  "lo-fi", "lo-fi hip hop", "chillhop", "ambient",
  "alternative rock", "indie rock", "indie pop", "dream pop", "shoegaze", "post-rock", "emo", "pop punk",
  "pop", "dance pop", "synth-pop", "hip hop", "trap", "r&b", "neo soul", "jazz", "neoclassical", "folk", "indie folk",
  "reggaeton", "afrobeats", "j-pop",
];

const SYL_A = ["Ae", "Bry", "Cal", "Dov", "El", "Fen", "Gal", "Hal", "Is", "Jun", "Kai", "Lum", "Mor", "Nyx", "Or", "Pell", "Quin", "Ros", "Sol", "Tam", "Ul", "Vey", "Wren", "Xan", "Yor", "Zel", "Mira", "Ost", "Rhee", "Sava"];
const SYL_B = ["ra", "lin", "dor", "vex", "ane", "is", "mere", "oth", "ix", "ven", "ara", "ell", "una", "ko", "ze", "ry", "wyn", "sto", "lo", "nia"];
const BAND_A = ["Glass", "Paper", "Hollow", "Silver", "Northern", "Quiet", "Static", "Velvet", "Iron", "Amber", "Tidal", "Distant", "Neon", "Ashen", "Lunar", "Signal", "Winter", "Copper", "Saint", "Faded"];
const BAND_B = ["Harbour", "Lanterns", "Engines", "Orchard", "Season", "Machines", "Tides", "Avenue", "Choir", "Parade", "Cities", "Rooms", "Satellites", "Pilots", "Gardens", "Hearts", "Wolves", "Signals", "Islands", "Ghosts"];
const WORD_A = ["Midnight", "Glass", "Falling", "Golden", "Electric", "Hollow", "Bright", "Silent", "Crimson", "Endless", "Paper", "Velvet", "Burning", "Distant", "Fading", "Northern", "Broken", "Lucid", "Frozen", "Wild", "Neon", "Gravity", "Ocean", "Signal", "Static", "Summer", "Winter", "Shadow", "Echo", "Parallel"];
const WORD_B = ["Lights", "Horizon", "Heart", "Skyline", "Dreams", "Rain", "Fire", "Waves", "Memory", "Garden", "City", "Motion", "Satellite", "Mirror", "Season", "Signal", "Ghost", "River", "Pulse", "Tide", "Bloom", "Runaway", "Orbit", "Weather", "Afterglow", "Daylight", "Voices", "Colours", "Paradise", "Static"];

const DURATION: Record<string, [number, number]> = {
  bass: [190, 260], dnb: [230, 330], metal: [190, 260], punk: [160, 220], kpop: [180, 220], house: [200, 360], techno: [300, 420], trance: [240, 420],
  electronic: [200, 300], ambient: [140, 420], rock: [200, 280], pop: [170, 230], hiphop: [150, 230], rnb: [180, 250], jazz: [240, 420], classical: [150, 360], folk: [180, 260], latin: [170, 230], world: [170, 240], jpop: [190, 260],
};

interface DemoArtist extends ArtistInfo {
  primary: string;
}

interface Db {
  artists: Map<string, DemoArtist>;
  albums: Map<string, AlbumInfo & { trackIds: string[] }>;
  tracks: Map<string, Track>;
  byGenre: Map<string, string[]>;
}

let cached: Db | null = null;

function pick<T>(arr: T[], r: () => number): T {
  return arr[Math.floor(r() * arr.length)]!;
}

function artistName(r: () => number, family: string): string {
  if (family === "metal" || family === "rock" || family === "punk") return `${pick(BAND_A, r)} ${pick(BAND_B, r)}`;
  if (family === "kpop") return `${pick(SYL_A, r).toUpperCase()}${pick(SYL_B, r).toUpperCase()}`;
  return `${pick(SYL_A, r)}${pick(SYL_B, r)}`;
}

export function demoDb(): Db {
  if (cached) return cached;
  const r = rng(20261207);
  const artists = new Map<string, DemoArtist>();
  const albums = new Map<string, AlbumInfo & { trackIds: string[] }>();
  const tracks = new Map<string, Track>();
  const byGenre = new Map<string, string[]>();
  const usedNames = new Set<string>();
  let isrcN = 1000;

  for (const gid of DEMO_GENRES) {
    const g = genreById(gid)!;
    for (let a = 0; a < 9; a++) {
      let name = artistName(r, g.family);
      while (usedNames.has(name)) name = artistName(r, g.family);
      usedNames.add(name);
      const id = `dart_${hashString(`${gid}:${a}:${name}`).toString(36)}`;
      const second = r() < 0.6 ? g.neighbours.filter((n) => DEMO_GENRES.includes(n))[Math.floor(r() * 3)] : undefined;
      const genres = second && second !== gid ? [gid, second] : [gid];
      const artist: DemoArtist = { id, name, genres, primary: gid, imageUrl: null, externalUrl: null };
      artists.set(id, artist);
      for (const gg of genres) byGenre.set(gg, [...(byGenre.get(gg) ?? []), id]);

      const [dMin, dMax] = DURATION[g.family] ?? [180, 260];
      const releaseCount = 3;
      for (let rel = 0; rel < releaseCount; rel++) {
        const isSingle = rel === releaseCount - 1;
        const year = 2008 + Math.floor(r() * 18) + (rel === 0 ? 1 : 0);
        const albumId = `dalb_${hashString(`${id}:${rel}`).toString(36)}`;
        const albumName = isSingle ? "" : `${pick(WORD_A, r)} ${pick(WORD_B, r)}`;
        const count = isSingle ? 2 : 7 + Math.floor(r() * 4);
        const trackIds: string[] = [];
        const titles: string[] = [];
        for (let t = 0; t < count; t++) {
          let title = `${pick(WORD_A, r)} ${pick(WORD_B, r)}`;
          if (!isSingle && t === 0 && r() < 0.35) title = "Intro";
          const isrc = `ZZ-DEM-${String(isrcN++).padStart(6, "0")}`;
          const durationMs = (title === "Intro" ? 50 + Math.floor(r() * 40) : dMin + Math.floor(r() * (dMax - dMin))) * 1000;
          const explicitP = g.family === "hiphop" ? 0.6 : g.family === "metal" || g.family === "punk" ? 0.3 : 0.08;
          const tid = `dtrk_${hashString(`${albumId}:${t}`).toString(36)}`;
          titles.push(title);
          tracks.set(tid, {
            id: tid,
            provider: "demo",
            title,
            artists: r() < 0.12 ? [{ id, name }, ...pickFeature(artists, gid, id, r)] : [{ id, name }],
            album: { id: albumId, name: albumName || title, releaseYear: year, imageUrl: null, type: isSingle ? "single" : "album" },
            durationMs,
            explicit: r() < explicitP,
            isrc,
            popularity: Math.floor(r() * 90) + 5,
            genres,
            genreSource: "artist",
            externalUrl: null,
          });
          trackIds.push(tid);
        }
        // A single that re-releases an album track (same recording, same ISRC) and a remix: duplicate-detection cases.
        if (isSingle && albums.size > 0) {
          const prevAlbum = [...albums.values()].reverse().find((al) => al.artists[0]?.id === id && al.type === "album");
          const src = prevAlbum ? tracks.get(prevAlbum.trackIds[1] ?? prevAlbum.trackIds[0]!) : undefined;
          if (src && trackIds[0]) {
            const t0 = tracks.get(trackIds[0])!;
            tracks.set(trackIds[0], { ...t0, title: src.title, isrc: src.isrc, durationMs: src.durationMs - 20_000 });
            const t1 = tracks.get(trackIds[1]!)!;
            tracks.set(trackIds[1]!, { ...t1, title: `${src.title} (${pick(SYL_A, r)}${pick(SYL_B, r)} Remix)`, isrc: `ZZ-DEM-${String(isrcN++).padStart(6, "0")}` });
          }
        }
        albums.set(albumId, {
          id: albumId,
          name: albumName || tracks.get(trackIds[0]!)!.title,
          artists: [{ id, name }],
          releaseYear: year,
          type: isSingle ? "single" : "album",
          imageUrl: null,
          totalTracks: trackIds.length,
          externalUrl: null,
          trackIds,
        });
        for (const tid of trackIds) {
          const t = tracks.get(tid)!;
          tracks.set(tid, { ...t, album: { ...t.album, name: albums.get(albumId)!.name } });
        }
      }
    }
  }
  cached = { artists, albums, tracks, byGenre };
  return cached;
}

function pickFeature(artists: Map<string, DemoArtist>, genre: string, self: string, r: () => number): { id: string; name: string }[] {
  const same = [...artists.values()].filter((a) => a.primary === genre && a.id !== self);
  if (!same.length) return [];
  const f = pick(same, r);
  return [{ id: f.id, name: f.name }];
}

function matches(text: string, q: string): boolean {
  const t = normaliseText(text);
  return normaliseText(q)
    .split(" ")
    .every((w) => t.includes(w));
}

/** CatalogSource over the demo catalogue. Mirrors Spotify's current limits (search returns at most 10 per call). */
export class DemoCatalog implements CatalogSource {
  readonly id = "demo" as const;
  calls = 0;

  async search(query: string, types: ("track" | "artist" | "album")[], opts: { limit?: number; offset?: number } = {}): Promise<SearchResults> {
    this.calls++;
    const db = demoDb();
    const limit = Math.min(10, opts.limit ?? 10);
    const offset = opts.offset ?? 0;
    const q = query.trim();
    const res: SearchResults = { tracks: [], artists: [], albums: [], playlists: [] };
    if (!q) return res;
    if (types.includes("artist")) res.artists = [...db.artists.values()].filter((a) => matches(a.name, q) || a.genres.some((g) => matches(g, q))).slice(offset, offset + limit).map(stripArtist);
    if (types.includes("track")) res.tracks = [...db.tracks.values()].filter((t) => matches(`${t.title} ${t.artists.map((a) => a.name).join(" ")}`, q)).slice(offset, offset + limit);
    if (types.includes("album")) res.albums = [...db.albums.values()].filter((a) => matches(`${a.name} ${a.artists[0]?.name}`, q)).slice(offset, offset + limit).map(stripAlbum);
    return res;
  }

  async getTrack(id: string) {
    this.calls++;
    return demoDb().tracks.get(id) ?? null;
  }

  async getArtist(id: string) {
    this.calls++;
    const a = demoDb().artists.get(id);
    return a ? stripArtist(a) : null;
  }

  async getArtistAlbums(id: string, opts: { limit?: number } = {}) {
    this.calls++;
    return [...demoDb().albums.values()].filter((a) => a.artists[0]?.id === id).slice(0, opts.limit ?? 20).map(stripAlbum);
  }

  async getAlbumTracks(id: string) {
    this.calls++;
    const al = demoDb().albums.get(id);
    return al ? al.trackIds.map((t) => demoDb().tracks.get(t)!) : [];
  }

  async artistsForGenre(genreId: string, opts: { limit?: number; offset?: number } = {}) {
    this.calls++;
    const ids = demoDb().byGenre.get(genreId) ?? [];
    const offset = opts.offset ?? 0;
    return ids.slice(offset, offset + Math.min(10, opts.limit ?? 10)).map((id) => stripArtist(demoDb().artists.get(id)!));
  }

  async similarArtists(id: string) {
    this.calls++;
    const db = demoDb();
    const a = db.artists.get(id);
    if (!a) return [];
    const g = genreById(a.primary);
    const pool = [...(db.byGenre.get(a.primary) ?? []), ...(g?.neighbours.flatMap((n) => db.byGenre.get(n) ?? []) ?? [])];
    return [...new Set(pool)].filter((x) => x !== id).slice(0, 10).map((x) => stripArtist(db.artists.get(x)!));
  }

  async enrichGenres(tracks: Track[]) {
    const db = demoDb();
    return tracks.map((t) => (t.genres.length ? t : { ...t, genres: db.artists.get(t.artists[0]?.id ?? "")?.genres ?? [], genreSource: "artist" as const }));
  }
}

function stripArtist(a: DemoArtist): ArtistInfo {
  return { id: a.id, name: a.name, genres: a.genres, imageUrl: a.imageUrl, externalUrl: a.externalUrl };
}

function stripAlbum(a: AlbumInfo & { trackIds?: string[] }): AlbumInfo {
  const { trackIds: _t, ...rest } = a;
  return rest;
}

/** Demo artists for a genre id (tests and seeded examples). */
export function demoArtistsFor(genreId: string): ArtistInfo[] {
  return (demoDb().byGenre.get(genreId) ?? []).map((id) => stripArtist(demoDb().artists.get(id)!));
}

export const DEMO_GENRE_IDS = DEMO_GENRES.filter((g) => GENRES.some((x) => x.id === g));
