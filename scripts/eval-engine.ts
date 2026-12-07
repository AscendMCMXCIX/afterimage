/*
  Engine evaluation on the fictional demo catalogue: runs the reference scenarios across several
  seeds and prints quality measures (length accuracy, variety, genre fit, flow, API calls) plus
  a 10-refresh rotation check. Usage: pnpm eval:engine [--seeds 5]

  This measures the engine's own behaviour (selection, de-duplication, sequencing, rotation). It
  says nothing about how good results are on Spotify's real catalogue: that can only be judged
  with real accounts once the Spotify integration is configured (docs/RECOMMENDATIONS.md).
*/
import { parseArgs } from "node:util";
import type { GenerationRequest, PlaylistItem } from "../src/lib/playlist-types";
import { DemoCatalog, demoArtistsFor } from "../src/providers/demo/catalog";
import { generatePlaylist, refreshPlaylist } from "../src/engine/pipeline";
import { profileSimilarity } from "../src/engine/genres";
import { sequenceMetrics } from "../src/engine/sequence";
import { shuffle, rng } from "../src/engine/random";
import { songKey, trackKey } from "../src/engine/track-text";
import { identityFit, type RotationMemory } from "../src/engine/operations";

const { values } = parseArgs({ options: { seeds: { type: "string", default: "5" } } });
const SEEDS = Math.max(1, Math.min(50, Number(values.seeds) || 5));
const HOUR = 60 * 60_000;

const artist = (g: string, i = 0) => {
  const a = demoArtistsFor(g)[i]!;
  return { kind: "artist" as const, id: a.id, label: a.name };
};

const SCENARIOS: { name: string; genres: string[]; refs: GenerationRequest["references"] }[] = [
  { name: "Melodic bass", genres: ["melodic bass"], refs: [artist("melodic bass"), { kind: "mood", label: "nocturnal" }] },
  { name: "Dubstep", genres: ["dubstep"], refs: [artist("dubstep"), artist("dubstep", 2)] },
  { name: "Drum and bass", genres: ["drum and bass"], refs: [{ kind: "text", label: "high energy drum and bass" }] },
  { name: "Metalcore", genres: ["metalcore"], refs: [artist("metalcore"), artist("metalcore", 4)] },
  { name: "K-pop", genres: ["k-pop"], refs: [artist("k-pop"), artist("k-pop", 1)] },
  { name: "Electronic", genres: ["electronic", "melodic house"], refs: [{ kind: "genre", label: "melodic house" }, artist("electronic")] },
  { name: "Lo-fi", genres: ["lo-fi"], refs: [{ kind: "text", label: "lofi beats to study to" }] },
  { name: "Alternative", genres: ["alternative rock", "indie rock"], refs: [artist("alternative rock"), artist("indie rock", 1)] },
  { name: "Mixed", genres: ["lo-fi", "k-r&b", "neo soul"], refs: [artist("lo-fi"), artist("k-r&b"), artist("neo soul")] },
];

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function measure(items: PlaylistItem[], genres: string[]) {
  const total = items.reduce((s, i) => s + i.track.durationMs, 0);
  const songs = items.map((i) => songKey(i.track.title, i.track.artists[0]!.name));
  const perArtist = new Map<string, number>();
  for (const i of items) perArtist.set(i.track.artists[0]!.id, (perArtist.get(i.track.artists[0]!.id) ?? 0) + 1);
  const profile = Object.fromEntries(genres.map((g) => [g, 1 / genres.length]));
  const m = sequenceMetrics(items);
  const shuffled = sequenceMetrics(shuffle(items, rng(7)));
  return {
    tracks: items.length,
    durationError: Math.abs(total - HOUR) / HOUR,
    duplicates: songs.length - new Set(songs).size,
    artists: perArtist.size,
    maxPerArtist: Math.max(...perArtist.values()),
    genreFit: mean(items.map((i) => profileSimilarity(i.track.genres, profile))),
    adjacentSame: m.adjacentSameArtist,
    flowGain: shuffled.avgTransition > 0 ? 1 - m.avgTransition / shuffled.avgTransition : 0,
  };
}

async function main() {
  console.log(`AFTERIMAGE engine evaluation: demo catalogue, ${SEEDS} seed(s) per scenario, 1-hour target\n`);
  const header = ["Scenario", "Tracks", "Length err", "Dupes", "Artists", "Max/artist", "Genre fit", "Same-artist adj.", "Flow vs shuffle", "API calls"];
  const rows: string[][] = [];
  for (const s of SCENARIOS) {
    const runs = [];
    const calls: number[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const source = new DemoCatalog();
      const { draft } = await generatePlaylist({ source }, { name: s.name, targetDurationMs: HOUR, references: s.refs, seed: seed * 7919 });
      runs.push(measure(draft.items, s.genres));
      calls.push(source.calls);
    }
    rows.push([s.name, mean(runs.map((r) => r.tracks)).toFixed(1), pct(mean(runs.map((r) => r.durationError))), String(Math.max(...runs.map((r) => r.duplicates))), mean(runs.map((r) => r.artists)).toFixed(1), String(Math.max(...runs.map((r) => r.maxPerArtist))), pct(mean(runs.map((r) => r.genreFit))), String(Math.max(...runs.map((r) => r.adjacentSame))), pct(mean(runs.map((r) => r.flowGain))), mean(calls).toFixed(0)]);
  }
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (cells: string[]) => cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join("  ");
  console.log(line(header));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  rows.forEach((r) => console.log(line(r)));

  // Ten weekly refreshes of one playlist: rotation share, recycling and drift.
  const source = new DemoCatalog();
  const { draft } = await generatePlaylist({ source }, { name: "Rotation", targetDurationMs: HOUR, references: SCENARIOS[0]!.refs, seed: 99 });
  let items = draft.items;
  const removedAt = new Map<string, number>();
  let recycled = 0;
  const shares: number[] = [];
  for (let run = 1; run <= 10; run++) {
    const memory: RotationMemory = { recentlyRemoved: new Set(removedAt.keys()), addedAt: new Map(), churned: new Set() };
    const out = await refreshPlaylist({ source }, { items, identity: draft.identity, targetDurationMs: HOUR, rotationPercent: 15, memory, seed: run * 31 });
    const before = new Set(items.map((i) => trackKey(i.track)));
    const after = new Set(out.items.map((i) => trackKey(i.track)));
    for (const k of after) if (!before.has(k) && removedAt.has(k)) recycled++;
    for (const k of before) if (!after.has(k)) removedAt.set(k, run);
    shares.push([...after].filter((k) => !before.has(k)).length / Math.max(1, items.length));
    items = out.items;
  }
  console.log(`\nRotation over 10 refreshes at 15%: average share swapped ${pct(mean(shares))}, recycled tracks ${recycled}, identity fit after 10 runs ${pct(identityFit(items, draft.identity))}`);
  console.log("\nDemo catalogue only. Real-catalogue quality must be judged with Spotify accounts.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
