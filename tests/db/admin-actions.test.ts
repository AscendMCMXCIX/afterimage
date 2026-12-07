import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import * as admin from "@/server/actions/admin";
import { DEFAULT_LIMITS } from "@/lib/plans";
import { enqueue } from "@/server/jobs/queue";
import { newJar } from "./next-mocks";
import { as, createUser, signedInJar, truncateAll, type UserRow } from "./helpers";
import type { CookieJar } from "./next-mocks";

/*
  Every owner-only action rejects a signed-in non-owner (forbidden, recorded as a security event)
  and a signed-out caller (unauthenticated), and writes nothing. A new export in admin.ts without
  an entry here fails the first test, so coverage keeps up with the module.
*/

type Result = { ok: boolean; code?: string; error?: string };

let owner: UserRow;
let member: UserRow;
let ownerJar: CookieJar;
let memberJar: CookieJar;
let grantId: string;
let inviteId: string;
let deadJobId: string;
let victim: UserRow;
let noticeId: string;

const future = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

const calls: Record<string, () => Promise<Result>> = {
  grantComplimentaryProAction: () => admin.grantComplimentaryProAction({ userId: member.id, until: "permanent", note: "thanks" }),
  revokeGrantAction: () => admin.revokeGrantAction({ grantId }),
  retryJobAction: () => admin.retryJobAction({ jobId: deadJobId }),
  updateFeatureFlagsAction: () => admin.updateFeatureFlagsAction({ guestMode: false, newAccounts: false, automation: false, maintenanceMessage: "down" }),
  updatePlanLimitsAction: () => admin.updatePlanLimitsAction({ ...DEFAULT_LIMITS, free: { ...DEFAULT_LIMITS.free, generationsPerDay: 1 } }),
  resetPlanLimitsAction: () => admin.resetPlanLimitsAction({ confirm: true }),
  createInviteAction: () => admin.createInviteAction({ label: "Friends", maxUses: 3, expires: future() }),
  revokeInviteAction: () => admin.revokeInviteAction({ inviteId }),
  markNoticesReadAction: () => admin.markNoticesReadAction({ id: noticeId }),
  deleteUserAction: () => admin.deleteUserAction({ userId: victim.id, confirm: victim.id.slice(0, 8), reason: "under_16" }),
};

const TABLES = [schema.entitlementGrants, schema.jobs, schema.appSettings, schema.previewInvites, schema.auditLog, schema.users, schema.sessions, schema.ownerNotifications];

async function state(): Promise<string> {
  return JSON.stringify(await Promise.all(TABLES.map((t) => db().select().from(t))));
}

beforeAll(async () => {
  await truncateAll();
  owner = await createUser({ role: "owner", displayName: "Owner" });
  member = await createUser({ displayName: "Member" });
  victim = await createUser({ displayName: "Victim" });
  const [n] = await db().insert(schema.ownerNotifications).values({ kind: "dead_job", title: "t", dedupeKey: "k" }).returning();
  noticeId = n!.id;
  ownerJar = await signedInJar(owner);
  memberJar = await signedInJar(member);
  const [g] = await db().insert(schema.entitlementGrants).values({ userId: member.id, source: "complimentary" }).returning();
  grantId = g!.id;
  const [i] = await db().insert(schema.previewInvites).values({ codeHash: "f".repeat(64), label: "Existing", maxUses: 1 }).returning();
  inviteId = i!.id;
  deadJobId = (await enqueue("refresh", {})).id;
  await db().update(schema.jobs).set({ status: "dead" }).where(eq(schema.jobs.id, deadJobId));
});

