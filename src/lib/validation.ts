import { z } from "zod";
import { IMAGE_ORIGINS } from "./preview-policy";
import { curationStateSchema } from "./curation-state";

/*
  Validation for everything the browser sends to server actions. Sizes are capped, URLs are limited
  to the provider's own hosts (no javascript: or arbitrary links reach the page), and ids are
  restricted to safe characters. Track metadata from the client is only ever shown back to its own
  owner; anything written to Spotify is written by id.
*/

const id = z.string().min(1).max(80).regex(/^[A-Za-z0-9_:-]+$/);
const text = (max: number) => z.string().max(max).transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").trim());

const externalUrl = z
  .string()
  .max(300)
  .refine((u) => {
    try {
      const url = new URL(u);
      return url.protocol === "https:" && url.hostname === "open.spotify.com";
    } catch {
      return false;
    }
  })
  .nullable();

const imageUrl = z
  .string()
  .max(400)
  .refine((u) => {
    try {
      const url = new URL(u);
      return url.protocol === "https:" && IMAGE_ORIGINS.includes(url.origin);
    } catch {
      return false;
    }
  })
  .nullable();

export const trackSchema = z.object({
  id,
  provider: z.enum(["spotify", "demo"]),
  title: text(300),
  artists: z.array(z.object({ id, name: text(200) })).min(1).max(20),
  album: z.object({ id: z.string().max(80), name: text(300), releaseYear: z.number().int().min(1800).max(2100).nullable(), imageUrl, type: z.enum(["album", "single", "compilation"]).optional() }),
  durationMs: z.number().int().min(1000).max(4 * 60 * 60 * 1000),
  explicit: z.boolean(),
  isrc: z.string().max(20).nullable(),
  popularity: z.number().min(0).max(100).nullable(),
  genres: z.array(z.string().max(60)).max(12),
  genreSource: z.enum(["artist", "reference", "inferred", "none"]),
  externalUrl,
});

export const itemSchema = z.object({
  track: trackSchema,
  locked: z.boolean(),
  pinned: z.boolean(),
  reason: text(300).optional(),
});

/*
  The most tracks one playlist can hold in AFTERIMAGE. Imports refuse a longer Spotify playlist
  rather than cut it (a cut list pushed back would delete the rest on Spotify). It also sets the
  server-action body limit in next.config.ts: a list sent whole is about 500-800 bytes a track
  (a draft's first save), and a saved playlist's writes send its stored tracks as references
  (about 60 bytes each; src/lib/item-refs.ts).
*/
export const MAX_ITEMS = 1000;
/*
  A saved playlist's target length. New generations are capped by the allowance (10 hours), but an
  imported playlist keeps its own length as its target, and refreshes keep that length, so a long
  import (production holds one of 22 hours) must still save. 1,000 tracks of 12 minutes = 200 h.
*/
export const MAX_TARGET_MS = 200 * 60 * 60_000;
export const targetDurationSchema = z.number().int().min(60_000).max(MAX_TARGET_MS);
export const itemsSchema = z.array(itemSchema).max(MAX_ITEMS);
/*
  A write to a saved playlist may send a track the server already holds as a reference to its
  position in the version the request names (src/lib/item-refs.ts). Strict, so a whole item is
  never read as a reference. The server resolves references against its own stored copy.
*/
export const itemRefSchema = z.strictObject({ ref: z.number().int().min(0).max(MAX_ITEMS - 1), id, locked: z.boolean(), pinned: z.boolean() });
export const itemsOrRefsSchema = z.array(z.union([itemRefSchema, itemSchema])).max(MAX_ITEMS);

export const referenceSchema = z.object({
  kind: z.enum(["track", "artist", "album", "playlist", "genre", "mood", "text"]),
  id: id.optional(),
  label: text(300).pipe(z.string().min(1)),
  sublabel: text(300).optional(),
  imageUrl: imageUrl.optional(),
  source: z.literal("musicbrainz").optional(),
});

export const advancedSchema = z
  .object({
    genres: z.array(text(60)).max(10).optional(),
    moods: z.array(text(40)).max(10).optional(),
    energy: z.number().min(1).max(5).nullable().optional(),
    vocals: z.enum(["any", "vocal", "instrumental"]).optional(),
    discovery: z.number().min(0).max(100).optional(),
    maxPerArtist: z.number().int().min(1).max(10).optional(),
    explicit: z.enum(["allow", "avoid"]).optional(),
    yearFrom: z.number().int().min(1900).max(2100).nullable().optional(),
    yearTo: z.number().int().min(1900).max(2100).nullable().optional(),
    excludedArtists: z.array(z.object({ id, name: text(200) })).max(50).optional(),
    excludedTrackKeys: z.array(z.string().max(400)).max(200).optional(),
    includeReferenceTracks: z.boolean().optional(),
  })
  .optional();

export const generationRequestSchema = z.object({
  name: text(100).pipe(z.string().min(1, "Give the playlist a name.")),
  targetDurationMs: z.number().int().min(10 * 60_000).max(10 * 60 * 60_000),
  references: z.array(referenceSchema).max(12),
  advanced: advancedSchema,
  curation: curationStateSchema.optional(),
});

export const identitySchema = z.object({
  genres: z.record(z.string().max(60), z.number().min(0).max(1)),
  anchorArtists: z.array(z.object({ id, name: text(200) })).max(20),
  energy: z.object({ mean: z.number().min(0).max(6), spread: z.number().min(0).max(6) }),
  years: z.object({ median: z.number().nullable(), from: z.number().nullable(), to: z.number().nullable() }),
  explicitShare: z.number().min(0).max(1),
  vocals: z.enum(["any", "vocal", "instrumental"]),
  avgDurationMs: z.number().min(0).max(4 * 60 * 60_000),
  createdAt: z.string().max(40),
  version: z.literal(1),
});

export const uuid = z.string().uuid();

export const automationSchema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(["daily", "weekly"]),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  timeOfDay: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timezone: z.string().max(64).refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone"),
  rotationPercent: z.number().int().min(5).max(60),
  onExternalChange: z.enum(["adopt", "skip"]),
});
