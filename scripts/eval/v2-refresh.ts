/*
  v2 rotation study, comparable to refresh.ts (v1): a playlist made by `curate` is refreshed 10
  times, one simulated week apart, with `planRefresh` at 15% rotation and the intent STORED at
  creation (controls included). Every pass is measured against the ORIGINAL request with the same
  constraintViolations and order measure (diffPlaylists) as v1.

  How a pass is assembled (there is no server integration of v2 refresh yet, so this is the
  harness's own wiring of the public functions):
  - candidates: rankPool(stored intent, target, now, current mbids), so current items are scored in
    the same pool as fresh ones (same listener ranks, same `via`);
  - scoredCurrent: the current items' Scored entries from that pool; a current item the pool's
    constraints rejected is scored separately (scoreAll without constraints) so planRefresh's own
    constraint step can see and remove it;
  - fresh pool: rankPool's kept candidates, then catalogue matching (demoMatch: explicit tracks are
    not a match when explicit content is avoided), as delivery would require. With
    `matchFresh: false` the plan sees the unmatched pool, to show what planRefresh itself enforces;
  - recentlyUsed: recordings removed within the last 90 days (the v1 study's cool-down);
  - locked: anchor recordings (track references), as v1 locks reference tracks.
*/
import type { PlaylistItem } from "../../src/lib/playlist-types";
import { profileSimilarity } from "../../src/engine/genres";
import { diffPlaylists } from "../../src/engine/operations";
import { curate, rankPool } from "../../src/curation/pipeline";
import { featuresFrom } from "../../src/curation/metadata/features";
import { scoreAll, type Scored } from "../../src/curation/rank/score";
import { planRefresh, type CurrentItem } from "../../src/curation/refresh/plan";
import type { IntentProfile } from "../../src/curation/types";
import type { EvalCase } from "./prompts";
import { constraintViolations, mean, uniformProfile, type ConstraintReport } from "./metrics";
import { DemoV1MetadataProvider, demoMatch, toCurationRequest, truthTrack, type V2Mode } from "./v2-adapter";

const DAY = 86_400_000;
const COOL_DOWN_DAYS = 90;
export const V2_ROTATION = 0.15;
export const V2_REFRESH_RUNS = 10;
const BASE = new Date("2026-12-07T09:00:00Z");

export interface V2RefreshRun {
  run: number;
  tracks: number;
  requested: number;
  added: number;
  removed: number;
  unchanged: boolean;
  recycledInCoolDown: number;
  orderPreserved: number;
  labelGenreFit: number | null;
  durationError: number;
  violations: ConstraintReport;
  calls: number;
}

export interface V2RefreshCaseResult {
  id: string;
  mode: V2Mode;
  matchFresh: boolean;
  initial: { tracks: number; labelGenreFit: number | null; violations: ConstraintReport; durationError: number };
  runs: V2RefreshRun[];
  summary: {
    meanSwapShare: number;
    swapVsRequested: number;
    unchangedPasses: number;
    recycledInCoolDown: number;
    orderPreserved: number;
    labelFitDrift: number | null;
    violationsAtStart: number;
    violationsAtEnd: number;
    maxViolationsDuringRuns: number;
    excludedArtistReturns: number;
    explicitReturns: number;
    yearReturns: number;
    capReturns: number;
    durationErrorAtEnd: number;
    meanCalls: number;
  };
}

const total = (r: ConstraintReport) => r.explicit + r.excluded + r.year + r.cap;

function asItems(order: string[], anchors: Set<string>): PlaylistItem[] {
  return order.map((id) => ({ track: truthTrack(id), locked: anchors.has(id), pinned: false, reason: anchors.has(id) ? "You chose this track." : undefined }));
}

function labelFit(items: PlaylistItem[], profile: Record<string, number> | null): number | null {
  if (!profile || !items.length) return null;
  return mean(items.map((i) => profileSimilarity(i.track.genres, profile)));
}

