/*
  Engine comparison: the legacy engine (v1, src/engine/) and the curation engine (v2,
  src/curation/) on the same 63 labelled requests, the same demo tracks and the same metrics.

    v1  demo           the demo catalogue as it is (as run.ts)
    v1  spotify-like   no similar artists or popularity, genres blanked on ~40% of artists (as run.ts)
    v2  demo           the same demo catalogue through scripts/eval/v2-adapter.ts
    v2  sparse-tags    the same ~40% of artists (same seeded isBlanked) without MusicBrainz-like tags

  Both engines run in this one process, so the v1 figures are from the same run, not copied.
  Prints a side-by-side summary and writes scripts/eval/results/comparison.json (aggregates and
  per-case composites only). Method and caveats: docs/research/ENGINE_COMPARISON.md.

  Usage: pnpm eval:compare [--seeds 3] [--only id,id]
*/
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { Track } from "../../src/lib/playlist-types";
import { generatePlaylist, resolveReferences } from "../../src/engine/pipeline";
import { buildIntent, type Intent } from "../../src/engine/intent";
import { demoDb } from "../../src/providers/demo/catalog";
import { curate, type CurationResult } from "../../src/curation/pipeline";
import { parseText } from "../../src/curation/intent/parse";
import { buildPrompts, type EvalCase } from "./prompts";
import { compositeScore, jaccard, mean, meanOrNull, measurePlaylist, type PlaylistMetrics } from "./metrics";
import { scoreParsing, summariseParsing, type ParseScore } from "./text-parsing";
import { refreshStudy, type RefreshCaseResult } from "./refresh";
import { EvalSource, type CatalogMode } from "./sources";
import { DemoV1MetadataProvider, demoMatch, toCurationRequest, toPlaylistItems, truthTrack, type V2Mode } from "./v2-adapter";
import { scoreParsingV2, summariseParsingV2, type V2ParseScore } from "./v2-parsing";
import { refreshStudyV2, type V2RefreshCaseResult } from "./v2-refresh";

const { values } = parseArgs({ options: { seeds: { type: "string", default: "3" }, only: { type: "string" } } });
const SEEDS = Math.max(1, Math.min(10, Number(values.seeds) || 3));
const seedFor = (i: number) => (i + 1) * 7919;
const NOW = new Date("2026-12-07T09:00:00Z");
const REFRESH_CASES = ["melodic-bass-artist", "lofi-study", "2010s-indie-pop", "exclude-artist-control", "exclude-anchor-artist", "exclude-featured-artist", "explicit-avoid-hiphop", "year-range-synthwave", "artist-cap-1", "instrumental-control"];

const truth = (t: Track): Track => demoDb().tracks.get(t.id) ?? t;

type Engine = "v1" | "v2";
type Lane = { engine: Engine; mode: CatalogMode | V2Mode; key: string };
const LANES: Lane[] = [
  { engine: "v1", mode: "demo", key: "v1-demo" },
  { engine: "v2", mode: "demo", key: "v2-demo" },
  { engine: "v1", mode: "spotify-like", key: "v1-spotify-like" },
  { engine: "v2", mode: "sparse-tags", key: "v2-sparse-tags" },
];

type NumericKey = { [K in keyof PlaylistMetrics]: PlaylistMetrics[K] extends number | null ? K : never }[keyof PlaylistMetrics];
const NUMERIC: NumericKey[] = [
  "tracks", "durationMin", "durationError", "dupIsrc", "dupSong", "altVersions", "duplicateRate", "uniqueArtistRatio", "maxPerArtist", "maxPerArtistAnyCredit", "maxPerAlbum", "artistEntropy",
  "genreFit", "genreFit07", "familyShare", "avoidGenreShare", "intentFit", "noGenreShare", "genreMixL1", "explicitViolations", "excludedArtistViolations", "yearViolations", "artistCapViolations",
  "vocalsViolationShare", "hardViolationShare", "adjacentSameArtist", "nearSameArtist", "avgTransition", "flowGain", "meanEnergy", "energyInBandShare", "arcCorrelation", "eraShare", "meanPopularity", "deepCutShare",
];

interface SeedRun {
  seed: number;
  error?: string;
  metrics?: PlaylistMetrics;
  composite: number;
  cpuMs: number;
  calls: number;
  ids: string[];
}

