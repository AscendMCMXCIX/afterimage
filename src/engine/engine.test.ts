import { describe, expect, it } from "vitest";
import type { GenerationRequest, PlaylistItem } from "@/lib/playlist-types";
import { DemoCatalog, demoArtistsFor, demoDb } from "@/providers/demo/catalog";
import { generatePlaylist, refreshPlaylist, replacementsFor, rebuildPlaylist } from "./pipeline";
import { parseText } from "./intent";
import { identityFit, diffPlaylists, type RotationMemory } from "./operations";
import { sequence, sequenceMetrics } from "./sequence";
import { songKey, trackKey, versionOf, baseTitle } from "./track-text";
import { findGenre, profileSimilarity } from "./genres";

const HOUR = 60 * 60_000;

function req(name: string, refs: GenerationRequest["references"], minutes = 60, advanced?: GenerationRequest["advanced"]): GenerationRequest {
  return { name, targetDurationMs: minutes * 60_000, references: refs, advanced, seed: 42 };
}

function artistRef(genre: string, i = 0) {
  const a = demoArtistsFor(genre)[i]!;
  return { kind: "artist" as const, id: a.id, label: a.name };
}

function trackRef(genre: string, i = 0) {
  const a = demoArtistsFor(genre)[i]!;
  const t = [...demoDb().tracks.values()].find((x) => x.artists[0]?.id === a.id && x.durationMs > 120_000)!;
  return { kind: "track" as const, id: t.id, label: t.title };
}

function assertQuality(items: PlaylistItem[], opts: { targetMs: number; maxPerArtist: number; genres: string[] }) {
  const total = items.reduce((s, i) => s + i.track.durationMs, 0);
  expect(Math.abs(total - opts.targetMs)).toBeLessThanOrEqual(Math.max(opts.targetMs * 0.06, 4 * 60_000));
  const songs = items.map((i) => songKey(i.track.title, i.track.artists[0]!.name));
  expect(new Set(songs).size).toBe(songs.length);
  const isrcs = items.map((i) => i.track.isrc).filter(Boolean);
  expect(new Set(isrcs).size).toBe(isrcs.length);
  const perArtist = new Map<string, number>();
  for (const i of items) perArtist.set(i.track.artists[0]!.id, (perArtist.get(i.track.artists[0]!.id) ?? 0) + 1);
  expect(Math.max(...perArtist.values())).toBeLessThanOrEqual(opts.maxPerArtist);
  expect(perArtist.size).toBeGreaterThanOrEqual(Math.min(items.length, 6));
  const profile = Object.fromEntries(opts.genres.map((g) => [g, 1 / opts.genres.length]));
  const fit = items.reduce((s, i) => s + profileSimilarity(i.track.genres, profile), 0) / items.length;
  expect(fit).toBeGreaterThanOrEqual(0.6);
  expect(sequenceMetrics(items).adjacentSameArtist).toBe(0);
}

const SCENARIOS: { name: string; genres: string[]; refs: () => GenerationRequest["references"] }[] = [
  { name: "Melodic bass", genres: ["melodic bass"], refs: () => [artistRef("melodic bass", 0), trackRef("melodic bass", 1)] },
  { name: "Dubstep", genres: ["dubstep"], refs: () => [artistRef("dubstep", 0), artistRef("dubstep", 2)] },
  { name: "Drum and bass", genres: ["drum and bass"], refs: () => [artistRef("drum and bass", 0), { kind: "text", label: "high energy dnb" }] },
  { name: "Metalcore", genres: ["metalcore"], refs: () => [trackRef("metalcore", 0), trackRef("metalcore", 3), artistRef("metalcore", 5)] },
  { name: "K-pop", genres: ["k-pop"], refs: () => [artistRef("k-pop", 0), artistRef("k-pop", 1)] },
  { name: "Electronic", genres: ["electronic", "melodic house"], refs: () => [{ kind: "genre", label: "melodic house" }, artistRef("electronic", 0)] },
  { name: "Lo-fi", genres: ["lo-fi"], refs: () => [{ kind: "text", label: "lofi beats to study to" }] },
  { name: "Alternative", genres: ["alternative rock", "indie rock"], refs: () => [artistRef("alternative rock", 0), artistRef("indie rock", 1)] },
  { name: "Mixed", genres: ["lo-fi", "k-r&b", "neo soul"], refs: () => [artistRef("lo-fi", 0), artistRef("k-r&b", 0), artistRef("neo soul", 0)] },
];

