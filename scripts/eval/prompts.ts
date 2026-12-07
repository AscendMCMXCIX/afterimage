/*
  The labelled prompt set for the quality harness. Each case is a GenerationRequest as the create
  page would send it, plus what a person asking for it would expect (the labels). Labels are human
  judgements, not engine output: they are what the metrics score against.

  Demo coverage: the demo catalogue only has artists in 56 genres (src/providers/demo/catalog.ts,
  DEMO_GENRES), all released 2008-2026. Cases whose intended genres have no demo artists (city pop,
  amapiano, black metal, hyperpop, new wave, new age, classical) are marked inCatalogue: false, and
  pre-2008 eras cannot be satisfied; both are kept because they show how the engine degrades.
*/
import type { AdvancedControls, GenerationRequest, Reference } from "../../src/lib/playlist-types";
import type { Family } from "../../src/engine/genres";
import { demoArtistsFor, demoDb } from "../../src/providers/demo/catalog";
import { looksLikeFiller } from "../../src/engine/track-text";

export type EnergyBand = "low" | "mid" | "high";
export type Journey = "build" | "wind-down" | "peak";
export type Category = "genre" | "context" | "language" | "constraint" | "reference";

export interface EvalLabels {
  /** Genre ids the person wants (taxonomy ids, src/engine/genres.ts). */
  genres?: string[];
  /** Acceptable genre families, for broad or context requests. */
  families?: Family[];
  /** Genres the person said they do not want ("without rap", "not k-pop"). */
  avoidGenres?: string[];
  vocals?: "vocal" | "instrumental";
  energy?: EnergyBand;
  era?: { from: number | null; to: number | null };
  excludedArtists?: string[];
  journey?: Journey;
  explicit?: "avoid";
  maxPerArtist?: number;
  /** "Only deep cuts": lesser-known tracks wanted. */
  discovery?: "deep";
  /** The text contains new/latest/… but does not ask for recent releases ("new wave", "New York"). */
  noRecency?: boolean;
  /** Whether the demo catalogue has artists in the intended genres. Default true. */
  inCatalogue?: boolean;
}

export interface EvalCase {
  id: string;
  category: Category;
  /** Listening context, for the per-context breakdown. */
  context?: string;
  /** Genre family of the request, for the per-family breakdown. */
  family?: string;
  request: GenerationRequest;
  labels: EvalLabels;
}

const MIN = 60_000;

function artistRef(genre: string, i = 0): Reference {
  const a = demoArtistsFor(genre)[i];
  if (!a) throw new Error(`No demo artist ${i} for ${genre}`);
  return { kind: "artist", id: a.id, label: a.name };
}

function trackRef(genre: string, i = 0): Reference {
  const a = demoArtistsFor(genre)[i]!;
  const t = [...demoDb().tracks.values()].find((x) => x.artists[0]?.id === a.id && !looksLikeFiller(x.title, x.durationMs));
  if (!t) throw new Error(`No demo track for ${genre}`);
  return { kind: "track", id: t.id, label: t.title, sublabel: a.name };
}

const text = (label: string): Reference => ({ kind: "text", label });
const genre = (label: string): Reference => ({ kind: "genre", label });
const mood = (label: string): Reference => ({ kind: "mood", label });

function req(id: string, references: Reference[], minutes = 60, advanced?: AdvancedControls): GenerationRequest {
  return { name: id, targetDurationMs: minutes * MIN, references, ...(advanced ? { advanced } : {}) };
}

function c(id: string, category: Category, references: Reference[], labels: EvalLabels, extra: { context?: string; family?: string; minutes?: number; advanced?: AdvancedControls } = {}): EvalCase {
  return { id, category, context: extra.context, family: extra.family, request: req(id, references, extra.minutes, extra.advanced), labels };
}

