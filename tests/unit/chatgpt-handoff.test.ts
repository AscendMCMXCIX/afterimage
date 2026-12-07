import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildBrief, HANDOFF_FORMAT, tracksToAsk } from "@/lib/creative/brief";
import { MAX_ANSWER_CHARS, parseAnswer } from "@/lib/creative/answer";
import type { Reference } from "@/lib/playlist-types";
import { DemoCatalog, demoDb } from "@/providers/demo/catalog";
import { draftFromAnswer, matchSuggestions, selectMatched } from "@/server/creative/handoff";
import { matchRecording } from "@/curation/match/catalogue";
import type { CatalogSource } from "@/providers/types";
import type { Track } from "@/lib/playlist-types";

const MBID = "a74b1b7f-71a5-4011-9441-d0b5e4122711";
const SPOTIFY_ID = "4Z8W4fKeB5YxbusRsdQVPb";

describe("ChatGPT brief: only user-entered and open-data references", () => {
  const refs: Reference[] = [
    { kind: "text", label: "rainy sunday\nmorning coffee" },
    { kind: "genre", label: "Indie Folk" },
    { kind: "mood", label: "nocturnal" },
    { kind: "artist", id: MBID, label: "Radiohead", source: "musicbrainz" },
    { kind: "artist", id: SPOTIFY_ID, label: "Spotify Artist Name" },
    { kind: "track", id: "6rqhFgbbKwnb9MLmUQDhG6", label: "Spotify Track Title", sublabel: "Someone" },
    { kind: "playlist", id: "37i9dQZF1DXcBWIGoYBM5M", label: "My Spotify Playlist" },
    { kind: "album", id: "1DFixLWuPkv3KT3TnV35m3", label: "Spotify Album" },
  ];

  it("includes the description, genres, moods and MusicBrainz artists", () => {
    const b = buildBrief({ mode: "create", name: "Sunday", targetDurationMs: 60 * 60_000, references: refs, advanced: { energy: 2, explicit: "avoid", maxPerArtist: 2, yearFrom: 1995, yearTo: 2010, vocals: "vocal" } });
    expect(b.text).toContain("rainy sunday morning coffee");
    expect(b.text).toContain("Radiohead");
    expect(b.text).toContain("late night");
    expect(b.text).toContain("Energy: 2");
    expect(b.text).toContain("No explicit tracks");
    expect(b.text).toContain("1995–2010");
    expect(b.text).toContain(HANDOFF_FORMAT);
    expect(b.text).toContain("called 'Sunday'");
  });

  it("never includes anything picked from Spotify, and lists it as withheld", () => {
    const b = buildBrief({ mode: "create", name: "Sunday", targetDurationMs: 60 * 60_000, references: refs, advanced: { excludedArtists: [{ id: SPOTIFY_ID, name: "Excluded Spotify Artist" }, { id: MBID, name: "Excluded Open Artist" }] } });
    for (const leaked of ["Spotify Artist Name", "Spotify Track Title", "Someone", "My Spotify Playlist", "Spotify Album", "Excluded Spotify Artist", SPOTIFY_ID, "6rqhFgbbKwnb9MLmUQDhG6"]) expect(b.text).not.toContain(leaked);
    expect(b.text).toContain("Excluded Open Artist");
    expect(b.withheld.map((w) => w.label)).toEqual(expect.arrayContaining(["Artist: Spotify Artist Name", "Track: Spotify Track Title", "Playlist: My Spotify Playlist", "Album: Spotify Album", "Excluded artist: Excluded Spotify Artist"]));
  });

  it("drops a playlist name made from a Spotify pick", () => {
    const b = buildBrief({ mode: "create", name: "Spotify Artist Name and beyond", targetDurationMs: 30 * 60_000, references: refs });
    expect(b.text).not.toContain("Spotify Artist Name");
    expect(b.withheld.some((w) => w.label.startsWith("Playlist name"))).toBe(true);
  });

  it("an artist claiming MusicBrainz without a MusicBrainz id is withheld", () => {
    const b = buildBrief({ mode: "create", name: "x", targetDurationMs: 30 * 60_000, references: [{ kind: "artist", id: SPOTIFY_ID, label: "Fake Open", source: "musicbrainz" }] });
    expect(b.text).not.toContain("Fake Open");
  });

  it("demo artists stand in for open data only in demo mode", () => {
    const r: Reference[] = [{ kind: "artist", id: "dart_1", label: "Demo Band" }];
    expect(buildBrief({ mode: "create", name: "x", targetDurationMs: 30 * 60_000, references: r, demo: true }).text).toContain("Demo Band");
    expect(buildBrief({ mode: "create", name: "x", targetDurationMs: 30 * 60_000, references: r }).text).not.toContain("Demo Band");
  });

  it("asks for enough tracks to fill the length, within a cap", () => {
    expect(tracksToAsk({ mode: "create", targetDurationMs: 60 * 60_000 })).toBe(24);
    expect(tracksToAsk({ mode: "create", targetDurationMs: 10 * 60 * 60_000 })).toBe(100);
    expect(tracksToAsk({ mode: "refresh", targetDurationMs: 0, replaceCount: 4 })).toBe(8);
  });

  it("refresh requests carry the person's own words", () => {
    const b = buildBrief({ mode: "refresh", name: "", targetDurationMs: 30 * 60_000, references: [], notes: "warm 70s soul", replaceCount: 3 });
    expect(b.text).toContain("warm 70s soul");
    expect(b.text).toMatch(/^Suggest \d+ new tracks to refresh my playlist\./);
  });

  it("a refresh never names the playlist, whatever name it is given (a copy of an import keeps Spotify's name)", () => {
    const b = buildBrief({ mode: "refresh", name: "Chill Vibes (refreshed)", targetDurationMs: 30 * 60_000, references: [], replaceCount: 3 });
    expect(b.text).not.toContain("Chill Vibes");
  });
});

