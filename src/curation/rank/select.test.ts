import { describe, expect, it } from "vitest";
import { mergeIntent } from "../intent/merge";
import { parseText } from "../intent/parse";
import type { Scored } from "./score";
import { applyConstraints } from "./select";

const NOW = new Date("2026-12-07T00:00:00Z");
const s = <T>(value: T | null) => ({ value, source: "demo", licence: "n/a", confidence: 1, status: value === null ? ("unavailable" as const) : ("verified" as const), fetchedAt: NOW.toISOString() });
const rec = (mbid: string, title: string, lengthMs: number | null): Scored => ({
  candidate: { recording: { mbid, title, artists: [{ mbid: "a", name: "A" }], isrcs: [], lengthMs, year: 2000 }, features: { genres: s([{ id: "indie rock", weight: 1, known: true }]), listeners: s(1), energy: s(3), vocal: s(0.8), tempo: s<number>(null), key: s<string>(null) }, via: [] },
  score: 0.5,
  parts: { genre: 1, mood: 0.5, energy: 0.5, vocal: 0.5, era: 0.5, popularity: 0.5, anchor: 0.5 },
  reasons: [],
});

describe("applyConstraints", () => {
  it("leaves out intros, interludes, skits and pieces under a minute, unless the person named them", () => {
    const pool = [rec("1", "Intro", 84_000), rec("2", "Interlude 2", 150_000), rec("3", "Short Thing", 45_000), rec("4", "Introvert", 200_000), rec("5", "Skit - Phone", 30_000)];
    const intent = mergeIntent({ anchorRecordings: [pool[4]!.candidate.recording] }, parseText("indie rock", NOW), null);
    const { kept, rejected } = applyConstraints(pool, intent);
    expect(kept.map((k) => k.candidate.recording.title)).toEqual(["Introvert", "Skit - Phone"]);
    expect(rejected.every((r) => r.reason === "not-a-song")).toBe(true);
  });
});
