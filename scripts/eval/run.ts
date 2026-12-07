/*
  Recommendation-quality harness. Runs the labelled prompt set (scripts/eval/prompts.ts) through
  the engine with several seeds, in two catalogue modes:
    demo          the demo catalogue as it is;
    spotify-like  no similarArtists, popularity null, genres blanked on ~40% of artists (seeded),
                  tracks without genres until enriched (scripts/eval/sources.ts).
  Prints a compact summary and writes everything to scripts/eval/results/<label>.json.

  Usage: pnpm eval:quality [label] [--seeds 3] [--only id,id]
  The engine is used exactly as the server calls it (generatePlaylist with maxCalls 60,
  refreshPlaylist with maxCalls 40); nothing under src/ is changed. Definitions and the recorded
  baseline: docs/research/ENGINE_BASELINE.md.
*/
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { PlaylistDraft, Track } from "../../src/lib/playlist-types";
import { generatePlaylist, resolveReferences } from "../../src/engine/pipeline";
import { buildIntent, type Intent } from "../../src/engine/intent";
import { demoDb } from "../../src/providers/demo/catalog";
import { genreById } from "../../src/engine/genres";
import { hashString } from "../../src/engine/random";
import { trackKey } from "../../src/engine/track-text";
import { buildPrompts, type EvalCase } from "./prompts";
import { compositeScore, jaccard, mean, meanOrNull, measurePlaylist, type PlaylistMetrics } from "./metrics";
import { scoreParsing, summariseParsing, type ParseScore, type ParseSummary } from "./text-parsing";
import { refreshStudy, REFRESH_RUNS, ROTATION_PERCENT, type RefreshCaseResult } from "./refresh";
import { EvalSource, METHODS, type CatalogMode, type Method } from "./sources";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { seeds: { type: "string", default: "3" }, only: { type: "string" } } });
const LABEL = (positionals[0] ?? "baseline").replace(/[^\w.-]/g, "_");
const SEEDS = Math.max(1, Math.min(10, Number(values.seeds) || 3));
const MODES: CatalogMode[] = ["demo", "spotify-like"];
const REFRESH_CASES = ["melodic-bass-artist", "lofi-study", "2010s-indie-pop", "exclude-artist-control", "exclude-anchor-artist", "exclude-featured-artist", "explicit-avoid-hiphop", "year-range-synthwave", "artist-cap-1", "instrumental-control"];
const LATENCY_CONCURRENCY = 6;

const truth = (t: Track): Track => demoDb().tracks.get(t.id) ?? t;
const seedFor = (i: number) => (i + 1) * 7919;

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
  calls: { total: number; budgeted: number; unbudgeted: number; enrichLookups: number; byMethod: Record<Method, number> };
  trackKeys: string[];
  trackIds: string[];
}

interface CaseResult {
  id: string;
  category: string;
  context: string | null;
  family: string | null;
  inCatalogue: boolean;
  request: string;
  intent: { genres: Record<string, number>; energy: number; vocals: string; years: string; excludedArtists: string[]; searchTerms: string[]; moods: string[] } | null;
  mean: Partial<Record<NumericKey, number | null>>;
  energyBandHitRate: number | null;
  composite: number;
  seedVariety: number | null;
  deterministicUnderLatency: boolean | null;
  latencyWallMs: number | null;
  calls: { total: number; budgeted: number; unbudgeted: number; enrichLookups: number; byMethod: Record<Method, number> };
  cpuMs: number;
  parse: ParseScore;
  reasons: string[];
  notes: string[];
  sample: string[];
  seeds: SeedRun[];
}

interface ModeResult {
  mode: CatalogMode;
  overall: Record<string, number | null>;
  breakdown: Record<"category" | "context" | "family", Record<string, Record<string, number | null>>>;
  worst: { id: string; composite: number; reasons: string[] }[];
  parsing: ParseSummary;
  refresh: RefreshCaseResult[];
  cases: CaseResult[];
}

