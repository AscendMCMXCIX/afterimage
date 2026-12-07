import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { sha256Hex } from "@/server/crypto";
import { normaliseInviteCode, redeemInvite, currentPreviewPass, passStillValid, setPreviewPass } from "@/server/auth/preview";
import { resetEnvCache } from "@/server/env";
import { redeemInviteAction } from "@/server/actions/account";
import { generateInviteCode } from "@/server/admin/invite-code";
import { currentJar, newJar, RedirectError, setRequestHeaders } from "./next-mocks";
import { createUser, truncateAll } from "./helpers";

async function invite(opts: Partial<typeof schema.previewInvites.$inferInsert> = {}) {
  const code = generateInviteCode();
  const [row] = await db().insert(schema.previewInvites).values({ codeHash: sha256Hex(normaliseInviteCode(code)), label: "test", maxUses: 1, ...opts }).returning();
  return { code, row: row! };
}

async function uses(id: string) {
  const [r] = await db().select().from(schema.previewInvites).where(eq(schema.previewInvites.id, id));
  return r!.uses;
}

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("preview invites", () => {
  beforeEach(async () => {
    await truncateAll();
    setRequestHeaders({ "user-agent": "vitest", "x-real-ip": `198.51.100.${Math.floor(Math.random() * 250)}` });
  });

  it("stores only the hash and accepts the code in any case or spacing", async () => {
    const { code, row } = await invite({ maxUses: 3 });
    expect(JSON.stringify(row)).not.toContain(code.replace(/-/g, ""));
    expect(await redeemInvite(code)).toBe(row.id);
    expect(await redeemInvite(code.toLowerCase())).toBe(row.id);
    expect(await redeemInvite(` ${code.replace(/-/g, " ")} `)).toBe(row.id);
    expect(await uses(row.id)).toBe(3);
    expect(await redeemInvite(code)).toBeNull();
    expect(await uses(row.id)).toBe(3);
  });

  it("a one-use code redeemed by many browsers at once succeeds exactly once", async () => {
    const { code, row } = await invite({ maxUses: 1 });
    const results = await Promise.all(Array.from({ length: 20 }, () => redeemInvite(code)));
    expect(results.filter((r) => r === row.id)).toHaveLength(1);
    expect(results.filter((r) => r === null)).toHaveLength(19);
    expect(await uses(row.id)).toBe(1);
  });

  it("a five-use code under a burst of twelve succeeds five times", async () => {
    const { code, row } = await invite({ maxUses: 5 });
    const results = await Promise.all(Array.from({ length: 12 }, () => redeemInvite(code)));
    expect(results.filter(Boolean)).toHaveLength(5);
    expect(await uses(row.id)).toBe(5);
  });

  it("rejects expired, revoked, unknown and malformed codes", async () => {
    const expired = await invite({ expiresAt: new Date(Date.now() - 1000) });
    const revoked = await invite({ revokedAt: new Date() });
    const live = await invite({ expiresAt: new Date(Date.now() + 86_400_000) });
    expect(await redeemInvite(expired.code)).toBeNull();
    expect(await redeemInvite(revoked.code)).toBeNull();
    expect(await redeemInvite(generateInviteCode())).toBeNull();
    expect(await redeemInvite("SHORT")).toBeNull();
    expect(await redeemInvite("A".repeat(100))).toBeNull();
    expect(await redeemInvite("")).toBeNull();
    expect(await uses(expired.row.id)).toBe(0);
    expect(await uses(revoked.row.id)).toBe(0);
    expect(await redeemInvite(live.code)).toBe(live.row.id);
  });

  it("a pass from a sign-in stops counting once the account is gone", async () => {
    process.env.PREVIEW_MODE = "private";
    resetEnvCache();
    try {
      const user = await createUser();
      newJar();
      await setPreviewPass(`user:${user.id}`);
      const pass = await currentPreviewPass();
      expect(await passStillValid(pass)).toBe(true);
      await db().delete(schema.users).where(eq(schema.users.id, user.id));
      expect(await passStillValid(pass)).toBe(false);
      expect(await passStillValid({ src: "user:not-a-uuid", exp: Date.now() + 1000 })).toBe(false);
    } finally {
      delete process.env.PREVIEW_MODE;
      resetEnvCache();
    }
  });

  it("redeemInviteAction sets a signed pass and redirects only to a same-site path", async () => {
    const { code, row } = await invite({ maxUses: 2 });
    newJar();
    const err = await redeemInviteAction(null, form({ code, next: "//evil.example/steal" })).catch((e) => e);
    expect(err).toBeInstanceOf(RedirectError);
    expect((err as RedirectError).url).toBe("/");
    const pass = await currentPreviewPass();
    expect(pass?.src).toBe(`invite:${row.id}`);
    expect(await passStillValid(pass)).toBe(true);
    expect(currentJar().options.get("ai_preview")).toMatchObject({ httpOnly: true, sameSite: "lax" });

    newJar();
    const ok = await redeemInviteAction(null, form({ code, next: "/create?x=1" })).catch((e) => e);
    expect((ok as RedirectError).url).toBe("/create?x=1");
    expect(await db().select().from(schema.securityEvents).where(eq(schema.securityEvents.kind, "invite_redeemed"))).toHaveLength(2);
    // Dot segments that normalise to a protocol-relative URL are refused too (regression).
    const third = await invite();
    newJar();
    const dotted = await redeemInviteAction(null, form({ code: third.code, next: "/.//evil.example" })).catch((e) => e);
    expect((dotted as RedirectError).url).toBe("/");
  });

  it("redeemInviteAction rejects bad codes without a pass, and rate-limits per IP", async () => {
    newJar();
    const res = await redeemInviteAction(null, form({ code: "NOPE-NOPE-NOPE" }));
    expect(res.error).toMatch(/isn't valid/);
    expect(currentJar().has("ai_preview")).toBe(false);
    expect(await db().select().from(schema.securityEvents).where(eq(schema.securityEvents.kind, "invite_rejected"))).toHaveLength(1);
    for (let i = 0; i < 9; i++) await redeemInviteAction(null, form({ code: "NOPE-NOPE-NOPE" }));
    const { code } = await invite();
    const limited = await redeemInviteAction(null, form({ code }));
    expect(limited.error).toMatch(/Too many attempts/);
    expect(currentJar().has("ai_preview")).toBe(false);
    // The rate-limit key holds a hashed IP, never the raw address.
    const keys = (await db().select().from(schema.rateLimits)).map((r) => r.key);
    expect(keys.some((k) => k.includes("198.51.100."))).toBe(false);
  });
});
