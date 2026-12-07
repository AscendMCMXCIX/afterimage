import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/server/db";
import { activeGrant, assertAllowance, entitlementFor, LimitError, planLimits, recordUsage, usageInLastDay } from "@/server/entitlements";
import { getPlanLimitSettings, resetPlanLimitOverrides, setPlanLimitOverrides } from "@/server/settings";
import { DEFAULT_LIMITS, type PlanId, type PlanLimits } from "@/lib/plans";
import { createUser, truncateAll } from "./helpers";

const DAY = 86_400_000;

async function grant(userId: string, opts: Partial<typeof schema.entitlementGrants.$inferInsert> = {}) {
  const [g] = await db().insert(schema.entitlementGrants).values({ userId, source: "complimentary", ...opts }).returning();
  return g!;
}

function limitsWith(change: (l: Record<PlanId, PlanLimits>) => void): Record<PlanId, PlanLimits> {
  const l = structuredClone(DEFAULT_LIMITS);
  change(l);
  return l;
}

describe("plan resolution", () => {
  beforeEach(truncateAll);

  it("signed out is guest", async () => {
    const ent = await entitlementFor(null);
    expect(ent).toMatchObject({ plan: "guest", unlimited: false, grant: null });
    expect(ent.limits).toEqual(DEFAULT_LIMITS.guest);
  });

  it("a member without a grant is free", async () => {
    const user = await createUser();
    const ent = await entitlementFor(user);
    expect(ent).toMatchObject({ plan: "free", unlimited: false, grant: null });
    expect(ent.limits).toEqual(DEFAULT_LIMITS.free);
  });

  it("an active complimentary grant gives Pro (permanent or time-limited)", async () => {
    const permanent = await createUser();
    await grant(permanent.id);
    expect(await entitlementFor(permanent)).toMatchObject({ plan: "pro", unlimited: false, grant: { source: "complimentary", endsAt: null } });

    const limited = await createUser();
    const endsAt = new Date(Date.now() + 5 * DAY);
    await grant(limited.id, { endsAt });
    const ent = await entitlementFor(limited);
    expect(ent.plan).toBe("pro");
    expect(ent.limits).toEqual(DEFAULT_LIMITS.pro);
    expect(ent.grant?.endsAt?.getTime()).toBe(endsAt.getTime());
  });

  it("expired, revoked and not-yet-started grants don't count", async () => {
    const expired = await createUser();
    await grant(expired.id, { startsAt: new Date(Date.now() - 10 * DAY), endsAt: new Date(Date.now() - DAY) });
    expect((await entitlementFor(expired)).plan).toBe("free");

    const revoked = await createUser();
    await grant(revoked.id, { revokedAt: new Date() });
    expect((await entitlementFor(revoked)).plan).toBe("free");

    const future = await createUser();
    await grant(future.id, { startsAt: new Date(Date.now() + DAY) });
    expect((await entitlementFor(future)).plan).toBe("free");
  });

  it("a permanent grant wins over a time-limited one", async () => {
    const user = await createUser();
    await grant(user.id, { endsAt: new Date(Date.now() + 3 * DAY) });
    const permanent = await grant(user.id);
    expect((await activeGrant(user.id))?.id).toBe(permanent.id);
  });

  it("the owner is unlimited without any grant", async () => {
    const owner = await createUser({ role: "owner" });
    const ent = await entitlementFor(owner);
    expect(ent).toMatchObject({ plan: "pro", unlimited: true, grant: null });
  });
});

describe("plan limit overrides", () => {
  beforeEach(truncateAll);

  it("setPlanLimitOverrides changes effective limits and stores only the differences", async () => {
    const owner = await createUser({ role: "owner" });
    const overrides = await setPlanLimitOverrides(limitsWith((l) => {
      l.free.generationsPerDay = 3;
      l.pro.automationFrequency = "weekly";
    }), owner.id);
    expect(overrides).toEqual({ free: { generationsPerDay: 3 }, pro: { automationFrequency: "weekly" } });

    const [row] = await db().select().from(schema.appSettings);
    expect(row!.key).toBe("plan_limits");
    expect(row!.value).toEqual(overrides);
    expect(row!.updatedBy).toBe(owner.id);

    expect((await planLimits()).free.generationsPerDay).toBe(3);
    expect((await planLimits()).free.savedPlaylists).toBe(DEFAULT_LIMITS.free.savedPlaylists);
    const user = await createUser();
    expect((await entitlementFor(user)).limits.generationsPerDay).toBe(3);
    expect((await getPlanLimitSettings()).limits.pro.automationFrequency).toBe("weekly");

    await resetPlanLimitOverrides(owner.id);
    expect(await planLimits()).toEqual(DEFAULT_LIMITS);
  });

  it("rejects out-of-range values and writes nothing", async () => {
    await expect(setPlanLimitOverrides(limitsWith((l) => (l.free.generationsPerDay = -1)), null)).rejects.toThrow();
    await expect(setPlanLimitOverrides(limitsWith((l) => (l.free.maxDurationMinutes = 5000)), null)).rejects.toThrow();
    await expect(setPlanLimitOverrides(limitsWith((l) => (l.free.versionsKept = 1.5)), null)).rejects.toThrow();
    expect(await db().select().from(schema.appSettings)).toHaveLength(0);
  });

  it("ignores stored values of the wrong type or unknown keys", async () => {
    await db().insert(schema.appSettings).values({ key: "plan_limits", value: { free: { generationsPerDay: "lots", bogus: 1, importsPerDay: 2 } } });
    const l = await planLimits();
    expect(l.free.generationsPerDay).toBe(DEFAULT_LIMITS.free.generationsPerDay);
    expect(l.free.importsPerDay).toBe(2);
    expect("bogus" in l.free).toBe(false);
  });
});

