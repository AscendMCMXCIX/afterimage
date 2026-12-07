import { describe, expect, it } from "vitest";
import { clampCurationState, curationStateSchema, type CurationState } from "./curation-state";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

function oversized(): CurationState {
  const credit = (n: number) => ({ mbid: id(n), name: "x".repeat(250) });
  return {
    version: 2,
    text: "y".repeat(600),
    context: null,
    recordings: Object.fromEntries(Array.from({ length: 700 }, (_, n) => [`t${n}`, id(n)])),
    recentlyRemoved: Array.from({ length: 350 }, (_, n) => id(n)),
    intent: {
      genres: Object.fromEntries(Array.from({ length: 50 }, (_, n) => [`g${n}`, { value: 0.5, origin: "parsed" as const }])),
      avoidGenres: Object.fromEntries(Array.from({ length: 70 }, (_, n) => [`a${n}`, "preference" as const])),
      moods: [],
      energy: null,
      journey: { value: "steady", origin: "default" },
      vocals: { value: "any", origin: "default" },
      years: { from: null, to: null, origin: "default", hard: false },
      preferRecent: false,
      anchorArtists: [],
      anchorRecordings: [],
      excludedArtists: Array.from({ length: 160 }, (_, n) => credit(n)),
      excludedRecordings: Array.from({ length: 650 }, (_, n) => id(n)),
      discovery: { value: 0.5, origin: "default" },
      maxPerArtist: 2,
      maxPerArtistOrigin: "default",
      explicit: "allow",
      explicitOrigin: "default",
      contexts: [],
      unknownTerms: ["z".repeat(80)],
      notes: Array.from({ length: 25 }, () => "n".repeat(450)),
    },
  };
}

describe("clampCurationState (review finding 2)", () => {
  it("brings a state past every limit within the schema, so the playlist can still be saved", () => {
    expect(curationStateSchema.safeParse(oversized()).success).toBe(false);
    const c = clampCurationState(oversized());
    expect(curationStateSchema.safeParse(c).success).toBe(true);
    expect(c.intent.excludedArtists).toHaveLength(150);
    expect(Object.keys(c.recordings)).toHaveLength(600);
  });

  it("keeps the newest of what rotated out", () => {
    const c = clampCurationState(oversized());
    expect(c.recentlyRemoved).toHaveLength(300);
    expect(c.recentlyRemoved.at(-1)).toBe(id(349));
  });
});
