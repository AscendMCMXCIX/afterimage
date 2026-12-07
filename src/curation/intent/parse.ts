/*
  Deterministic request parser (curation v2). Reads only the text the person typed. Fixes the v1
  faults recorded in docs/research/ENGINE_AUDIT.md:
  - negation: "no metal", "without vocals", "anything but country" are exclusions, not requests;
  - genre names that contain ordinary words ("new wave", "new age", "deep house") are matched as
    whole phrases first, so they never trigger "new releases" or anything else;
  - "new" or "latest" is a soft preference for recent music, never a hard year filter;
  - unknown words are reported, never guessed into genres.
*/

import { GENRES, normaliseGenreLabel } from "@/engine/genres";
import type { EnergyJourney, Vocals } from "../types";
import { CLEAN_PHRASES, CONTEXT_RULES, DEEP_PHRASES, HITS_PHRASES, INSTRUMENTAL_PHRASES, JOURNEY_PHRASES, NEGATORS, RECENT_PHRASES, SCOPE_BREAKS, STOPWORDS, VOCAL_PHRASES } from "./lexicon";

export interface ParsedText {
  genres: Record<string, number>;
  /** Hard "no" genres. */
  avoidGenres: string[];
  /** "less X": present but softer. Ranking penalises these; they are not excluded. */
  softAvoidGenres: string[];
  moods: string[];
  avoidMoods: string[];
  energy: number | null;
  journey: EnergyJourney | null;
  vocals: Vocals | null;
  years: { from: number | null; to: number | null; hard: boolean } | null;
  preferRecent: boolean;
  explicit: "avoid" | null;
  /** 0 familiar … 1 adventurous, when the text says so. */
  discovery: number | null;
  contexts: string[];
  unknownTerms: string[];
}

type Payload =
  | { kind: "genre"; id: string }
  | { kind: "context"; index: number }
  | { kind: "journey"; journey: EnergyJourney }
  | { kind: "instrumental" }
  | { kind: "vocal" }
  | { kind: "clean" }
  | { kind: "deep" }
  | { kind: "hits" }
  | { kind: "recent" };

interface Phrase {
  tokens: string[];
  payload: Payload;
}

export function tokenize(text: string): string[] {
  return normaliseGenreLabel(text)
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9'&\-\s,.;:!?()/]/g, " ")
    .replace(/([,.;:!?()/])/g, " $1 ")
    .split(/\s+/)
    .map((t) => t.replace(/^['-]+|['-]+$/g, ""))
    .filter(Boolean);
}

const PHRASES: Phrase[] = (() => {
  const out: Phrase[] = [];
  const add = (text: string, payload: Payload) => {
    const tokens = tokenize(text);
    if (tokens.length) out.push({ tokens, payload });
  };
  for (const g of GENRES) {
    add(g.label, { kind: "genre", id: g.id });
    add(g.id.replace(/-/g, " "), { kind: "genre", id: g.id });
    add(g.id, { kind: "genre", id: g.id });
    for (const a of g.aliases ?? []) add(a, { kind: "genre", id: g.id });
  }
  CONTEXT_RULES.forEach((r, index) => r.phrases.forEach((p) => add(p, { kind: "context", index })));
  for (const j of JOURNEY_PHRASES) for (const p of j.phrases) add(p, { kind: "journey", journey: j.journey });
  INSTRUMENTAL_PHRASES.forEach((p) => add(p, { kind: "instrumental" }));
  VOCAL_PHRASES.forEach((p) => add(p, { kind: "vocal" }));
  CLEAN_PHRASES.forEach((p) => add(p, { kind: "clean" }));
  DEEP_PHRASES.forEach((p) => add(p, { kind: "deep" }));
  HITS_PHRASES.forEach((p) => add(p, { kind: "hits" }));
  RECENT_PHRASES.forEach((p) => add(p, { kind: "recent" }));
  // Longest phrases first so "new wave" beats "new", and "deep cuts" beats "deep house" by position.
  return out.sort((a, b) => b.tokens.length - a.tokens.length);
})();

const BY_FIRST = (() => {
  const m = new Map<string, Phrase[]>();
  for (const p of PHRASES) {
    const first = p.tokens[0] ?? "";
    const list = m.get(first) ?? [];
    list.push(p);
    m.set(first, list);
  }
  return m;
})();