describe("admin actions", () => {
  it("every exported admin action is covered here", () => {
    expect(Object.keys(admin).sort()).toEqual(Object.keys(calls).sort());
  });

  for (const name of Object.keys(calls)) {
    it(`${name} rejects a signed-in non-owner and writes nothing`, async () => {
      const before = await state();
      const deniedBefore = (await db().select().from(schema.securityEvents).where(eq(schema.securityEvents.kind, "admin_denied"))).length;
      const res = await as(memberJar, calls[name]!);
      expect(res).toMatchObject({ ok: false, code: "forbidden" });
      expect(await state()).toBe(before);
      const denied = await db().select().from(schema.securityEvents).where(eq(schema.securityEvents.kind, "admin_denied"));
      expect(denied.length).toBe(deniedBefore + 1);
      expect(denied.every((d) => d.userId === member.id)).toBe(true);
    });

    it(`${name} rejects a signed-out caller and writes nothing`, async () => {
      const before = await state();
      const res = await as(newJar(), calls[name]!);
      expect(res).toMatchObject({ ok: false, code: "unauthenticated" });
      expect(await state()).toBe(before);
    });

    it(`${name} rejects a forged session cookie`, async () => {
      const before = await state();
      const jar = newJar();
      jar.set("ai_session", "x".repeat(43));
      const res = await as(jar, calls[name]!);
      expect(res).toMatchObject({ ok: false, code: "unauthenticated" });
      expect(await state()).toBe(before);
    });
  }

  it("the owner can run each of them, and each change is audited", async () => {
    // Revoke the seeded grant before granting (granting replaces any active complimentary grant).
    const order = ["revokeGrantAction", ...Object.keys(calls).filter((n) => n !== "revokeGrantAction")];
    for (const name of order) {
      const auditBefore = (await db().select().from(schema.auditLog)).length;
      const res = await as(ownerJar, calls[name]!);
      expect(res.ok, `${name}: ${res.error ?? ""}`).toBe(true);
      expect((await db().select().from(schema.auditLog)).length, name).toBe(auditBefore + 1);
    }
    const flags = await db().select().from(schema.appSettings).where(eq(schema.appSettings.key, "feature_flags"));
    expect(flags[0]!.value).toMatchObject({ guestMode: false, newAccounts: false, automation: false, maintenanceMessage: "down" });
  });

  it("no admin action can make anyone an owner", async () => {
    const [m] = await db().select().from(schema.users).where(eq(schema.users.id, member.id));
    expect(m!.role).toBe("user");
    const grantOwner = await as(ownerJar, () => admin.grantComplimentaryProAction({ userId: owner.id, until: "permanent" }));
    expect(grantOwner.ok).toBe(false);
  });

  it("deleting an account needs its short id typed, and never removes an owner or yourself", async () => {
    const target = await createUser({ displayName: "Target" });
    expect(await as(ownerJar, () => admin.deleteUserAction({ userId: target.id, confirm: "wrong", reason: "other" }))).toMatchObject({ ok: false, code: "invalid" });
    expect(await db().select().from(schema.users).where(eq(schema.users.id, target.id))).toHaveLength(1);
    const otherOwner = await createUser({ role: "owner", displayName: "Other owner" });
    expect(await as(ownerJar, () => admin.deleteUserAction({ userId: otherOwner.id, confirm: otherOwner.id.slice(0, 8), reason: "other" }))).toMatchObject({ ok: false });
    expect(await as(ownerJar, () => admin.deleteUserAction({ userId: owner.id, confirm: owner.id.slice(0, 8), reason: "other" }))).toMatchObject({ ok: false });
    expect(await db().select().from(schema.users).where(eq(schema.users.id, otherOwner.id))).toHaveLength(1);
    const ok = await as(ownerJar, () => admin.deleteUserAction({ userId: target.id, confirm: target.id.slice(0, 8).toUpperCase(), reason: "request" }));
    expect(ok).toEqual({ ok: true, data: null });
    const [audit] = await db().select().from(schema.auditLog).where(eq(schema.auditLog.targetId, target.id));
    expect(audit).toMatchObject({ action: "admin.delete_user", actorUserId: owner.id, details: { reason: "request" } });
  });
});
