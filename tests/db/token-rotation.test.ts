import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { resetEnvCache } from "@/server/env";
import { decryptSecret, encryptSecret } from "@/server/crypto";
import { getUserToken, reencryptStaleTokens } from "@/server/spotify/tokens";
import { ProviderError } from "@/providers/types";
import { createUser, truncateAll } from "./helpers";

/*
  Key rotation finishes (security review, finding 4): tokens written with the previous key are
  re-encrypted by housekeeping, idle accounts included, so the previous key can be removed; a token
  whose key is gone asks for a reconnect instead of failing as an unexpected error.
*/

const KEY_A = Buffer.alloc(32, 7).toString("base64"); // the suite's default key (tests/db/setup.ts)
const KEY_B = Buffer.alloc(32, 9).toString("base64");

function useKeys(current: string, previous?: string) {
  process.env.TOKEN_ENCRYPTION_KEY = current;
  if (previous) process.env.TOKEN_ENCRYPTION_KEY_PREVIOUS = previous;
  else delete process.env.TOKEN_ENCRYPTION_KEY_PREVIOUS;
  resetEnvCache();
}

async function connectionWith(access: string, refresh: string) {
  const user = await createUser();
  await db().insert(schema.providerConnections).values({ userId: user.id, provider: "spotify", providerUserId: `sp-${user.id}`, status: "active", accessTokenEnc: encryptSecret(access), refreshTokenEnc: encryptSecret(refresh), expiresAt: new Date(Date.now() + 3_600_000), scopes: "" });
  return user;
}

async function stored(userId: string) {
  const [c] = await db().select().from(schema.providerConnections).where(eq(schema.providerConnections.userId, userId));
  return c!;
}

describe("token key rotation", () => {
  beforeEach(async () => {
    await truncateAll();
    useKeys(KEY_A);
  });
  afterEach(() => useKeys(KEY_A));

  it("re-encrypts idle connections with the current key, after which the previous key can go", async () => {
    const user = await connectionWith("access-1", "refresh-1");
    const demo = await createUser();
    await db().insert(schema.providerConnections).values({ userId: demo.id, provider: "demo", providerUserId: `demo-${demo.id}`, status: "active", accessTokenEnc: "demo", scopes: "demo" });

    useKeys(KEY_B, KEY_A);
    expect(await reencryptStaleTokens()).toEqual({ reencrypted: 1, remaining: 0 });
    expect(await reencryptStaleTokens()).toEqual({ reencrypted: 0, remaining: 0 });

    useKeys(KEY_B);
    const c = await stored(user.id);
    expect(decryptSecret(c.accessTokenEnc!)).toBe("access-1");
    expect(decryptSecret(c.refreshTokenEnc!)).toBe("refresh-1");
    expect((await stored(demo.id)).accessTokenEnc).toBe("demo");
  });

  it("a token whose key was removed asks for a reconnect, once", async () => {
    const user = await connectionWith("access-1", "refresh-1");
    useKeys(KEY_B); // KEY_A dropped without re-encrypting
    const err = await getUserToken(user.id).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe("auth");
    const c = await stored(user.id);
    expect(c.status).toBe("revoked");
    expect(c.accessTokenEnc).toBeNull();
    expect(await db().select().from(schema.securityEvents).where(eq(schema.securityEvents.kind, "token_unreadable"))).toHaveLength(1);
  });
});