describe("generation scenarios (demo catalogue)", () => {
  for (const s of SCENARIOS) {
    it(`${s.name}: duration, no duplicates, diversity, genre fit, artist spacing`, async () => {
      const source = new DemoCatalog();
      const { draft } = await generatePlaylist({ source }, req(s.name, s.refs()));
      expect(draft.items.length).toBeGreaterThan(10);
      assertQuality(draft.items, { targetMs: HOUR, maxPerArtist: 3, genres: s.genres });
      expect(draft.summary.limitations.length).toBeGreaterThan(0);
      expect(source.calls).toBeLessThanOrEqual(80);
    });
  }

  it("includes reference tracks, locked, by default", async () => {
    const refs = [trackRef("metalcore", 0), trackRef("metalcore", 3)];
    const { draft } = await generatePlaylist({ source: new DemoCatalog() }, req("Refs", refs));
    for (const r of refs) {
      const item = draft.items.find((i) => i.track.id === r.id);
      expect(item?.locked).toBe(true);
    }
  });

  it("respects excluded artists, explicit avoidance and artist caps", async () => {
    const excluded = demoArtistsFor("hip hop")[1]!;
    const { draft } = await generatePlaylist({ source: new DemoCatalog() }, req("Clean hip hop", [artistRef("hip hop", 0), { kind: "genre", label: "hip hop" }], 45, { explicit: "avoid", excludedArtists: [{ id: excluded.id, name: excluded.name }], maxPerArtist: 1 }));
    expect(draft.items.every((i) => !i.track.explicit || i.locked)).toBe(true);
    expect(draft.items.some((i) => i.track.artists.some((a) => a.id === excluded.id))).toBe(false);
    const counts = new Map<string, number>();
    draft.items.forEach((i) => counts.set(i.track.artists[0]!.id, (counts.get(i.track.artists[0]!.id) ?? 0) + 1));
    expect(Math.max(...counts.values())).toBe(1);
  });

  it("is deterministic for a seed", async () => {
    const a = await generatePlaylist({ source: new DemoCatalog() }, req("D", [artistRef("dubstep", 1)]));
    const b = await generatePlaylist({ source: new DemoCatalog() }, req("D", [artistRef("dubstep", 1)]));
    expect(a.draft.items.map((i) => i.track.id)).toEqual(b.draft.items.map((i) => i.track.id));
  });

  it("targets short and long durations", async () => {
    for (const minutes of [20, 150]) {
      const { draft } = await generatePlaylist({ source: new DemoCatalog() }, req("Len", [artistRef("house", 0), { kind: "genre", label: "deep house" }], minutes));
      const total = draft.items.reduce((s, i) => s + i.track.durationMs, 0);
      expect(Math.abs(total - minutes * 60_000)).toBeLessThanOrEqual(Math.max(minutes * 60_000 * 0.06, 4 * 60_000));
    }
  });

  it("refuses a request with no direction", async () => {
    await expect(generatePlaylist({ source: new DemoCatalog() }, req("Empty", []))).rejects.toThrow(/Add at least one/);
  });

  it("drops disliked tracks and artists", async () => {
    const first = await generatePlaylist({ source: new DemoCatalog() }, req("F", [artistRef("trance", 0)]));
    const disliked = first.draft.items.find((i) => !i.locked)!;
    const again = await generatePlaylist({ source: new DemoCatalog(), feedback: { dislikedTrackKeys: new Set([trackKey(disliked.track)]), dislikedArtistIds: new Set(), likedTrackKeys: new Set() } }, req("F", [artistRef("trance", 0)]));
    expect(again.draft.items.some((i) => trackKey(i.track) === trackKey(disliked.track))).toBe(false);
  });
});