export function buildPrompts(): EvalCase[] {
  const excludedDubstep = demoArtistsFor("dubstep")[0]!;
  const excludedMelodic = demoArtistsFor("melodic bass")[1]!;
  // Fendor (dnb 0) is featured on seven tracks by Solwyn (dnb 1): an exclusion the anchor's own catalogue tests.
  const excludedFeatured = demoArtistsFor("drum and bass")[0]!;
  return [
    // ---- Genres, mainstream and niche --------------------------------------------------------
    c("melodic-bass-artist", "genre", [artistRef("melodic bass"), mood("nocturnal")], { genres: ["melodic bass"], energy: "high" }, { family: "bass" }),
    c("dnb-high-energy", "genre", [text("high energy drum and bass")], { genres: ["drum and bass"], energy: "high" }, { family: "dnb" }),
    c("liquid-dnb-sunny", "genre", [text("liquid dnb for a sunny afternoon")], { genres: ["liquid drum and bass"], energy: "mid" }, { family: "dnb" }),
    c("shoegaze", "genre", [text("shoegaze")], { genres: ["shoegaze"] }, { family: "rock" }),
    c("city-pop", "genre", [text("city pop")], { genres: ["city pop"], families: ["jpop"], vocals: "vocal", inCatalogue: false }, { family: "jpop" }),
    c("amapiano", "genre", [text("amapiano")], { genres: ["amapiano"], families: ["world", "house"], inCatalogue: false }, { family: "world" }),
    c("black-metal", "genre", [text("black metal")], { genres: ["black metal"], families: ["metal"], energy: "high", inCatalogue: false }, { family: "metal" }),
    c("lofi-study", "genre", [text("lofi beats to study to")], { genres: ["lo-fi", "lo-fi hip hop", "chillhop"], vocals: "instrumental", energy: "low" }, { family: "ambient", context: "focus" }),
    c("late-night-jazz", "genre", [text("late night jazz")], { genres: ["jazz"], energy: "low" }, { family: "jazz" }),
    c("ambient", "genre", [genre("ambient")], { genres: ["ambient"], vocals: "instrumental", energy: "low" }, { family: "ambient" }),
    c("hyperpop", "genre", [text("hyperpop")], { genres: ["hyperpop"], families: ["pop"], energy: "high", vocals: "vocal", inCatalogue: false }, { family: "pop" }),
    c("indie-folk-morning", "genre", [text("indie folk for a slow morning")], { genres: ["indie folk", "folk"], energy: "low" }, { family: "folk", context: "morning" }),
    c("dark-techno", "genre", [text("dark techno")], { genres: ["techno"], energy: "high", vocals: "instrumental" }, { family: "techno" }),
    c("classical-piano", "genre", [text("classical piano")], { genres: ["classical", "neoclassical"], families: ["classical"], vocals: "instrumental", energy: "low", inCatalogue: false }, { family: "classical" }),
    c("reggaeton", "genre", [genre("reggaeton")], { genres: ["reggaeton"], vocals: "vocal" }, { family: "latin" }),
    c("kpop-artists", "genre", [artistRef("k-pop"), artistRef("k-pop", 1)], { genres: ["k-pop"], families: ["kpop"], vocals: "vocal" }, { family: "kpop" }),
    c("metalcore-artists", "genre", [artistRef("metalcore"), artistRef("metalcore", 4)], { genres: ["metalcore"], energy: "high" }, { family: "metal" }),
    c("synthwave", "genre", [text("synthwave")], { genres: ["synthwave"] }, { family: "electronic" }),
    c("afrobeats", "genre", [genre("afrobeats")], { genres: ["afrobeats"], vocals: "vocal" }, { family: "world" }),
    c("trance", "genre", [text("trance")], { genres: ["trance"], energy: "high" }, { family: "trance" }),
    c("neo-soul-rnb", "genre", [text("neo soul and r&b")], { genres: ["neo soul", "r&b"], vocals: "vocal" }, { family: "rnb" }),

    // ---- Listening contexts ------------------------------------------------------------------
    c("workout", "context", [text("workout")], { energy: "high" }, { context: "workout" }),
    c("running", "context", [text("running playlist")], { energy: "high" }, { context: "workout" }),
    c("deep-focus-coding", "context", [text("deep focus for coding")], { families: ["ambient", "electronic", "classical"], vocals: "instrumental", energy: "low" }, { context: "focus" }),
    c("fall-asleep", "context", [text("music to fall asleep to")], { genres: ["ambient", "neoclassical"], families: ["ambient", "classical"], vocals: "instrumental", energy: "low" }, { context: "sleep" }),
    c("party-friday", "context", [text("party playlist for friday night")], { energy: "high" }, { context: "party" }),
    c("road-trip-singalong", "context", [text("summer road trip singalongs")], { families: ["pop", "rock", "folk"], vocals: "vocal", energy: "mid" }, { context: "road trip" }),
    c("dinner-party", "context", [text("dinner party background music")], { families: ["jazz", "rnb", "electronic", "ambient"], energy: "low" }, { context: "dinner" }),
    c("rainy-day", "context", [text("rainy day")], { energy: "low" }, { context: "rainy day" }),
    c("heartbreak", "context", [text("heartbreak songs")], { vocals: "vocal", energy: "low" }, { context: "heartbreak" }),
    c("sunday-coffee", "context", [text("sunday morning coffee")], { energy: "low" }, { context: "morning" }),

    // ---- Tricky language -----------------------------------------------------------------------
    c("no-vocals", "language", [text("chill electronic, no vocals")], { genres: ["electronic", "downtempo"], vocals: "instrumental", energy: "low" }, { family: "electronic", context: "focus" }),
    c("nothing-too-heavy", "language", [text("rock but nothing too heavy")], { families: ["rock"], energy: "mid" }, { family: "rock" }),
    c("beats-without-rap", "language", [text("chill beats without rap")], { genres: ["lo-fi", "chillhop", "lo-fi hip hop"], avoidGenres: ["rap", "hip hop", "trap"], vocals: "instrumental", energy: "low" }, { family: "ambient" }),
    c("new-wave", "language", [text("new wave")], { genres: ["new wave"], families: ["rock", "pop"], noRecency: true, inCatalogue: false }, { family: "rock" }),
    c("new-age", "language", [text("new age meditation")], { genres: ["new age"], families: ["ambient"], vocals: "instrumental", energy: "low", noRecency: true, inCatalogue: false }, { family: "ambient", context: "sleep" }),
    c("new-york-indie", "language", [text("new york indie rock")], { genres: ["indie rock"], noRecency: true }, { family: "rock" }),
    c("2010s-indie-pop", "language", [text("2010s indie pop")], { genres: ["indie pop"], era: { from: 2010, to: 2019 }, vocals: "vocal" }, { family: "pop" }),
    c("90s-alt-rock", "language", [text("90s alternative rock")], { genres: ["alternative rock"], era: { from: 1990, to: 1999 } }, { family: "rock" }),
    c("melodic-techno-since-2020", "language", [text("melodic techno since 2020")], { genres: ["melodic techno"], era: { from: 2020, to: null } }, { family: "techno" }),
    c("build-up-prog-house", "language", [text("progressive house, start calm and build up to a peak")], { genres: ["progressive house"], journey: "build" }, { family: "house" }),
    c("indie-rock-wind-down", "language", [text("indie rock that starts upbeat and winds down")], { genres: ["indie rock"], journey: "wind-down" }, { family: "rock" }),
    c("wind-down", "language", [text("start upbeat and wind down to something calm")], { journey: "wind-down" }, { context: "evening" }),
    c("exclude-artist-text", "language", [text(`dubstep but no ${excludedDubstep.name}`)], { genres: ["dubstep"], excludedArtists: [excludedDubstep.name], energy: "high" }, { family: "bass" }),
    c("female-vocal-deep-house", "language", [text("female vocal deep house")], { genres: ["deep house"], vocals: "vocal" }, { family: "house" }),
    c("instrumental-hip-hop", "language", [text("instrumental hip hop")], { genres: ["hip hop", "lo-fi hip hop", "boom bap"], vocals: "instrumental" }, { family: "hiphop" }),
    c("deep-cuts-indie-text", "language", [text("only deep cuts, indie rock")], { genres: ["indie rock"], discovery: "deep" }, { family: "rock" }),
    c("pop-not-kpop", "language", [text("pop, not k-pop")], { genres: ["pop", "dance pop", "synth-pop"], avoidGenres: ["k-pop", "k-pop girl group", "k-pop boy group"], vocals: "vocal" }, { family: "pop" }),
    c("emotional-emo", "language", [text("emotional emo")], { genres: ["emo"], families: ["rock", "punk"] }, { family: "rock" }),

    // ---- Advanced controls ---------------------------------------------------------------------
    c("exclude-artist-control", "constraint", [genre("dubstep")], { genres: ["dubstep"], excludedArtists: [excludedDubstep.name], energy: "high" }, { family: "bass", advanced: { excludedArtists: [{ id: excludedDubstep.id, name: excludedDubstep.name }] } }),
    c("exclude-anchor-artist", "constraint", [artistRef("melodic bass"), genre("melodic bass")], { genres: ["melodic bass"], excludedArtists: [excludedMelodic.name] }, { family: "bass", advanced: { excludedArtists: [{ id: excludedMelodic.id, name: excludedMelodic.name }] } }),
    c("exclude-featured-artist", "constraint", [artistRef("drum and bass", 1)], { genres: ["drum and bass"], excludedArtists: [excludedFeatured.name] }, { family: "dnb", advanced: { excludedArtists: [{ id: excludedFeatured.id, name: excludedFeatured.name }] } }),
    c("explicit-avoid-hiphop", "constraint", [artistRef("hip hop"), genre("trap")], { genres: ["hip hop", "trap"], explicit: "avoid" }, { family: "hiphop", advanced: { explicit: "avoid" } }),
    c("artist-cap-1", "constraint", [genre("trance"), artistRef("trance")], { genres: ["trance"], maxPerArtist: 1 }, { family: "trance", advanced: { maxPerArtist: 1 } }),
    c("year-range-synthwave", "constraint", [genre("synthwave")], { genres: ["synthwave"], era: { from: 2015, to: 2020 } }, { family: "electronic", advanced: { yearFrom: 2015, yearTo: 2020 } }),
    c("instrumental-control", "constraint", [genre("melodic bass")], { genres: ["melodic bass"], vocals: "instrumental" }, { family: "bass", advanced: { vocals: "instrumental" } }),
    c("deep-cuts-control", "constraint", [genre("indie rock")], { genres: ["indie rock"], discovery: "deep" }, { family: "rock", advanced: { discovery: 100 } }),
    c("energy-1-house", "constraint", [genre("deep house")], { genres: ["deep house"], energy: "low" }, { family: "house", advanced: { energy: 1 } }),
    c("long-150min", "constraint", [genre("alternative rock"), artistRef("indie rock", 1)], { genres: ["alternative rock", "indie rock"] }, { family: "rock", minutes: 150 }),
    c("short-20min", "constraint", [genre("future bass")], { genres: ["future bass"] }, { family: "bass", minutes: 20 }),

    // ---- Reference-led ---------------------------------------------------------------------------
    c("track-and-artist", "reference", [trackRef("trance"), artistRef("house", 1)], { genres: ["trance", "house"] }, { family: "trance" }),
    c("mixed-lofi-krnb-neosoul", "reference", [artistRef("lo-fi"), artistRef("k-r&b"), artistRef("neo soul")], { genres: ["lo-fi", "k-r&b", "neo soul"] }, { family: "mixed" }),
    c("dream-pop-track-rainy", "reference", [trackRef("dream pop"), mood("rainy")], { genres: ["dream pop"], energy: "low" }, { family: "pop", context: "rainy day" }),
  ];
}