function describeRequest(c: EvalCase): string {
  const refs = c.request.references.map((r) => `${r.kind}:${r.label}`).join(" + ");
  const adv = c.request.advanced ? ` | advanced ${JSON.stringify({ ...c.request.advanced, excludedArtists: c.request.advanced.excludedArtists?.map((a) => a.name) })}` : "";
  return `${refs} | ${Math.round(c.request.targetDurationMs / 60_000)} min${adv}`;
}

function sampleOf(draft: PlaylistDraft): string[] {
  return draft.items.map((i) => {
    const t = truth(i.track);
    return `${t.title} — ${t.artists.map((a) => a.name).join(", ")} [${t.genres.join(", ")}] ${t.album.releaseYear ?? "?"}${t.explicit ? " E" : ""}`;
  });
}

function reasonsFor(c: EvalCase, m: Partial<Record<NumericKey, number | null>>, p: ParseScore, errors: string[]): string[] {
  const failures = errors.length;
  const r: string[] = [];
  const v = (k: NumericKey) => m[k] ?? null;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  if (failures) r.push(`${failures} seed(s) failed to generate ("${errors[0]}")`);
  if ((v("tracks") ?? 0) === 0) r.push("empty playlist");
  if (c.labels.inCatalogue === false) r.push("intended genre has no demo artists");
  if ((v("durationError") ?? 0) > 0.1) r.push(`length off by ${pct(v("durationError")!)} (${v("durationMin")!.toFixed(0)} of ${Math.round(c.request.targetDurationMs / 60_000)} min)`);
  if (v("genreFit") !== null && v("genreFit")! < 0.6) r.push(`genre fit ${v("genreFit")!.toFixed(2)}`);
  if (v("familyShare") !== null && v("familyShare")! < 0.6) r.push(`only ${pct(v("familyShare")!)} in the expected family`);
  if ((v("excludedArtistViolations") ?? 0) > 0) r.push(`excluded artist present (${v("excludedArtistViolations")!.toFixed(1)} tracks)`);
  if ((v("explicitViolations") ?? 0) > 0) r.push(`explicit tracks despite "avoid" (${v("explicitViolations")!.toFixed(1)})`);
  if ((v("yearViolations") ?? 0) > 0) r.push(`tracks outside the era (${v("yearViolations")!.toFixed(1)})`);
  if ((v("artistCapViolations") ?? 0) > 0) r.push(`artist cap exceeded (${v("artistCapViolations")!.toFixed(1)})`);
  if (v("eraShare") !== null && v("eraShare")! < 0.9) r.push(`${pct(v("eraShare")!)} of tracks in the asked era`);
  if (v("vocalsViolationShare") !== null && v("vocalsViolationShare")! > 0.3) r.push(`${pct(v("vocalsViolationShare")!)} of tracks break the ${c.labels.vocals ?? c.request.advanced?.vocals} preference`);
  if (v("energyInBandShare") !== null && v("energyInBandShare")! < 0.5) r.push(`${pct(v("energyInBandShare")!)} of tracks in the ${c.labels.energy} energy band (mean ${v("meanEnergy")!.toFixed(1)})`);
  if (v("avoidGenreShare") !== null && v("avoidGenreShare")! > 0) r.push(`${pct(v("avoidGenreShare")!)} of tracks in a genre the request rules out`);
  if (v("arcCorrelation") !== null && v("arcCorrelation")! < 0.3) r.push(`energy arc ignores the "${c.labels.journey}" journey (ρ ${v("arcCorrelation")!.toFixed(2)})`);
  if (v("deepCutShare") !== null && v("deepCutShare")! < 0.5) r.push(`only ${pct(v("deepCutShare")!)} deep cuts (popularity < 40; mean ${v("meanPopularity")?.toFixed(0)})`);
  if (p.recencyFalsePositive) r.push(`parsed as "new releases" (years ${p.eraGot})`);
  if (!p.vocalsCorrect) r.push(`vocals read as ${p.vocalsGot}, wanted ${p.vocalsExpected}`);
  if (p.energyCorrect === false) r.push(`energy read as ${p.energyGot}, wanted ${p.energyExpected}`);
  if (!p.eraCorrect && !p.recencyFalsePositive) r.push(`era read as ${p.eraGot}, wanted ${p.eraExpected}`);
  if (p.negatedGenreIncluded) r.push("negated genre was added to the intent");
  if (p.textExclusionUnderstood === false) r.push("artist exclusion in the text was not understood");
  if (p.unknownTerms.length) r.push(`search terms: ${p.unknownTerms.map((t) => `"${t}"`).join(", ")}`);
  return r;
}

