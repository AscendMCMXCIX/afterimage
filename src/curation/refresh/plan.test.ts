import { describe, expect, it } from "vitest";
import { mergeIntent } from "../intent/merge";
import { parseText } from "../intent/parse";
import type { Scored } from "../rank/score";
import type { Candidate, IntentProfile } from "../types";
import { planRefresh, type CurrentItem } from "./plan";

const NOW = new Date("2026-12-07T00:00:00Z");

function cand(mbid: string, artist: string, score: number, year = 1995): Scored {
  const at = NOW.toISOString();
  const s = <T>(value: T | null) => ({ value, source: "demo", licence: "n/a", confidence: 1, status: value === null ? ("unavailable" as const) : ("verified" as const), fetchedAt: at });
  const c: Candidate = {
    recording: { mbid, title: mbid, artists: [{ mbid: artist, name: artist }], isrcs: [], lengthMs: 200_000, year },
    features: { genres: s([{ id: "indie rock", weight: 1, known: true }]), listeners: s(100), energy: s(3), vocal: s(0.8), tempo: s<number>(null), key: s<string>(null) },
    via: [],
  };
  return { candidate: c, score, parts: { genre: 1, mood: 0.5, energy: 0.5, vocal: 0.5, era: 0.5, popularity: 0.5, anchor: 0.5 }, reasons: ["Tagged Indie Rock on MusicBrainz"] };
}

const item = (s: Scored, o: Partial<CurrentItem> = {}): CurrentItem => ({ mbid: s.candidate.recording.mbid, artistMbids: s.candidate.recording.artists.map((a) => a.mbid), locked: false, pinned: false, ...o });
const intent = (controls = {}, text = "indie rock"): IntentProfile => mergeIntent(controls, parseText(text, NOW), null);
const opts = { rotation: 0.3, recentlyUsed: [] as string[], targetMs: 10 * 200_000, lengthOf: () => 200_000 };

describe("planRefresh", () => {
  const current = Array.from({ length: 10 }, (_, i) => cand(`c${i}`, `a${i}`, 0.5 + i / 100));
  const scored = new Map(current.map((s) => [s.candidate.recording.mbid, s]));
  const pool = Array.from({ length: 20 }, (_, i) => cand(`n${i}`, `b${i}`, 0.7));

  it("rotates the weakest tracks and keeps survivors in their places", () => {
    const plan = planRefresh(intent(), current.map((s) => item(s)), scored, pool, opts);
    expect(plan.unchanged).toBe(false);
    expect(plan.changes.filter((c) => c.kind === "removed").map((c) => c.mbid).sort()).toEqual(["c0", "c1", "c2"]);
    // Survivors keep their relative order and their slots.
    expect(plan.order.slice(3)).toEqual(["c3", "c4", "c5", "c6", "c7", "c8", "c9"]);
    expect(plan.order).toHaveLength(10);
  });

  it("re-applies the stored year range and artist cap", () => {
    const outOfRange = [...current.slice(0, 9), cand("old", "z", 0.9, 1970)];
    const s2 = new Map(outOfRange.map((s) => [s.candidate.recording.mbid, s]));
    const plan = planRefresh(intent({}, "90s indie rock"), outOfRange.map((s) => item(s)), s2, pool, { ...opts, rotation: 0 });
    expect(plan.changes.find((c) => c.mbid === "old")?.reason).toMatch(/outside the years/);

    const sameArtist = current.map((s, i) => cand(s.candidate.recording.mbid, i < 3 ? "same" : `a${i}`, 0.6));
    const s3 = new Map(sameArtist.map((s) => [s.candidate.recording.mbid, s]));
    const plan2 = planRefresh(intent({ maxPerArtist: 1 }), sameArtist.map((s) => item(s)), s3, pool, { ...opts, rotation: 0 });
    const order = plan2.order.map((m) => sameArtist.find((s) => s.candidate.recording.mbid === m)?.candidate.recording.artists[0]?.mbid ?? "new");
    expect(order.filter((a) => a === "same")).toHaveLength(1);
  });

  it("never removes locked or pinned tracks", () => {
    const items = current.map((s, i) => item(s, { locked: i < 3 }));
    const plan = planRefresh(intent(), items, scored, pool, opts);
    expect(plan.order.slice(0, 3)).toEqual(["c0", "c1", "c2"]);
  });

  it("leaves the playlist unchanged when there is nothing good to add", () => {
    const plan = planRefresh(intent(), current.map((s) => item(s)), scored, pool.slice(0, 1), opts);
    expect(plan.unchanged).toBe(true);
    expect(plan.order).toEqual(current.map((s) => s.candidate.recording.mbid));
    expect(plan.explanation[0]).toMatch(/No change/);
  });

  it("does not bring back recently used tracks", () => {
    const plan = planRefresh(intent(), current.map((s) => item(s)), scored, pool, { ...opts, recentlyUsed: pool.slice(0, 18).map((s) => s.candidate.recording.mbid) });
    for (const c of plan.changes.filter((c) => c.kind === "added")) expect(["n18", "n19"]).toContain(c.mbid);
  });

  it("does not remove tracks it cannot replace under the artist cap (comparison defect 2)", () => {
    // Every fresh recording is by an artist already at the cap: rotating would only shrink the list.
    const capped = Array.from({ length: 10 }, (_, i) => cand(`c${i}`, `a${i % 5}`, 0.5 + i / 100));
    const s2 = new Map(capped.map((s) => [s.candidate.recording.mbid, s]));
    const blocked = Array.from({ length: 9 }, (_, i) => cand(`n${i}`, `a${i % 5}`, 0.9));
    const plan = planRefresh(intent({ maxPerArtist: 2 }), capped.map((s) => item(s)), s2, blocked, opts);
    expect(plan.unchanged).toBe(true);
    expect(plan.order).toHaveLength(10);
  });

  it("puts rotated tracks back when the new picks fall short of the length", () => {
    // Two usable fresh tracks for three rotated slots: the playlist keeps its ten tracks.
    const short = [cand("n0", "b0", 0.9), cand("n1", "b1", 0.9)];
    const plan = planRefresh(intent(), current.map((s) => item(s)), scored, short, opts);
    expect(plan.order).toHaveLength(10);
    expect(plan.changes.filter((c) => c.kind === "added")).toHaveLength(2);
    expect(plan.changes.filter((c) => c.kind === "removed")).toHaveLength(2);
  });

  it("never restores a rotated track whose artist a new pick has taken under the cap", () => {
    const fresh = [cand("n0", "a0", 0.95), cand("n1", "b1", 0.5), cand("n2", "b2", 0.5)];
    const plan = planRefresh(intent({ maxPerArtist: 1 }), current.map((s) => item(s)), scored, fresh, { ...opts, targetMs: 12 * 200_000 });
    const artistOf = (m: string) => [...current, ...fresh].find((s) => s.candidate.recording.mbid === m)?.candidate.recording.artists[0]?.mbid;
    expect(plan.order.filter((m) => artistOf(m) === "a0")).toHaveLength(1);
  });
});