describe("ChatGPT answer parser", () => {
  it("reads the JSON code block", () => {
    const r = parseAnswer(`Here you go!\n\n\`\`\`json\n{"format":"${HANDOFF_FORMAT}","title":"Rain","description":"Soft","tracks":[{"artist":"Nick Drake","title":"Pink Moon","why":"gentle"},{"artist":"Nick Drake","title":"Pink Moon"},{"artist":"","title":"x"}]}\n\`\`\``);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.answer.format).toBe("json");
    expect(r.answer.title).toBe("Rain");
    expect(r.answer.tracks).toEqual([{ artist: "Nick Drake", title: "Pink Moon", why: "gentle" }]);
    expect(r.answer.skipped).toBe(2);
  });

  it("falls back to one 'Artist – Title' per line", () => {
    const r = parseAnswer("1. Nick Drake – Pink Moon\n2. Bon Iver - Holocene\nNot a track line");
    expect(r.ok && r.answer.format).toBe("lines");
    expect(r.ok && r.answer.tracks.map((t) => t.title)).toEqual(["Pink Moon", "Holocene"]);
  });

  it("strips markup and control characters, and caps lengths", () => {
    const r = parseAnswer(JSON.stringify({ tracks: [{ artist: "<script>alert(1)</script>Band‮", title: "x".repeat(500) }] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.answer.tracks[0]!.artist).not.toMatch(/[<>‮]/);
    expect(r.answer.tracks[0]!.title.length).toBe(200);
  });

  it('reads \'"Title" by Artist\' lines', () => {
    const r = parseAnswer('1. "Karma Police" by Radiohead\n2. “Teardrop” by Massive Attack – moody');
    expect(r.ok && r.answer.tracks).toEqual([
      { artist: "Radiohead", title: "Karma Police" },
      { artist: "Massive Attack", title: "Teardrop" },
    ]);
  });

  it("refuses another format, empty answers and oversized answers", () => {
    expect(parseAnswer(JSON.stringify({ format: "other-v9", tracks: [{ artist: "a", title: "b" }] })).ok).toBe(false);
    expect(parseAnswer("").ok).toBe(false);
    expect(parseAnswer("no tracks here at all").ok).toBe(false);
    expect(parseAnswer("a".repeat(MAX_ANSWER_CHARS + 1)).ok).toBe(false);
    expect(parseAnswer(42).ok).toBe(false);
  });
});

describe("Matching ChatGPT's suggestions on the catalogue", () => {
  const db = demoDb();
  const real = [...db.tracks.values()].filter((t) => !/remix|live|acoustic/i.test(t.title)).slice(0, 12);

  it("matches by title and artist and reports what wasn't found", async () => {
    const source = new DemoCatalog();
    const suggestions = [...real.slice(0, 3).map((t) => ({ artist: t.artists[0]!.name, title: t.title })), { artist: "Nobody Real", title: "Made Up Song" }];
    const m = await matchSuggestions({ source }, suggestions, { avoidExplicit: false });
    expect(m.tracks.slice(0, 3).map((t) => t?.id)).toEqual(real.slice(0, 3).map((t) => t.id));
    expect(m.tracks[3]).toBeNull();
  });

  it("never matches a different artist's song with the same title", async () => {
    const source = new DemoCatalog();
    const t = real[0]!;
    const m = await matchSuggestions({ source }, [{ artist: "Completely Different Artist", title: t.title }], { avoidExplicit: false });
    expect(m.tracks[0]).toBeNull();
  });

  it("stops at the search budget", async () => {
    const source = new DemoCatalog();
    const m = await matchSuggestions({ source, maxCalls: 2, concurrency: 1 }, real.slice(0, 5).map((t) => ({ artist: t.artists[0]!.name, title: t.title })), { avoidExplicit: false });
    expect(m.calls).toBe(2);
    expect(m.stoppedEarly).toBe(true);
  });

  it("looks every suggestion up once before a second try with plain words, so a long list isn't cut short", async () => {
    const queries: string[] = [];
    const t = real[0]!;
    const source = {
      id: "spotify",
      search: async (q: string) => {
        queries.push(q);
        return { tracks: q.startsWith("track:") && q.includes(t.title) ? [t] : [], artists: [], albums: [], playlists: [] };
      },
    } as unknown as CatalogSource;
    const suggestions = [{ artist: t.artists[0]!.name, title: t.title }, ...Array.from({ length: 5 }, (_, i) => ({ artist: `Nobody ${i}`, title: `Nothing ${i}` }))];
    const m = await matchSuggestions({ source, maxCalls: 7, concurrency: 1 }, suggestions, { avoidExplicit: false });
    expect(queries.slice(0, 6).every((q) => q.startsWith("track:"))).toBe(true);
    expect(queries).toHaveLength(7);
    expect(m.tracks[0]?.id).toBe(t.id);
    expect(m.stoppedEarly).toBe(true);
  });

  it("matches non-Latin titles only to the same words, never to any other non-Latin song", () => {
    const rec = { mbid: "x", title: "夜に駆ける", artists: [{ mbid: "", name: "YOASOBI" }], isrcs: [], lengthMs: null, year: null };
    const cand = (id: string, title: string, artist: string) => ({ id, title, artistNames: [artist], isrc: null, durationMs: 200_000, explicit: false });
    expect(matchRecording(rec, [cand("a", "群青", "YOASOBI")], { avoidExplicit: false })).toBeNull();
    expect(matchRecording(rec, [cand("a", "群青", "YOASOBI"), cand("b", "夜に駆ける", "YOASOBI")], { avoidExplicit: false })?.catalogueId).toBe("b");
    const symbols = { ...rec, title: "!!!", artists: [{ mbid: "", name: "???" }] };
    expect(matchRecording(symbols, [cand("c", "...", "---")], { avoidExplicit: false })).toBeNull();
  });

  it("keeps an excluded artist's reference track out of the draft too", async () => {
    const source = new DemoCatalog();
    const ref = real[0];
    const request = {
      name: "x",
      targetDurationMs: 20 * 60_000,
      references: [{ kind: "track" as const, id: ref!.id, label: ref!.title }],
      advanced: { excludedArtists: [{ id: ref!.artists[0]!.id, name: ref!.artists[0]!.name }], maxPerArtist: 10 },
    };
    const others = [...db.tracks.values()].filter((t) => t.artists.every((a) => a.id !== ref!.artists[0]!.id) && !/remix|live|acoustic/i.test(t.title)).slice(0, 3);
    expect(others.length).toBe(3);
    const d = await draftFromAnswer({ source }, request, { format: "json", tracks: others.map((t) => ({ artist: t.artists[0]!.name, title: t.title })), skipped: 0 });
    expect(d.items.some((i: { track: Track }) => i.track.id === ref!.id)).toBe(false);
  });

  it("applies exclusions, the per-artist cap, duplicates and the length locally", () => {
    const a = real[0]!;
    const sameArtist = [...db.tracks.values()].filter((t) => t.artists[0]!.id === a.artists[0]!.id && !/remix|live|acoustic/i.test(t.title)).slice(0, 4);
    const suggestions = sameArtist.map((t) => ({ artist: t.artists[0]!.name, title: t.title }));
    const capped = selectMatched(suggestions, sameArtist, { advanced: { maxPerArtist: 2 } });
    expect(capped.items).toHaveLength(Math.min(2, sameArtist.length));
    const excluded = selectMatched(suggestions, sameArtist, { advanced: { excludedArtists: [{ id: "spotify-id-not-matching", name: a.artists[0]!.name }] } });
    expect(excluded.items).toHaveLength(0);
    const dup = selectMatched([suggestions[0]!, suggestions[0]!], [sameArtist[0]!, sameArtist[0]!], {});
    expect(dup.items).toHaveLength(1);
    const short = selectMatched(suggestions, sameArtist, { targetMs: 1, advanced: { maxPerArtist: 10 } });
    expect(short.items).toHaveLength(1);
  });

  it("builds a draft with provenance and keeps the person's request", async () => {
    const source = new DemoCatalog();
    const request = { name: "Test", targetDurationMs: 20 * 60_000, references: [{ kind: "text" as const, label: "calm" }], advanced: { maxPerArtist: 3 } };
    const tracks = real.slice(0, 10).map((t) => ({ artist: t.artists[0]!.name, title: t.title, why: "fits" }));
    const draft = await draftFromAnswer({ source }, request, { format: "json", tracks, skipped: 0 });
    expect(draft.items.length).toBeGreaterThan(0);
    expect(draft.items[0]!.reason).toBe("Suggested by ChatGPT: fits");
    expect(draft.summary.limitations[0]).toMatch(/suggested by ChatGPT in your own ChatGPT account/);
    expect(draft.request).toEqual(request);
    expect(draft.summary.durationMs).toBeLessThan(request.targetDurationMs + 10 * 60_000);
  });

  it("refuses a draft when nothing matched", async () => {
    const source = new DemoCatalog();
    await expect(draftFromAnswer({ source }, { name: "x", targetDurationMs: 20 * 60_000, references: [] }, { format: "json", tracks: [{ artist: "Nobody", title: "Nothing" }], skipped: 0 })).rejects.toThrow(/None of ChatGPT's suggestions/);
  });
});