async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]!();
      }
    }),
  );
  return out;
}

async function runCase(c: EvalCase, mode: CatalogMode): Promise<{ result: CaseResult; firstIntent: Intent | null }> {
  const seeds: SeedRun[] = [];
  let firstIntent: Intent | null = null;
  let firstDraft: PlaylistDraft | null = null;
  for (let s = 0; s < SEEDS; s++) {
    const source = new EvalSource({ mode });
    const t0 = performance.now();
    const seed = seedFor(s);
    try {
      const res = await generatePlaylist({ source, maxCalls: 60 }, { ...c.request, seed });
      const cpuMs = performance.now() - t0;
      if (s === 0) {
        firstIntent = res.intent;
        firstDraft = res.draft;
      }
      const metrics = measurePlaylist(res.draft.items, { request: c.request, labels: c.labels, intentGenres: res.intent.genres, truth });
      seeds.push({
        seed,
        metrics,
        composite: compositeScore(metrics),
        cpuMs,
        calls: { total: source.totalCalls, budgeted: res.calls, unbudgeted: source.totalCalls - res.calls, enrichLookups: source.enrichLookups, byMethod: { ...source.counts } },
        trackKeys: res.draft.items.map((i) => trackKey(i.track)),
        trackIds: res.draft.items.map((i) => i.track.id),
      });
    } catch (err) {
      // The engine refused or failed: still record how it read the request, for the parsing scores.
      if (s === 0) firstIntent = buildIntent(c.request, await resolveReferences({ source: new EvalSource({ mode }) }, c.request));
      seeds.push({ seed, error: err instanceof Error ? err.message : String(err), composite: 0, cpuMs: performance.now() - t0, calls: { total: source.totalCalls, budgeted: 0, unbudgeted: source.totalCalls, enrichLookups: source.enrichLookups, byMethod: { ...source.counts } }, trackKeys: [], trackIds: [] });
    }
  }
  const ok = seeds.filter((s) => s.metrics);
  const meanMetrics: Partial<Record<NumericKey, number | null>> = {};
  for (const k of NUMERIC) meanMetrics[k] = meanOrNull(ok.map((s) => s.metrics![k]));
  const hits = ok.map((s) => s.metrics!.energyBandHit).filter((x): x is boolean => x !== null);
  const pairs: number[] = [];
  const filled = ok.filter((s) => s.trackKeys.length > 0);
  for (let i = 0; i < filled.length; i++) for (let j = i + 1; j < filled.length; j++) pairs.push(jaccard(filled[i]!.trackKeys, filled[j]!.trackKeys));
  const sumCalls = (f: (s: SeedRun) => number) => mean(seeds.map(f));
  const byMethod = Object.fromEntries(METHODS.map((m) => [m, sumCalls((s) => s.calls.byMethod[m])])) as Record<Method, number>;
  const parse = scoreParsing(c, firstIntent);
  return {
    firstIntent,
    result: {
      id: c.id,
      category: c.category,
      context: c.context ?? null,
      family: c.family ?? null,
      inCatalogue: c.labels.inCatalogue !== false,
      request: describeRequest(c),
      intent: firstIntent
        ? {
            genres: firstIntent.genres,
            energy: Math.round(firstIntent.energy.target * 100) / 100,
            vocals: firstIntent.vocals,
            years: `${firstIntent.years.from ?? "…"}-${firstIntent.years.to ?? "…"}`,
            excludedArtists: [...firstIntent.excludedArtistNames],
            searchTerms: firstIntent.searchTerms,
            moods: firstIntent.moods,
          }
        : null,
      mean: meanMetrics,
      energyBandHitRate: hits.length ? hits.filter(Boolean).length / hits.length : null,
      composite: mean(seeds.map((s) => s.composite)),
      seedVariety: pairs.length ? mean(pairs) : null,
      deterministicUnderLatency: null,
      latencyWallMs: null,
      calls: { total: sumCalls((s) => s.calls.total), budgeted: sumCalls((s) => s.calls.budgeted), unbudgeted: sumCalls((s) => s.calls.unbudgeted), enrichLookups: sumCalls((s) => s.calls.enrichLookups), byMethod },
      cpuMs: mean(seeds.map((s) => s.cpuMs)),
      parse,
      reasons: reasonsFor(c, meanMetrics, parse, seeds.filter((s) => s.error).map((s) => s.error!)),
      notes: firstDraft?.summary.notes ?? seeds.filter((s) => s.error).map((s) => s.error!),
      sample: firstDraft ? sampleOf(firstDraft) : [],
      seeds,
    },
  };
}