const PUNCT = new Set([",", ".", ";", ":", "!", "?", "(", ")", "/"]);
const SOFT_YEAR_WORDS = new Set(["inspired", "influenced", "style", "styled", "sounding", "vibes", "vibe", "esque", "feel", "revival", "throwback"]);
const NUMBER_WORDS: Record<string, number> = { sixties: 1960, seventies: 1970, eighties: 1980, nineties: 1990, fifties: 1950, forties: 1940, noughties: 2000, aughts: 2000, twenties: 2020, tens: 2010 };

function decadeOf(token: string): number | null {
  const word = NUMBER_WORDS[token];
  if (word !== undefined) return word;
  const digits = /^'?(\d{2}|\d{4})s$/.exec(token)?.[1];
  if (!digits) return null;
  if (digits.length === 4) {
    const y = Number(digits);
    return y >= 1900 && y <= 2090 && y % 10 === 0 ? y : null;
  }
  const d = Number(digits);
  if (d % 10 !== 0) return null;
  return d >= 30 ? 1900 + d : 2000 + d;
}

const isYear = (t: string) => /^(19|20)\d{2}$/.test(t);

interface YearHit {
  from: number | null;
  to: number | null;
  start: number;
  end: number;
}

function findYears(tokens: string[]): YearHit[] {
  const hits: YearHit[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    const decade = decadeOf(t);
    if (decade !== null) {
      const prev = tokens[i - 1];
      let from = decade;
      let to = decade + 9;
      let start = i;
      if (prev === "early") [to, start] = [decade + 4, i - 1];
      else if (prev === "late") [from, start] = [decade + 5, i - 1];
      else if (prev === "mid") [from, to, start] = [decade + 3, decade + 6, i - 1];
      hits.push({ from, to, start, end: i });
      continue;
    }
    // "1995-2000", "1995 to 2000"
    const range = /^((?:19|20)\d{2})-((?:19|20)\d{2})$/.exec(t);
    if (range) {
      hits.push({ from: Number(range[1]), to: Number(range[2]), start: i, end: i });
      continue;
    }
    if (isYear(t) && (tokens[i + 1] === "to" || tokens[i + 1] === "-") && isYear(tokens[i + 2] ?? "")) {
      hits.push({ from: Number(t), to: Number(tokens[i + 2]), start: i, end: i + 2 });
      i += 2;
      continue;
    }
    if (isYear(t)) {
      const prev = tokens[i - 1];
      if (prev === "since" || prev === "after" || prev === "from" || prev === "post") hits.push({ from: Number(t), to: null, start: i - 1, end: i });
      else if (prev === "before" || prev === "pre" || prev === "until") hits.push({ from: null, to: Number(t), start: i - 1, end: i });
      else hits.push({ from: Number(t), to: Number(t), start: i, end: i });
    }
  }
  return hits;
}

