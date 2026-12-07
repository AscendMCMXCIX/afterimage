import type { AdvancedControls, ArtistRef, GenerationRequest, IdentityProfile, Track } from "@/lib/playlist-types";
import { findGenre, genreById, GENRES, normaliseGenreLabel } from "./genres";
import { estimateEnergy, estimateVocal } from "./features";

/*
  Intent: the musical direction a request implies, inferred from its references. Users may give
  only references; genre, mood and energy are inferred unless the advanced controls override them.
*/

export interface Intent {
  genres: Record<string, number>;
  moods: string[];
  energy: { target: number; spread: number; explicit: boolean };
  vocals: "any" | "vocal" | "instrumental";
  years: { from: number | null; to: number | null };
  anchorArtists: ArtistRef[];
  requiredTracks: Track[];
  excludedArtistIds: Set<string>;
  excludedArtistNames: Set<string>;
  excludedTrackKeys: Set<string>;
  explicit: "allow" | "avoid";
  maxPerArtist: number;
  discovery: number;
  /** Words from free-text references that may name genres the taxonomy doesn't know (used as search terms). */
  searchTerms: string[];
  notes: string[];
}

interface MoodRule {
  words: string[];
  moods?: string[];
  energy?: number;
  vocals?: "vocal" | "instrumental";
  genres?: string[];
}

/** A plain lexicon of common playlist language. Heuristic, documented in docs/RECOMMENDATIONS.md. */
const MOOD_RULES: MoodRule[] = [
  { words: ["chill", "chilled", "relax", "relaxing", "mellow", "laid back", "laid-back", "easy"], moods: ["calm"], energy: 2 },
  { words: ["calm", "peaceful", "soothing", "gentle", "quiet"], moods: ["calm"], energy: 1.5 },
  { words: ["sleep", "sleepy", "bedtime"], moods: ["calm"], energy: 1, vocals: "instrumental", genres: ["ambient", "neoclassical"] },
  { words: ["focus", "study", "studying", "concentration", "work", "coding", "deep work"], moods: ["focus"], energy: 2, vocals: "instrumental", genres: ["lo-fi", "ambient", "chillhop"] },
  { words: ["workout", "gym", "training", "lifting", "run", "running", "cardio"], moods: ["energetic"], energy: 5 },
  { words: ["party", "pregame", "pre-game", "club", "dance", "dancing"], moods: ["party"], energy: 4.5 },
  { words: ["hype", "pump", "pumped", "intense", "high energy", "high-energy", "banger", "bangers"], moods: ["energetic"], energy: 5 },
  { words: ["aggressive", "angry", "rage", "furious"], moods: ["aggressive"], energy: 5 },
  { words: ["heavy", "brutal", "crushing"], moods: ["heavy"], energy: 5 },
  { words: ["dark", "moody", "ominous", "brooding"], moods: ["dark"] },
  { words: ["sad", "melancholy", "melancholic", "heartbreak", "heartbroken", "crying", "lonely", "bittersweet"], moods: ["melancholic"], energy: 2 },
  { words: ["emotional", "feels", "feelings", "cathartic"], moods: ["emotional"] },
  { words: ["happy", "upbeat", "feel good", "feel-good", "sunny", "cheerful", "bright"], moods: ["bright"], energy: 3.8 },
  { words: ["uplifting", "euphoric", "euphoria", "hopeful", "anthemic"], moods: ["uplifting", "euphoric"], energy: 4 },
  { words: ["romantic", "love", "date night", "sensual"], moods: ["romantic"], energy: 2.5 },
  { words: ["late night", "late-night", "night drive", "midnight", "nocturnal", "after hours", "3am"], moods: ["nocturnal"], energy: 2.8 },
  { words: ["drive", "driving", "road trip", "roadtrip", "cruise", "cruising"], moods: ["driving"], energy: 3.5 },
  { words: ["dreamy", "ethereal", "hazy", "floaty"], moods: ["dreamy"], energy: 2.2 },
  { words: ["nostalgic", "nostalgia", "throwback", "retro"], moods: ["nostalgic"] },
  { words: ["atmospheric", "ambient", "spacey", "cinematic", "epic"], moods: ["atmospheric", "cinematic"] },
  { words: ["groovy", "funky", "groove"], moods: ["groovy"], energy: 3.5 },
  { words: ["summer", "beach", "tropical"], moods: ["bright", "warm"], energy: 3.6 },
  { words: ["rainy", "rain", "autumn", "fall", "winter", "cosy", "cozy"], moods: ["warm", "melancholic"], energy: 2 },
  { words: ["morning", "coffee", "sunday"], moods: ["warm", "calm"], energy: 2.4 },
  { words: ["gaming", "game"], moods: ["energetic"], energy: 4 },
  { words: ["instrumental", "no vocals", "without vocals", "no lyrics"], vocals: "instrumental" },
  { words: ["vocal", "vocals", "singalong", "sing-along", "sing along", "karaoke"], vocals: "vocal" },
];