interface CaseRun {
  id: string;
  category: string;
  context: string | null;
  family: string | null;
  inCatalogue: boolean;
  seeds: SeedRun[];
  mean: Partial<Record<NumericKey, number | null>>;
  energyBandHitRate: number | null;
  composite: number;
  /** v1: mean pairwise Jaccard of track ids across seeds. v2: the same; 1 means seeds change nothing. */
  seedVariety: number | null;
  seedsIdentical: boolean;
  calls: number;
  cpuMs: number;
  /** The intent had no genre weights (mood-only request read by v2): intentFit and L1 are not defined. */
  noIntentGenres: boolean;
  reasons: string[];
  notes: string[];
  limitations: string[];
}

interface LaneResult {
  lane: Lane;
  cases: CaseRun[];
  overall: Record<string, number | null>;
  breakdown: Record<string, Record<string, number | null>>;
  parsing: unknown;
  parseScores: (ParseScore | V2ParseScore)[];
  refresh: (RefreshCaseResult | V2RefreshCaseResult)[];
}

function finishCase(c: EvalCase, seeds: SeedRun[], extra: { noIntentGenres: boolean; notes: string[]; limitations: string[] }, reasons: (m: CaseRun["mean"], errors: string[]) => string[]): CaseRun {
  const ok = seeds.filter((s) => s.metrics);
  const m: CaseRun["mean"] = {};
  for (const k of NUMERIC) m[k] = meanOrNull(ok.map((s) => s.metrics![k]));
  if (extra.noIntentGenres) {
    m.intentFit = null;
    m.genreMixL1 = null;
  }
  const hits = ok.map((s) => s.metrics!.energyBandHit).filter((x): x is boolean => x !== null);
  const filled = ok.filter((s) => s.ids.length);
  const pairs: number[] = [];
  for (let i = 0; i < filled.length; i++) for (let j = i + 1; j < filled.length; j++) pairs.push(jaccard(filled[i]!.ids, filled[j]!.ids));
  const first = seeds[0]?.ids ?? [];
  return {
    id: c.id,
    category: c.category,
    context: c.context ?? null,
    family: c.family ?? null,
    inCatalogue: c.labels.inCatalogue !== false,
    seeds,
    mean: m,
    energyBandHitRate: hits.length ? hits.filter(Boolean).length / hits.length : null,
    composite: mean(seeds.map((s) => s.composite)),
    seedVariety: pairs.length ? mean(pairs) : null,
    seedsIdentical: seeds.every((s) => s.ids.length === first.length && s.ids.every((id, k) => id === first[k])),
    calls: mean(seeds.map((s) => s.calls)),
    cpuMs: mean(seeds.map((s) => s.cpuMs)),
    noIntentGenres: extra.noIntentGenres,
    reasons: reasons(m, seeds.filter((s) => s.error).map((s) => s.error!)),
    notes: extra.notes,
    limitations: extra.limitations,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function metricReasons(c: EvalCase, m: CaseRun["mean"], errors: string[]): string[] {
  const r: string[] = [];
  const v = (k: NumericKey) => m[k] ?? null;
  if (errors.length) r.push(`${errors.length} seed(s) failed ("${errors[0]}")`);
  if ((v("tracks") ?? 0) === 0) r.push("empty playlist");
  if (c.labels.inCatalogue === false) r.push("intended genre has no demo artists");
  if ((v("durationError") ?? 0) > 0.1) r.push(`length off by ${pct(v("durationError")!)} (${v("durationMin")!.toFixed(1)} of ${Math.round(c.request.targetDurationMs / 60_000)} min)`);
  if (v("genreFit") !== null && v("genreFit")! < 0.6) r.push(`genre fit ${v("genreFit")!.toFixed(2)}`);
  if (v("familyShare") !== null && v("familyShare")! < 0.6) r.push(`only ${pct(v("familyShare")!)} in the expected family`);
  if ((v("excludedArtistViolations") ?? 0) > 0) r.push(`excluded artist present (${v("excludedArtistViolations")!.toFixed(1)} tracks)`);
  if ((v("explicitViolations") ?? 0) > 0) r.push(`explicit despite "avoid" (${v("explicitViolations")!.toFixed(1)})`);
  if ((v("yearViolations") ?? 0) > 0) r.push(`outside the era (${v("yearViolations")!.toFixed(1)})`);
  if ((v("artistCapViolations") ?? 0) > 0) r.push(`artist cap exceeded (${v("artistCapViolations")!.toFixed(1)})`);
  if (v("vocalsViolationShare") !== null && v("vocalsViolationShare")! > 0.3) r.push(`${pct(v("vocalsViolationShare")!)} break the ${c.labels.vocals ?? c.request.advanced?.vocals} preference`);
  if (v("energyInBandShare") !== null && v("energyInBandShare")! < 0.5) r.push(`${pct(v("energyInBandShare")!)} in the ${c.labels.energy} energy band (mean ${v("meanEnergy")!.toFixed(1)})`);
  if (v("avoidGenreShare") !== null && v("avoidGenreShare")! > 0) r.push(`${pct(v("avoidGenreShare")!)} in a ruled-out genre`);
  if (v("arcCorrelation") !== null && v("arcCorrelation")! < 0.3) r.push(`energy arc vs "${c.labels.journey}" ρ ${v("arcCorrelation")!.toFixed(2)}`);
  if (v("deepCutShare") !== null && v("deepCutShare")! < 0.5) r.push(`only ${pct(v("deepCutShare")!)} deep cuts (mean popularity ${v("meanPopularity")?.toFixed(0)})`);
  return r;
}

function v2ParseReasons(p: V2ParseScore): string[] {
  const r: string[] = [];
  if (!p.vocalsCorrect) r.push(`vocals read as ${p.vocalsGot}, wanted ${p.vocalsExpected}`);
  if (p.energyCorrect === false) r.push(`energy read as ${p.energyGot}, wanted ${p.energyExpected}`);
  if (!p.eraCorrect) r.push(`era read as ${p.eraGot}, wanted ${p.eraExpected}`);
  if (p.journeyExpected && p.journeyGot !== p.journeyExpected) r.push(`journey read as ${p.journeyGot}, wanted ${p.journeyExpected}`);
  if (p.negatedGenreIncluded) r.push("negated genre in the intent");
  if (p.textExclusionUnderstood === false) r.push("artist exclusion in the text not understood");
  if (!p.intentGenres.length) r.push("no genre in the intent");
  if (p.unknownTerms.length) r.push(`unrecognised: ${p.unknownTerms.map((t) => `"${t}"`).join(", ")}`);
  return r;
}

// ------------------------------------------------------------------------------ runs ----

async function runV1(c: EvalCase, mode: CatalogMode): Promise<{ run: CaseRun; parse: ParseScore }> {
  const seeds: SeedRun[] = [];
  let firstIntent: Intent | null = null;
  let notes: string[] = [];
  for (let s = 0; s < SEEDS; s++) {
    const source = new EvalSource({ mode });
    const t0 = performance.now();
    try {
      const res = await generatePlaylist({ source, maxCalls: 60 }, { ...c.request, seed: seedFor(s) });
      const cpuMs = performance.now() - t0;
      if (s === 0) {
        firstIntent = res.intent;
        notes = res.draft.summary.notes;
      }
      const metrics = measurePlaylist(res.draft.items, { request: c.request, labels: c.labels, intentGenres: res.intent.genres, truth });
      seeds.push({ seed: seedFor(s), metrics, composite: compositeScore(metrics), cpuMs, calls: source.totalCalls, ids: res.draft.items.map((i) => i.track.id) });
    } catch (err) {
      if (s === 0) firstIntent = buildIntent(c.request, await resolveReferences({ source: new EvalSource({ mode }) }, c.request));
      seeds.push({ seed: seedFor(s), error: err instanceof Error ? err.message : String(err), composite: 0, cpuMs: performance.now() - t0, calls: source.totalCalls, ids: [] });
    }
  }
  const parse = scoreParsing(c, firstIntent, NOW);
  const run = finishCase(c, seeds, { noIntentGenres: false, notes, limitations: [] }, (m, e) => metricReasons(c, m, e));
  return { run, parse };
}

async function runV2(c: EvalCase, mode: V2Mode): Promise<{ run: CaseRun; parse: V2ParseScore; result: CurationResult }> {
  const seeds: SeedRun[] = [];
  const req = toCurationRequest(c.request);
  const anchorIds = new Set((req.controls.anchorRecordings ?? []).map((r) => r.mbid));
  let first: CurationResult | null = null;
  for (let s = 0; s < SEEDS; s++) {
    // The seed is not an input to v2 (it has no randomness of its own); each run starts from a fresh provider.
    const metadata = new DemoV1MetadataProvider(mode);
    const t0 = performance.now();
    const res = await curate({ metadata, match: demoMatch, now: () => NOW }, req);
    const cpuMs = performance.now() - t0;
    if (s === 0) first = res;
    const intentGenres = Object.fromEntries(Object.entries(res.intent.genres).map(([g, w]) => [g, w.value]));
    const items = toPlaylistItems(res.items, anchorIds);
    const metrics = measurePlaylist(items, { request: c.request, labels: c.labels, intentGenres, truth: (t) => truthTrack(t.id) });
    seeds.push({ seed: seedFor(s), metrics, composite: compositeScore(metrics), cpuMs, calls: metadata.totalCalls, ids: res.items.map((i) => i.recording.mbid) });
  }
  const result = first!;
  const parse = scoreParsingV2(c, parseText(req.text, NOW), result.intent, NOW);
  const run = finishCase(c, seeds, { noIntentGenres: Object.keys(result.intent.genres).length === 0, notes: result.summary.notes, limitations: result.summary.limitations }, (m, e) => [...metricReasons(c, m, e), ...v2ParseReasons(parse)]);
  return { run, parse, result };
}

// ------------------------------------------------------------------------ aggregation ----

function aggregate(cases: CaseRun[]): Record<string, number | null> {
  const ok = cases.filter((c) => c.seeds.some((s) => s.metrics));
  const m = (k: NumericKey) => meanOrNull(ok.map((c) => c.mean[k] ?? null));
  const sum = (k: NumericKey) => ok.reduce((s, c) => s + (c.mean[k] ?? 0), 0);
  const casesWith = (k: NumericKey) => ok.filter((c) => (c.mean[k] ?? 0) > 0).length;
  return {
    cases: cases.length,
    failedCases: cases.length - ok.length,
    emptyCases: ok.filter((c) => (c.mean.tracks ?? 0) === 0).length,
    composite: mean(cases.map((c) => c.composite)),
    tracks: m("tracks"),
    durationError: m("durationError"),
    casesDurationErrorOver10pct: ok.filter((c) => (c.mean.durationError ?? 0) > 0.1).length,
    duplicateRate: m("duplicateRate"),
    dupIsrcTotal: sum("dupIsrc"),
    altVersionsTotal: sum("altVersions"),
    uniqueArtistRatio: m("uniqueArtistRatio"),
    maxPerArtist: m("maxPerArtist"),
    maxPerArtistAnyCredit: m("maxPerArtistAnyCredit"),
    maxPerAlbum: m("maxPerAlbum"),
    artistEntropy: m("artistEntropy"),
    genreFit: m("genreFit"),
    genreFitInCatalogue: meanOrNull(ok.filter((c) => c.inCatalogue).map((c) => c.mean.genreFit ?? null)),
    genreFitNotInCatalogue: meanOrNull(ok.filter((c) => !c.inCatalogue).map((c) => c.mean.genreFit ?? null)),
    genreFit07: m("genreFit07"),
    familyShare: m("familyShare"),
    intentFit: m("intentFit"),
    casesWithoutIntentGenres: cases.filter((c) => c.noIntentGenres).length,
    noGenreShare: m("noGenreShare"),
    genreMixL1: m("genreMixL1"),
    avoidGenreShare: m("avoidGenreShare"),
    hardViolationShare: m("hardViolationShare"),
    casesWithHardViolations: ok.filter((c) => (c.mean.hardViolationShare ?? 0) > 0).length,
    casesExcludedArtistPresent: casesWith("excludedArtistViolations"),
    casesExplicitViolations: casesWith("explicitViolations"),
    casesYearViolations: casesWith("yearViolations"),
    casesCapViolations: casesWith("artistCapViolations"),
    vocalsViolationShare: m("vocalsViolationShare"),
    energyInBandShare: m("energyInBandShare"),
    energyBandHitRate: meanOrNull(ok.map((c) => c.energyBandHitRate)),
    arcCorrelation: m("arcCorrelation"),
    eraShare: m("eraShare"),
    deepCutShare: m("deepCutShare"),
    meanPopularity: m("meanPopularity"),
    adjacentSameArtist: m("adjacentSameArtist"),
    nearSameArtist: m("nearSameArtist"),
    avgTransition: m("avgTransition"),
    flowGain: m("flowGain"),
    seedVariety: meanOrNull(ok.map((c) => c.seedVariety)),
    seedsIdenticalRate: mean(cases.map((c) => (c.seedsIdentical ? 1 : 0))),
    callsTotal: mean(cases.map((c) => c.calls)),
    callsMax: Math.max(...cases.map((c) => c.calls)),
    cpuMs: mean(cases.map((c) => c.cpuMs)),
  };
}

function breakdown(cases: CaseRun[], key: "category" | "context" | "family"): Record<string, Record<string, number | null>> {
  const groups = new Map<string, CaseRun[]>();
  for (const c of cases) {
    const g = c[key];
    if (g) groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  const out: Record<string, Record<string, number | null>> = {};
  for (const [g, cs] of [...groups].sort()) {
    const m = (k: NumericKey) => meanOrNull(cs.map((c) => c.mean[k] ?? null));
    out[g] = {
      n: cs.length,
      composite: mean(cs.map((c) => c.composite)),
      labelFit: meanOrNull(cs.map((c) => c.mean.genreFit ?? c.mean.familyShare ?? null)),
      durationError: m("durationError"),
      hardViolationShare: m("hardViolationShare"),
      vocalsViolationShare: m("vocalsViolationShare"),
      energyInBandShare: m("energyInBandShare"),
      uniqueArtistRatio: m("uniqueArtistRatio"),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------- printing ----

const f2 = (x: number | null | undefined) => (x === null || x === undefined ? "–" : x.toFixed(2));
const f1 = (x: number | null | undefined) => (x === null || x === undefined ? "–" : x.toFixed(1));
const f0 = (x: number | null | undefined) => (x === null || x === undefined ? "–" : x.toFixed(0));
const pc = (x: number | null | undefined) => (x === null || x === undefined ? "–" : `${(x * 100).toFixed(1)}%`);

function table(header: string[], rows: string[][]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) => cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join("  ");
  return [line(header), widths.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)].join("\n");
}

const SUMMARY_ROWS: [string, string, (x: number | null | undefined) => string][] = [
  ["Composite score (0-1, ranking aid)", "composite", f2],
  ["Failed (refused) cases", "failedCases", f0],
  ["Empty playlists", "emptyCases", f0],
  ["Tracks per playlist", "tracks", f1],
  ["Duration error (mean)", "durationError", pc],
  ["Cases with duration error > 10%", "casesDurationErrorOver10pct", f0],
  ["Duplicate rate (song key)", "duplicateRate", pc],
  ["ISRC duplicates (sum of case means)", "dupIsrcTotal", f1],
  ["Alternate versions of one song", "altVersionsTotal", f1],
  ["Unique artist ratio", "uniqueArtistRatio", f2],
  ["Max tracks per artist", "maxPerArtist", f2],
  ["Max per artist, any credit", "maxPerArtistAnyCredit", f2],
  ["Max tracks per album", "maxPerAlbum", f2],
  ["Artist entropy (normalised)", "artistEntropy", f2],
  ["Genre fit to labels (mean)", "genreFit", f2],
  ["  in-catalogue genres", "genreFitInCatalogue", f2],
  ["  genres without demo artists", "genreFitNotInCatalogue", f2],
  ["Share of tracks with fit >= 0.7", "genreFit07", pc],
  ["Share in expected family", "familyShare", pc],
  ["Fit to engine's own intent", "intentFit", f2],
  ["  cases with no intent genres", "casesWithoutIntentGenres", f0],
  ["Tracks without genres (engine view)", "noGenreShare", pc],
  ["Genre-mix L1 vs intent (0-2)", "genreMixL1", f2],
  ["Tracks in a ruled-out genre", "avoidGenreShare", pc],
  ["Hard-constraint violation share", "hardViolationShare", pc],
  ["Cases with any hard violation", "casesWithHardViolations", f0],
  ["  excluded artist present", "casesExcludedArtistPresent", f0],
  ["  explicit despite avoid", "casesExplicitViolations", f0],
  ["  outside year range / era", "casesYearViolations", f0],
  ["  artist cap exceeded", "casesCapViolations", f0],
  ["Vocals-preference violations", "vocalsViolationShare", pc],
  ["Tracks in requested energy band", "energyInBandShare", pc],
  ["Mean energy in requested band", "energyBandHitRate", pc],
  ["Energy-arc rho vs stated journey", "arcCorrelation", f2],
  ["Tracks inside asked era", "eraShare", pc],
  ["Deep-cut share (\"deep cuts\" cases)", "deepCutShare", pc],
  ["Adjacent same artist", "adjacentSameArtist", f2],
  ["Same artist 2-3 apart", "nearSameArtist", f2],
  ["Avg transition cost", "avgTransition", f2],
  ["Flow gain vs shuffle", "flowGain", pc],
  ["Seed variety (Jaccard; 1 = identical)", "seedVariety", f2],
  ["Seeds give identical playlists", "seedsIdenticalRate", pc],
  ["Provider calls per generation", "callsTotal", f1],
  ["  max in one case", "callsMax", f0],
  ["Engine time, no latency (ms)", "cpuMs", f1],
];

function printReport(lanes: LaneResult[]) {
  console.log(`\nAFTERIMAGE engine comparison — v1 (src/engine) vs v2 (src/curation), ${SEEDS} seed(s), ${lanes[0]!.cases.length} cases, same demo tracks\n`);
  console.log(table(["Metric", ...lanes.map((l) => l.lane.key)], SUMMARY_ROWS.map(([label, key, fmt]) => [label, ...lanes.map((l) => fmt(l.overall[key]))])));

  console.log("\nBy category (composite / label fit / duration error / hard viol. / vocals viol. / energy in band)");
  const groups = Object.keys(lanes[0]!.breakdown);
  console.log(
    table(
      ["category", "n", ...lanes.flatMap((l) => [`${l.lane.key}`, "fit", "dur", "hard", "voc", "band"])],
      groups.map((g) => [g, f0(lanes[0]!.breakdown[g]!.n), ...lanes.flatMap((l) => { const b = l.breakdown[g]!; return [f2(b.composite), f2(b.labelFit), pc(b.durationError), pc(b.hardViolationShare), pc(b.vocalsViolationShare), pc(b.energyInBandShare)]; })]),
    ),
  );

  for (const l of lanes.filter((x) => x.lane.engine === "v2")) {
    console.log(`\nWorst 10 cases (${l.lane.key}); v1 composite in the paired mode in brackets`);
    const pairKey = l.lane.mode === "demo" ? "v1-demo" : "v1-spotify-like";
    const v1 = lanes.find((x) => x.lane.key === pairKey)!;
    for (const c of l.cases.slice().sort((a, b) => a.composite - b.composite).slice(0, 10)) {
      const p = v1.cases.find((x) => x.id === c.id)!;
      console.log(`  ${c.composite.toFixed(2)} (v1 ${p.composite.toFixed(2)})  ${c.id}: ${c.reasons.join("; ") || "–"}`);
    }
  }

  console.log("\nCases where v2 scores lower than v1 by more than 0.05 (composite)");
  for (const [v2k, v1k] of [["v2-demo", "v1-demo"], ["v2-sparse-tags", "v1-spotify-like"]] as const) {
    const a = lanes.find((x) => x.lane.key === v2k)!;
    const b = lanes.find((x) => x.lane.key === v1k)!;
    const worse = a.cases.map((c) => ({ id: c.id, d: c.composite - b.cases.find((x) => x.id === c.id)!.composite, v2: c.composite })).filter((x) => x.d < -0.05).sort((x, y) => x.d - y.d);
    console.log(`  ${v2k} vs ${v1k}: ${worse.length} — ${worse.map((w) => `${w.id} ${w.d.toFixed(2)}`).join(", ") || "none"}`);
  }

  console.log("\nText parsing (v1: per-reference parseText + buildIntent; v2: parseText on the joined text + mergeIntent)");
  const v1p = lanes.find((x) => x.lane.key === "v1-demo")!.parsing as ReturnType<typeof summariseParsing>;
  const v2p = lanes.find((x) => x.lane.key === "v2-demo")!.parsing as ReturnType<typeof summariseParsingV2>;
  const rows: [string, string, string][] = [
    ["Genre precision (strict)", pc(v1p.precision), pc(v2p.precision)],
    ["Genre recall (strict)", pc(v1p.recall), pc(v2p.recall)],
    ["Genre precision (lenient)", pc(v1p.precisionLenient), pc(v2p.precisionLenient)],
    ["Genre recall (lenient)", pc(v1p.recallLenient), pc(v2p.recallLenient)],
    ["Intent weight on target genres", pc(v1p.intentMassOnTarget), pc(v2p.intentMassOnTarget)],
    ["Vocals correct (labelled cases)", pc(v1p.vocalsAccuracyLabelled), pc(v2p.vocalsAccuracyLabelled)],
    ["Vocals set when none asked", String(v1p.spuriousVocals), String(v2p.spuriousVocals)],
    ["Energy band correct (labelled)", pc(v1p.energyAccuracy), `${pc(v2p.energyAccuracy)} (${v2p.energyUnsetOnLabelled} unset)`],
    ["Era correct (labelled cases)", pc(v1p.eraAccuracyLabelled), pc(v2p.eraAccuracyLabelled)],
    ["Era correct (all cases)", pc(v1p.eraAccuracy), pc(v2p.eraAccuracy)],
    ["Recency false positives (hard years)", `${v1p.recencyFalsePositives} (${v1p.recencyFalsePositiveIds.join(", ") || "none"})`, `${v2p.recencyFalsePositives} (${v2p.recencyFalsePositiveIds.join(", ") || "none"})`],
    ["Soft 'prefer recent' on noRecency cases", "–", v2p.softRecencyOnNoRecencyCases],
    ["Journey read correctly", "–", v2p.journeyCorrect],
    ["Negated genre added to intent", `${v1p.negatedGenreIncluded}/${v1p.negationCases}`, `${v2p.negatedGenreIncluded}/${v2p.negationCases}`],
    ["Negated genre made an avoid", "–", `${v2p.negatedGenreAvoided}/${v2p.negationCases}`],
    ["Artist exclusion in text understood", v1p.textExclusionsUnderstood, v2p.textExclusionsUnderstood],
  ];
  console.log(table(["Measure", "v1", "v2"], rows));

  console.log("\nRefresh: 10 weekly passes at 15%, measured against the original request");
  const rrows: string[][] = [];
  for (const l of lanes)
    for (const x of l.refresh) {
      const s = x.summary as RefreshCaseResult["summary"] & Partial<V2RefreshCaseResult["summary"]>;
      const tag = "matchFresh" in x && !x.matchFresh ? " no-match" : "";
      rrows.push([`${x.id} (${l.lane.key}${tag})`, pc(s.meanSwapShare), f2(s.swapVsRequested), s.unchangedPasses === undefined ? "–" : String(s.unchangedPasses), String(s.recycledInCoolDown), pc(s.orderPreserved), `${s.violationsAtStart}→${s.violationsAtEnd} (max ${s.maxViolationsDuringRuns})`, String(s.excludedArtistReturns), String(s.explicitReturns), String(s.yearReturns), pc(s.durationErrorAtEnd)]);
    }
  console.log(table(["Playlist", "swap", "vs asked", "unchanged", "recycled", "order kept", "violations", "excl.", "expl.", "year", "dur err"], rrows));
}

function refreshAggregate(rs: (RefreshCaseResult | V2RefreshCaseResult)[]): Record<string, number> {
  return {
    meanSwapShare: mean(rs.map((r) => r.summary.meanSwapShare)),
    swapVsRequested: mean(rs.map((r) => r.summary.swapVsRequested)),
    recycledInCoolDown: rs.reduce((s, r) => s + r.summary.recycledInCoolDown, 0),
    orderPreserved: mean(rs.map((r) => r.summary.orderPreserved)),
    playlistsWithViolationsAtEnd: rs.filter((r) => r.summary.violationsAtEnd > 0).length,
    violationsAtEndTotal: rs.reduce((s, r) => s + r.summary.violationsAtEnd, 0),
    maxViolationsDuringRunsTotal: rs.reduce((s, r) => s + r.summary.maxViolationsDuringRuns, 0),
    meanDurationErrorAtEnd: mean(rs.map((r) => r.summary.durationErrorAtEnd)),
  };
}

async function main() {
  const started = performance.now();
  let cases = buildPrompts();
  if (values.only) {
    const only = new Set(values.only.split(","));
    cases = cases.filter((c) => only.has(c.id));
  }
  const refreshCases = cases.filter((c) => REFRESH_CASES.includes(c.id));
  const lanes: LaneResult[] = [];
  for (const lane of LANES) {
    const runs: CaseRun[] = [];
    const parses: (ParseScore | V2ParseScore)[] = [];
    for (const c of cases) {
      if (lane.engine === "v1") {
        const { run, parse } = await runV1(c, lane.mode as CatalogMode);
        runs.push(run);
        parses.push(parse);
      } else {
        const { run, parse } = await runV2(c, lane.mode as V2Mode);
        runs.push(run);
        parses.push(parse);
      }
    }
    const refresh: (RefreshCaseResult | V2RefreshCaseResult)[] = [];
    for (const c of refreshCases) {
      if (lane.engine === "v1") refresh.push(await refreshStudy(c, lane.mode as CatalogMode, truth));
      else {
        refresh.push(await refreshStudyV2(c, lane.mode as V2Mode));
        // What planRefresh enforces on its own, without catalogue matching of new tracks.
        if (c.labels.explicit === "avoid") refresh.push(await refreshStudyV2(c, lane.mode as V2Mode, { matchFresh: false }));
      }
    }
    const parsing = lane.engine === "v1" ? summariseParsing(parses as ParseScore[]) : summariseParsingV2(parses as V2ParseScore[]);
    lanes.push({ lane, cases: runs, overall: aggregate(runs), breakdown: breakdown(runs, "category"), parsing, parseScores: parses, refresh });
  }
  printReport(lanes);

  const byKey = (k: string) => lanes.find((l) => l.lane.key === k)!;
  const perCase = cases.map((c) => {
    const row: Record<string, unknown> = { id: c.id, category: c.category, inCatalogue: c.labels.inCatalogue !== false };
    for (const l of lanes) {
      const r = l.cases.find((x) => x.id === c.id)!;
      row[l.lane.key] = { composite: Math.round(r.composite * 1000) / 1000, tracks: r.mean.tracks, durationError: r.mean.durationError, genreFit: r.mean.genreFit, familyShare: r.mean.familyShare, hardViolationShare: r.mean.hardViolationShare, vocalsViolationShare: r.mean.vocalsViolationShare, energyInBandShare: r.mean.energyInBandShare, failed: r.seeds.some((s) => s.error) };
    }
    const v2 = byKey("v2-demo").parseScores.find((p) => p.id === c.id) as V2ParseScore;
    row.v2Intent = { genres: v2.intentGenres, vocals: v2.vocalsGot, energy: v2.energyGot, era: v2.eraGot, journey: v2.journeyGot, unknown: v2.unknownTerms };
    return row;
  });
  const worst = (k: string) =>
    byKey(k)
      .cases.slice()
      .sort((a, b) => a.composite - b.composite)
      .slice(0, 10)
      .map((c) => ({ id: c.id, composite: c.composite, reasons: c.reasons, limitations: c.limitations, notes: c.notes }));
  const out = {
    label: "comparison",
    createdAt: new Date().toISOString(),
    seeds: SEEDS,
    cases: cases.length,
    lanes: LANES.map((l) => l.key),
    overall: Object.fromEntries(lanes.map((l) => [l.lane.key, l.overall])),
    byCategory: Object.fromEntries(lanes.map((l) => [l.lane.key, l.breakdown])),
    byContext: Object.fromEntries(lanes.map((l) => [l.lane.key, breakdown(l.cases, "context")])),
    parsing: Object.fromEntries(lanes.map((l) => [l.lane.key, l.parsing])),
    refresh: Object.fromEntries(
      lanes.map((l) => [
        l.lane.key,
        {
          aggregate: refreshAggregate(l.refresh.filter((r) => !("matchFresh" in r) || r.matchFresh)),
          playlists: l.refresh.map((r) => ({ id: r.id, matchFresh: "matchFresh" in r ? r.matchFresh : null, summary: r.summary, perRunViolations: r.runs.map((x) => x.violations.tracks) })),
        },
      ]),
    ),
    worst: { "v2-demo": worst("v2-demo"), "v2-sparse-tags": worst("v2-sparse-tags"), "v1-demo": worst("v1-demo"), "v1-spotify-like": worst("v1-spotify-like") },
    perCase,
  };
  const path = join(dirname(fileURLToPath(import.meta.url)), "results", "comparison.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(out, (_k, v) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 10000) / 10000 : v), 1));
  console.log(`\nWrote ${path} in ${((performance.now() - started) / 1000).toFixed(1)} s. Demo catalogue only (fictional); see docs/research/ENGINE_COMPARISON.md.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
});
