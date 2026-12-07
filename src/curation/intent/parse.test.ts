import { describe, expect, it } from "vitest";
import { parseText } from "./parse";

const NOW = new Date("2026-12-07T00:00:00Z");
const p = (t: string) => parseText(t, NOW);

describe("parseText (curation v2)", () => {
  it("reads negated genres as exclusions, not requests", () => {
    const r = p("upbeat indie, no metal or punk");
    expect(r.avoidGenres).toEqual(expect.arrayContaining(["metal", "punk"]));
    expect(r.genres.metal).toBeUndefined();
    expect(r.genres.punk).toBeUndefined();
  });

  it("handles 'anything but' and 'without'", () => {
    expect(p("anything but country").avoidGenres).toContain("country");
    expect(p("focus music without vocals").vocals).toBe("instrumental");
  });

  it("'no vocals' is instrumental, not vocal (v1 bug)", () => {
    expect(p("no vocals").vocals).toBe("instrumental");
    expect(p("no lyrics please").vocals).toBe("instrumental");
    expect(p("not instrumental").vocals).toBe("vocal");
  });

  it("an explicit vocal request beats a context's instrumental default", () => {
    expect(p("study music with vocals").vocals).toBe("vocal");
  });

  it("'new wave' and 'new age' are genres, not a recency filter (v1 bug)", () => {
    const wave = p("80s new wave");
    expect(wave.preferRecent).toBe(false);
    expect(Object.keys(wave.genres).length).toBeGreaterThan(0);
    expect(wave.years).toEqual({ from: 1980, to: 1989, hard: true });
    expect(p("new age for sleep").preferRecent).toBe(false);
  });

  it("'new music' is a soft preference, never a year filter", () => {
    const r = p("new music for the gym");
    expect(r.preferRecent).toBe(true);
    expect(r.years).toBeNull();
  });

  it("reads decades, ranges and qualifiers", () => {
    expect(p("late 90s hip hop").years).toEqual({ from: 1995, to: 1999, hard: true });
    expect(p("80s and 90s").years).toEqual({ from: 1980, to: 1999, hard: true });
    expect(p("songs from 1995 to 2003").years).toEqual({ from: 1995, to: 2003, hard: true });
    expect(p("since 2015").years).toEqual({ from: 2015, to: null, hard: true });
    expect(p("80s inspired synth").years?.hard).toBe(false);
  });

  it("recognises journeys without misreading 'build me a playlist'", () => {
    expect(p("a run that builds up to a sprint").journey).toBe("build");
    expect(p("wind down before bed").journey).toBe("wind-down");
    expect(p("build me a chill playlist").journey).toBeNull();
  });

  it("contexts set soft moods and energy; avoided genres stay out", () => {
    const r = p("chill focus, no ambient");
    expect(r.contexts).toEqual(expect.arrayContaining(["relax", "focus"]));
    expect(r.genres.ambient).toBeUndefined();
    expect(r.avoidGenres).toContain("ambient");
    expect(r.energy).toBeLessThanOrEqual(2.5);
  });

  it("discovery and explicit controls", () => {
    expect(p("deep cuts").discovery).toBe(0.85);
    expect(p("90s hits").discovery).toBe(0.15);
    expect(p("clean party songs").explicit).toBe("avoid");
    expect(p("no explicit").explicit).toBe("avoid");
    expect(p("not clean").explicit).toBeNull();
  });

  it("reports words it does not understand instead of guessing", () => {
    const r = p("songs that sound like a zorblax");
    expect(r.unknownTerms).toContain("zorblax");
    expect(Object.keys(r.genres)).toEqual([]);
  });

  it("'less' softens without excluding", () => {
    const r = p("rock but less metal");
    expect(r.softAvoidGenres).toContain("metal");
    expect(r.avoidGenres).not.toContain("metal");
  });

  it("the first journey phrase sets the shape (comparison defect 4)", () => {
    expect(p("start calm and build up to a peak").journey).toBe("build");
    expect(p("peak in the middle then wind down").journey).toBe("peak");
    expect(p("workout mix that winds down").journey).toBe("wind-down");
  });

  it("recognises plural vocal and instrumental words (comparison defect 3)", () => {
    const r = p("summer road trip singalongs");
    expect(r.vocals).toBe("vocal");
    expect(r.unknownTerms).not.toContain("singalongs");
    expect(p("chill study beats").vocals).toBe("instrumental");
    expect(p("afrobeats party").vocals).toBeNull();
  });
});

describe("unknown terms (review finding 2)", () => {
  it("shortens a very long unrecognised word, so the stored request stays within its limits", () => {
    const r = p(`chill ${"q".repeat(90)}`);
    expect(r.unknownTerms.every((t) => t.length <= 41)).toBe(true);
  });
});