const DECADE = /\b(19|20)?(\d)0'?s\b/g;
const YEAR_RANGE = /\b(19\d{2}|20\d{2})\s*(?:-|–|to)\s*(19\d{2}|20\d{2})\b/;
const SINCE = /\b(?:since|after|from)\s+(19\d{2}|20\d{2})\b/;

export interface TextSignals {
  genres: string[];
  moods: string[];
  energy: number[];
  vocals: ("vocal" | "instrumental")[];
  years: { from: number | null; to: number | null };
  unknownTerms: string[];
  newReleases: boolean;
}

function containsPhrase(text: string, phrase: string): boolean {
  return new RegExp(`(^|[^\\p{L}])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?($|[^\\p{L}])`, "u").test(text);
}

/** Reads genre, mood, energy, vocals and era signals from free text ("dark melodic dubstep for night drives, 2010s"). */
export function parseText(input: string): TextSignals {
  const text = ` ${normaliseGenreLabel(input)} `;
  const genres = new Set<string>();
  // Longest genre names first, so "melodic dubstep" wins over "dubstep".
  const candidates: [string, string][] = [];
  for (const g of GENRES) {
    candidates.push([g.id, g.id]);
    candidates.push([g.label.toLowerCase(), g.id]);
    for (const a of g.aliases ?? []) candidates.push([a, g.id]);
  }
  candidates.sort((a, b) => b[0].length - a[0].length);
  let remaining = text;
  for (const [name, id] of candidates) {
    if (name.length < 3 && name !== "rap") continue;
    if (containsPhrase(remaining, name)) {
      genres.add(id);
      remaining = remaining.replace(name, " ");
    }
  }
  const moods = new Set<string>();
  const energy: number[] = [];
  const vocals: ("vocal" | "instrumental")[] = [];
  for (const rule of MOOD_RULES) {
    if (rule.words.some((w) => containsPhrase(text, w))) {
      rule.moods?.forEach((m) => moods.add(m));
      if (rule.energy !== undefined) energy.push(rule.energy);
      if (rule.vocals) vocals.push(rule.vocals);
      if (genres.size === 0) rule.genres?.forEach((g) => genres.add(g));
    }
  }
  let from: number | null = null;
  let to: number | null = null;
  const range = YEAR_RANGE.exec(text);
  if (range) {
    from = Number(range[1]);
    to = Number(range[2]);
  } else {
    const since = SINCE.exec(text);
    if (since) from = Number(since[1]);
    for (const m of text.matchAll(DECADE)) {
      const century = m[1] ? Number(m[1]) * 100 : Number(m[2]) >= 3 ? 1900 : 2000;
      const start = century + Number(m[2]) * 10;
      from = from === null ? start : Math.min(from, start);
      to = to === null ? start + 9 : Math.max(to, start + 9);
    }
  }
  const newReleases = /\b(new|newest|latest|recent|fresh)\b/.test(text);
  const unknownTerms = remaining
    .split(/[,;/]| and | with /)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && s.split(" ").length <= 3 && !MOOD_RULES.some((r) => r.words.some((w) => s.includes(w))));
  return { genres: [...genres], moods: [...moods], energy, vocals, years: { from, to }, unknownTerms: unknownTerms.slice(0, 3), newReleases };
}

export interface ResolvedReferences {
  tracks: Track[];
  artists: (ArtistRef & { genres: string[] })[];
  /** Tracks drawn from referenced albums or playlists (inform the direction; not required). */
  contextTracks: Track[];
  texts: string[];
}

function addWeight(map: Record<string, number>, key: string, w: number) {
  map[key] = (map[key] ?? 0) + w;
}

export function normaliseWeights(map: Record<string, number>, keep = 8): Record<string, number> {
  const entries = Object.entries(map)
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, keep);
  const sum = entries.reduce((s, [, w]) => s + w, 0) || 1;
  return Object.fromEntries(entries.map(([k, w]) => [k, Math.round((w / sum) * 1000) / 1000]));
}

