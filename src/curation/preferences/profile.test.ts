import { describe, expect, it } from "vitest";
import { mergeIntent } from "../intent/merge";
import { parseText } from "../intent/parse";
import { applyPreferences, effectiveSet, emptyProfile, recordNotForMe, sanitiseProfile } from "./profile";

const NOW = new Date("2026-12-07T00:00:00Z");
const MBID = "0f0e0d0c-0b0a-4908-a706-050403020100";

describe("preference profile", () => {
  it("sanitises untrusted input", () => {
    const p = sanitiseProfile({ enabled: false, permanent: { favourGenres: ["jazz", "<script>", 3], discovery: 7, avoidArtists: [{ mbid: "nope", name: "x" }] }, contexts: { focus: { avoidGenres: ["metal"] }, hacking: {} } });
    expect(p.enabled).toBe(false);
    expect(p.permanent.favourGenres).toEqual(["jazz"]);
    expect(p.permanent.discovery).toBe(1);
    expect(p.permanent.avoidArtists).toEqual([]);
    expect(Object.keys(p.contexts)).toEqual(["focus"]);
  });

  it("context entries override permanent ones for that context only", () => {
    const p = emptyProfile();
    p.permanent.avoidGenres = ["metal"];
    p.contexts.workout = { ...p.permanent, avoidGenres: [], favourGenres: ["metal"] };
    expect(effectiveSet(p, "workout").avoidGenres).not.toContain("metal");
    expect(effectiveSet(p, "focus").avoidGenres).toContain("metal");
  });

  it("is ignored entirely when switched off", () => {
    const p = emptyProfile();
    p.enabled = false;
    p.permanent.avoidGenres = ["jazz"];
    const intent = mergeIntent({}, parseText("chill", NOW), null);
    expect(applyPreferences(intent, p, null)).toBe(intent);
  });

  it("never overrides an artist the person named", () => {
    const p = emptyProfile();
    p.permanent.avoidArtists = [{ mbid: MBID, name: "Someone" }];
    const intent = mergeIntent({ anchorArtists: [{ mbid: MBID, name: "Someone" }] }, parseText("", NOW), null);
    expect(applyPreferences(intent, p, null).excludedArtists).toEqual([]);
  });

  it("explicit controls beat saved defaults", () => {
    const p = emptyProfile();
    p.permanent.maxPerArtist = 4;
    p.permanent.discovery = 0.9;
    const intent = mergeIntent({ maxPerArtist: 2, discovery: 0.1 }, parseText("", NOW), null);
    const out = applyPreferences(intent, p, null);
    expect(out.maxPerArtist).toBe(2);
    expect(out.discovery.value).toBe(0.1);
  });

  it("'not for me' goes to the right context and excludes the track", () => {
    const p = recordNotForMe(emptyProfile(), MBID, "focus");
    expect(p.contexts.focus?.avoidRecordings).toEqual([MBID]);
    expect(p.permanent.avoidRecordings).toEqual([]);
    const intent = mergeIntent({}, parseText("study music", NOW), null);
    expect(applyPreferences(intent, p, null).excludedRecordings).toContain(MBID);
  });
});

describe("full lists (review finding 5)", () => {
  it("a new “not for me” still lands when the list is full; the oldest entry goes", () => {
    const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
    const p = emptyProfile();
    p.permanent.avoidRecordings = Array.from({ length: 500 }, (_, n) => id(n));
    const next = recordNotForMe(p, id(999), null);
    expect(next.permanent.avoidRecordings).toHaveLength(500);
    expect(next.permanent.avoidRecordings).toContain(id(999));
    expect(next.permanent.avoidRecordings).not.toContain(id(0));
  });
});
