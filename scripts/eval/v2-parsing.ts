/*
  Scores v2's reading of a request (src/curation/intent/parse.ts parseText → ParsedText, merged into
  an IntentProfile) against the same prompt labels as text-parsing.ts scores v1, where they map.
  Pure. Differences from the v1 scorer, stated in docs/research/ENGINE_COMPARISON.md:
  - v2 reads the request as ONE text (labels joined with commas), v1 parses each reference alone;
  - v2's energy can be unset (null) when nothing implies one; that counts as wrong when the case has
    an energy label (v1 always has a target and defaults to 3, "mid");
  - "recency" for v2 is the soft `preferRecent` flag; a recency false positive is still defined as
    a hard year range from last year onwards, which v2 never sets for "new".
*/
import { genreById, genrePairSimilarity } from "../../src/engine/genres";
import type { ParsedText } from "../../src/curation/intent/parse";
import type { IntentProfile } from "../../src/curation/types";
import type { EvalCase } from "./prompts";
import { energyBand, meanOrNull } from "./metrics";
import { requestText } from "./v2-adapter";

export interface V2ParseScore {
  id: string;
  text: string | null;
  parsedGenres: string[];
  parsedAvoidGenres: string[];
  unknownTerms: string[];
  intentGenres: string[];
  precision: number | null;
  recall: number | null;
  precisionLenient: number | null;
  recallLenient: number | null;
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
  noRecencyCase: boolean;
  softRecencyOnNoRecencyCase: boolean;
  journeyExpected: string | null;
  journeyGot: string;
  negationCase: boolean;
  negatedGenreIncluded: boolean;
  negatedGenreAvoided: boolean;
  textExclusionUnderstood: boolean | null;
}

const fmtEra = (y: { from: number | null; to: number | null } | null | undefined) => (!y || (y.from === null && y.to === null) ? "none" : `${y.from ?? "…"}-${y.to ?? "…"}`);

function lenientHit(g: string, expected: string[], families: Set<string>): boolean {
  if (expected.includes(g)) return true;
  if (expected.some((e) => genrePairSimilarity(g, e) >= 0.75)) return true;
  return families.has(genreById(g)?.family ?? "");
}

export function scoreParsingV2(c: EvalCase, parsed: ParsedText, intent: IntentProfile, now: Date): V2ParseScore {
  const raw = requestText(c.request);
  const text = raw ? raw : null;
  const parsedGenres = Object.keys(parsed.genres);
  const expected = c.labels.genres ?? [];
  const families = new Set<string>(c.labels.families ?? []);
  const strictP = expected.length && parsedGenres.length ? parsedGenres.filter((g) => expected.includes(g)).length / parsedGenres.length : null;
  const strictR = expected.length && text ? expected.filter((e) => parsedGenres.includes(e)).length / expected.length : null;
  const lenP = (expected.length || families.size) && parsedGenres.length ? parsedGenres.filter((g) => lenientHit(g, expected, families)).length / parsedGenres.length : null;
  const lenR = expected.length && text ? expected.filter((e) => parsedGenres.some((g) => g === e || genrePairSimilarity(g, e) >= 0.75)).length / expected.length : null;

  const intentGenres = Object.keys(intent.genres);
  let mass: number | null = null;
  if (expected.length || families.size) {
    const total = Object.values(intent.genres).reduce((s, w) => s + w.value, 0);
    mass = total ? Object.entries(intent.genres).reduce((s, [g, w]) => s + (lenientHit(g, expected, families) ? w.value : 0), 0) / total : 0;
  }
  const vocalsExpected = c.labels.vocals ?? "any";
  const vocalsGot = intent.vocals.value;
  const energyGot = intent.energy ? energyBand(intent.energy.value) : "unset";
  const eraExpected = fmtEra(c.labels.era ?? (c.request.advanced?.yearFrom || c.request.advanced?.yearTo ? { from: c.request.advanced.yearFrom ?? null, to: c.request.advanced.yearTo ?? null } : null));
  const eraGot = fmtEra(intent.years);
  const recent = intent.years.hard && intent.years.from !== null && intent.years.from >= now.getUTCFullYear() - 1 && intent.years.to === null;
  const avoid = new Set(c.labels.avoidGenres ?? []);
  const exclNames = new Set(intent.excludedArtists.map((a) => a.name.toLowerCase()));
  const textExclusion = c.labels.excludedArtists?.length && !c.request.advanced?.excludedArtists?.length ? c.labels.excludedArtists.every((n) => exclNames.has(n.toLowerCase())) : null;
  const journeyGot = intent.journey.value;

  return {
    id: c.id,
    text,
    parsedGenres,
    parsedAvoidGenres: parsed.avoidGenres,
    unknownTerms: parsed.unknownTerms,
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
    noRecencyCase: !!c.labels.noRecency,
    softRecencyOnNoRecencyCase: !!c.labels.noRecency && intent.preferRecent,
    journeyExpected: c.labels.journey ?? null,
    journeyGot,
    negationCase: avoid.size > 0,
    negatedGenreIncluded: avoid.size > 0 && (parsedGenres.some((g) => avoid.has(g)) || intentGenres.some((g) => avoid.has(g))),
    negatedGenreAvoided: avoid.size > 0 && Object.keys(intent.avoidGenres).some((g) => avoid.has(g)),
    textExclusionUnderstood: textExclusion,
  };
}