/** Builds the intent from resolved references and the advanced controls. */
export function buildIntent(request: GenerationRequest, refs: ResolvedReferences): Intent {
  const adv: AdvancedControls = request.advanced ?? {};
  const genres: Record<string, number> = {};
  const moods = new Set<string>();
  const energies: number[] = [];
  const vocalSignals: ("vocal" | "instrumental")[] = [];
  const notes: string[] = [];
  let years: { from: number | null; to: number | null } = { from: null, to: null };
  const searchTerms: string[] = [];

  for (const t of [...refs.tracks, ...refs.contextTracks]) {
    const w = refs.tracks.includes(t) ? 1.5 : 0.6;
    for (const g of t.genres) addWeight(genres, g, w / Math.max(1, t.genres.length) * 2);
    const e = estimateEnergy(t);
    if (e !== null) energies.push(e);
  }
  for (const a of refs.artists) for (const g of a.genres) addWeight(genres, g, 2 / Math.max(1, a.genres.length) * 1.5);

  for (const text of refs.texts) {
    const s = parseText(text);
    for (const g of s.genres) addWeight(genres, g, 3);
    s.moods.forEach((m) => moods.add(m));
    energies.push(...s.energy.map((e) => e)); // text energy counts as much as one reference
    vocalSignals.push(...s.vocals);
    if (s.years.from !== null || s.years.to !== null) years = s.years;
    if (s.newReleases && years.from === null) years = { from: new Date().getUTCFullYear() - 1, to: null };
    searchTerms.push(...s.unknownTerms);
  }

  for (const g of adv.genres ?? []) {
    const known = findGenre(g);
    if (known) addWeight(genres, known.id, 5);
    else searchTerms.push(g);
  }
  (adv.moods ?? []).forEach((m) => moods.add(m));

  // Moods imply genres only when nothing else does (a mood-only request: "chill focus music").
  if (Object.keys(genres).length === 0 && moods.size > 0) {
    for (const g of GENRES) {
      const overlap = g.moods.filter((m) => moods.has(m)).length;
      if (overlap >= 2 || (overlap === 1 && moods.size === 1)) addWeight(genres, g.id, overlap);
    }
    notes.push("No genre was given, so genres were chosen to match the mood.");
  }

  const genreWeights = normaliseWeights(genres);
  const genreEnergy = Object.entries(genreWeights).reduce((s, [g, w]) => s + (genreById(g)?.energy ?? 3) * w, 0);
  let target = energies.length ? energies.reduce((s, e) => s + e, 0) / energies.length : Object.keys(genreWeights).length ? genreEnergy : 3;
  if (energies.length && Object.keys(genreWeights).length) target = target * 0.6 + genreEnergy * 0.4;
  let explicitEnergy = false;
  if (typeof adv.energy === "number") {
    target = adv.energy;
    explicitEnergy = true;
  }
  const spread = energies.length > 1 ? Math.max(0.5, Math.min(1.5, stdDev(energies))) : 0.9;

  let vocals: Intent["vocals"] = "any";
  if (adv.vocals && adv.vocals !== "any") vocals = adv.vocals;
  else if (vocalSignals.length) vocals = vocalSignals.filter((v) => v === "instrumental").length > vocalSignals.length / 2 ? "instrumental" : "vocal";

  if (adv.yearFrom || adv.yearTo) years = { from: adv.yearFrom ?? null, to: adv.yearTo ?? null };

  const anchorArtists: ArtistRef[] = [];
  const seen = new Set<string>();
  for (const a of [...refs.artists, ...refs.tracks.flatMap((t) => t.artists.slice(0, 1)), ...refs.contextTracks.flatMap((t) => t.artists.slice(0, 1))]) {
    if (!seen.has(a.id)) {
      seen.add(a.id);
      anchorArtists.push({ id: a.id, name: a.name });
    }
  }

  const durationMin = request.targetDurationMs / 60000;
  const defaultMax = durationMin <= 45 ? 2 : durationMin <= 120 ? 3 : 4;

  if (Object.keys(genreWeights).length === 0) notes.push("The references carried no genre information; similarity relies on the referenced artists.");

  return {
    genres: genreWeights,
    moods: [...moods],
    energy: { target: clamp(target, 1, 5), spread, explicit: explicitEnergy },
    vocals,
    years,
    anchorArtists: anchorArtists.slice(0, 12),
    requiredTracks: adv.includeReferenceTracks === false ? [] : refs.tracks,
    excludedArtistIds: new Set((adv.excludedArtists ?? []).map((a) => a.id)),
    excludedArtistNames: new Set((adv.excludedArtists ?? []).map((a) => a.name.toLowerCase())),
    excludedTrackKeys: new Set(adv.excludedTrackKeys ?? []),
    explicit: adv.explicit ?? "allow",
    maxPerArtist: Math.max(1, Math.min(10, adv.maxPerArtist ?? defaultMax)),
    discovery: adv.discovery ?? 50,
    searchTerms: [...new Set(searchTerms)].slice(0, 4),
    notes,
  };
}

/** Rebuilds an intent from a managed playlist's stored identity (refreshes and rebuilds). */
export function intentFromIdentity(identity: IdentityProfile, opts: { targetDurationMs: number; maxPerArtist?: number; explicit?: "allow" | "avoid" }): Intent {
  const durationMin = opts.targetDurationMs / 60000;
  return {
    genres: identity.genres,
    moods: [],
    energy: { target: identity.energy.mean, spread: Math.max(0.5, identity.energy.spread), explicit: false },
    vocals: identity.vocals,
    years: { from: identity.years.from, to: null },
    anchorArtists: identity.anchorArtists,
    requiredTracks: [],
    excludedArtistIds: new Set(),
    excludedArtistNames: new Set(),
    excludedTrackKeys: new Set(),
    explicit: opts.explicit ?? (identity.explicitShare < 0.02 ? "avoid" : "allow"),
    maxPerArtist: opts.maxPerArtist ?? (durationMin <= 45 ? 2 : durationMin <= 120 ? 3 : 4),
    discovery: 50,
    searchTerms: [],
    notes: [],
  };
}

export function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export { estimateVocal };