describe("text understanding", () => {
  it("reads genres, moods, energy and era from natural language", () => {
    const s = parseText("dark melodic dubstep for night drives, 2010s");
    expect(s.genres).toContain("melodic dubstep");
    expect(s.genres).not.toContain("dubstep");
    expect(s.moods).toEqual(expect.arrayContaining(["dark", "driving"]));
    expect(s.years).toEqual({ from: 2010, to: 2019 });
    const f = parseText("instrumental focus music, no vocals");
    expect(f.vocals).toContain("instrumental");
  });
  it("resolves genre aliases", () => {
    expect(findGenre("DnB")?.id).toBe("drum and bass");
    expect(findGenre("uk melodic dubstep")?.id).toBe("melodic dubstep");
    expect(findGenre("kpop")?.id).toBe("k-pop");
  });
});

describe("versions and duplicates", () => {
  it("classifies versions", () => {
    expect(versionOf("Song (Live at Wembley)")).toBe("live");
    expect(versionOf("Song - 2011 Remaster")).toBe("remaster");
    expect(versionOf("Song (Someone Remix)")).toBe("remix");
    expect(versionOf("Song (Acoustic)")).toBe("acoustic");
    expect(versionOf("Song")).toBe("original");
  });
  it("treats remasters and edits as the same recording but remixes as distinct", () => {
    const a = { title: "Glass Heart - Radio Edit", artists: [{ name: "X" }] };
    const b = { title: "Glass Heart (Remastered 2020)", artists: [{ name: "X" }] };
    const c = { title: "Glass Heart (Y Remix)", artists: [{ name: "X" }] };
    expect(trackKey(a)).toBe(trackKey(b));
    expect(trackKey(c)).not.toBe(trackKey(a));
    expect(baseTitle("Glass Heart (feat. Z)")).toBe("glass heart");
  });
});

describe("sequencing", () => {
  it("keeps pinned positions and separates artists", async () => {
    const { draft } = await generatePlaylist({ source: new DemoCatalog() }, req("Seq", [artistRef("drum and bass", 0), artistRef("liquid drum and bass", 0)]));
    const items = draft.items.map((i, k) => ({ ...i, pinned: k === 3 || k === 7 }));
    const pinned3 = items[3]!.track.id;
    const pinned7 = items[7]!.track.id;
    const free = items.filter((i) => !i.pinned).reverse();
    const scrambled = items.map((i) => (i.pinned ? i : free.shift()!));
    const reordered = sequence(scrambled, { seed: 1 });
    expect(reordered[3]!.track.id).toBe(pinned3);
    expect(reordered[7]!.track.id).toBe(pinned7);
    expect(new Set(reordered.map((i) => i.track.id)).size).toBe(items.length);
  });
  it("optimising flow lowers transition cost versus a shuffled order", async () => {
    const { draft } = await generatePlaylist({ source: new DemoCatalog() }, req("Mix", [artistRef("lo-fi", 0), artistRef("dubstep", 0), artistRef("ambient", 0)], 90));
    const shuffled = draft.items.slice().sort((a, b) => a.track.id.localeCompare(b.track.id));
    const opt = sequence(shuffled, { seed: 3 });
    expect(sequenceMetrics(opt).avgTransition).toBeLessThan(sequenceMetrics(shuffled).avgTransition);
  });
});

