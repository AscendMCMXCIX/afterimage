import { describe, expect, it } from "vitest";
import { cachedProvider, memoryCache, TTL } from "./cache";
import type { MetadataProvider, RecordingMetadata } from "./types";

const meta = (mbid: string): RecordingMetadata => ({ recording: { mbid, title: "T", artists: [], isrcs: [], lengthMs: null, year: null }, tags: [], listeners: null, source: "test", licence: "CC0-1.0", tagLicence: "CC BY-NC-SA 3.0", fetchedAt: "2026-12-07T00:00:00Z" }) as RecordingMetadata;

function provider(fail: { on: boolean }): MetadataProvider {
  return {
    source: "test",
    async candidatesForTags() {
      if (fail.on) throw new Error("down");
      return [{ mbid: "a", via: "tag" }] as never;
    },
    async candidatesNearArtist() {
      return [] as never;
    },
    async searchArtists() {
      return [];
    },
    async recordings(mbids) {
      if (fail.on) throw new Error("down");
      return new Map(mbids.map((m) => [m, meta(m)]));
    },
  } as MetadataProvider;
}

describe("cachedProvider", () => {
  it("serves expired entries only when the source fails", async () => {
    let t = 0;
    const cache = memoryCache(() => t);
    const fail = { on: false };
    const p = cachedProvider(provider(fail), cache);
    await p.recordings(["x"]);
    await p.candidatesForTags(["rock"], { count: 10, popularity: [0, 100] } as never);
    t = TTL.recording + 1;
    fail.on = true;
    expect((await p.recordings(["x"])).get("x")?.recording.mbid).toBe("x");
    expect(await p.candidatesForTags(["rock"], { count: 10, popularity: [0, 100] } as never)).toEqual([{ mbid: "a", via: "tag" }]);
  });

  it("still fails when nothing was ever cached", async () => {
    const p = cachedProvider(provider({ on: true }), memoryCache());
    await expect(p.recordings(["y"])).rejects.toThrow("down");
    await expect(p.candidatesForTags(["jazz"], { count: 10, popularity: [0, 100] } as never)).rejects.toThrow("down");
  });
});
