import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { runRefresh } from "@/server/jobs/refresh";
import { enqueue } from "@/server/jobs/queue";
import { refreshNowAction, saveAutomationAction, setAutomationPausedAction } from "@/server/actions/automation";
import type { PlaylistRow } from "@/server/playlists";
import { resetUsageLimitOverrides, setUsageLimitOverrides } from "@/server/settings";
import { DEFAULT_LIMITS, type UsageLimits } from "@/lib/limits";
import { as, exportedPlaylist, reload, seedDemoUser, setFlags, type DemoAccount } from "./helpers";

/*
  Usage limits on automation hold after the owner lowers them, not only when the schedule is saved
  (security review, finding 3): a daily schedule pauses once refreshes are limited to weekly,
  resuming must fit the limits, and "refresh now" is capped per user and only works on the
  caller's own job. Every member has the same limits; there are no paid tiers.
*/

/** Sets the member limits as the owner would in Settings → Usage limits. */
async function memberLimits(change: Partial<UsageLimits>) {
  await setUsageLimitOverrides({ guest: DEFAULT_LIMITS.guest, member: { ...DEFAULT_LIMITS.member, ...change } }, null);
}

async function automation(playlistId: string) {
  const [a] = await db().select().from(schema.automations).where(eq(schema.automations.playlistId, playlistId));
  return a!;
}

const daily = { enabled: true, frequency: "daily" as const, daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: "07:00", timezone: "UTC", rotationPercent: 15, onExternalChange: "adopt" as const };

describe("automation and the current usage limits", () => {
  let account: DemoAccount;
  let playlist: PlaylistRow;

  beforeEach(async () => {
    await setFlags({ automation: true });
    await resetUsageLimitOverrides(null);
    account = await seedDemoUser();
    playlist = await exportedPlaylist(account);
  });

  it("every member can save a daily schedule with the default limits", async () => {
    const res = await as(account.jar, () => saveAutomationAction({ playlistId: playlist.id, settings: daily }));
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
  });

  it("a weekly-only limit refuses a daily schedule, in neutral words", async () => {
    await memberLimits({ automationFrequency: "weekly" });
    const res = await as(account.jar, () => saveAutomationAction({ playlistId: playlist.id, settings: daily }));
    expect(res).toMatchObject({ ok: false });
    expect(res.ok ? "" : res.error).not.toMatch(/upgrade|pro\b|premium|plan/i);
  });

  it("a daily schedule is paused at its next run once refreshes are limited to weekly", async () => {
    const saved = await as(account.jar, () => saveAutomationAction({ playlistId: playlist.id, settings: daily }));
    expect(saved.ok).toBe(true);

    await memberLimits({ automationFrequency: "weekly" });
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule" });
    expect(out).toEqual({ status: "skipped", message: "Limit" });
    const a = await automation(playlist.id);
    expect(a.paused).toBe(true);
    expect(a.lastStatus).toMatch(/limited to one day a week/);
    expect((await reload(playlist.id)).currentVersion).toBe(1);

    // Resuming is refused until the schedule fits the limits.
    const resume = await as(account.jar, () => setAutomationPausedAction({ playlistId: playlist.id, paused: false }));
    expect(resume).toMatchObject({ ok: false });
    expect((await automation(playlist.id)).paused).toBe(true);
  });

  it("automations beyond the allowed count pause; the most recently turned on keep running", async () => {
    const playlists = [playlist, await exportedPlaylist(account), await exportedPlaylist(account)];
    const weekly = { ...daily, frequency: "weekly" as const, daysOfWeek: [1] };
    for (const p of playlists) expect((await as(account.jar, () => saveAutomationAction({ playlistId: p.id, settings: weekly }))).ok).toBe(true);
    await memberLimits({ managedPlaylists: 2 });

    const outcomes = [];
    for (const p of playlists) outcomes.push((await runRefresh({ playlistId: p.id, userId: account.user.id, trigger: "schedule" })).status);
    expect(outcomes).toEqual(["skipped", "succeeded", "succeeded"]);
    expect((await automation(playlists[0]!.id)).paused).toBe(true);
  });

  it("editing a running automation keeps its place; resuming one moves it to the front", async () => {
    const playlists = [playlist, await exportedPlaylist(account), await exportedPlaylist(account)];
    const weekly = { ...daily, frequency: "weekly" as const, daysOfWeek: [1] };
    for (const p of playlists) expect((await as(account.jar, () => saveAutomationAction({ playlistId: p.id, settings: weekly }))).ok).toBe(true);
    const before = (await automation(playlists[0]!.id)).enabledAt;
    // Editing the oldest doesn't move it.
    expect((await as(account.jar, () => saveAutomationAction({ playlistId: playlists[0]!.id, settings: { ...weekly, rotationPercent: 30 } }))).ok).toBe(true);
    expect((await automation(playlists[0]!.id)).enabledAt.getTime()).toBe(before.getTime());
    // Pausing and resuming it does.
    expect((await as(account.jar, () => setAutomationPausedAction({ playlistId: playlists[0]!.id, paused: true }))).ok).toBe(true);
    expect((await as(account.jar, () => setAutomationPausedAction({ playlistId: playlists[0]!.id, paused: false }))).ok).toBe(true);
    expect((await automation(playlists[0]!.id)).enabledAt.getTime()).toBeGreaterThan(before.getTime());
    await memberLimits({ managedPlaylists: 2 });
    const outcomes = [];
    for (const p of playlists) outcomes.push((await runRefresh({ playlistId: p.id, userId: account.user.id, trigger: "schedule" })).status);
    expect(outcomes).toEqual(["succeeded", "skipped", "succeeded"]);
  });

  it("a removed owner's scheduled refresh runs on the member limits", async () => {
    const { resetEnvCache } = await import("@/server/env");
    const { signInWithProfile } = await import("@/server/auth/signin");
    const { newJar } = await import("./next-mocks");
    process.env.OWNER_SPOTIFY_USER_IDS = "owner-sp";
    resetEnvCache();
    try {
      newJar();
      const res = await signInWithProfile({ provider: "spotify", providerUserId: "owner-sp", displayName: "Owner", avatarUrl: null, ageConfirmed: true });
      const ownerId = res.ok ? res.userId : "";
      // Give the owner a daily automation directly (as the owner may), on another account's demo playlist rows.
      await db().update(schema.playlists).set({ userId: ownerId }).where(eq(schema.playlists.id, playlist.id));
      await db().insert(schema.automations).values({ playlistId: playlist.id, userId: ownerId, enabled: true, paused: false, frequency: "daily", daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: "07:00", timezone: "UTC", rotationPercent: 15, onExternalChange: "adopt", nextRunAt: new Date() });
      process.env.OWNER_SPOTIFY_USER_IDS = "someone-else";
      resetEnvCache();
      await memberLimits({ automationFrequency: "weekly" });
      const out = await runRefresh({ playlistId: playlist.id, userId: ownerId, trigger: "schedule" });
      expect(out).toEqual({ status: "skipped", message: "Limit" });
      expect((await db().select().from(schema.users).where(eq(schema.users.id, ownerId)))[0]!.role).toBe("user");
    } finally {
      delete process.env.OWNER_SPOTIFY_USER_IDS;
      resetEnvCache();
    }
  });

  it("refresh now works only on the caller's own job", async () => {
    const other = await seedDemoUser();
    const otherPlaylist = await exportedPlaylist(other);
    const foreign = await enqueue("refresh", { playlistId: otherPlaylist.id, userId: other.user.id, trigger: "manual" }, { idempotencyKey: `foreign-${otherPlaylist.id}` });

    const res = await as(account.jar, () => refreshNowAction({ playlistId: playlist.id }));
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
    expect((await reload(playlist.id)).currentVersion).toBe(2);
    const [job] = await db().select().from(schema.jobs).where(eq(schema.jobs.id, foreign.id));
    expect(job!.status).toBe("queued");
  });

  it("refresh now is capped per user", async () => {
    await db().insert(schema.rateLimits).values({ key: `refresh-now:${account.user.id}`, windowStart: new Date(), count: 20 });
    const res = await as(account.jar, () => refreshNowAction({ playlistId: playlist.id }));
    expect(res).toMatchObject({ ok: false });
    expect((await reload(playlist.id)).currentVersion).toBe(1);
  });
});

