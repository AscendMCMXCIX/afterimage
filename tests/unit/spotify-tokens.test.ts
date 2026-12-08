import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// The shared cooldown is stored in the background; here it goes nowhere.
vi.mock("@/server/db", () => {
  const chain = { values: () => chain, onConflictDoUpdate: () => Promise.resolve() };
  return { db: () => ({ insert: () => chain }), schema: { apiUsage: {}, appSettings: {}, providerConnections: {} } };
});
const CLIENT_SECRET = "client-secret-value-0123456789";
vi.mock("@/server/env", () => ({
  spotifyConfigured: () => true,
  env: () => ({ SPOTIFY_CLIENT_ID: "client-id", SPOTIFY_CLIENT_SECRET: CLIENT_SECRET }),
}));
vi.mock("@/server/audit", () => ({ recordSecurityEvent: async () => undefined }));

const { ProviderError } = await import("@/providers/types");
const { resetSpotifyCooldown, spotifyCooldownLeftS, startCooldown } = await import("@/server/spotify/http");
const { exchangeCode, getAppToken } = await import("@/server/spotify/tokens");

beforeEach(() => resetSpotifyCooldown());
afterEach(() => {
  vi.unstubAllGlobals();
  resetSpotifyCooldown();
});

/** Nothing secret in what is thrown: not the client secret, the code or the verifier. */
function expectNoSecrets(err: unknown) {
  const text = `${String(err)} ${JSON.stringify(err)} ${(err as Error).stack ?? ""}`;
  for (const s of [CLIENT_SECRET, "the-code", "the-verifier", "Basic "]) expect(text).not.toContain(s);
}

/*
  Regression: the token endpoint (accounts.spotify.com) answering 429 gave an error with no wait and
  started no cooldown, and a lost connection threw a raw TypeError that was reported as "internal".
*/
describe("Spotify token endpoint errors", () => {
  it("a 429 for the app token is rate_limited with Retry-After and starts the cooldown", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 429, headers: { "retry-after": "120" } }));
    const err = await getAppToken().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err).toMatchObject({ kind: "rate_limited", retryAfterSeconds: 120 });
    expect(spotifyCooldownLeftS()).toBeGreaterThan(110);
    expectNoSecrets(err);
  });

  it("a lost connection, a timeout or a 5xx for the app token is unavailable", async () => {
    const failures: (() => Promise<Response>)[] = [
      () => Promise.reject(new TypeError("fetch failed")),
      () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")),
      () => Promise.resolve(new Response("", { status: 503 })),
      () => Promise.resolve(new Response("<html>oops</html>", { status: 200 })),
    ];
    for (const fail of failures) {
      vi.stubGlobal("fetch", fail);
      const err = await getAppToken().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err).toMatchObject({ kind: "unavailable" });
      expectNoSecrets(err);
    }
  });

  // Runs before any app token is cached in this file.
  it("does not ask for an app token during an active cooldown", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return new Response(JSON.stringify({ access_token: "app-token-2", expires_in: 3600 }), { status: 200 });
    });
    startCooldown(300);
    await expect(getAppToken()).rejects.toMatchObject({ kind: "rate_limited" });
    expect(calls).toBe(0);
  });

  it("asks for the app token with a timeout, refusing redirects (the body carries credentials)", async () => {
    let signal: AbortSignal | undefined;
    let redirect: RequestRedirect | undefined;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      redirect = init.redirect;
      return new Response(JSON.stringify({ access_token: "app-token", expires_in: 3600 }), { status: 200 });
    });
    expect(await getAppToken()).toBe("app-token");
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(redirect).toBe("error");
  });

  it("the code exchange maps 429, 5xx and lost connections, and still treats a refused code as auth", async () => {
    const cases: [() => Promise<Response>, string][] = [
      [() => Promise.resolve(new Response("", { status: 429, headers: { "retry-after": "30" } })), "rate_limited"],
      [() => Promise.resolve(new Response("", { status: 502 })), "unavailable"],
      [() => Promise.reject(new TypeError("fetch failed")), "unavailable"],
      [() => Promise.resolve(new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })), "auth"],
    ];
    for (const [answer, kind] of cases) {
      resetSpotifyCooldown();
      vi.stubGlobal("fetch", answer);
      const err = await exchangeCode("the-code", "the-verifier", "https://example.test/cb").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err).toMatchObject({ kind });
      if (kind === "rate_limited") expect(err).toMatchObject({ retryAfterSeconds: 30 });
      expectNoSecrets(err);
    }
  });
});
