import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { runRefresh } from "@/server/jobs/refresh";
import { enqueue } from "@/server/jobs/queue";
import { processJobs } from "@/server/jobs/tick";
import { DemoLibrary } from "@/server/demo/library";
import { ProviderError } from "@/providers/types";
import { addVersion } from "@/server/playlists";
import { saveAutomationAction } from "@/server/actions/automation";
import type { PlaylistRow } from "@/server/playlists";
import { MAX_ITEMS } from "@/lib/validation";
import { as, exportedPlaylist, reload, seedDemoUser, setFlags, versionItems, type DemoAccount } from "./helpers";

const LOCKED = 3;

async function remote(id: string) {
  const [r] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.id, id));
  return r ?? null;
}

async function runs(playlistId: string) {
  return db().select().from(schema.refreshRuns).where(eq(schema.refreshRuns.playlistId, playlistId));
}

async function automation(playlistId: string) {
  const [a] = await db().select().from(schema.automations).where(eq(schema.automations.playlistId, playlistId));
  return a!;
}

async function automate(account: DemoAccount, playlist: PlaylistRow, overrides: Partial<{ rotationPercent: number; onExternalChange: "adopt" | "skip"; enabled: boolean }> = {}) {
  const res = await as(account.jar, () =>
    saveAutomationAction({ playlistId: playlist.id, settings: { enabled: true, frequency: "weekly", daysOfWeek: [1], timeOfDay: "07:00", timezone: "UTC", rotationPercent: 20, onExternalChange: "adopt", ...overrides } }),
  );
  expect(res.ok, res.ok ? "" : res.error).toBe(true);
}

