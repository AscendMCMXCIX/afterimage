/*
  Demo metadata provider (curation v2): an invented catalogue for tests, the evaluation harness
  and demo mode. Every artist and recording here is fictional and labelled "demo"; ids look like
  MusicBrainz ids but are generated. It never claims to be real data.
*/

import { GENRES, genreById } from "@/engine/genres";
import type { ArtistCredit } from "../types";
import { hashString, rng } from "../random";
import type { CandidateRef, MetadataProvider, RecordingMetadata } from "./types";

const A = ["Glass", "Paper", "Velvet", "Static", "Copper", "Lantern", "Hollow", "Silver", "Northern", "Quiet", "Neon", "Amber", "Iron", "Salt", "Cinder", "Opal"];
const B = ["Harbour", "Signals", "Orchard", "Parade", "Machines", "Rooms", "Tides", "Echoes", "Arcade", "Weather", "Gardens", "Choir", "Motel", "Atlas", "Ferns", "Relay"];
const W = ["Light", "Night", "River", "Window", "Summer", "Ghost", "Stars", "Motion", "Home", "Fever", "Waves", "Dust", "Bloom", "Static", "Gold", "Shadow", "Heart", "Road", "Echo", "Rain"];

function uuid(seed: string): string {
  const r = rng(hashString(seed));
  const hex = Array.from({ length: 32 }, () => Math.floor(r() * 16).toString(16)).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

interface DemoArtist extends ArtistCredit {
  genres: string[];
  listeners: number;
  startYear: number;
}

interface DemoRecording {
  meta: RecordingMetadata;
  /** Popularity percentile 0..100 within the catalogue. */
  pct: number;
}

export interface DemoCatalogue {
  artists: DemoArtist[];
  recordings: Map<string, DemoRecording>;
}

export function buildDemoCatalogue(seed = 7, artistsPerGenre = 4, recordingsPerArtist = 6): DemoCatalogue {
  const r = rng(seed);
  const artists: DemoArtist[] = [];
  const recordings = new Map<string, DemoRecording>();
  for (const g of GENRES) {
    for (let i = 0; i < artistsPerGenre; i++) {
      const name = `${A[Math.floor(r() * A.length)]} ${B[Math.floor(r() * B.length)]}`;
      const secondary = g.neighbours[Math.floor(r() * g.neighbours.length)];
      const artist: DemoArtist = { mbid: uuid(`artist:${g.id}:${i}`), name: `${name} (demo)`, genres: secondary && r() < 0.6 ? [g.id, secondary] : [g.id], listeners: Math.floor(10 ** (2 + r() * 4)), startYear: 1965 + Math.floor(r() * 58) };
      artists.push(artist);
      for (let k = 0; k < recordingsPerArtist; k++) {
        const mbid = uuid(`rec:${artist.mbid}:${k}`);
        const title = `${W[Math.floor(r() * W.length)]} ${W[Math.floor(r() * W.length)]}`;
        const year = Math.min(2026, artist.startYear + Math.floor(r() * 12));
        const tags = artist.genres.map((id, idx) => ({ name: genreById(id)?.label.toLowerCase() ?? id, count: idx === 0 ? 3 + Math.floor(r() * 5) : 1 + Math.floor(r() * 2), level: "artist" as const }));
        if (g.vocal < 0.2 && r() < 0.7) tags.push({ name: "instrumental", count: 2, level: "artist" });
        const listeners = Math.max(1, Math.floor(artist.listeners * (0.05 + r() * 0.6)));
        const isrc = r() < 0.85 ? `XX${"DEM".padEnd(3, "O")}${String(year).slice(2)}${String(Math.floor(r() * 1e5)).padStart(5, "0")}` : null;
        recordings.set(mbid, {
          pct: 0,
          meta: {
            recording: { mbid, title, artists: [{ mbid: artist.mbid, name: artist.name }], isrcs: isrc ? [isrc] : [], lengthMs: 150_000 + Math.floor(r() * 180_000), year },
            tags,
            listeners,
            source: "demo",
            licence: "n/a",
            tagLicence: "n/a",
            fetchedAt: "2026-01-01T00:00:00.000Z",
          },
        });
      }
    }
  }
  const sorted = [...recordings.values()].sort((a, b) => (a.meta.listeners ?? 0) - (b.meta.listeners ?? 0));
  sorted.forEach((rec, i) => (rec.pct = Math.round((i / Math.max(1, sorted.length - 1)) * 100)));
  return { artists, recordings };
}

export function demoProvider(catalogue: DemoCatalogue = buildDemoCatalogue()): MetadataProvider {
  const byArtist = new Map<string, DemoRecording[]>();
  for (const rec of catalogue.recordings.values()) {
    const a = rec.meta.recording.artists[0]?.mbid ?? "";
    byArtist.set(a, [...(byArtist.get(a) ?? []), rec]);
  }
  const inBand = (rec: DemoRecording, [lo, hi]: [number, number]) => rec.pct >= lo && rec.pct <= hi;
  return {
    source: "demo",
    async candidatesForTags(tags, { count, popularity }) {
      const want = new Set(tags.map((t) => t.toLowerCase()));
      const out: CandidateRef[] = [];
      for (const rec of catalogue.recordings.values()) if (inBand(rec, popularity) && rec.meta.tags.some((t) => want.has(t.name))) out.push({ mbid: rec.meta.recording.mbid, via: `tag:${tags.join("|")}` });
      return out.slice(0, count);
    },
    async candidatesNearArtist(mbid, { count, popularity }) {
      const artist = catalogue.artists.find((a) => a.mbid === mbid);
      if (!artist) return [];
      const similar = catalogue.artists.filter((a) => a.mbid !== mbid && a.genres.some((g) => artist.genres.includes(g) || genreById(artist.genres[0] ?? "")?.neighbours.includes(g))).slice(0, 8);
      const out: CandidateRef[] = [];
      for (const rec of byArtist.get(mbid) ?? []) out.push({ mbid: rec.meta.recording.mbid, via: `artist:${mbid}` });
      for (const a of similar) for (const rec of (byArtist.get(a.mbid) ?? []).filter((x) => inBand(x, popularity)).slice(0, 3)) out.push({ mbid: rec.meta.recording.mbid, via: `near-artist:${mbid}` });
      return out.slice(0, count);
    },
    async recordings(mbids) {
      const out = new Map<string, RecordingMetadata>();
      for (const m of mbids) {
        const rec = catalogue.recordings.get(m);
        if (rec) out.set(m, rec.meta);
      }
      return out;
    },
    async searchArtists(query, limit = 8) {
      const q = query.toLowerCase().trim();
      return catalogue.artists.filter((a) => a.name.toLowerCase().includes(q)).slice(0, limit).map((a) => ({ mbid: a.mbid, name: a.name }));
    },
  };
}