/** Same seed again behind simulated latency: wall time, and whether the playlist is identical. */
async function latencyRun(c: EvalCase, mode: CatalogMode, reference: CaseResult): Promise<void> {
  const source = new EvalSource({ mode, latencySeed: hashString(`${mode}:${c.id}`) });
  const t0 = performance.now();
  try {
    const res = await generatePlaylist({ source, maxCalls: 60 }, { ...c.request, seed: seedFor(0) });
    reference.latencyWallMs = performance.now() - t0;
    const first = reference.seeds[0]?.trackIds ?? [];
    reference.deterministicUnderLatency = first.length === res.draft.items.length && res.draft.items.every((i, k) => i.track.id === first[k]);
  } catch {
    reference.latencyWallMs = performance.now() - t0;
    reference.deterministicUnderLatency = reference.seeds[0]?.error !== undefined;
  }
}

function aggregate(cases: CaseResult[]): Record<string, number | null> {
  const ok = cases.filter((c) => c.seeds.some((s) => s.metrics));
  const m = (k: NumericKey) => meanOrNull(ok.map((c) => c.mean[k] ?? null));
  const sum = (k: NumericKey) => ok.reduce((s, c) => s + (c.mean[k] ?? 0), 0);
  const casesWith = (k: NumericKey) => ok.filter((c) => (c.mean[k] ?? 0) > 0).length;
  const lat = cases.map((c) => c.latencyWallMs).filter((x): x is number => x !== null).sort((a, b) => a - b);
  return {
    cases: cases.length,
    failedCases: cases.length - ok.length,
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
    adjacentSameArtist: m("adjacentSameArtist"),
    nearSameArtist: m("nearSameArtist"),
    avgTransition: m("avgTransition"),
    flowGain: m("flowGain"),
    seedVariety: meanOrNull(ok.map((c) => c.seedVariety)),
    determinismRate: meanOrNull(cases.map((c) => (c.deterministicUnderLatency === null ? null : c.deterministicUnderLatency ? 1 : 0))),
    callsTotal: mean(cases.map((c) => c.calls.total)),
    callsMax: Math.max(...cases.map((c) => c.calls.total)),
    callsBudgeted: mean(cases.map((c) => c.calls.budgeted)),
    callsUnbudgeted: mean(cases.map((c) => c.calls.unbudgeted)),
    casesOverBudget: cases.filter((c) => c.calls.total > 60).length,
    latencyWallMsMean: lat.length ? mean(lat) : null,
    latencyWallMsP90: lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.9))]! : null,
    cpuMs: mean(cases.map((c) => c.cpuMs)),
  };
}

