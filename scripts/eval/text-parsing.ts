/*
  Scores the engine's reading of a request (parseText → TextSignals, buildIntent → Intent) against
  the prompt labels. Pure. Definitions in docs/research/ENGINE_BASELINE.md → "Text parsing".
*/
import { genreById, genrePairSimilarity } from "../../src/engine/genres";
import { parseText, type Intent, type TextSignals } from "../../src/engine/intent";
import type { EvalCase } from "./prompts";
import { energyBand, meanOrNull } from "./metrics";

export interface ParseScore {
  id: string;
  text: string | null;
  parsedGenres: string[];
  unknownTerms: string[];
  intentGenres: string[];
  /** Strict: parsed genres that are expected ids / parsed genres. Null without genre labels or parsed genres. */
  precision: number | null;
  recall: number | null;
  /** Lenient: a parsed genre counts when it is an expected id, a direct neighbour of one (similarity ≥ 0.75) or in an expected family. */
  precisionLenient: number | null;
  recallLenient: number | null;
  /** Share of the intent's genre weight on expected genres (lenient match). */
  intentMassOnTarget: number | null;
  vocalsExpected: string;
  vocalsGot: string;
  vocalsCorrect: boolean;
  energyExpected: string | null;
  energyGot: string;
  energyCorrect: boolean | null;
  eraExpected: string;
  eraGot: string;
  eraCorrect: boolean;
  recencyFalsePositive: boolean;
  negationCase: boolean;
  negatedGenreIncluded: boolean;
  textExclusionUnderstood: boolean | null;
}

const fmtEra = (y: { from: number | null; to: number | null } | null | undefined) => (!y || (y.from === null && y.to === null) ? "none" : `${y.from ?? "…"}-${y.to ?? "…"}`);

function lenientHit(g: string, expected: string[], families: Set<string>): boolean {
  if (expected.includes(g)) return true;
  if (expected.some((e) => genrePairSimilarity(g, e) >= 0.75)) return true;
  return families.has(genreById(g)?.family ?? "");
}

export function scoreParsing(c: EvalCase, intent: Intent | null, now = new Date()): ParseScore {
  const texts = c.request.references.filter((r) => r.kind === "text" || r.kind === "genre" || r.kind === "mood").map((r) => r.label);
  const text = texts.length ? texts.join(" | ") : null;
  const signals: TextSignals[] = texts.map((t) => parseText(t));
  const parsed = [...new Set(signals.flatMap((s) => s.genres))];
  const expected = c.labels.genres ?? [];
  const families = new Set<string>(c.labels.families ?? []);
  const strictP = expected.length && parsed.length ? parsed.filter((g) => expected.includes(g)).length / parsed.length : null;
  const strictR = expected.length && text ? expected.filter((e) => parsed.includes(e)).length / expected.length : null;
  const lenP = (expected.length || families.size) && parsed.length ? parsed.filter((g) => lenientHit(g, expected, families)).length / parsed.length : null;
  const lenR = expected.length && text ? expected.filter((e) => parsed.some((g) => g === e || genrePairSimilarity(g, e) >= 0.75)).length / expected.length : null;

  const intentGenres = intent ? Object.keys(intent.genres) : [];
  let mass: number | null = null;
  if (intent && (expected.length || families.size)) {
    const total = Object.values(intent.genres).reduce((s, w) => s + w, 0);
    mass = total ? Object.entries(intent.genres).reduce((s, [g, w]) => s + (lenientHit(g, expected, families) ? w : 0), 0) / total : 0;
  }

  const vocalsExpected = c.labels.vocals ?? "any";
  const vocalsGot = intent?.vocals ?? "any";
  const energyGot = intent ? energyBand(intent.energy.target) : "mid";
  const eraExpected = fmtEra(c.labels.era ?? (c.request.advanced?.yearFrom || c.request.advanced?.yearTo ? { from: c.request.advanced.yearFrom ?? null, to: c.request.advanced.yearTo ?? null } : null));
  const eraGot = fmtEra(intent?.years);
  const recent = !!intent && intent.years.from !== null && intent.years.from >= now.getUTCFullYear() - 1 && intent.years.to === null;
  const avoid = new Set(c.labels.avoidGenres ?? []);
  const textExclusion = c.labels.excludedArtists?.length && !c.request.advanced?.excludedArtists?.length ? c.labels.excludedArtists.every((n) => intent?.excludedArtistNames.has(n.toLowerCase())) : null;

  return {
    id: c.id,
    text,
    parsedGenres: parsed,
    unknownTerms: [...new Set(signals.flatMap((s) => s.unknownTerms))],
    intentGenres,
    precision: strictP,
    recall: strictR,
    precisionLenient: lenP,
    recallLenient: lenR,
    intentMassOnTarget: mass,
    vocalsExpected,
    vocalsGot,
    vocalsCorrect: vocalsExpected === vocalsGot,
    energyExpected: c.labels.energy ?? null,
    energyGot,
    energyCorrect: c.labels.energy ? c.labels.energy === energyGot : null,
    eraExpected,
    eraGot,
    eraCorrect: eraExpected === eraGot,
    recencyFalsePositive: recent && eraExpected === "none",
    negationCase: avoid.size > 0,
    negatedGenreIncluded: avoid.size > 0 && (parsed.some((g) => avoid.has(g)) || intentGenres.some((g) => avoid.has(g))),
    textExclusionUnderstood: textExclusion,
  };
}

