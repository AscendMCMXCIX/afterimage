import { describe, expect, it } from "vitest";
import { buildDemoCatalogue, demoProvider } from "./metadata/demo";
import { curate, rankPool, type MatchFn } from "./pipeline";
import { emptyProfile } from "./preferences/profile";
import { fromUserInput } from "./user-text";
import { mergeIntent } from "./intent/merge";
import { parseText } from "./intent/parse";
import { createAiInterpreter } from "./intent/ai";

const NOW = new Date("2026-12-07T00:00:00Z");
const catalogue = buildDemoCatalogue();
const deps = { metadata: demoProvider(catalogue), now: () => NOW };
const HOUR = 60 * 60 * 1000;
const run = (text: string, controls = {}, extra = {}) => curate({ ...deps, ...extra }, { text: fromUserInput(text), controls, targetMs: HOUR });

describe("curate (v2, demo catalogue)", () => {
  it("fills the requested length with matching genres and no duplicates", async () => {
    const r = await run("shoegaze and dream pop");
    expect(r.summary.durationMs).toBeGreaterThan(HOUR * 0.85);
    const ids = r.items.map((i) => i.recording.mbid);
    expect(new Set(ids).size).toBe(ids.length);
    const fits = r.items.filter((i) => (i.features.genres.value ?? []).some((t) => ["shoegaze", "dream pop"].includes(t.id))).length;
    expect(fits / r.items.length).toBeGreaterThan(0.6);
  });

  it("never includes an avoided genre", async () => {
    const r = await run("rock but no punk");
    for (const i of r.items) expect((i.features.genres.value ?? []).filter((t) => t.weight >= 0.3).map((t) => t.id)).not.toContain("punk");
  });

  it("respects the artist cap", async () => {
    const r = await run("techno", { maxPerArtist: 1 });
    const counts = new Map<string, number>();
    for (const i of r.items) for (const a of i.recording.artists) counts.set(a.mbid, (counts.get(a.mbid) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBe(1);
  });

  it("hard years keep every track inside the range", async () => {
    const r = await run("90s hip hop");
    for (const i of r.items) expect(i.recording.year).toBeGreaterThanOrEqual(1990);
    for (const i of r.items) expect(i.recording.year).toBeLessThanOrEqual(1999);
  });

  it("instrumental requests drop recordings verified as vocal and say how energy was judged", async () => {
    const r = await run("instrumental ambient to wind down");
    expect(r.intent.vocals.value).toBe("instrumental");
    expect(r.intent.journey.value).toBe("wind-down");
    expect(r.summary.notes.join(" ")).toMatch(/estimated from genres/);
  });

  it("a wind-down journey lowers estimated energy from start to end", async () => {
    const r = await run("electronic that winds down", { genres: ["house", "ambient", "techno", "downtempo"].filter(Boolean) });
    const e = r.items.map((i) => i.features.energy.value ?? 3);
    const third = Math.floor(e.length / 3);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(avg(e.slice(0, third))).toBeGreaterThan(avg(e.slice(-third)));
  });

  it("states unknown words instead of guessing", async () => {
    const r = await run("glorptastic vibes");
    expect(r.summary.notes.join(" ")).toContain("glorptastic");
  });

  it("is deterministic for the same input", async () => {
    const a = await run("jazz for dinner");
    const b = await run("jazz for dinner");
    expect(a.items.map((i) => i.recording.mbid)).toEqual(b.items.map((i) => i.recording.mbid));
  });

  it("drops and refills recordings the catalogue cannot match", async () => {
    let calls = 0;
    const match: MatchFn = async (recs) => {
      calls++;
      // Pretend every third recording is missing from the catalogue.
      return new Map(recs.filter((_, i) => i % 3 !== 0).map((r) => [r.mbid, { catalogueId: `sp-${r.mbid}`, method: "isrc" as const, confidence: 1, explicit: false }]));
    };
    const r = await run("indie rock", {}, { match });
    expect(calls).toBeGreaterThan(1);
    expect(r.items.every((i) => i.match !== null)).toBe(true);
    expect(r.summary.unmatched).toBeGreaterThan(0);
  });

  it("applies preferences under the request, never over it", async () => {
    const prefs = emptyProfile();
    prefs.permanent.avoidGenres = ["metal"];
    const r = await run("metal", {}, { preferences: prefs });
    expect(r.intent.avoidGenres.metal).toBeUndefined();
    const r2 = await run("rock", {}, { preferences: prefs });
    expect(r2.intent.avoidGenres.metal).toBe("preference");
  });

  it("stores the request without the profile, so switching the profile off takes effect (review finding 1)", async () => {
    const prefs = emptyProfile();
    prefs.permanent.avoidGenres = ["metal"];
    prefs.permanent.avoidRecordings = ["00000000-0000-0000-0000-000000000001"];
    const r = await run("rock", {}, { preferences: prefs });
    expect(r.intent.avoidGenres.metal).toBe("preference");
    expect(r.requestIntent.avoidGenres.metal).toBeUndefined();
    expect(r.requestIntent.excludedRecordings).not.toContain("00000000-0000-0000-0000-000000000001");
  });

  it("does not call the AI when the parser understood everything", async () => {
    let called = 0;
    const ai = createAiInterpreter({
      call: async () => {
        called++;
        return { output: { genres: [], moods: [], energy: null, journey: null, vocals: null }, inputTokens: 1, outputTokens: 1, refused: false };
      },
      budget: { tryReserve: async () => true, settle: async () => {} },
    });
    await run("shoegaze", {}, { ai });
    expect(called).toBe(0);
    await run("music for staring at the ceiling", {}, { ai });
    expect(called).toBe(1);
  });

  it("an anchor artist pulls in their tracks and similar artists", async () => {
    const anchor = catalogue.artists.find((a) => a.genres[0] === "indie-rock") ?? catalogue.artists[0]!;
    const intent = mergeIntent({ anchorArtists: [{ mbid: anchor.mbid, name: anchor.name }] }, parseText("", NOW), null);
    const pool = await rankPool(deps, intent, HOUR, NOW);
    expect(pool.kept.length).toBeGreaterThan(5);
    const top = pool.kept.sort((a, b) => b.score - a.score).slice(0, 5);
    expect(top.some((s) => s.candidate.recording.artists.some((a) => a.mbid === anchor.mbid))).toBe(true);
  });

  it("a named track seeds candidates and stands in for a style (comparison defect 1)", async () => {
    const artist = catalogue.artists.find((a) => a.genres[0] === "dream pop")!;
    const anchor = [...catalogue.recordings.values()].find((r) => r.meta.recording.artists[0]?.mbid === artist.mbid)!.meta.recording;
    const res = await run("rainy", { anchorRecordings: [anchor] });
    const genreOf = (mbid: string) => catalogue.artists.find((a) => a.mbid === catalogue.recordings.get(mbid)?.meta.recording.artists[0]?.mbid)?.genres ?? [];
    const near = res.items.filter((i) => genreOf(i.recording.mbid).some((g) => g === "dream pop" || g === artist.genres[1]));
    expect(near.length).toBeGreaterThan(res.items.length / 2);
    expect(res.intent.notes.join(" ")).toMatch(/tracks you named/);
  });

  it("widens when a pool from few artists can't fill the length (comparison defect 2)", async () => {
    const intent = mergeIntent({ maxPerArtist: 1 }, parseText("afrobeats", NOW), null);
    const pool = await rankPool(deps, intent, 3 * HOUR, NOW);
    const artists = new Set(pool.kept.map((s) => s.candidate.recording.artists[0]?.mbid));
    // The demo catalogue has four artists per genre: past them, only neighbouring styles can help.
    expect(artists.size).toBeGreaterThan(8);
    expect(intent.notes.join(" ")).toMatch(/neighbouring styles/);
  });

  it("does not repeat notes when the same stored intent is ranked again (comparison issue 5)", async () => {
    const intent = mergeIntent({}, parseText("rainy", NOW), null);
    await rankPool(deps, intent, HOUR, NOW);
    const n = intent.notes.length;
    await rankPool(deps, intent, HOUR, NOW);
    expect(intent.notes.length).toBe(n);
  });

  it("'not k-pop' also rules out k-pop's named sub-styles, even after widening", async () => {
    const res = await run("pop, not k-pop", { maxPerArtist: 1 });
    const genresOf = (mbid: string) => catalogue.artists.find((a) => a.mbid === catalogue.recordings.get(mbid)?.meta.recording.artists[0]?.mbid)?.genres ?? [];
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.filter((i) => genresOf(i.recording.mbid).some((g) => g.startsWith("k-pop")))).toHaveLength(0);
  });
});