describe("smart refresh", () => {
  it("rotates about the requested share, keeps locks, avoids recycling and resists drift over many refreshes", async () => {
    const source = new DemoCatalog();
    const { draft } = await generatePlaylist({ source }, req("Managed", [artistRef("melodic bass", 0), artistRef("future bass", 0)], 60));
    let items = draft.items.map((i, k) => (k === 0 ? { ...i, locked: true } : k === 5 ? { ...i, pinned: true } : i));
    const lockedId = items[0]!.track.id;
    const pinnedId = items[5]!.track.id;
    const removedEver = new Map<string, number>();
    const addedAt = new Map<string, string>();
    const day = 86_400_000;
    const start = Date.UTC(2026, 0, 1);
    const recent: string[][] = [];
    for (let run = 0; run < 15; run++) {
      const memory: RotationMemory = { recentlyRemoved: new Set(recent.slice(-6).flat()), addedAt, churned: new Set([...removedEver].filter(([, n]) => n > 1).map(([k]) => k)) };
      const res = await refreshPlaylist({ source }, { items, identity: draft.identity, targetDurationMs: HOUR, rotationPercent: 15, memory, seed: 100 + run, now: new Date(start + run * 7 * day) });
      const expected = Math.round(items.length * 0.15);
      expect(res.removed.length).toBeLessThanOrEqual(expected + 1);
      expect(res.items.some((i) => i.track.id === lockedId)).toBe(true);
      expect(res.items[5]!.track.id).toBe(pinnedId);
      for (const a of res.added) expect(memory.recentlyRemoved.has(trackKey(a.track))).toBe(false);
      for (const r of res.removed) removedEver.set(trackKey(r.track), (removedEver.get(trackKey(r.track)) ?? 0) + 1);
      for (const a of res.added) addedAt.set(trackKey(a.track), new Date(start + run * 7 * day).toISOString());
      recent.push(res.removed.map((r) => trackKey(r.track)));
      items = res.items;
      const total = items.reduce((s, i) => s + i.track.durationMs, 0);
      expect(Math.abs(total - HOUR)).toBeLessThanOrEqual(8 * 60_000);
      expect(new Set(items.map((i) => songKey(i.track.title, i.track.artists[0]!.name))).size).toBe(items.length);
    }
    expect(identityFit(items, draft.identity)).toBeGreaterThanOrEqual(0.7);
    const diff = diffPlaylists(draft.items, items);
    expect(diff.added.length).toBeGreaterThan(0);
  });

  it("does nothing destructive when everything is locked", async () => {
    const { draft } = await generatePlaylist({ source: new DemoCatalog() }, req("Locked", [artistRef("techno", 0)], 30));
    const items = draft.items.map((i) => ({ ...i, locked: true }));
    const res = await refreshPlaylist({ source: new DemoCatalog() }, { items, identity: draft.identity, targetDurationMs: 30 * 60_000, rotationPercent: 30, memory: { recentlyRemoved: new Set(), addedAt: new Map(), churned: new Set() }, seed: 1 });
    expect(res.items.map((i) => i.track.id)).toEqual(items.map((i) => i.track.id));
  });
});

describe("replacement and rebuild", () => {
  it("suggests replacements that are new, fit the identity and leave the rest alone", async () => {
    const source = new DemoCatalog();
    const { draft } = await generatePlaylist({ source }, req("R", [artistRef("k-pop", 0)]));
    const suggestions = await replacementsFor({ source }, { items: draft.items, index: 4, identity: draft.identity, targetDurationMs: HOUR, seed: 9 });
    expect(suggestions.length).toBeGreaterThan(0);
    const present = new Set(draft.items.map((i) => trackKey(i.track)));
    for (const s of suggestions) expect(present.has(s.key)).toBe(false);
    expect(profileSimilarity(suggestions[0]!.track.genres, draft.identity.genres)).toBeGreaterThan(0.5);
  });
  it("full rebuild keeps locked tracks and mostly replaces the rest", async () => {
    const source = new DemoCatalog();
    const { draft } = await generatePlaylist({ source }, req("RB", [artistRef("indie pop", 0), artistRef("dream pop", 0)]));
    const items = draft.items.map((i, k) => (k < 2 ? { ...i, locked: true } : { ...i, locked: false }));
    const out = await rebuildPlaylist({ source }, { items, identity: draft.identity, targetDurationMs: HOUR, seed: 5 });
    for (const l of items.slice(0, 2)) expect(out.items.some((i) => i.track.id === l.track.id)).toBe(true);
    const diff = diffPlaylists(items, out.items);
    expect(diff.kept.length).toBeLessThanOrEqual(2 + Math.ceil((items.length - 2) * 0.35));
  });
});