function breakdown(cases: CaseResult[], key: "category" | "context" | "family"): Record<string, Record<string, number | null>> {
  const groups = new Map<string, CaseResult[]>();
  for (const c of cases) {
    const g = c[key];
    if (!g) continue;
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  const out: Record<string, Record<string, number | null>> = {};
  for (const [g, cs] of [...groups].sort()) {
    const m = (k: NumericKey) => meanOrNull(cs.map((c) => c.mean[k] ?? null));
    out[g] = {
      n: cs.length,
      composite: mean(cs.map((c) => c.composite)),
      genreFit: m("genreFit"),
      familyShare: m("familyShare"),
      labelFit: meanOrNull(cs.map((c) => c.mean.genreFit ?? c.mean.familyShare ?? null)),
      durationError: m("durationError"),
      hardViolationShare: m("hardViolationShare"),
      vocalsViolationShare: m("vocalsViolationShare"),
      energyInBandShare: m("energyInBandShare"),
      uniqueArtistRatio: m("uniqueArtistRatio"),
      calls: mean(cs.map((c) => c.calls.total)),
    };
  }
  return out;
}

// ---------------------------------------------------------------- printing ----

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
  ["Share of tracks with fit ≥ 0.7", "genreFit07", pc],
  ["Share in expected family", "familyShare", pc],
  ["Fit to engine's own intent", "intentFit", f2],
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
  ["Energy-arc ρ vs stated journey", "arcCorrelation", f2],
  ["Tracks inside asked era", "eraShare", pc],
  ["Deep-cut share (\"deep cuts\" cases)", "deepCutShare", pc],
  ["Adjacent same artist", "adjacentSameArtist", f2],
  ["Same artist 2-3 apart", "nearSameArtist", f2],
  ["Avg transition cost", "avgTransition", f2],
  ["Flow gain vs shuffle", "flowGain", pc],
  ["Seed variety (Jaccard, lower = more varied)", "seedVariety", f2],
  ["Deterministic under latency", "determinismRate", pc],
  ["Provider calls per generation", "callsTotal", f1],
  ["  budgeted (counted by the engine)", "callsBudgeted", f1],
  ["  unbudgeted", "callsUnbudgeted", f1],
  ["  max in one case", "callsMax", f0],
  ["  cases over the 60-call budget", "casesOverBudget", f0],
  ["Wall time, 5-40 ms latency (mean ms)", "latencyWallMsMean", f0],
  ["Wall time p90 (ms)", "latencyWallMsP90", f0],
  ["Engine time, no latency (ms)", "cpuMs", f0],
];

function printReport(results: ModeResult[]) {
  console.log(`\nAFTERIMAGE recommendation-quality harness — label "${LABEL}", ${SEEDS} seed(s), ${results[0]!.cases.length} cases\n`);
  console.log(table(["Metric", ...results.map((r) => r.mode)], SUMMARY_ROWS.map(([label, key, fmt]) => [label, ...results.map((r) => fmt(r.overall[key]))])));

  for (const key of ["category", "context", "family"] as const) {
    console.log(`\nBy ${key} (composite / label fit = genre fit, else family share / hard viol. / vocals viol. / energy in band) — ${results.map((r) => r.mode).join(" | ")}`);
    const groups = Object.keys(results[0]!.breakdown[key]);
    console.log(
      table(
        [key, "n", ...results.flatMap((r) => [`${r.mode} comp`, "fit", "dur", "hard", "voc", "band"])],
        groups.map((g) => [g, f0(results[0]!.breakdown[key][g]!.n), ...results.flatMap((r) => { const b = r.breakdown[key][g]!; return [f2(b.composite), f2(b.labelFit), pc(b.durationError), pc(b.hardViolationShare), pc(b.vocalsViolationShare), pc(b.energyInBandShare)]; })]),
      ),
    );
  }

  for (const r of results) {
    console.log(`\nWorst 10 cases (${r.mode})`);
    for (const w of r.worst) console.log(`  ${w.composite.toFixed(2)}  ${w.id}: ${w.reasons.join("; ") || "–"}`);
  }

  console.log("\nText parsing and intent (per mode: intent depends on resolved references)");
  const pr: [string, (p: ParseSummary) => string][] = [
    ["Genre precision (strict)", (p) => pc(p.precision)],
    ["Genre recall (strict)", (p) => pc(p.recall)],
    ["Genre precision (lenient)", (p) => pc(p.precisionLenient)],
    ["Genre recall (lenient)", (p) => pc(p.recallLenient)],
    ["Intent weight on target genres", (p) => pc(p.intentMassOnTarget)],
    ["Vocals correct (labelled cases)", (p) => pc(p.vocalsAccuracyLabelled)],
    ["Vocals set when none asked", (p) => String(p.spuriousVocals)],
    ["Energy band correct", (p) => pc(p.energyAccuracy)],
    ["Era correct (labelled cases)", (p) => pc(p.eraAccuracyLabelled)],
    ["Era correct (all cases)", (p) => pc(p.eraAccuracy)],
    ["Recency false positives", (p) => `${p.recencyFalsePositives} (${p.recencyFalsePositiveIds.join(", ") || "none"})`],
    ["Negated genre added to intent", (p) => `${p.negatedGenreIncluded}/${p.negationCases}`],
    ["Artist exclusion in text understood", (p) => p.textExclusionsUnderstood],
  ];
  console.log(table(["Measure", ...results.map((r) => r.mode)], pr.map(([l, fn]) => [l, ...results.map((r) => fn(r.parsing))])));

  console.log(`\nRefresh: ${REFRESH_RUNS} weekly passes at ${ROTATION_PERCENT}%, measured against the original request`);
  const rows: string[][] = [];
  for (const r of results)
    for (const x of r.refresh)
      rows.push([`${x.id} (${r.mode})`, pc(x.summary.meanSwapShare), f2(x.summary.swapVsRequested), String(x.summary.recycledInCoolDown), pc(x.summary.orderPreserved), f2(x.summary.identityDriftTruth), f2(x.summary.labelFitDrift), `${x.summary.violationsAtStart}→${x.summary.violationsAtEnd} (max ${x.summary.maxViolationsDuringRuns})`, String(x.summary.excludedArtistReturns), String(x.summary.explicitReturns), String(x.summary.yearReturns), pc(x.summary.durationErrorAtEnd), f1(x.summary.meanCalls)]);
  console.log(table(["Playlist", "swap", "vs asked", "recycled", "order kept", "id drift", "label drift", "violations", "excl.", "expl.", "year", "dur err", "calls"], rows));
}

