import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { INACTIVE_DAYS, MAX_DELETIONS_PER_RUN, NOTICE_DAYS, processInactiveAccounts } from "@/server/inactive-accounts";
import { resetEnvCache } from "@/server/env";
import { getCurrentUser } from "@/server/auth/session";
import { createUser, savePlaylist, setFlags, signedInJar, truncateAll } from "./helpers";
import { withJar } from "./next-mocks";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

async function user(id: string) {
  return (await db().select().from(schema.users).where(eq(schema.users.id, id)))[0];
}

async function inactiveUser(days: number, scheduledDaysAgo: number | null = null) {
  const u = await createUser();
  await db()
    .update(schema.users)
    .set({ lastActiveAt: ago(days), deletionScheduledAt: scheduledDaysAgo === null ? null : ago(scheduledDaysAgo) })
    .where(eq(schema.users.id, u.id));
  return u;
}

describe("inactive-account deletion", () => {
  beforeEach(truncateAll);

  it("schedules accounts unused for the inactivity period, and leaves recent ones alone", async () => {
    const old = await inactiveUser(INACTIVE_DAYS + 1);
    const recent = await inactiveUser(INACTIVE_DAYS - 1);
    const res = await processInactiveAccounts();
    expect(res).toMatchObject({ enabled: true, scheduled: 1, deleted: 0 });
    expect((await user(old.id))!.deletionScheduledAt).not.toBeNull();
    expect((await user(recent.id))!.deletionScheduledAt).toBeNull();
  });

  it("deletes after the notice period, with the account's data, and audits it without a name", async () => {
    const u = await inactiveUser(INACTIVE_DAYS + NOTICE_DAYS + 2, NOTICE_DAYS + 1);
    await savePlaylist(u.id);
    const res = await processInactiveAccounts();
    expect(res.deleted).toBe(1);
    expect(await user(u.id)).toBeUndefined();
    expect(await db().select().from(schema.playlists).where(eq(schema.playlists.userId, u.id))).toHaveLength(0);
    const [audit] = await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "account.deleted_inactive"));
    expect(audit).toMatchObject({ targetType: "user", targetId: u.id, actorUserId: null });
    expect(JSON.stringify(audit!.details)).not.toContain(u.displayName);
    const [notice] = await db().select().from(schema.ownerNotifications);
    expect(notice).toMatchObject({ kind: "accounts_deleted", severity: "info" });
    expect(notice!.body).not.toContain(u.displayName);
  });

  it("does not delete during the notice period", async () => {
    const u = await inactiveUser(INACTIVE_DAYS + 10, NOTICE_DAYS - 1);
    expect((await processInactiveAccounts()).deleted).toBe(0);
    expect(await user(u.id)).toBeDefined();
  });

  it("any use clears the schedule, and a sign-in after scheduling saves the account", async () => {
    const u = await inactiveUser(INACTIVE_DAYS + NOTICE_DAYS + 2, NOTICE_DAYS + 1);
    // The session's touch (every few minutes) counts as use.
    const jar = await signedInJar(u);
    await db().update(schema.sessions).set({ lastSeenAt: ago(1) }).where(eq(schema.sessions.userId, u.id));
    withJar(jar);
    await getCurrentUser();
    expect((await user(u.id))!.deletionScheduledAt).toBeNull();
    expect((await processInactiveAccounts()).deleted).toBe(0);
    expect(await user(u.id)).toBeDefined();
  });

  it("never removes owners, Pro members or accounts whose automation is refreshing", async () => {
    const owner = await inactiveUser(INACTIVE_DAYS + NOTICE_DAYS + 2, NOTICE_DAYS + 1);
    await db().update(schema.users).set({ role: "owner" }).where(eq(schema.users.id, owner.id));
    const pro = await inactiveUser(INACTIVE_DAYS + NOTICE_DAYS + 2, NOTICE_DAYS + 1);
    await db().insert(schema.entitlementGrants).values({ userId: pro.id, source: "complimentary" });
    const automated = await inactiveUser(INACTIVE_DAYS + NOTICE_DAYS + 2, NOTICE_DAYS + 1);
    const p = await savePlaylist(automated.id);
    await db().insert(schema.refreshRuns).values({ playlistId: p.id, userId: automated.id, trigger: "schedule", status: "succeeded", finishedAt: ago(2) });
    const res = await processInactiveAccounts();
    expect(res.deleted).toBe(0);
    for (const u of [owner, pro, automated]) expect(await user(u.id)).toBeDefined();
  });

  it("never removes an account whose Spotify id is a configured owner, whatever its role says", async () => {
    const u = await inactiveUser(INACTIVE_DAYS + NOTICE_DAYS + 2, NOTICE_DAYS + 1);
    await db().insert(schema.identities).values({ userId: u.id, provider: "spotify", providerUserId: "owner-spotify-id" });
    process.env.OWNER_SPOTIFY_USER_IDS = "owner-spotify-id";
    resetEnvCache();
    try {
      expect((await processInactiveAccounts()).deleted).toBe(0);
      expect(await user(u.id)).toBeDefined();
    } finally {
      delete process.env.OWNER_SPOTIFY_USER_IDS;
      resetEnvCache();
    }
  });

  it("deletes at most a fixed number per run and reports the rest", async () => {
    for (let i = 0; i < MAX_DELETIONS_PER_RUN + 3; i++) await inactiveUser(INACTIVE_DAYS + NOTICE_DAYS + 2, NOTICE_DAYS + 1);
    const first = await processInactiveAccounts();
    expect(first).toMatchObject({ deleted: MAX_DELETIONS_PER_RUN, remaining: 3 });
    const second = await processInactiveAccounts();
    expect(second).toMatchObject({ deleted: 3, remaining: 0 });
  });

  it("the owner's switch stops both steps", async () => {
    const u = await inactiveUser(INACTIVE_DAYS + NOTICE_DAYS + 2, NOTICE_DAYS + 1);
    const fresh = await inactiveUser(INACTIVE_DAYS + 5);
    await setFlags({ inactiveDeletion: false });
    expect(await processInactiveAccounts()).toEqual({ enabled: false, scheduled: 0, deleted: 0, remaining: 0 });
    expect(await user(u.id)).toBeDefined();
    expect((await user(fresh.id))!.deletionScheduledAt).toBeNull();
  });
});
