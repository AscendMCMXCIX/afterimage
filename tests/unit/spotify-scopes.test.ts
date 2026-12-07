import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SPOTIFY_BASE_SCOPES } from "@/lib/spotify-scopes";

/*
  AFTERIMAGE never reads a person's Spotify listening activity (docs/CURATION_ENGINE.md, "Spotify
  boundary"): only the four playlist scopes are ever requested, and no code calls the listening
  endpoints. These tests fail if either creeps back in.
*/

const FORBIDDEN_SCOPES = ["user-top-read", "user-read-recently-played", "user-library-read", "user-read-playback-state", "user-read-currently-playing", "user-follow-read"];
const FORBIDDEN_ENDPOINTS = ["/me/top/", "/me/player", "/me/tracks", "/me/following"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("Spotify scopes", () => {
  it("requests only the four playlist scopes", () => {
    expect([...SPOTIFY_BASE_SCOPES].sort()).toEqual(["playlist-modify-private", "playlist-modify-public", "playlist-read-collaborative", "playlist-read-private"]);
  });

  it("no application code names a listening-history scope or endpoint", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(join(process.cwd(), "src"))) {
      const text = readFileSync(file, "utf8");
      for (const needle of [...FORBIDDEN_SCOPES, ...FORBIDDEN_ENDPOINTS]) if (text.includes(needle)) offenders.push(`${file}: ${needle}`);
    }
    expect(offenders).toEqual([]);
  });
});