export function parseText(text: string, now = new Date()): ParsedText {
  const tokens = tokenize(text);
  let journeyStated = false;
  const out: ParsedText = { genres: {}, avoidGenres: [], softAvoidGenres: [], moods: [], avoidMoods: [], energy: null, journey: null, vocals: null, years: null, preferRecent: false, explicit: null, discovery: null, contexts: [], unknownTerms: [] };
  const consumed = new Array<boolean>(tokens.length).fill(false);

  // Years first: they are numbers and never collide with phrases.
  const years = findYears(tokens);
  if (years.length) {
    const froms = years.map((y) => y.from).filter((y): y is number => y !== null);
    const tos = years.map((y) => y.to).filter((y): y is number => y !== null);
    const last = years.at(-1) ?? years[0] ?? { from: null, to: null, start: 0, end: 0 };
    const soft = tokens.slice(last.end + 1, last.end + 3).some((t) => SOFT_YEAR_WORDS.has(t)) || /esque$/.test(tokens[last.end] ?? "");
    const thisYear = now.getUTCFullYear();
    const from = years.some((y) => y.from === null) ? null : froms.length ? Math.min(...froms) : null;
    const to = years.some((y) => y.to === null) ? null : tos.length ? Math.min(thisYear, Math.max(...tos)) : null;
    out.years = { from, to, hard: !soft };
    for (const y of years) for (let k = Math.max(0, y.start); k <= y.end; k++) consumed[k] = true;
  }

  // Negation windows: a negator reaches up to four tokens, stopping at punctuation or a break word.
  // "anything but X" / "everything except X" is a negation too.
  const negated = new Array<"hard" | "soft" | null>(tokens.length).fill(null);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    const butNegation = t === "but" && (tokens[i - 1] === "anything" || tokens[i - 1] === "everything");
    if (!NEGATORS.includes(t) && !butNegation) continue;
    // "not too" / "no more than": not a negation of a style.
    if (tokens[i + 1] === "more" && tokens[i + 2] === "than") continue;
    const strength = t === "less" ? "soft" : "hard";
    for (let k = i + 1; k < Math.min(tokens.length, i + 5); k++) {
      const tk = tokens[k] ?? "";
      if (PUNCT.has(tk) || (SCOPE_BREAKS.includes(tk) && tk !== "but")) break;
      if (tk === "but" && k > i + 1) break;
      negated[k] = strength;
    }
  }

  const ctxEnergy: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (consumed[i]) continue;
    const candidates = BY_FIRST.get(tokens[i] ?? "") ?? [];
    const match = candidates.find((p) => p.tokens.every((tok, k) => tokens[i + k] === tok && !consumed[i + k]));
    if (!match) continue;
    const neg = negated[i];
    const p = match.payload;
    // A phrase may start with its own "no" ("no vocals"); the negator's position is then not negated.
    // Negating a phrase that is itself a "no" ("not instrumental") flips it.
    if (p.kind === "genre") {
      if (neg === "hard") out.avoidGenres.push(p.id);
      else if (neg === "soft") out.softAvoidGenres.push(p.id);
      else out.genres[p.id] = Math.min(1, (out.genres[p.id] ?? 0) + 1);
    } else if (p.kind === "context") {
      const rule = CONTEXT_RULES[p.index];
      if (!rule) continue;
      if (neg) {
        out.avoidMoods.push(...(rule.moods ?? []));
      } else {
        if (!out.contexts.includes(rule.id)) out.contexts.push(rule.id);
        for (const m of rule.moods ?? []) if (!out.moods.includes(m)) out.moods.push(m);
        if (rule.energy !== undefined) ctxEnergy.push(rule.energy);
        if (rule.vocals && out.vocals === null) out.vocals = rule.vocals;
        for (const g of rule.genres ?? []) if (!(g in out.genres)) out.genres[g] = 0.35;
        if (rule.journey && out.journey === null) out.journey = rule.journey;
      }
    } else if (p.kind === "journey") {
      // The first journey the user describes sets the shape ("start calm and build up to a peak" is
      // a build); a later phrase usually names where it ends. Phrases beat a context's default.
      if (!neg && !journeyStated) {
        out.journey = p.journey;
        journeyStated = true;
      }
    } else if (p.kind === "instrumental") {
      out.vocals = neg ? "vocal" : "instrumental";
    } else if (p.kind === "vocal") {
      out.vocals = neg ? "instrumental" : "vocal";
    } else if (p.kind === "clean") {
      if (!neg) out.explicit = "avoid";
    } else if (p.kind === "deep") {
      if (!neg) out.discovery = 0.85;
    } else if (p.kind === "hits") {
      out.discovery = neg ? 0.85 : 0.15;
    } else if (p.kind === "recent") {
      if (!neg) out.preferRecent = true;
    }
    for (let k = 0; k < match.tokens.length; k++) consumed[i + k] = true;
  }

  // Context suggestions never override a genre the person explicitly avoided.
  for (const g of [...out.avoidGenres, ...out.softAvoidGenres]) delete out.genres[g];
  out.moods = out.moods.filter((m) => !out.avoidMoods.includes(m));
  if (ctxEnergy.length) out.energy = Math.round((ctxEnergy.reduce((a, b) => a + b, 0) / ctxEnergy.length) * 10) / 10;
  // Instrumental contexts ("focus") yield to an explicit vocal request elsewhere in the text, which the loop already set last.

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    if (consumed[i] || PUNCT.has(t) || STOPWORDS.has(t) || NEGATORS.includes(t) || SCOPE_BREAKS.includes(t) || t.length < 3 || /^\d+$/.test(t)) continue;
    if (!out.unknownTerms.includes(t)) out.unknownTerms.push(t);
  }
  out.unknownTerms = out.unknownTerms.map((t) => (t.length > 40 ? `${t.slice(0, 40)}…` : t)).slice(0, 8);
  return out;
}
