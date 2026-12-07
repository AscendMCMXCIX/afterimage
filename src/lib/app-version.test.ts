import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load(build: string) {
  vi.stubEnv("NEXT_PUBLIC_BUILD_VERSION", build);
  vi.resetModules();
  return import("./app-version");
}

const answer = (version: string | null) => (async () => new Response(null, { status: 204, headers: version ? { "x-afterimage-version": version } : {} })) as unknown as typeof fetch;

describe("checkLiveVersion", () => {
  it("marks an update when the server runs another build", async () => {
    const v = await load("abc1234");
    expect(await v.checkLiveVersion(answer("def5678"))).toBe(true);
    expect(v.getUpdateAvailable()).toBe(true);
  });

  it("stays quiet on the same build, a missing header, a failed request or a local build", async () => {
    let v = await load("abc1234");
    expect(await v.checkLiveVersion(answer("abc1234"))).toBe(false);
    expect(await v.checkLiveVersion(answer(null))).toBe(false);
    expect(await v.checkLiveVersion((async () => Promise.reject(new TypeError("Failed to fetch"))) as unknown as typeof fetch)).toBe(false);
    expect(v.getUpdateAvailable()).toBe(false);
    v = await load("");
    expect(await v.checkLiveVersion(answer("def5678"))).toBe(false);
  });
});