describe("genre-only requests", () => {
  // Umbrella genres often have few artists tagged with them directly; the engine widens to their
  // neighbours and sub-genres, and keeps gathering until the pool has enough different artists.
  it.each([["rock"], ["alternative"], ["alternative rock"], ["indie"]])("%s alone fills a 45-minute playlist", async (genre) => {
    for (const seed of [1, 2, 3]) {
      const { draft } = await generatePlaylist({ source: new DemoCatalog() }, { ...req("x", [{ kind: "genre", id: genre, label: genre }], 45), seed });
      const minutes = draft.summary.durationMs / 60_000;
      expect(minutes, `${genre} seed ${seed}`).toBeGreaterThan(45 - 3);
      expect(minutes).toBeLessThan(45 + 4);
    }
  });

  it("each draft gets its own limitations list (callers may add lines)", async () => {
    const a = await generatePlaylist({ source: new DemoCatalog() }, req("a", [{ kind: "genre", id: "dubstep", label: "dubstep" }], 30));
    a.draft.summary.limitations.unshift("extra");
    const b = await generatePlaylist({ source: new DemoCatalog() }, req("b", [{ kind: "genre", id: "dubstep", label: "dubstep" }], 30));
    expect(b.draft.summary.limitations).not.toContain("extra");
  });
});

/** The demo catalogue behind network-like latency: each call waits a pseudo-random few milliseconds. */
function slowCatalog(pattern: number) {
  const inner = new DemoCatalog();
  let n = 0;
  let inFlight = 0;
  const stats = { calls: 0, peak: 0 };
  const wrap =
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      stats.calls++;
      inFlight++;
      stats.peak = Math.max(stats.peak, inFlight);
      await new Promise((r) => setTimeout(r, ((++n * 7919 + pattern * 104729) % 9) + 1));
      inFlight--;
      return fn(...args);
    };
  const source = {
    id: "demo" as const,
    search: wrap(inner.search.bind(inner)),
    getTrack: wrap(inner.getTrack.bind(inner)),
    getArtist: wrap(inner.getArtist.bind(inner)),
    getArtistAlbums: wrap(inner.getArtistAlbums.bind(inner)),
    getAlbumTracks: wrap(inner.getAlbumTracks.bind(inner)),
    artistsForGenre: wrap(inner.artistsForGenre.bind(inner)),
    enrichGenres: inner.enrichGenres.bind(inner),
  };
  return { source, stats };
}

describe("gathering under network latency", () => {
  it("looks up in parallel, and the same seed gives the same playlist whatever order responses arrive in", async () => {
    const request = () => req("Latency", [artistRef("dubstep", 0), artistRef("house", 1), trackRef("trance", 0), { kind: "genre", label: "melodic bass" }]);
    const a = slowCatalog(1);
    const b = slowCatalog(2);
    const first = await generatePlaylist({ source: a.source }, request());
    const second = await generatePlaylist({ source: b.source }, request());
    expect(second.draft.items.map((i) => i.track.id)).toEqual(first.draft.items.map((i) => i.track.id));
    expect(first.draft.items.length).toBeGreaterThan(5);
    // Sequential lookups would never overlap; parallel ones do.
    expect(a.stats.peak).toBeGreaterThan(2);
    expect(a.stats.calls).toBeGreaterThan(10);
  });
});