async function main() {
  const started = performance.now();
  let cases = buildPrompts();
  if (values.only) {
    const only = new Set(values.only.split(","));
    cases = cases.filter((c) => only.has(c.id));
  }
  const results: ModeResult[] = [];
  for (const mode of MODES) {
    const caseResults: CaseResult[] = [];
    for (const c of cases) caseResults.push((await runCase(c, mode)).result);
    await pool(cases.map((c, i) => () => latencyRun(c, mode, caseResults[i]!)), LATENCY_CONCURRENCY);
    const refreshCases = cases.filter((c) => REFRESH_CASES.includes(c.id));
    const refresh: RefreshCaseResult[] = [];
    for (const c of refreshCases) refresh.push(await refreshStudy(c, mode, truth));
    const worst = caseResults
      .slice()
      .sort((a, b) => a.composite - b.composite)
      .slice(0, 10)
      .map((c) => ({ id: c.id, composite: c.composite, reasons: c.reasons }));
    results.push({ mode, overall: aggregate(caseResults), breakdown: { category: breakdown(caseResults, "category"), context: breakdown(caseResults, "context"), family: breakdown(caseResults, "family") }, worst, parsing: summariseParsing(caseResults.map((c) => c.parse)), refresh, cases: caseResults });
  }
  printReport(results);
  const out = join(dirname(fileURLToPath(import.meta.url)), "results", `${LABEL}.json`);
  mkdirSync(dirname(out), { recursive: true });
  const genreLabels = Object.fromEntries([...new Set(cases.flatMap((c) => c.labels.genres ?? []))].map((g) => [g, genreById(g)?.label ?? g]));
  writeFileSync(out, JSON.stringify({ label: LABEL, createdAt: new Date().toISOString(), seeds: SEEDS, cases: cases.length, refresh: { runs: REFRESH_RUNS, rotationPercent: ROTATION_PERCENT, cases: REFRESH_CASES }, genreLabels, modes: results }, null, 1));
  console.log(`\nWrote ${out} in ${((performance.now() - started) / 1000).toFixed(1)} s. Demo catalogue only (fictional); see docs/research/ENGINE_BASELINE.md for limitations.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
});
