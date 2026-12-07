import { describe, expect, it } from "vitest";
import { mergeIntent } from "./merge";
import { parseText } from "./parse";

const NOW = new Date("2026-12-07T00:00:00Z");

describe("mergeIntent", () => {
  it("explicit controls beat the parser, and the parser beats the AI", () => {
    const parsed = parseText("calm focus music without vocals", NOW);
    const i = mergeIntent({ energy: 4, vocals: "vocal" }, parsed, { genres: {}, moods: [], energy: 1, journey: "wave", vocals: "instrumental" });
    expect(i.energy).toEqual({ value: 4, origin: "explicit" });
    expect(i.vocals).toEqual({ value: "vocal", origin: "explicit" });
    expect(i.journey).toEqual({ value: "wave", origin: "ai" });
  });

  it("the AI can never re-add a genre the person said no to", () => {
    const parsed = parseText("indie but no shoegaze", NOW);
    const i = mergeIntent({}, parsed, { genres: { shoegaze: 0.9, "dream-pop": 0.5 }, moods: [], energy: null, journey: null, vocals: null });
    expect(i.genres.shoegaze).toBeUndefined();
    expect(i.avoidGenres.shoegaze).toBe("parsed");
  });

  it("AI genres are capped as soft hints", () => {
    const i = mergeIntent({}, parseText("something", NOW), { genres: { jazz: 1 }, moods: [], energy: null, journey: null, vocals: null });
    expect(i.genres.jazz).toEqual({ value: 0.6, origin: "ai" });
  });

  it("explicit years replace parsed ones and turn off 'recent'", () => {
    const i = mergeIntent({ yearFrom: 2001, yearTo: 1999 }, parseText("new 80s stuff", NOW), null);
    expect(i.years).toMatchObject({ from: 1999, to: 2001, origin: "explicit", hard: true });
    expect(i.preferRecent).toBe(false);
  });

  it("explains unrecognised words", () => {
    const i = mergeIntent({}, parseText("flurbo beats", NOW), null);
    expect(i.notes.join(" ")).toContain('"flurbo"');
  });
});
