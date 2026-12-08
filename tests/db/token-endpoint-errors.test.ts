import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { encryptSecret } from "@/server/crypto";
import { getUserToken } from "@/server/spotify/tokens";
import { resetSpotifyCooldown, spotifyCooldownLeftS, startCooldown } from "@/server/spotify/http";
import { ProviderError } from "@/providers/types";
import { createUser, truncateAll } from "./helpers";

/*
  Regression: refreshing a user token, a 429 from accounts.spotify.com gave no wait and started no
  cooldown, and a lost connection threw a raw TypeError (reported as "internal"). Neither may
  change the stored connection, and no refresh is attempted during a cooldown.
*/
async function connection(expiresInMs: number) {
  const user = await createUser();
  await db().insert(schema.providerConnections).values({ userId: user.id, provider: "spotify", providerUserId: `sp-${user.id}`, status: "active", accessTokenEnc: encryptSecret("old-access"), refreshTokenEnc: encryptSecret("refresh-1"), expiresAt: new Date(Date.now() + expiresInMs), scopes: "" });
  return user;
}
const row = async (userId: string) => (await db().select().from(schema.providerConnections).where(eq(schema.providerConnections.userId, userId)))[0]!;

describe("token refresh when the token endpoint fails", () => {
  beforeEach(async () => {
    await truncateAll();
    resetSpotifyCooldown();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetSpotifyCooldown();
  });

  it("a 429 is rate_limited with its Retry-After, starts the cooldown and leaves the connection alone", async () => {
    const user = await connection(-60_000);
    const before = await row(user.id);
    vi.stubGlobal("fetch", async () => new Response("", { status: 429, headers: { "retry-after": "30" } }));
    const err = await getUserToken(user.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err).toMatchObject({ kind: "rate_limited", retryAfterSeconds: 30 });
    expect(spotifyCooldownLeftS()).toBeGreaterThan(20);
    const after = await row(user.id);
    expect(after.status).toBe("active");
    expect(after.refreshTokenEnc).toBe(before.refreshTokenEnc);
    expect(JSON.stringify(err)).not.toContain("refresh-1");
  });

  it("a lost connection or a 5xx is unavailable and leaves the connection alone", async () => {
    const user = await connection(-60_000);
    const before = await row(user.id);
    for (const fail of [() => Promise.reject(new TypeError("fetch failed")), () => Promise.resolve(new Response("", { status: 503 }))]) {
      vi.stubGlobal("fetch", fail);
      const err = await getUserToken(user.id).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err).toMatchObject({ kind: "unavailable" });
    }
    const after = await row(user.id);
    expect(after.status).toBe("active");
    expect(after.accessTokenEnc).toBe(before.accessTokenEnc);
  });

  it("makes no refresh request during a cooldown, but still hands out a token that is good", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return new Response(JSON.stringify({ access_token: "new-access", expires_in: 3600 }), { status: 200 });
    });
    startCooldown(300);
    const expired = await connection(-60_000);
    await expect(getUserToken(expired.id)).rejects.toMatchObject({ kind: "rate_limited" });
    const fresh = await connection(3_600_000);
    expect(await getUserToken(fresh.id)).toBe("old-access");
    expect(calls).toBe(0);
  });
});