describe("allowances", () => {
  beforeEach(truncateAll);

  it("counts usage over a rolling 24 hours", async () => {
    const user = await createUser();
    await setPlanLimitOverrides(limitsWith((l) => (l.free.generationsPerDay = 2)), null);
    const ent = await entitlementFor(user);
    // Old events (25 hours ago) don't count.
    await db().insert(schema.usageEvents).values([
      { userId: user.id, kind: "generate", createdAt: new Date(Date.now() - 25 * 3_600_000) },
      { userId: user.id, kind: "generate", createdAt: new Date(Date.now() - 26 * 3_600_000) },
    ]);
    await expect(assertAllowance(ent, { userId: user.id }, "generate")).resolves.toBeUndefined();
    await recordUsage({ userId: user.id }, "generate");
    // An event 23 hours ago still counts.
    await db().insert(schema.usageEvents).values({ userId: user.id, kind: "generate", createdAt: new Date(Date.now() - 23 * 3_600_000) });
    expect(await usageInLastDay({ userId: user.id }, "generate")).toBe(2);
    const err = await assertAllowance(ent, { userId: user.id }, "generate").catch((e) => e);
    expect(err).toBeInstanceOf(LimitError);
    expect((err as LimitError).upgradable).toBe(true);
    // Other kinds and other users are separate.
    await expect(assertAllowance(ent, { userId: user.id }, "replace")).resolves.toBeUndefined();
    const other = await createUser();
    await expect(assertAllowance(await entitlementFor(other), { userId: other.id }, "generate")).resolves.toBeUndefined();
  });

  it("guests are counted by their hashed guest key and told to sign in", async () => {
    const ent = await entitlementFor(null);
    const guest = { guestKey: "g".repeat(32) };
    for (let i = 0; i < ent.limits.generationsPerDay; i++) await recordUsage(guest, "generate");
    const err = await assertAllowance(ent, guest, "generate").catch((e) => e);
    expect(err).toBeInstanceOf(LimitError);
    expect((err as LimitError).upgradable).toBe(false);
    expect((err as Error).message).toMatch(/Sign in/);
    await expect(assertAllowance(ent, { guestKey: "h".repeat(32) }, "generate")).resolves.toBeUndefined();
    // Guest usage rows hold no user id.
    const rows = await db().select().from(schema.usageEvents);
    expect(rows.every((r) => r.userId === null && r.guestKey !== null)).toBe(true);
  });

  it("the owner is never limited; refresh and export have no daily cap", async () => {
    const owner = await createUser({ role: "owner" });
    await setPlanLimitOverrides(limitsWith((l) => (l.pro.generationsPerDay = 0)), null);
    const ent = await entitlementFor(owner);
    await recordUsage({ userId: owner.id }, "generate");
    await expect(assertAllowance(ent, { userId: owner.id }, "generate")).resolves.toBeUndefined();
    const user = await createUser();
    const free = await entitlementFor(user);
    for (let i = 0; i < 3; i++) await recordUsage({ userId: user.id }, "refresh");
    await expect(assertAllowance(free, { userId: user.id }, "refresh")).resolves.toBeUndefined();
    await expect(assertAllowance(free, { userId: user.id }, "export")).resolves.toBeUndefined();
  });

  it("a zero allowance blocks the first use", async () => {
    const user = await createUser();
    await setPlanLimitOverrides(limitsWith((l) => (l.free.importsPerDay = 0)), null);
    await expect(assertAllowance(await entitlementFor(user), { userId: user.id }, "import")).rejects.toBeInstanceOf(LimitError);
  });
});
