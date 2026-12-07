import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { encryptSecret } from "@/server/crypto";
import { getUserToken } from "@/server/spotify/tokens";
import { ProviderError } from "@/providers/types";
import { createUser, truncateAll } from "./helpers";

/*
  A refused refresh token (invalid_grant) while the row changes underneath (another instance
  refreshed, or housekeeping re-encrypted it): the connection is used if another instance left a
  good access token, revoked if the stored token is still the refused one (only its ciphertext
  changed), and an expired access token is never handed out.
*/
async function connection(expiresInMs: number) {
  const user = await createUser();
  await db().insert(schema.providerConnections).values({ userId: user.id, provider: "spotify", providerUserId: `sp-${user.id}`, status: "active", accessTokenEnc: encryptSecret("old-access"), refreshTokenEnc: encryptSecret("refresh-1"), expiresAt: new Date(Date.now() + expiresInMs), scopes: "" });
  return user;
}
const row = async (userId: string) => (await db().select().from(schema.providerConnections).where(eq(schema.providerConnections.userId, userId)))[0]!;

/** Spotify refuses the refresh; `meanwhile` is what another instance does to the row first. */
function refusedWhile(meanwhile: () => Promise<unknown>) {
  vi.stubGlobal("fetch", async () => {
    await meanwhile();
    return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
  });
}

describe("token refresh refused while the row changes", () => {
  beforeEach(truncateAll);
  afterEach(() => vi.unstubAllGlobals());

  it("the same refused token, re-encrypted meanwhile, is still revoked and no expired access token is returned", async () => {
    const user = await connection(-60_000);
    refusedWhile(() => db().update(schema.providerConnections).set({ refreshTokenEnc: encryptSecret("refresh-1") }).where(eq(schema.providerConnections.userId, user.id)));
    await expect(getUserToken(user.id)).rejects.toMatchObject({ kind: "auth" });
    const c = await row(user.id);
    expect(c.status).toBe("revoked");
    expect(c.accessTokenEnc).toBeNull();
  });

  it("another instance's fresh token is used", async () => {
    const user = await connection(-60_000);
    refusedWhile(() => db().update(schema.providerConnections).set({ refreshTokenEnc: encryptSecret("refresh-2"), accessTokenEnc: encryptSecret("fresh-access"), expiresAt: new Date(Date.now() + 3_600_000) }).where(eq(schema.providerConnections.userId, user.id)));
    expect(await getUserToken(user.id)).toBe("fresh-access");
    expect((await row(user.id)).status).toBe("active");
  });

  it("a different refresh token with an expired access token asks again rather than revoking or returning it", async () => {
    const user = await connection(-60_000);
    refusedWhile(() => db().update(schema.providerConnections).set({ refreshTokenEnc: encryptSecret("refresh-3") }).where(eq(schema.providerConnections.userId, user.id)));
    const err = await getUserToken(user.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe("auth");
    expect((await row(user.id)).status).toBe("active");
  });
});
