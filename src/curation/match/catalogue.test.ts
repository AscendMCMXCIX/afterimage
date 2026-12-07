import { describe, expect, it } from "vitest";
import type { Recording } from "../types";
import { matchQueries, matchRecording, normaliseTitle, type CatalogueCandidate } from "./catalogue";

const rec: Recording = { mbid: "m", title: "Want More Need Less", artists: [{ mbid: "a", name: "Curve" }], isrcs: ["GBAAA0100001"], lengthMs: 277_826, year: 2001 };
const cand = (o: Partial<CatalogueCandidate>): CatalogueCandidate => ({ id: "x", title: "Want More Need Less", artistNames: ["Curve"], isrc: null, durationMs: 277_000, explicit: false, ...o });

describe("catalogue matching", () => {
  it("ISRC wins over a title match", () => {
    const m = matchRecording(rec, [cand({ id: "t" }), cand({ id: "i", isrc: "gbaaa0100001", title: "Something else" })], { avoidExplicit: false });
    expect(m).toMatchObject({ catalogueId: "i", method: "isrc", confidence: 1 });
  });

  it("falls back to title and artist with a length check", () => {
    const r = { ...rec, isrcs: [] };
    expect(matchRecording(r, [cand({ id: "far", durationMs: 330_000 }), cand({ id: "near" })], { avoidExplicit: false })?.catalogueId).toBe("near");
  });

  it("refuses a live or remix version of a studio recording", () => {
    const r = { ...rec, isrcs: [] };
    expect(matchRecording(r, [cand({ title: "Want More Need Less (Live)" })], { avoidExplicit: false })).toBeNull();
  });

  it("ignores remaster suffixes and featured credits", () => {
    expect(normaliseTitle("Song Name - 2011 Remastered")).toBe("song name");
    expect(normaliseTitle("Song Name (feat. Someone)")).toBe("song name");
  });

  it("refuses a different artist with the same title", () => {
    expect(matchRecording({ ...rec, isrcs: [] }, [cand({ artistNames: ["Somebody Else"] })], { avoidExplicit: false })).toBeNull();
  });

  it("skips explicit versions when the person asked for clean music", () => {
    expect(matchRecording(rec, [cand({ isrc: "GBAAA0100001", explicit: true })], { avoidExplicit: true })).toBeNull();
  });

  it("builds ISRC queries first and strips quotes", () => {
    expect(matchQueries({ ...rec, title: 'Say "Hi"' })).toEqual(["isrc:GBAAA0100001", 'track:"Say Hi" artist:"Curve"']);
  });
});
