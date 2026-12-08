import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { runRefresh } from "@/server/jobs/refresh";
import { enqueue } from "@/server/jobs/queue";
import { processJobs } from "@/server/jobs/tick";
import { DemoLibrary } from "@/server/demo/library";
import { ProviderError } from "@/providers/types";
import { addVersion, ConflictError } from "@/server/playlists";
import { applyProposalAction, exportPlaylistAction, proposeChangeAction, updatePlaylistAction } from "@/server/actions/playlists";
import { saveAutomationAction } from "@/server/actions/automation";
import { acquireWriteLease, LeaseLostError, releaseWriteLease, withWriteLease } from "@/server/write-lease";
import { isDbTimeout } from "@/server/db/errors";
import { run } from "@/server/actions/result";
import type { PlaylistRow } from "@/server/playlists";
import { as, exportedPlaylist, reload, seedDemoUser, setFlags, versionItems, type DemoAccount } from "./helpers";

/*
  One writer per playlist on the music service (src/server/write-lease.ts), the resume of an
  unfinished refresh write, atomic versions, and the database time limits (migration 0009).
*/

const key = () => crypto.randomUUID();

async function remote(id: string) {
  const [r] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.id, id));
  return r!;
}

async function automate(account: DemoAccount, playlist: PlaylistRow) {
  const res = await as(account.jar, () =>
    saveAutomationAction({ playlistId: playlist.id, settings: { enabled: true, frequency: "weekly", daysOfWeek: [1], timeOfDay: "07:00", timezone: "UTC", rotationPercent: 20, onExternalChange: "adopt" } }),
  );
  expect(res.ok, res.ok ? "" : res.error).toBe(true);
}

