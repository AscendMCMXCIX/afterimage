import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/server/db";
import { allowanceFor, LimitError, OWNER_MAX_DURATION_MINUTES, recordUsage, releaseAllowance, reserveAllowance, usageInLastDay, usageLimits, withAllowance } from "@/server/allowances";
import { getUsageLimitSettings, resetUsageLimitOverrides, setUsageLimitOverrides } from "@/server/settings";
import { DEFAULT_LIMITS, type Audience, type UsageLimits } from "@/lib/limits";
import { createUser, truncateAll } from "./helpers";

function limitsWith(change: (l: Record<Audience, UsageLimits>) => void): Record<Audience, UsageLimits> {
  const l = structuredClone(DEFAULT_LIMITS);
  change(l);
  return l;
}

describe("who gets which limits", () => {
  beforeEach(truncateAll);

  it("signed out is a guest", async () => {
    const a = await allowanceFor(null);
    expect(a).toEqual({ audience: "guest", limits: DEFAULT_LIMITS.guest, unlimited: false });
  });

  it("every signed-in member has the same member limits: there are no paid tiers", async () => {
    const one = await createUser();
    const two = await createUser();
    expect(await allowanceFor(one)).toEqual({ audience: "member", limits: DEFAULT_LIMITS.member, unlimited: false });
    expect(await allowanceFor(two)).toEqual(await allowanceFor(one));
    expect(Object.keys(DEFAULT_LIMITS).sort()).toEqual(["guest", "member"]);
  });

  it("members get daily automation and every feature guests can't use", async () => {
    const m = DEFAULT_LIMITS.member;
    expect(m.automationFrequency).toBe("daily");
    expect(m.savedPlaylists).toBeGreaterThan(0);
    expect(m.managedPlaylists).toBeGreaterThan(0);
    expect(m.importsPerDay).toBeGreaterThan(0);
    expect(DEFAULT_LIMITS.guest).toMatchObject({ savedPlaylists: 0, managedPlaylists: 0, automationFrequency: "none", importsPerDay: 0 });
  });

  it("the owner is unlimited as the administrator", async () => {
    const owner = await createUser({ role: "owner" });
    expect(await allowanceFor(owner)).toMatchObject({ audience: "member", unlimited: true });
  });

  it("the owner keeps every version and the longest length, even when member limits are lowered", async () => {
    await setUsageLimitOverrides(limitsWith((l) => {
      l.member.versionsKept = 5;
      l.member.maxDurationMinutes = 30;
      l.member.automationFrequency = "weekly";
    }), null);
    const owner = await createUser({ role: "owner" });
    expect((await allowanceFor(owner)).limits).toMatchObject({ versionsKept: 0, maxDurationMinutes: OWNER_MAX_DURATION_MINUTES, automationFrequency: "daily" });
    expect((await allowanceFor(await createUser())).limits).toMatchObject({ versionsKept: 5, maxDurationMinutes: 30 });
  });
});

describe("usage limit overrides", () => {
  beforeEach(truncateAll);

  it("setUsageLimitOverrides changes effective limits and stores only the differences", async () => {
    const owner = await createUser({ role: "owner" });
    const overrides = await setUsageLimitOverrides(limitsWith((l) => {
      l.member.generationsPerDay = 3;
      l.guest.generationsPerDay = 1;
    }), owner.id);
    expect(overrides).toEqual({ member: { generationsPerDay: 3 }, guest: { generationsPerDay: 1 } });

    const [row] = await db().select().from(schema.appSettings);
    expect(row!.key).toBe("usage_limits");
    expect(row!.value).toEqual(overrides);
    expect(row!.updatedBy).toBe(owner.id);

    expect((await usageLimits()).member.generationsPerDay).toBe(3);
    expect((await usageLimits()).member.savedPlaylists).toBe(DEFAULT_LIMITS.member.savedPlaylists);
    const user = await createUser();
    expect((await allowanceFor(user)).limits.generationsPerDay).toBe(3);
    expect((await getUsageLimitSettings()).limits.guest.generationsPerDay).toBe(1);

    await resetUsageLimitOverrides(owner.id);
    expect(await usageLimits()).toEqual(DEFAULT_LIMITS);
  });

  it("rejects out-of-range values and writes nothing", async () => {
    await expect(setUsageLimitOverrides(limitsWith((l) => (l.member.generationsPerDay = -1)), null)).rejects.toThrow();
    await expect(setUsageLimitOverrides(limitsWith((l) => (l.member.maxDurationMinutes = 5000)), null)).rejects.toThrow();
    await expect(setUsageLimitOverrides(limitsWith((l) => (l.member.versionsKept = 1.5)), null)).rejects.toThrow();
    expect(await db().select().from(schema.appSettings)).toHaveLength(0);
  });

  it("ignores stored values of the wrong type, unknown keys and the retired plan keys", async () => {
    await db().insert(schema.appSettings).values({ key: "usage_limits", value: { member: { generationsPerDay: "lots", bogus: 1, importsPerDay: 2 }, pro: { generationsPerDay: 999 } } });
    const l = await usageLimits();
    expect(l.member.generationsPerDay).toBe(DEFAULT_LIMITS.member.generationsPerDay);
    expect(l.member.importsPerDay).toBe(2);
    expect("bogus" in l.member).toBe(false);
    expect(Object.keys(l).sort()).toEqual(["guest", "member"]);
  });
});