export interface ParseSummary {
  cases: number;
  textCases: number;
  precision: number | null;
  recall: number | null;
  precisionLenient: number | null;
  recallLenient: number | null;
  intentMassOnTarget: number | null;
  vocalsAccuracy: number;
  vocalsAccuracyLabelled: number | null;
  spuriousVocals: number;
  energyAccuracy: number | null;
  eraAccuracy: number;
  eraAccuracyLabelled: number | null;
  recencyFalsePositives: number;
  recencyFalsePositiveIds: string[];
  negatedGenreIncluded: number;
  negationCases: number;
  textExclusionsUnderstood: string;
}

export function summariseParsing(scores: ParseScore[]): ParseSummary {
  const withText = scores.filter((s) => s.text !== null);
  const vocalLabelled = scores.filter((s) => s.vocalsExpected !== "any");
  const eraLabelled = scores.filter((s) => s.eraExpected !== "none");
  const exclusions = scores.filter((s) => s.textExclusionUnderstood !== null);
  return {
    cases: scores.length,
    textCases: withText.length,
    precision: meanOrNull(withText.map((s) => s.precision)),
    recall: meanOrNull(withText.map((s) => s.recall)),
    precisionLenient: meanOrNull(withText.map((s) => s.precisionLenient)),
    recallLenient: meanOrNull(withText.map((s) => s.recallLenient)),
    intentMassOnTarget: meanOrNull(scores.map((s) => s.intentMassOnTarget)),
    vocalsAccuracy: scores.filter((s) => s.vocalsCorrect).length / Math.max(1, scores.length),
    vocalsAccuracyLabelled: vocalLabelled.length ? vocalLabelled.filter((s) => s.vocalsCorrect).length / vocalLabelled.length : null,
    spuriousVocals: scores.filter((s) => s.vocalsExpected === "any" && s.vocalsGot !== "any").length,
    energyAccuracy: meanOrNull(scores.map((s) => (s.energyCorrect === null ? null : s.energyCorrect ? 1 : 0))),
    eraAccuracy: scores.filter((s) => s.eraCorrect).length / Math.max(1, scores.length),
    eraAccuracyLabelled: eraLabelled.length ? eraLabelled.filter((s) => s.eraCorrect).length / eraLabelled.length : null,
    recencyFalsePositives: scores.filter((s) => s.recencyFalsePositive).length,
    recencyFalsePositiveIds: scores.filter((s) => s.recencyFalsePositive).map((s) => s.id),
    negatedGenreIncluded: scores.filter((s) => s.negatedGenreIncluded).length,
    negationCases: scores.filter((s) => s.negationCase).length,
    textExclusionsUnderstood: `${exclusions.filter((s) => s.textExclusionUnderstood).length}/${exclusions.length}`,
  };
}