describe("the playlist write lease", () => {
  let account: DemoAccount;
  let playlist: PlaylistRow;

  beforeEach(async () => {
    await setFlags({ automation: true });
    account = await seedDemoUser();
    playlist = await exportedPlaylist(account);
    await automate(account, playlist);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("has one holder at a time, is taken over only once expired, and a lost lease refuses to write", async () => {
    const a = await acquireWriteLease(playlist.id, "sync");
    expect(a.ok).toBe(true);
    const b = await acquireWriteLease(playlist.id, "refresh");
    expect(b).toMatchObject({ ok: false, operation: "sync" });
    if (b.ok || !a.ok) throw new Error("unreachable");
    expect(b.retryAfterSeconds).toBeGreaterThan(0);
    expect(b.retryAfterSeconds).toBeLessThanOrEqual(60);

    // The holder died: its time ran out, and another writer takes the playlist.
    await db().update(schema.playlistWriteLeases).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(schema.playlistWriteLeases.playlistId, playlist.id));
    const c = await acquireWriteLease(playlist.id, "refresh");
    expect(c.ok).toBe(true);
    // The first holder wakes up: it must not write.
    await expect(a.lease.confirm()).rejects.toBeInstanceOf(LeaseLostError);
    // And its release doesn't free the new holder's lease.
    await releaseWriteLease(playlist.id, a.lease.holder);
    expect((await acquireWriteLease(playlist.id, "sync")).ok).toBe(false);
    if (c.ok) await releaseWriteLease(playlist.id, c.lease.holder);
    expect((await acquireWriteLease(playlist.id, "sync")).ok).toBe(true);
  });

  it("is released when the work fails", async () => {
    await expect(withWriteLease(playlist.id, "sync", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await db().select().from(schema.playlistWriteLeases).where(eq(schema.playlistWriteLeases.playlistId, playlist.id))).toHaveLength(0);
  });

  it("keeps a refresh from writing while a Sync is between its read and its write", async () => {
    // Sync reads the playlist, then its write to Spotify is slow. Before the lease, a refresh that
    // ran meanwhile read the same snapshot, wrote its rotation, and the Sync then replaced it.
    const original = DemoLibrary.prototype.replaceItems;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let syncWriting!: () => void;
    const writing = new Promise<void>((r) => (syncWriting = r));
    const writes: string[] = [];
    vi.spyOn(DemoLibrary.prototype, "replaceItems").mockImplementation(async function (this: DemoLibrary, id: string, ids: string[]) {
      if (writes.length === 0) {
        writes.push("sync");
        syncWriting();
        await gate;
      } else writes.push("other");
      return original.call(this, id, ids);
    });
    const sync = as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    await writing;
    const refresh = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    release();
    const synced = await sync;
    expect(synced.ok, synced.ok ? "" : synced.error).toBe(true);
    expect(refresh).toMatchObject({ status: "defer" });
    expect(writes).toEqual(["sync"]);
    // The refresh saved no version it couldn't write.
    expect((await reload(playlist.id)).currentVersion).toBe(1);
  });

  it("tells a Sync that a refresh is writing, and doesn't call Spotify", async () => {
    const held = await acquireWriteLease(playlist.id, "refresh");
    expect(held.ok).toBe(true);
    const spy = vi.spyOn(DemoLibrary.prototype, "replaceItems");
    const res = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    expect(res).toMatchObject({ ok: false, code: "busy" });
    expect(spy).not.toHaveBeenCalled();
    // The key was released (a certain failure), so Try again with it works once the refresh is done.
    if (held.ok) await releaseWriteLease(playlist.id, held.lease.holder);
  });

  it("doesn't let anyone hold another person's playlist", async () => {
    const other = await seedDemoUser();
    const res = await as(other.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    expect(res).toMatchObject({ ok: false, code: "not_found" });
    expect(await db().select().from(schema.playlistWriteLeases).where(eq(schema.playlistWriteLeases.playlistId, playlist.id))).toHaveLength(0);
  });
});

describe("resuming an unfinished refresh write", () => {
  let account: DemoAccount;
  let playlist: PlaylistRow;

  beforeEach(async () => {
    await setFlags({ automation: true });
    account = await seedDemoUser();
    playlist = await exportedPlaylist(account);
    await automate(account, playlist);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A refresh that saved version 2 but couldn't write it to Spotify. */
  async function failedWrite(): Promise<number> {
    const spy = vi.spyOn(DemoLibrary.prototype, "replaceItems").mockRejectedValueOnce(new Error("socket hang up"));
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    spy.mockRestore();
    expect(out).toMatchObject({ status: "retry", pushVersion: 2 });
    // History, which the member reads, shows a plain sentence, not the technical error.
    const runs = await db().select({ message: schema.refreshRuns.message }).from(schema.refreshRuns).where(eq(schema.refreshRuns.playlistId, playlist.id));
    expect(runs.map((r) => r.message).join(" ")).not.toMatch(/socket/);
    return 2;
  }

  it("writes the saved version when nothing changed since", async () => {
    const v = await failedWrite();
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual", pushVersion: v });
    expect(out.status).toBe("succeeded");
    const r = await remote(playlist.providerPlaylistId!);
    expect(r.trackIds).toEqual((await versionItems(playlist.id, v)).map((i) => i.track.id));
  });

  it("doesn't write an older version over edits saved since", async () => {
    const v = await failedWrite();
    const now = await reload(playlist.id);
    const edited = (await versionItems(playlist.id, v)).slice(1);
    const saved = await as(account.jar, () => updatePlaylistAction({ idempotencyKey: key(), id: playlist.id, expectedVersion: now.currentVersion, name: now.name, description: now.description, targetDurationMs: now.targetDurationMs, items: edited, reason: "edited" }));
    expect(saved.ok, saved.ok ? "" : saved.error).toBe(true);
    const spy = vi.spyOn(DemoLibrary.prototype, "replaceItems");
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual", pushVersion: v });
    expect(out.status).toBe("skipped");
    expect(spy).not.toHaveBeenCalled();
  });

  it("doesn't write over edits made on Spotify since, and the next try refreshes afresh", async () => {
    const v = await failedWrite();
    const r = await remote(playlist.providerPlaylistId!);
    await db().update(schema.demoRemotePlaylists).set({ trackIds: r.trackIds.slice(2), snapshot: r.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r.id));
    const spy = vi.spyOn(DemoLibrary.prototype, "replaceItems");
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual", pushVersion: v });
    expect(out).toMatchObject({ status: "retry", dropPush: true });
    expect(spy).not.toHaveBeenCalled();
    expect((await remote(r.id)).trackIds).toEqual(r.trackIds.slice(2));
  });
});

describe("versions are saved all or nothing", () => {
  it("leaves current_version alone when the version can't be stored", async () => {
    const account = await seedDemoUser();
    const playlist = await exportedPlaylist(account);
    const items = await versionItems(playlist.id, 1);
    // A version 2 row already exists (as if left behind): storing version 2 fails.
    await db().insert(schema.playlistVersions).values({ playlistId: playlist.id, version: 2, items, reason: "edited" });
    await expect(addVersion(db(), playlist, items.slice(1), { reason: "edited", keep: 0 })).rejects.toThrow();
    // Before, current_version had already moved to 2 and pointed at the stray row.
    expect((await reload(playlist.id)).currentVersion).toBe(1);
    // Optimistic locking still holds.
    await expect(addVersion(db(), { ...playlist, currentVersion: 5 }, items, { reason: "edited", keep: 0 })).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("database time limits", () => {
  it("are set on the role the app connects as", async () => {
    const [row] = await db().execute<{ statement_timeout: string; lock_timeout: string; idle: string }>(
      sql`select current_setting('statement_timeout') as statement_timeout, current_setting('lock_timeout') as lock_timeout, current_setting('idle_in_transaction_session_timeout') as idle`,
    );
    expect(row).toEqual({ statement_timeout: "20s", lock_timeout: "10s", idle: "1min" });
  });

  it("turn a query that runs too long into a clear 'busy' answer, recorded for the owner", async () => {
    const res = await run("test.slow", () =>
      db().transaction(async (tx) => {
        await tx.execute(sql`set local statement_timeout = '50ms'`);
        await tx.execute(sql`select pg_sleep(1)`);
      }),
    );
    expect(res).toMatchObject({ ok: false, code: "busy" });
    const [recorded] = await db().select().from(schema.appErrors).where(eq(schema.appErrors.source, "test.slow")).limit(1);
    expect(recorded).toBeTruthy();
  });

  it("recognise a lock wait that ran out", async () => {
    const account = await seedDemoUser();
    const playlist = await exportedPlaylist(account);
    let err: unknown;
    await db().transaction(async (a) => {
      await a.execute(sql`select 1 from playlists where id = ${playlist.id} for update`);
      try {
        await db().transaction(async (b) => {
          await b.execute(sql`set local lock_timeout = '50ms'`);
          await b.execute(sql`select 1 from playlists where id = ${playlist.id} for update`);
        });
      } catch (e) {
        err = e;
      }
    });
    expect(isDbTimeout(err)).toBe(true);
  });
});

describe("a write to Spotify cut off partway", () => {
  let account: DemoAccount;
  let playlist: PlaylistRow;

  beforeEach(async () => {
    await setFlags({ automation: true });
    account = await seedDemoUser();
    playlist = await exportedPlaylist(account, (items) => Array.from({ length: 250 }, (_, i) => items[i % items.length]!));
    await automate(account, playlist);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Spotify takes 100 tracks per request: the first request lands, the next is refused. */
  function cutOffAfter(n: number) {
    return vi.spyOn(DemoLibrary.prototype, "replaceItems").mockImplementationOnce(async (id: string, ids: string[]) => {
      const [r] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.id, id));
      await db().update(schema.demoRemotePlaylists).set({ trackIds: ids.slice(0, n), snapshot: r!.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, id));
      throw new ProviderError("Spotify is limiting requests right now.", "rate_limited", 30);
    });
  }

  async function reasons(): Promise<string[]> {
    const rows = await db().select({ reason: schema.playlistVersions.reason }).from(schema.playlistVersions).where(eq(schema.playlistVersions.playlistId, playlist.id));
    return rows.map((r) => r.reason);
  }

  it("is finished by the resumed refresh, not adopted as edits made elsewhere", async () => {
    cutOffAfter(100);
    const first = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(first).toMatchObject({ status: "retry", pushVersion: 2 });
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual", pushVersion: 2 });
    expect(out.status).toBe("succeeded");
    expect((await remote(playlist.providerPlaylistId!)).trackIds).toEqual((await versionItems(playlist.id, 2)).map((i) => i.track.id));
    expect(await reasons()).not.toContain("external");
    expect((await reload(playlist.id)).pendingPushVersion).toBeNull();
  });

  it("after a Sync, doesn't make the next refresh keep the cut-off list, or the next Sync ask to overwrite", async () => {
    const now = await reload(playlist.id);
    const edited = (await versionItems(playlist.id, 1)).slice(1);
    const saved = await as(account.jar, () => updatePlaylistAction({ idempotencyKey: key(), id: playlist.id, expectedVersion: now.currentVersion, name: now.name, description: now.description, targetDurationMs: now.targetDurationMs, items: edited, reason: "edited" }));
    expect(saved.ok, saved.ok ? "" : saved.error).toBe(true);
    cutOffAfter(200);
    const sync = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    expect(sync).toMatchObject({ ok: false, code: "provider_rate_limited" });

    // Sync again: no "changed outside AFTERIMAGE" for our own half-finished write.
    const again = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    expect(again.ok, again.ok ? "" : again.error).toBe(true);
    expect((await remote(playlist.providerPlaylistId!)).trackIds).toEqual(edited.map((i) => i.track.id));
  });

  it("left by a Sync is finished by the next refresh, which keeps every track", async () => {
    cutOffAfter(200);
    const sync = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    expect(sync.ok).toBe(false);
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(out.status).toBe("succeeded");
    expect(await reasons()).not.toContain("external");
    const latest = await reload(playlist.id);
    expect((await versionItems(playlist.id, latest.currentVersion)).length).toBe((await versionItems(playlist.id, 1)).length);
  });

  it("treats tracks deleted at the end on Spotify as an edit, even with a write still marked unfinished", async () => {
    // Our whole write landed but its confirmation was lost, so the marker stayed; then the person
    // deleted the last three tracks on Spotify. That is the start of our version, but not a
    // cut-off write (Spotify takes whole requests of 100), so it is theirs.
    const spy = vi.spyOn(DemoLibrary.prototype, "updateDetails").mockRejectedValueOnce(new ProviderError("Spotify is limiting requests right now.", "rate_limited", 30));
    await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    spy.mockRestore();
    expect((await reload(playlist.id)).pendingPushVersion).not.toBeNull();
    const r = await remote(playlist.providerPlaylistId!);
    expect(r.trackIds).toHaveLength(250);
    await db().update(schema.demoRemotePlaylists).set({ trackIds: r.trackIds.slice(0, 247), snapshot: r.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r.id));
    const res = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    expect(res).toMatchObject({ ok: false, code: "conflict" });
  });

  it("still treats real edits on Spotify as edits", async () => {
    cutOffAfter(200);
    await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    const r = await remote(playlist.providerPlaylistId!);
    const v1 = await versionItems(playlist.id, 1);
    // The person then adds a track of their own, out of order: no longer the start of our version.
    await db().update(schema.demoRemotePlaylists).set({ trackIds: [v1[3]!.track.id, ...r.trackIds], snapshot: r.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r.id));
    const res = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked" }));
    expect(res).toMatchObject({ ok: false, code: "conflict" });
  });
});

describe("applying a proposal that started from the copy edited on Spotify", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the applied changes at the next refresh, instead of taking those edits for new ones", async () => {
    await setFlags({ automation: true });
    const account = await seedDemoUser();
    const playlist = await exportedPlaylist(account);
    await automate(account, playlist);
    // The person removes two tracks on Spotify, then asks for an optimised order in AFTERIMAGE.
    const r = await remote(playlist.providerPlaylistId!);
    await db().update(schema.demoRemotePlaylists).set({ trackIds: r.trackIds.slice(2), snapshot: r.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r.id));
    const proposal = await as(account.jar, () => proposeChangeAction({ id: playlist.id, mode: "preserve" }));
    if (!proposal.ok) throw new Error(proposal.error);
    expect(proposal.data.externalChange).toBe(true);
    const applied = await as(account.jar, () =>
      applyProposalAction({ idempotencyKey: key(), id: playlist.id, baseVersion: proposal.data.baseVersion, mode: "preserve", items: proposal.data.items, target: "this", remoteSnapshotId: proposal.data.remoteSnapshotId, baseSnapshotId: proposal.data.baseSnapshotId }),
    );
    expect(applied.ok, applied.ok ? "" : applied.error).toBe(true);
    // Before, the next refresh saw the old snapshot, adopted Spotify's order over the applied one,
    // and saved it as "edits made outside AFTERIMAGE".
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(out.status).toBe("succeeded");
    const rows = await db().select({ reason: schema.playlistVersions.reason }).from(schema.playlistVersions).where(eq(schema.playlistVersions.playlistId, playlist.id));
    expect(rows.map((x) => x.reason)).not.toContain("external");
  });
});

describe("follow-ups from review", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("doesn't store an old Spotify snapshot when a Sync overwrote Spotify between proposing and applying", async () => {
    await setFlags({ automation: true });
    const account = await seedDemoUser();
    const playlist = await exportedPlaylist(account);
    await automate(account, playlist);
    const r = await remote(playlist.providerPlaylistId!);
    await db().update(schema.demoRemotePlaylists).set({ trackIds: r.trackIds.slice(2), snapshot: r.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r.id));
    const proposal = await as(account.jar, () => proposeChangeAction({ id: playlist.id, mode: "preserve" }));
    if (!proposal.ok) throw new Error(proposal.error);
    // Sync with overwrite: Spotify now holds AFTERIMAGE's version under a newer snapshot.
    const synced = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: key(), id: playlist.id, target: "linked", overwrite: true }));
    expect(synced.ok, synced.ok ? "" : synced.error).toBe(true);
    const applied = await as(account.jar, () =>
      applyProposalAction({ idempotencyKey: key(), id: playlist.id, baseVersion: proposal.data.baseVersion, mode: "preserve", items: proposal.data.items, target: "this", remoteSnapshotId: proposal.data.remoteSnapshotId, baseSnapshotId: proposal.data.baseSnapshotId }),
    );
    expect(applied.ok, applied.ok ? "" : applied.error).toBe(true);
    // The snapshot the Sync stored stays, so the next refresh sees no outside edit.
    expect((await reload(playlist.id)).providerSnapshotId).toBe(String((await remote(r.id)).snapshot));
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    expect(out.status).toBe("succeeded");
    const rows = await db().select({ reason: schema.playlistVersions.reason }).from(schema.playlistVersions).where(eq(schema.playlistVersions.playlistId, playlist.id));
    expect(rows.map((x) => x.reason)).not.toContain("external");
  });

  it("puts a refresh back without counting it when a Sync holds the playlist", async () => {
    await setFlags({ automation: true });
    const account = await seedDemoUser();
    const playlist = await exportedPlaylist(account);
    await automate(account, playlist);
    const held = await acquireWriteLease(playlist.id, "sync");
    const { id } = await enqueue("refresh", { playlistId: playlist.id, userId: account.user.id, trigger: "schedule" }, { runAt: new Date(Date.now() - 1000) });
    await processJobs(5000, "w-defer", { onlyJobId: id });
    const [job] = await db().select().from(schema.jobs).where(eq(schema.jobs.id, id));
    expect(job).toMatchObject({ status: "queued", attempts: 0 });
    expect(job!.runAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    const [a] = await db().select().from(schema.automations).where(eq(schema.automations.playlistId, playlist.id));
    expect(a!.consecutiveFailures).toBe(0);
    if (held.ok) await releaseWriteLease(playlist.id, held.lease.holder);
  });

  it("turns automation off when the Spotify playlist was deleted before a saved refresh could be written", async () => {
    await setFlags({ automation: true });
    const account = await seedDemoUser();
    const playlist = await exportedPlaylist(account);
    await automate(account, playlist);
    const spy = vi.spyOn(DemoLibrary.prototype, "replaceItems").mockRejectedValueOnce(new Error("socket hang up"));
    const first = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual" });
    spy.mockRestore();
    expect(first).toMatchObject({ pushVersion: 2 });
    await db().delete(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.id, playlist.providerPlaylistId!));
    const out = await runRefresh({ playlistId: playlist.id, userId: account.user.id, trigger: "manual", pushVersion: 2 });
    expect(out.status).toBe("failed");
    const [a] = await db().select().from(schema.automations).where(eq(schema.automations.playlistId, playlist.id));
    expect(a!.enabled).toBe(false);
  });
});
