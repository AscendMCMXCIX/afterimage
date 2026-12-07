import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/*
  The Spotify boundary for curation v2 (docs/CURATION_ENGINE.md §1), enforced on the source:
  - nothing in src/curation imports Spotify code, provider types, the v1 engine's Spotify-fed parts,
    or anything server-side;
  - only text the person typed (UserText) can reach the AI interpreter;
  - the server module that calls Anthropic imports nothing that touches Spotify.
*/

const ROOT = process.cwd();
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
const imports = (file: string) => [...readFileSync(file, "utf8").matchAll(/(?:import|export)[^"']*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] ?? m[2] ?? "");

describe("curation v2 boundary", () => {
  it("src/curation imports only itself, our genre taxonomy, zod and node built-ins", () => {
    const offenders: string[] = [];
    for (const f of files(join(ROOT, "src/curation"))) {
      for (const spec of imports(f)) {
        const ok = spec.startsWith(".") || spec === "@/engine/genres" || spec === "zod" || spec === "vitest" || spec.startsWith("node:");
        if (!ok) offenders.push(`${relative(ROOT, f)} → ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no curation source mentions Spotify types or endpoints", () => {
    const offenders: string[] = [];
    for (const f of files(join(ROOT, "src/curation"))) {
      if (f.endsWith(".test.ts")) continue;
      const text = readFileSync(f, "utf8");
      for (const needle of ["api.spotify.com", "@/server/spotify", "@/providers", "playlist-types", "SpotifyTrack"]) if (text.includes(needle)) offenders.push(`${relative(ROOT, f)}: ${needle}`);
    }
    expect(offenders).toEqual([]);
  });

  it("the AI interpreter accepts only UserText, and only fromUserInput makes one", () => {
    const ai = readFileSync(join(ROOT, "src/curation/intent/ai.ts"), "utf8");
    expect(ai).toMatch(/interpret\(text: UserText\)/);
    expect(ai).toMatch(/text: UserText; model: string/);
    const casts: string[] = [];
    for (const f of files(join(ROOT, "src"))) {
      if (f.endsWith("user-text.ts") || f.endsWith(".test.ts")) continue;
      if (/as UserText\b/.test(readFileSync(f, "utf8"))) casts.push(relative(ROOT, f));
    }
    expect(casts).toEqual([]);
  });

  it("the Anthropic adapter imports nothing that touches Spotify or the database", () => {
    const specs = imports(join(ROOT, "src/server/curation/anthropic.ts"));
    expect(specs.filter((s) => /spotify|providers|db|playlist/.test(s))).toEqual([]);
  });
});