describe("runRefresh with the demo provider", () => {
  let account: DemoAccount;
  let playlist: PlaylistRow;

  beforeEach(async () => {
    await setFlags({ automation: true });
    account = await seedDemoUser();
    playlist = await exportedPlaylist(account, (items) => items.map((i, k) => ({ ...i, locked: k < LOCKED })));
    await automate(account, playlist);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exports to the demo service first (the starting state the other tests rely on)", async () => {
    expect(playlist.provider).toBe("demo");
    expect(playlist.providerPlaylistId).toMatch(/^dpl_/);
    const r = await remote(playlist.providerPlaylistId!);
    const items = await versionItems(playlist.id, 1);
    expect(r!.trackIds).toEqual(items.map((i) => i.track.id));
    expect(playlist.providerSnapshotId).toBe(String(r!.snapshot));
  });

  it("rotates about rotationPercent of the playlist, keeps locked tracks, saves a version and writes the provider", async () => {
    const before = await versionItems(playlist.id, 1);
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(out.status).toBe("succeeded");

    const after = await reload(playlist.id);
    expect(after.currentVersion).toBe(2);
    const items = await versionItems(playlist.id, 2);
    const [v2] = await db().select().from(schema.playlistVersions).where(and(eq(schema.playlistVersions.playlistId, playlist.id), eq(schema.playlistVersions.version, 2)));
    expect(v2!.reason).toBe("refreshed");
    expect(v2!.author).toBe("automation");

    // Locked tracks survive.
    const ids = new Set(items.map((i) => i.track.id));
    for (const locked of before.slice(0, LOCKED)) expect(ids.has(locked.track.id)).toBe(true);
    expect(items.filter((i) => i.locked).map((i) => i.track.id).sort()).toEqual(before.slice(0, LOCKED).map((i) => i.track.id).sort());

    // About 20% rotated: never more than the rotation count, and most of it.
    const expected = Math.round((before.length * 20) / 100);
    const beforeIds = new Set(before.map((i) => i.track.id));
    const removed = before.filter((i) => !ids.has(i.track.id)).length;
    const added = items.filter((i) => !beforeIds.has(i.track.id)).length;
    expect(removed).toBeGreaterThanOrEqual(Math.max(1, Math.floor(expected / 2)));
    expect(removed).toBeLessThanOrEqual(expected);
    expect(added).toBeGreaterThanOrEqual(1);

    const [run] = await runs(playlist.id);
    expect(run!.status).toBe("succeeded");
    expect(run!.fromVersion).toBe(1);
    expect(run!.toVersion).toBe(2);
    expect(run!.removed).toBe(removed);
    expect(run!.added).toBe(added);
    expect(run!.finishedAt).not.toBeNull();

    // Written to the provider, and the stored snapshot matches it (no false "external change" next time).
    const r = await remote(playlist.providerPlaylistId!);
    expect(r!.trackIds).toEqual(items.map((i) => i.track.id));
    expect(after.providerSnapshotId).toBe(String(r!.snapshot));

    // Usage recorded, automation status updated.
    const usage = await db().select().from(schema.usageEvents).where(and(eq(schema.usageEvents.userId, account.user.id), eq(schema.usageEvents.kind, "refresh")));
    expect(usage).toHaveLength(1);
    const a = await automation(playlist.id);
    expect(a.lastStatus).toMatch(/^Refreshed/);
    expect(a.consecutiveFailures).toBe(0);
    expect(a.lastRunAt).not.toBeNull();
  });

  it("allows only one running refresh per playlist", async () => {
    await db().insert(schema.refreshRuns).values({ playlistId: playlist.id, userId: account.user.id, trigger: "manual", status: "running" });
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(out.status).toBe("retry");
    expect(out.message).toMatch(/in progress/);
    expect((await reload(playlist.id)).currentVersion).toBe(1);
  });

  it("a refresh of a playlist that no longer exists fails without retrying", async () => {
    const out = await runRefresh({ playlistId: "00000000-0000-4000-8000-000000000000", userId: account.user.id, trigger: "schedule" });
    expect(out).toEqual({ status: "failed", message: "The playlist no longer exists." });
  });

  it("two concurrent refreshes of one playlist: one runs, the other is told to retry", async () => {
    const outs = await Promise.all([
      runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" }),
      runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" }),
    ]);
    expect(outs.map((o) => o.status).sort()).toEqual(["retry", "succeeded"]);
    expect((await reload(playlist.id)).currentVersion).toBe(2);
  });

  it("adopts edits made outside AFTERIMAGE when set to adopt", async () => {
    const r = await remote(playlist.providerPlaylistId!);
    const dropped = r!.trackIds.slice(LOCKED, LOCKED + 2);
    const edited = r!.trackIds.filter((id) => !dropped.includes(id));
    await db().update(schema.demoRemotePlaylists).set({ trackIds: edited, snapshot: r!.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r!.id));

    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(out.status).toBe("succeeded");
    expect(out.message).toMatch(/outside AFTERIMAGE were kept/);

    const versions = await db().select().from(schema.playlistVersions).where(eq(schema.playlistVersions.playlistId, playlist.id));
    const external = versions.find((v) => v.reason === "external");
    expect(external).toBeDefined();
    expect(external!.items.map((i) => i.track.id)).toEqual(edited);
    // Lock flags carried over from AFTERIMAGE's copy.
    expect(external!.items.slice(0, LOCKED).every((i) => i.locked)).toBe(true);

    const latest = await reload(playlist.id);
    expect(latest.currentVersion).toBe(3);
    const final = await versionItems(playlist.id, 3);
    for (const id of dropped) expect(final.map((i) => i.track.id)).not.toContain(id);
    const [run] = await runs(playlist.id);
    expect(run!.externalChangeDetected).toBe(true);
    expect((await remote(playlist.providerPlaylistId!))!.trackIds).toEqual(final.map((i) => i.track.id));
  });

  it("skips the run (and leaves the remote alone) when set to skip", async () => {
    await automate(account, playlist, { onExternalChange: "skip" });
    const r = await remote(playlist.providerPlaylistId!);
    const edited = r!.trackIds.slice(0, -2);
    await db().update(schema.demoRemotePlaylists).set({ trackIds: edited, snapshot: r!.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r!.id));

    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule" });
    expect(out.status).toBe("skipped");
    expect((await reload(playlist.id)).currentVersion).toBe(1);
    expect((await remote(playlist.providerPlaylistId!))!.trackIds).toEqual(edited);
    const [run] = await runs(playlist.id);
    expect(run!.status).toBe("skipped");
    expect(run!.externalChangeDetected).toBe(true);
    expect((await automation(playlist.id)).lastStatus).toMatch(/edited elsewhere/);
  });

  it("a rename alone (snapshot changed, same tracks) is not an external change", async () => {
    const r = await remote(playlist.providerPlaylistId!);
    await db().update(schema.demoRemotePlaylists).set({ name: "Renamed", snapshot: r!.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r!.id));
    await automate(account, playlist, { onExternalChange: "skip" });
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(out.status).toBe("succeeded");
    const [run] = await runs(playlist.id);
    expect(run!.externalChangeDetected).toBe(false);
  });

  it("turns automation off when the playlist was deleted on the music service", async () => {
    await db().delete(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.id, playlist.providerPlaylistId!));
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule" });
    expect(out.status).toBe("failed");
    const a = await automation(playlist.id);
    expect(a.enabled).toBe(false);
    expect(a.lastStatus).toMatch(/deleted/);
    const [run] = await runs(playlist.id);
    expect(run!.status).toBe("failed");
    expect((await reload(playlist.id)).currentVersion).toBe(1);
  });

  it("resumes with pushVersion: writes the already-saved version without a new one", async () => {
    const current = await versionItems(playlist.id, 1);
    const changed = [...current.slice(1), current[0]!];
    const v = await addVersion(db(), playlist, changed, { reason: "refreshed", author: "automation", keep: 15 });
    expect(v).toBe(2);
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule", pushVersion: 2 });
    expect(out).toEqual({ status: "succeeded", message: "Resumed" });
    const r = await remote(playlist.providerPlaylistId!);
    expect(r!.trackIds).toEqual(changed.map((i) => i.track.id));
    const after = await reload(playlist.id);
    expect(after.currentVersion).toBe(2);
    expect(after.providerSnapshotId).toBe(String(r!.snapshot));
    const [run] = await runs(playlist.id);
    expect(run!.toVersion).toBe(2);
  });

  it("a failed provider write is retried through the queue with pushVersion and then completes", async () => {
    const spy = vi.spyOn(DemoLibrary.prototype, "replaceItems").mockRejectedValueOnce(new ProviderError("The demo service is down.", "unavailable", 5));
    const { id } = await enqueue("refresh", { playlistId: playlist.id, userId: account.user.id, trigger: "manual" }, { runAt: new Date(Date.now() - 1000) });
    const first = await processJobs(20_000, "w-push");
    expect(first.retried).toBe(1);
    const [queued] = await db().select().from(schema.jobs).where(eq(schema.jobs.id, id));
    expect(queued!.status).toBe("queued");
    expect((queued!.payload as { pushVersion?: number }).pushVersion).toBe(2);
    // Saved in AFTERIMAGE, not yet on the provider.
    expect((await reload(playlist.id)).currentVersion).toBe(2);
    expect((await remote(playlist.providerPlaylistId!))!.trackIds).toEqual((await versionItems(playlist.id, 1)).map((i) => i.track.id));

    spy.mockRestore();
    await db().update(schema.jobs).set({ runAt: new Date(Date.now() - 1000) }).where(eq(schema.jobs.id, id));
    const second = await processJobs(20_000, "w-push");
    expect(second.succeeded).toBe(1);
    const [done] = await db().select().from(schema.jobs).where(eq(schema.jobs.id, id));
    expect(done!.status).toBe("succeeded");
    expect((await reload(playlist.id)).currentVersion).toBe(2); // no extra version on resume
    expect((await remote(playlist.providerPlaylistId!))!.trackIds).toEqual((await versionItems(playlist.id, 2)).map((i) => i.track.id));
  });

  it("skips scheduled runs while the global automation switch is off (manual runs still work)", async () => {
    await setFlags({ automation: false });
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule" });
    expect(out.status).toBe("skipped");
    expect(out.message).toMatch(/globally/);
    expect((await reload(playlist.id)).currentVersion).toBe(1);
    const manual = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(manual.status).toBe("succeeded");
  });

  it("skips scheduled runs for a paused or disabled automation", async () => {
    await db().update(schema.automations).set({ paused: true }).where(eq(schema.automations.playlistId, playlist.id));
    expect((await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule" })).status).toBe("skipped");
    await db().update(schema.automations).set({ paused: false, enabled: false }).where(eq(schema.automations.playlistId, playlist.id));
    expect((await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule" })).status).toBe("skipped");
    expect((await reload(playlist.id)).currentVersion).toBe(1);
  });

  it("refuses to refresh another user's playlist", async () => {
    const other = await seedDemoUser();
    const out = await runRefresh({ playlistId: playlist.id, userId: other.user.id, trigger: "manual" });
    expect(out).toEqual({ status: "failed", message: "Playlist missing" });
    expect((await reload(playlist.id)).currentVersion).toBe(1);
    const r = await remote(playlist.providerPlaylistId!);
    expect(r!.trackIds).toEqual((await versionItems(playlist.id, 1)).map((i) => i.track.id));
  });

  it("a linked playlist grown past what AFTERIMAGE holds pauses automation without retrying or reading every page", async () => {
    const r = (await remote(playlist.providerPlaylistId!))!;
    const grown = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => r.trackIds[i % r.trackIds.length]!);
    await db().update(schema.demoRemotePlaylists).set({ trackIds: grown, snapshot: r.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r.id));
    const pages = vi.spyOn(DemoLibrary.prototype, "getPlaylistTracks");
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule" });
    expect(out).toEqual({ status: "failed", message: "limit" });
    expect(pages).not.toHaveBeenCalled();
    const a = await automation(playlist.id);
    expect(a.paused).toBe(true);
    expect(a.lastStatus).toMatch(/more than 1,000 tracks/);
    const [run] = await runs(playlist.id);
    expect(run!.message).toMatch(/Automation was paused/);
    expect((await reload(playlist.id)).currentVersion).toBe(1);
  });

  it("pauses automation when the provider connection is revoked", async () => {
    await db().update(schema.providerConnections).set({ status: "revoked" }).where(eq(schema.providerConnections.userId, account.user.id));
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "schedule" });
    expect(out).toEqual({ status: "failed", message: "auth" });
    expect((await automation(playlist.id)).paused).toBe(true);
  });
});
