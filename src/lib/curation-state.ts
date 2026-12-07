import { z } from "zod";

/*
  What a curation-v2 playlist keeps with its request (playlists.request.curation), validated
  whenever it comes back from the browser. It holds the person's own request as AFTERIMAGE read it
  (the intent) and, per track in this playlist, the open-database recording it was matched from.
  The recordings map is scoped to this one playlist and deleted with it; it is not a catalogue-wide
  map of Spotify ids. Browser-safe.
*/

const mbid = z.string().regex(/^[0-9a-f-]{36}$|^demo:[A-Za-z0-9_:-]{1,80}$/);
const genreId = z.string().max(60);
const origin = z.enum(["explicit", "parsed", "ai", "preference", "default"]);
const credit = z.object({ mbid, name: z.string().max(200), disambiguation: z.string().max(200).optional() });
const recording = z.object({
  mbid,
  title: z.string().max(300),
  artists: z.array(credit).max(20),
  isrcs: z.array(z.string().max(20)).max(10),
  lengthMs: z.number().int().min(0).max(4 * 60 * 60_000).nullable(),
  year: z.number().int().min(1800).max(2100).nullable(),
});

export const intentSchema = z.object({
  genres: z.record(genreId, z.object({ value: z.number().min(0).max(1), origin })).refine((r) => Object.keys(r).length <= 40),
  avoidGenres: z.record(genreId, origin).refine((r) => Object.keys(r).length <= 60),
  moods: z.array(z.object({ value: z.string().max(40), origin })).max(20),
  energy: z.object({ value: z.number().min(1).max(5), origin }).nullable(),
  journey: z.object({ value: z.enum(["steady", "build", "wind-down", "peak", "wave"]), origin }),
  vocals: z.object({ value: z.enum(["any", "vocal", "instrumental"]), origin }),
  years: z.object({ from: z.number().int().min(1800).max(2100).nullable(), to: z.number().int().min(1800).max(2100).nullable(), origin, hard: z.boolean() }),
  preferRecent: z.boolean(),
  anchorArtists: z.array(credit).max(20),
  anchorRecordings: z.array(recording).max(20),
  excludedArtists: z.array(credit).max(150),
  excludedRecordings: z.array(mbid).max(600),
  discovery: z.object({ value: z.number().min(0).max(1), origin }),
  maxPerArtist: z.number().int().min(1).max(10),
  maxPerArtistOrigin: origin,
  explicit: z.enum(["allow", "avoid"]),
  explicitOrigin: origin,
  contexts: z.array(z.string().max(40)).max(20),
  unknownTerms: z.array(z.string().max(60)).max(20),
  notes: z.array(z.string().max(400)).max(20),
});

export const curationStateSchema = z.object({
  version: z.literal(2),
  intent: intentSchema,
  /** Catalogue track id → recording mbid, for the tracks in this playlist only. */
  recordings: z.record(z.string().max(80), mbid).refine((r) => Object.keys(r).length <= 600),
  /** Recordings recently rotated out of this playlist, kept out for a while (newest last). */
  recentlyRemoved: z.array(mbid).max(300).default([]),
  /** The words the person typed, kept so the request can be shown and edited. */
  text: z.string().max(500),
  /** Context key used for per-context preferences. */
  context: z.string().max(40).nullable(),
});

export type CurationState = z.infer<typeof curationStateSchema>;

const trim = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const firstKeys = <V>(r: Record<string, V>, n: number, keyMax: number): Record<string, V> => Object.fromEntries(Object.entries(r).filter(([k]) => k.length <= keyMax).slice(0, n));

/**
  Bring a server-built state within the schema's limits, so a playlist can always be saved and
  sent back (review finding 2). Long lists keep the entries the schema allows: the first of what
  the person named, the newest of what rotated out. Anything that still fails the schema is
  reported to the caller rather than stored.
*/
export function clampCurationState(s: CurationState): CurationState {
  const i = s.intent;
  const credit = (c: CurationState["intent"]["excludedArtists"][number]) => ({ ...c, name: trim(c.name, 200), ...(c.disambiguation !== undefined ? { disambiguation: trim(c.disambiguation, 200) } : {}) });
  const intent: CurationState["intent"] = {
    ...i,
    genres: firstKeys(i.genres, 40, 60),
    avoidGenres: firstKeys(i.avoidGenres, 60, 60),
    moods: i.moods.filter((m) => m.value.length <= 40).slice(0, 20),
    anchorArtists: i.anchorArtists.slice(0, 20).map(credit),
    anchorRecordings: i.anchorRecordings.slice(0, 20).map((r) => ({ ...r, title: trim(r.title, 300), artists: r.artists.slice(0, 20).map(credit), isrcs: r.isrcs.filter((x) => x.length <= 20).slice(0, 10) })),
    excludedArtists: i.excludedArtists.slice(0, 150).map(credit),
    excludedRecordings: [...new Set(i.excludedRecordings)].slice(0, 600),
    contexts: i.contexts.filter((c) => c.length <= 40).slice(0, 20),
    unknownTerms: i.unknownTerms.map((t) => trim(t, 60)).slice(0, 20),
    notes: i.notes.map((n) => trim(n, 400)).slice(0, 20),
  };
  return {
    ...s,
    intent,
    recordings: firstKeys(s.recordings, 600, 80),
    recentlyRemoved: [...new Set(s.recentlyRemoved)].slice(-300),
    text: trim(s.text, 500),
    context: s.context === null ? null : trim(s.context, 40),
  };
}