describe("usage limits under concurrency", () => {
  it("parallel saves at the limit create exactly one playlist", async () => {
    const { saveDraftAction } = await import("@/server/actions/playlists");
    const { makeDraft, savePlaylist } = await import("./helpers");
    const account = await seedDemoUser();
    await memberLimits({ savedPlaylists: 15 });
    for (let i = 0; i < 14; i++) await savePlaylist(account.user.id);
    const d = await makeDraft();
    const input = { name: d.name, description: d.description, targetDurationMs: d.targetDurationMs, items: d.items, identity: d.identity, request: d.request };
    const results = await as(account.jar, () => Promise.all(Array.from({ length: 8 }, () => saveDraftAction(input))));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const rows = await db().select().from(schema.playlists).where(eq(schema.playlists.userId, account.user.id));
    expect(rows).toHaveLength(15);
  });

  it("parallel automation saves at the limit turn on exactly one", async () => {
    const account = await seedDemoUser();
    await memberLimits({ managedPlaylists: 2 });
    const playlists: PlaylistRow[] = [];
    for (let i = 0; i < 4; i++) playlists.push(await exportedPlaylist(account));
    const weekly = { ...daily, frequency: "weekly" as const, daysOfWeek: [1] };
    expect((await as(account.jar, () => saveAutomationAction({ playlistId: playlists[0]!.id, settings: weekly }))).ok).toBe(true);
    const results = await as(account.jar, () => Promise.all(playlists.slice(1).map((p) => saveAutomationAction({ playlistId: p.id, settings: weekly }))));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const active = await db().select().from(schema.automations).where(eq(schema.automations.userId, account.user.id));
    expect(active.filter((a) => a.enabled)).toHaveLength(2);
  });
});