describe("allowances", () => {
  beforeEach(truncateAll);

  it("counts usage over a rolling 24 hours", async () => {
    const user = await createUser();
    await setUsageLimitOverrides(limitsWith((l) => (l.member.generationsPerDay = 2)), null);
    const allowance = await allowanceFor(user);
    // Old events (25 hours ago) don't count.
    await db().insert(schema.usageEvents).values([
      { userId: user.id, kind: "generate", createdAt: new Date(Date.now() - 25 * 3_600_000) },
      { userId: user.id, kind: "generate", createdAt: new Date(Date.now() - 26 * 3_600_000) },
    ]);
    await expect(reserveAllowance(allowance, { userId: user.id }, "generate")).resolves.toMatch(/^[0-9a-f-]{36}$/);
    // An event 23 hours ago still counts.
    await db().insert(schema.usageEvents).values({ userId: user.id, kind: "generate", createdAt: new Date(Date.now() - 23 * 3_600_000) });
    expect(await usageInLastDay({ userId: user.id }, "generate")).toBe(2);
    const err = await reserveAllowance(allowance, { userId: user.id }, "generate").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LimitError);
    expect((err as Error).message).not.toMatch(/upgrade|pro\b|premium|plan/i);
    // Other kinds and other users are separate.
    await expect(reserveAllowance(allowance, { userId: user.id }, "replace")).resolves.toBeTruthy();
    const other = await createUser();
    await expect(reserveAllowance(await allowanceFor(other), { userId: other.id }, "generate")).resolves.toBeTruthy();
  });

  it("guests are counted by their hashed guest key and told to sign in", async () => {
    const allowance = await allowanceFor(null);
    const guest = { guestKey: "g".repeat(32) };
    for (let i = 0; i < allowance.limits.generationsPerDay; i++) await recordUsage(guest, "generate");
    const err = await reserveAllowance(allowance, guest, "generate").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LimitError);
    expect((err as Error).message).toMatch(/Sign in/);
    await expect(reserveAllowance(allowance, { guestKey: "h".repeat(32) }, "generate")).resolves.toBeTruthy();
    // Guest usage rows hold no user id.
    const rows = await db().select().from(schema.usageEvents);
    expect(rows.every((r) => r.userId === null && r.guestKey !== null)).toBe(true);
  });

  it("the owner is never limited; refresh and export have no daily cap", async () => {
    const owner = await createUser({ role: "owner" });
    await setUsageLimitOverrides(limitsWith((l) => (l.member.generationsPerDay = 0)), null);
    const allowance = await allowanceFor(owner);
    await recordUsage({ userId: owner.id }, "generate");
    await expect(reserveAllowance(allowance, { userId: owner.id }, "generate")).resolves.toBeTruthy();
    const user = await createUser();
    const member = await allowanceFor(user);
    for (let i = 0; i < 3; i++) await recordUsage({ userId: user.id }, "refresh");
    await expect(reserveAllowance(member, { userId: user.id }, "refresh")).resolves.toBeTruthy();
    await expect(reserveAllowance(member, { userId: user.id }, "export")).resolves.toBeTruthy();
  });

  it("a zero allowance blocks the first use", async () => {
    const user = await createUser();
    await setUsageLimitOverrides(limitsWith((l) => (l.member.importsPerDay = 0)), null);
    await expect(reserveAllowance(await allowanceFor(user), { userId: user.id }, "import")).rejects.toBeInstanceOf(LimitError);
  });

  it("a burst of parallel requests gets exactly the allowance", async () => {
    const user = await createUser();
    await setUsageLimitOverrides(limitsWith((l) => (l.member.generationsPerDay = 5)), null);
    const allowance = await allowanceFor(user);
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => reserveAllowance(allowance, { userId: user.id }, "generate")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    expect(results.filter((r) => r.status === "rejected" && r.reason instanceof LimitError)).toHaveLength(15);
    expect(await usageInLastDay({ userId: user.id }, "generate")).toBe(5);
  });

  it("guests under a burst also get exactly their allowance", async () => {
    const allowance = await allowanceFor(null);
    const guest = { guestKey: "b".repeat(32) };
    const results = await Promise.allSettled(Array.from({ length: allowance.limits.generationsPerDay + 8 }, () => reserveAllowance(allowance, guest, "generate")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(allowance.limits.generationsPerDay);
  });

  it("a failed action gives its use back; a successful one keeps it", async () => {
    const user = await createUser();
    await setUsageLimitOverrides(limitsWith((l) => (l.member.replacementsPerDay = 1)), null);
    const allowance = await allowanceFor(user);
    await expect(withAllowance(allowance, { userId: user.id }, "replace", async () => { throw new Error("provider down"); })).rejects.toThrow("provider down");
    expect(await usageInLastDay({ userId: user.id }, "replace")).toBe(0);
    await expect(withAllowance(allowance, { userId: user.id }, "replace", async () => "ok")).resolves.toBe("ok");
    expect(await usageInLastDay({ userId: user.id }, "replace")).toBe(1);
    await expect(withAllowance(allowance, { userId: user.id }, "replace", async () => "again")).rejects.toBeInstanceOf(LimitError);
    const id = await reserveAllowance(await allowanceFor(await createUser()), { userId: user.id }, "export");
    await releaseAllowance(id);
  });
});