export async function refreshStudyV2(c: EvalCase, mode: V2Mode, opts: { matchFresh?: boolean } = {}): Promise<V2RefreshCaseResult> {
  const matchFresh = opts.matchFresh ?? true;
  const metadata = new DemoV1MetadataProvider(mode);
  const req = toCurationRequest(c.request);
  const created = await curate({ metadata, match: demoMatch, now: () => BASE }, req);
  const stored: IntentProfile = structuredClone(created.intent);
  const anchors = new Set(stored.anchorRecordings.map((r) => r.mbid));
  const labelProfile = c.labels.genres?.length ? uniformProfile(c.labels.genres) : null;
  const lengthOf = (id: string) => truthTrack(id).durationMs;
  const durErr = (order: string[]) => Math.abs(order.reduce((s, id) => s + lengthOf(id), 0) - req.targetMs) / req.targetMs;

  let order = created.items.map((i) => i.recording.mbid);
  const initialItems = asItems(order, anchors);
  const initial = { tracks: order.length, labelGenreFit: labelFit(initialItems, labelProfile), violations: constraintViolations(initialItems, c.request, c.labels), durationError: durErr(order) };
  const removedAt = new Map<string, number>();
  const runs: V2RefreshRun[] = [];

  for (let run = 1; run <= V2_REFRESH_RUNS; run++) {
    const now = new Date(BASE.getTime() + run * 7 * DAY);
    const before = metadata.totalCalls;
    const recent = [...removedAt].filter(([, t]) => now.getTime() - t < COOL_DOWN_DAYS * DAY).map(([k]) => k);
    // A fresh copy each pass: rankPool may add notes to the intent it is given.
    const pool = await rankPool({ metadata, now: () => now }, structuredClone(stored), req.targetMs, now, order);
    const byId = new Map(pool.kept.map((s) => [s.candidate.recording.mbid, s] as const));
    const scoredCurrent = new Map<string, Scored>();
    const missing: string[] = [];
    for (const id of order) {
      const s = byId.get(id);
      if (s) scoredCurrent.set(id, s);
      else missing.push(id);
    }
    if (missing.length) {
      const meta = await metadata.recordings(missing);
      const cands = [...meta.values()].map((m) => ({ recording: m.recording, features: featuresFrom(m), via: anchors.has(m.recording.mbid) ? ["anchor"] : [] }));
      for (const s of scoreAll(cands, stored, { thisYear: now.getUTCFullYear() })) scoredCurrent.set(s.candidate.recording.mbid, s);
    }
    const inPlaylist = new Set(order);
    let fresh = pool.kept.filter((s) => !inPlaylist.has(s.candidate.recording.mbid));
    if (matchFresh) {
      const matched = await demoMatch(
        fresh.map((s) => s.candidate.recording),
        { avoidExplicit: stored.explicit === "avoid" },
      );
      fresh = fresh.filter((s) => matched.has(s.candidate.recording.mbid));
    }
    const current: CurrentItem[] = order.map((id) => ({ mbid: id, artistMbids: truthTrack(id).artists.map((a) => a.id), locked: anchors.has(id), pinned: false }));
    const unlocked = current.filter((x) => !x.locked && !x.pinned).length;
    const requested = Math.min(unlocked, Math.max(1, Math.round((order.length * V2_ROTATION * 100) / 100)));
    const plan = planRefresh(stored, current, scoredCurrent, fresh, { rotation: V2_ROTATION, recentlyUsed: recent, targetMs: req.targetMs, lengthOf });

    const beforeSet = new Set(order);
    const afterSet = new Set(plan.order);
    let recycled = 0;
    for (const k of afterSet) {
      if (beforeSet.has(k)) continue;
      const t = removedAt.get(k);
      if (t !== undefined && now.getTime() - t < COOL_DOWN_DAYS * DAY) recycled++;
    }
    for (const k of beforeSet) if (!afterSet.has(k)) removedAt.set(k, now.getTime());
    const beforeItems = asItems(order, anchors);
    const afterItems = asItems(plan.order, anchors);
    const diff = diffPlaylists(beforeItems, afterItems);
    runs.push({
      run,
      tracks: plan.order.length,
      requested,
      added: [...afterSet].filter((k) => !beforeSet.has(k)).length,
      removed: [...beforeSet].filter((k) => !afterSet.has(k)).length,
      unchanged: plan.unchanged,
      recycledInCoolDown: recycled,
      orderPreserved: diff.kept.length ? 1 - diff.moved / diff.kept.length : 1,
      labelGenreFit: labelFit(afterItems, labelProfile),
      durationError: durErr(plan.order),
      violations: constraintViolations(afterItems, c.request, c.labels),
      calls: metadata.totalCalls - before,
    });
    order = plan.order;
  }

  const last = runs[runs.length - 1]!;
  return {
    id: c.id,
    mode,
    matchFresh,
    initial,
    runs,
    summary: {
      meanSwapShare: mean(runs.map((r) => r.added / Math.max(1, r.tracks))),
      swapVsRequested: mean(runs.map((r) => r.added / Math.max(1, r.requested))),
      unchangedPasses: runs.filter((r) => r.unchanged).length,
      recycledInCoolDown: runs.reduce((s, r) => s + r.recycledInCoolDown, 0),
      orderPreserved: mean(runs.map((r) => r.orderPreserved)),
      labelFitDrift: initial.labelGenreFit !== null && last.labelGenreFit !== null ? initial.labelGenreFit - last.labelGenreFit : null,
      violationsAtStart: total(initial.violations),
      violationsAtEnd: total(last.violations),
      maxViolationsDuringRuns: Math.max(...runs.map((r) => total(r.violations))),
      excludedArtistReturns: Math.max(...runs.map((r) => r.violations.excluded)),
      explicitReturns: Math.max(...runs.map((r) => r.violations.explicit)),
      yearReturns: Math.max(...runs.map((r) => r.violations.year)),
      capReturns: Math.max(...runs.map((r) => r.violations.cap)),
      durationErrorAtEnd: last.durationError,
      meanCalls: mean(runs.map((r) => r.calls)),
    },
  };
}
