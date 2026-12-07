import { describe, expect, it } from "vitest";
import { automationSchema, generationRequestSchema, itemSchema, itemsSchema, MAX_ITEMS, referenceSchema, trackSchema } from "@/lib/validation";

const track = {
  id: "4uLU6hMCjMI75M1A2tKUQC",
  provider: "spotify" as const,
  title: "Song",
  artists: [{ id: "0OdUWJ0sBjDrqHygGUXeCF", name: "Artist" }],
  album: { id: "alb1", name: "Album", releaseYear: 2020, imageUrl: "https://i.scdn.co/image/abc" },
  durationMs: 200_000,
  explicit: false,
  isrc: "USRC17607839",
  popularity: 50,
  genres: ["indie pop"],
  genreSource: "artist" as const,
  externalUrl: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
};
const item = { track, locked: false, pinned: false };

describe("track validation", () => {
  it("accepts a well-formed track", () => {
    expect(trackSchema.parse(track).externalUrl).toBe(track.externalUrl);
    expect(trackSchema.parse({ ...track, externalUrl: null }).externalUrl).toBeNull();
  });

  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,hi",
    "http://open.spotify.com/track/x",
    "https://evil.example/track/x",
    "https://open.spotify.com.evil.example/track/x",
    "https://evil.example/?u=https://open.spotify.com",
    "https://user@evil.example",
    "//open.spotify.com/track/x",
    "not a url",
  ])("rejects externalUrl %j", (externalUrl) => {
    expect(trackSchema.safeParse({ ...track, externalUrl }).success).toBe(false);
  });

  it.each(["javascript:alert(1)", "https://evil.example/a.jpg", "http://i.scdn.co/image/abc", "https://i.scdn.co.evil.example/x", "data:image/png;base64,AAAA"])("rejects artwork %j", (imageUrl) => {
    expect(trackSchema.safeParse({ ...track, album: { ...track.album, imageUrl } }).success).toBe(false);
  });

  it("restricts ids to safe characters and caps sizes", () => {
    expect(trackSchema.safeParse({ ...track, id: "<script>" }).success).toBe(false);
    expect(trackSchema.safeParse({ ...track, id: "a".repeat(81) }).success).toBe(false);
    expect(trackSchema.safeParse({ ...track, artists: [] }).success).toBe(false);
    expect(trackSchema.safeParse({ ...track, artists: Array.from({ length: 21 }, () => track.artists[0]) }).success).toBe(false);
    expect(trackSchema.safeParse({ ...track, genres: Array.from({ length: 13 }, () => "x") }).success).toBe(false);
    expect(trackSchema.safeParse({ ...track, title: "x".repeat(301) }).success).toBe(false);
    expect(trackSchema.safeParse({ ...track, durationMs: 5 * 60 * 60 * 1000 }).success).toBe(false);
    expect(trackSchema.safeParse({ ...track, provider: "apple" }).success).toBe(false);
  });

  it("strips control characters from text", () => {
    expect(trackSchema.parse({ ...track, title: "Bad\u0000\u001b[31mTitle\n" }).title).toBe("Bad  [31mTitle");
    expect(itemSchema.parse({ ...item, reason: "\u0007why " }).reason).toBe("why");
  });
});

describe("collections", () => {
  it(`allows up to ${MAX_ITEMS} items and rejects more`, () => {
    expect(itemsSchema.safeParse(Array.from({ length: MAX_ITEMS }, () => item)).success).toBe(true);
    expect(itemsSchema.safeParse(Array.from({ length: MAX_ITEMS + 1 }, () => item)).success).toBe(false);
  });

  it("caps references and advanced lists", () => {
    const ref = { kind: "genre", label: "house" };
    expect(generationRequestSchema.safeParse({ name: "x", targetDurationMs: 3_600_000, references: Array.from({ length: 12 }, () => ref) }).success).toBe(true);
    expect(generationRequestSchema.safeParse({ name: "x", targetDurationMs: 3_600_000, references: Array.from({ length: 13 }, () => ref) }).success).toBe(false);
    expect(generationRequestSchema.safeParse({ name: "x", targetDurationMs: 3_600_000, references: [], advanced: { excludedTrackKeys: Array.from({ length: 201 }, () => "k") } }).success).toBe(false);
    expect(generationRequestSchema.safeParse({ name: "x", targetDurationMs: 3_600_000, references: [], advanced: { excludedArtists: Array.from({ length: 51 }, () => ({ id: "a", name: "b" })) } }).success).toBe(false);
  });

  it("rejects unsafe reference artwork and empty names", () => {
    expect(referenceSchema.safeParse({ kind: "artist", id: "a", label: "A", imageUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(referenceSchema.safeParse({ kind: "artist", id: "a", label: "  " }).success).toBe(false);
    expect(generationRequestSchema.safeParse({ name: "\u0000", targetDurationMs: 3_600_000, references: [] }).success).toBe(false);
    expect(generationRequestSchema.safeParse({ name: "x", targetDurationMs: 60_000, references: [] }).success).toBe(false);
  });
});

describe("automation settings", () => {
  const ok = { enabled: true, frequency: "weekly", daysOfWeek: [1], timeOfDay: "07:00", timezone: "Europe/London", rotationPercent: 15, onExternalChange: "adopt" };

  it("accepts valid settings and rejects bad times, zones and ranges", () => {
    expect(automationSchema.safeParse(ok).success).toBe(true);
    expect(automationSchema.safeParse({ ...ok, timeOfDay: "24:00" }).success).toBe(false);
    expect(automationSchema.safeParse({ ...ok, timeOfDay: "7:00" }).success).toBe(false);
    expect(automationSchema.safeParse({ ...ok, timezone: "Mars/Olympus" }).success).toBe(false);
    expect(automationSchema.safeParse({ ...ok, daysOfWeek: [] }).success).toBe(false);
    expect(automationSchema.safeParse({ ...ok, daysOfWeek: [7] }).success).toBe(false);
    expect(automationSchema.safeParse({ ...ok, rotationPercent: 90 }).success).toBe(false);
  });
});
