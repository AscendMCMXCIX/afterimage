/*
  Rotation study: N consecutive weekly smartRefresh passes (through refreshPlaylist, as the refresh
  job runs them) on generated playlists, measured against the ORIGINAL request. Definitions in
  docs/research/ENGINE_BASELINE.md → "Refresh".
*/
import type { PlaylistItem, Track } from "../../src/lib/playlist-types";
import { generatePlaylist, refreshPlaylist } from "../../src/engine/pipeline";
import { diffPlaylists, identityFit, type RotationMemory } from "../../src/engine/operations";
import { profileSimilarity } from "../../src/engine/genres";
import { hashString } from "../../src/engine/random";
import { trackKey } from "../../src/engine/track-text";
import type { EvalCase } from "./prompts";
import { constraintViolations, mean, uniformProfile, type ConstraintReport } from "./metrics";
import { EvalSource, type CatalogMode } from "./sources";

const DAY = 86_400_000;
const COOL_DOWN_DAYS = 90;
export const ROTATION_PERCENT = 15;
export const REFRESH_RUNS = 10;
const BASE = new Date("2026-12-07T09:00:00Z");

export interface RefreshRun {
  run: number;
  tracks: number;
  requested: number;
  added: number;
  removed: number;
  recycledInCoolDown: number;
  orderPreserved: number;
  identityFitEngine: number;
  identityFitTruth: number;
  labelGenreFit: number | null;
  durationError: number;
  violations: ConstraintReport;
  calls: number;
}

export interface RefreshCaseResult {
  id: string;
  mode: CatalogMode;
  runs: RefreshRun[];
  initial: { tracks: number; identityFitTruth: number; labelGenreFit: number | null; violations: ConstraintReport };
  summary: {
    meanSwapShare: number;
    swapVsRequested: number;
    recycledInCoolDown: number;
    orderPreserved: number;
    identityDriftTruth: number;
    labelFitDrift: number | null;
    violationsAtStart: number;
    violationsAtEnd: number;
    maxViolationsDuringRuns: number;
    excludedArtistReturns: number;
    explicitReturns: number;
    yearReturns: number;
    durationErrorAtEnd: number;
    meanCalls: number;
  };
}

function truthFit(items: PlaylistItem[], profile: Record<string, number>, truth: (t: Track) => Track): number {
  return items.length ? mean(items.map((i) => profileSimilarity(truth(i.track).genres, profile))) : 0;
}

const total = (r: ConstraintReport) => r.explicit + r.excluded + r.year + r.cap;

export async function refreshStudy(c: EvalCase, mode: CatalogMode, truth: (t: Track) => Track): Promise<RefreshCaseResult> {
  const source = new EvalSource({ mode });
  const { draft } = await generatePlaylist({ source, maxCalls: 60 }, { ...c.request, seed: 7919 });
  const labelProfile = c.labels.genres?.length ? uniformProfile(c.labels.genres) : null;
  let items = draft.items;
  const addedAt = new Map<string, string>(items.map((i) => [trackKey(i.track), BASE.toISOString()]));
  const removedAt = new Map<string, number>();
  const removals = new Map<string, number>();
  const runs: RefreshRun[] = [];
  const initial = {
    tracks: items.length,
    identityFitTruth: truthFit(items, draft.identity.genres, truth),
    labelGenreFit: labelProfile ? truthFit(items, labelProfile, truth) : null,
    violations: constraintViolations(items, c.request, c.labels),
  };

  for (let run = 1; run <= REFRESH_RUNS; run++) {
    const now = new Date(BASE.getTime() + run * 7 * DAY);
    const recent = new Set([...removedAt].filter(([, t]) => now.getTime() - t < COOL_DOWN_DAYS * DAY).map(([k]) => k));
    const churned = new Set([...removals].filter(([, n]) => n > 1).map(([k]) => k));
    const memory: RotationMemory = { recentlyRemoved: recent, addedAt: new Map(addedAt), churned };
    const before = source.totalCalls;
    const unlocked = items.filter((i) => !i.locked && !i.pinned).length;
    const requested = Math.min(unlocked, Math.max(1, Math.round((items.length * ROTATION_PERCENT) / 100)));
    const out = await refreshPlaylist({ source, maxCalls: 40 }, { items, identity: draft.identity, targetDurationMs: c.request.targetDurationMs, rotationPercent: ROTATION_PERCENT, memory, seed: hashString(`${c.id}:${run}`), now });
    const beforeKeys = new Set(items.map((i) => trackKey(i.track)));
    const afterKeys = new Set(out.items.map((i) => trackKey(i.track)));
    let recycled = 0;
    for (const k of afterKeys) {
      if (beforeKeys.has(k)) continue;
      const t = removedAt.get(k);
      if (t !== undefined && now.getTime() - t < COOL_DOWN_DAYS * DAY) recycled++;
      addedAt.set(k, now.toISOString());
    }
    for (const k of beforeKeys) {
      if (afterKeys.has(k)) continue;
      removedAt.set(k, now.getTime());
      removals.set(k, (removals.get(k) ?? 0) + 1);
    }
    const diff = diffPlaylists(items, out.items);
    const dur = out.items.reduce((s, i) => s + i.track.durationMs, 0);
    runs.push({
      run,
      tracks: out.items.length,
      requested,
      added: [...afterKeys].filter((k) => !beforeKeys.has(k)).length,
      removed: [...beforeKeys].filter((k) => !afterKeys.has(k)).length,
      recycledInCoolDown: recycled,
      orderPreserved: diff.kept.length ? 1 - diff.moved / diff.kept.length : 1,
      identityFitEngine: identityFit(out.items, draft.identity),
      identityFitTruth: truthFit(out.items, draft.identity.genres, truth),
      labelGenreFit: labelProfile ? truthFit(out.items, labelProfile, truth) : null,
      durationError: Math.abs(dur - c.request.targetDurationMs) / c.request.targetDurationMs,
      violations: constraintViolations(out.items, c.request, c.labels),
      calls: source.totalCalls - before,
    });
    items = out.items;
  }

  const last = runs[runs.length - 1]!;
  return {
    id: c.id,
    mode,
    runs,
    initial,
    summary: {
      meanSwapShare: mean(runs.map((r) => r.added / Math.max(1, r.tracks))),
      swapVsRequested: mean(runs.map((r) => r.added / Math.max(1, r.requested))),
      recycledInCoolDown: runs.reduce((s, r) => s + r.recycledInCoolDown, 0),
      orderPreserved: mean(runs.map((r) => r.orderPreserved)),
      identityDriftTruth: initial.identityFitTruth - last.identityFitTruth,
      labelFitDrift: initial.labelGenreFit !== null && last.labelGenreFit !== null ? initial.labelGenreFit - last.labelGenreFit : null,
      violationsAtStart: total(initial.violations),
      violationsAtEnd: total(last.violations),
      maxViolationsDuringRuns: Math.max(...runs.map((r) => total(r.violations))),
      excludedArtistReturns: Math.max(...runs.map((r) => r.violations.excluded)),
      explicitReturns: Math.max(...runs.map((r) => r.violations.explicit)),
      yearReturns: Math.max(...runs.map((r) => r.violations.year)),
      durationErrorAtEnd: last.durationError,
      meanCalls: mean(runs.map((r) => r.calls)),
    },
  };
}
