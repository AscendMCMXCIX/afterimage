/*
  The words the deterministic parser understands (curation v2). Original, hand-written; every
  figure is a heuristic about the request, not a claim about any recording. Energy is 1 calm … 5
  intense.
*/

import type { EnergyJourney, Vocals } from "../types";

export interface ContextRule {
  id: string;
  phrases: string[];
  moods?: string[];
  energy?: number;
  vocals?: Vocals;
  /** Soft genre suggestions (taxonomy ids). Never hard filters. */
  genres?: string[];
  journey?: EnergyJourney;
}

/** Activities, settings and moods. A phrase matches whole words only. */
export const CONTEXT_RULES: ContextRule[] = [
  { id: "focus", phrases: ["focus", "focusing", "study", "studying", "concentration", "concentrate", "deep work", "coding", "programming", "reading"], moods: ["focus"], energy: 2, vocals: "instrumental", genres: ["lo-fi", "ambient"] },
  { id: "sleep", phrases: ["sleep", "sleeping", "fall asleep", "bedtime", "insomnia"], moods: ["calm"], energy: 1, vocals: "instrumental", genres: ["ambient"], journey: "wind-down" },
  { id: "relax", phrases: ["chill", "chilled", "chillout", "relax", "relaxing", "unwind", "mellow", "laid back", "laid-back", "lazy"], moods: ["calm"], energy: 2 },
  { id: "calm", phrases: ["calm", "peaceful", "soothing", "gentle", "quiet", "serene"], moods: ["calm"], energy: 1.5 },
  { id: "workout", phrases: ["workout", "work out", "gym", "training", "lifting", "weights", "hiit", "cardio"], moods: ["energetic"], energy: 4.8 },
  { id: "run", phrases: ["run", "running", "jog", "jogging"], moods: ["energetic"], energy: 4.5 },
  { id: "party", phrases: ["party", "pregame", "pre-game", "club", "dance", "dancing", "dancefloor"], moods: ["party"], energy: 4.5 },
  { id: "hype", phrases: ["hype", "pumped", "pump up", "intense", "high energy", "high-energy", "bangers", "adrenaline"], moods: ["energetic"], energy: 5 },
  { id: "aggressive", phrases: ["aggressive", "angry", "rage", "furious"], moods: ["aggressive"], energy: 5 },
  { id: "dinner", phrases: ["dinner", "dinner party", "cooking", "wine"], moods: ["warm"], energy: 2.5 },
  { id: "morning", phrases: ["morning", "coffee", "breakfast", "sunday morning"], moods: ["warm", "calm"], energy: 2.4 },
  { id: "drive", phrases: ["drive", "driving", "road trip", "roadtrip", "cruise", "cruising"], moods: ["driving"], energy: 3.5 },
  { id: "night", phrases: ["late night", "late-night", "night drive", "midnight", "after hours", "3am", "nocturnal"], moods: ["nocturnal"], energy: 2.8 },
  { id: "sad", phrases: ["sad", "melancholy", "melancholic", "heartbreak", "heartbroken", "crying", "lonely", "bittersweet", "breakup"], moods: ["melancholic"], energy: 2 },
  { id: "happy", phrases: ["happy", "upbeat", "feel good", "feel-good", "sunny", "cheerful", "joyful"], moods: ["bright"], energy: 3.8 },
  { id: "uplifting", phrases: ["uplifting", "euphoric", "hopeful", "anthemic", "triumphant"], moods: ["uplifting"], energy: 4 },
  { id: "romantic", phrases: ["romantic", "date night", "love songs", "sensual"], moods: ["romantic"], energy: 2.5 },
  { id: "dark", phrases: ["dark", "moody", "ominous", "brooding", "eerie"], moods: ["dark"] },
  { id: "dreamy", phrases: ["dreamy", "ethereal", "hazy", "floaty"], moods: ["dreamy"], energy: 2.2 },
  { id: "nostalgic", phrases: ["nostalgic", "nostalgia", "throwback", "throwbacks", "retro"], moods: ["nostalgic"] },
  { id: "cinematic", phrases: ["cinematic", "epic", "atmospheric", "spacey"], moods: ["atmospheric"] },
  { id: "groovy", phrases: ["groovy", "funky", "groove"], moods: ["groovy"], energy: 3.5 },
  { id: "summer", phrases: ["summer", "beach", "tropical", "poolside"], moods: ["bright", "warm"], energy: 3.6 },
  { id: "rainy", phrases: ["rainy", "rainy day", "rain", "autumn", "winter", "cosy", "cozy"], moods: ["warm", "melancholic"], energy: 2 },
  { id: "gaming", phrases: ["gaming"], moods: ["energetic"], energy: 4 },
];

export const JOURNEY_PHRASES: { journey: EnergyJourney; phrases: string[] }[] = [
  { journey: "build", phrases: ["start calm and build", "start quiet", "build up", "build to", "builds to", "building up", "builds up", "that builds", "ramp up", "ramping up", "crescendo", "warm up", "start slow", "slow start", "get faster", "gradually more"] },
  { journey: "wind-down", phrases: ["wind down", "winds down", "winding down", "that winds down", "cool down", "cooldown", "come down", "comedown", "end calm", "end slow", "fade out", "drift off"] },
  { journey: "peak", phrases: ["peak in the middle", "peak", "climax"] },
  { journey: "wave", phrases: ["ups and downs", "rollercoaster", "roller coaster", "waves", "back and forth"] },
  { journey: "steady", phrases: ["steady", "consistent", "same energy", "no surprises"] },
];

export const INSTRUMENTAL_PHRASES = ["instrumental", "instrumentals", "beats", "beat tape", "no vocals", "no vocal", "without vocals", "no lyrics", "without lyrics", "no singing", "wordless"];
export const VOCAL_PHRASES = ["vocals", "vocal", "singalong", "singalongs", "sing-along", "sing-alongs", "sing along", "sing alongs", "karaoke", "lyrics", "singing"];

export const CLEAN_PHRASES = ["clean", "no explicit", "not explicit", "family friendly", "family-friendly", "kid friendly", "kids", "radio edit", "work safe", "sfw"];

export const DEEP_PHRASES = ["deep cuts", "obscure", "underground", "hidden gems", "lesser known", "lesser-known", "undiscovered", "rare", "b-sides", "discover", "new to me", "unknown artists"];
export const HITS_PHRASES = ["hits", "popular", "classics", "well known", "well-known", "greatest", "anthems", "mainstream", "famous", "top songs"];

export const RECENT_PHRASES = ["new music", "new releases", "new songs", "latest", "recent", "fresh", "this year", "brand new", "new"];

/** Words that turn the phrase after them into a "no". */
export const NEGATORS = ["no", "not", "without", "avoid", "avoiding", "except", "excluding", "exclude", "minus", "skip", "never", "nothing", "zero", "dont", "don't", "hate", "less"];

/** Words that end a negation's reach. */
export const SCOPE_BREAKS = ["but", "and", "with", "plus", "yet", "though", "although", "for", "while", "just", "only", "please"];

export const STOPWORDS = new Set(
  "a an the and or but of for to in on at by with from into over under like some any music songs song tracks track playlist playlists mix vibe vibes vibey feel feeling kind sort type stuff something things me my i im i'm we our you your it its that this these those more most very really quite pretty bit little lot lots some please make give want need get go time day night hour hours minute minutes long short good great best nice cool style inspired sounding sound sounds artists artist band bands genre genres mood moods energy era".split(
    " ",
  ),
);