export interface V2ParseSummary {
  cases: number;
  textCases: number;
  precision: number | null;
  recall: number | null;
  precisionLenient: number | null;
  recallLenient: number | null;
  intentMassOnTarget: number | null;
  vocalsAccuracyLabelled: number | null;
  vocalsLabelled: number;
  spuriousVocals: number;
  energyAccuracy: number | null;
  energyLabelled: number;
  energyUnsetOnLabelled: number;
  eraAccuracy: number;
  eraAccuracyLabelled: number | null;
  recencyFalsePositives: number;
  recencyFalsePositiveIds: string[];
  softRecencyOnNoRecencyCases: string;
  journeyCorrect: string;
  negatedGenreIncluded: number;
  negatedGenreAvoided: number;
  negationCases: number;
  textExclusionsUnderstood: string;
}

export function summariseParsingV2(scores: V2ParseScore[]): V2ParseSummary {
  const withText = scores.filter((s) => s.text !== null);
  const vocalLabelled = scores.filter((s) => s.vocalsExpected !== "any");
  const energyLabelled = scores.filter((s) => s.energyExpected !== null);
  const eraLabelled = scores.filter((s) => s.eraExpected !== "none");
  const exclusions = scores.filter((s) => s.textExclusionUnderstood !== null);
  const noRecency = scores.filter((s) => s.noRecencyCase);
  const journeys = scores.filter((s) => s.journeyExpected !== null);
  return {
    cases: scores.length,
    textCases: withText.length,
    precision: meanOrNull(withText.map((s) => s.precision)),
    recall: meanOrNull(withText.map((s) => s.recall)),
    precisionLenient: meanOrNull(withText.map((s) => s.precisionLenient)),
    recallLenient: meanOrNull(withText.map((s) => s.recallLenient)),
    intentMassOnTarget: meanOrNull(scores.map((s) => s.intentMassOnTarget)),
    vocalsAccuracyLabelled: vocalLabelled.length ? vocalLabelled.filter((s) => s.vocalsCorrect).length / vocalLabelled.length : null,
    vocalsLabelled: vocalLabelled.length,
    spuriousVocals: scores.filter((s) => s.vocalsExpected === "any" && s.vocalsGot !== "any").length,
    energyAccuracy: energyLabelled.length ? energyLabelled.filter((s) => s.energyCorrect).length / energyLabelled.length : null,
    energyLabelled: energyLabelled.length,
    energyUnsetOnLabelled: energyLabelled.filter((s) => s.energyGot === "unset").length,
    eraAccuracy: scores.filter((s) => s.eraCorrect).length / Math.max(1, scores.length),
    eraAccuracyLabelled: eraLabelled.length ? eraLabelled.filter((s) => s.eraCorrect).length / eraLabelled.length : null,
    recencyFalsePositives: scores.filter((s) => s.recencyFalsePositive).length,
    recencyFalsePositiveIds: scores.filter((s) => s.recencyFalsePositive).map((s) => s.id),
    softRecencyOnNoRecencyCases: `${noRecency.filter((s) => s.softRecencyOnNoRecencyCase).length}/${noRecency.length}`,
    journeyCorrect: `${journeys.filter((s) => s.journeyGot === s.journeyExpected).length}/${journeys.length}`,
    negatedGenreIncluded: scores.filter((s) => s.negatedGenreIncluded).length,
    negatedGenreAvoided: scores.filter((s) => s.negatedGenreAvoided).length,
    negationCases: scores.filter((s) => s.negationCase).length,
    textExclusionsUnderstood: `${exclusions.filter((s) => s.textExclusionUnderstood).length}/${exclusions.length}`,
  };
}
