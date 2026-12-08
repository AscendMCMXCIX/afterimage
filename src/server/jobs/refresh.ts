import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { ProviderError } from "@/providers/types";
import { refreshPlaylist } from "@/engine/pipeline";
import { buildIdentity, diffPlaylists } from "@/engine/operations";
import { hashString } from "@/engine/random";
import { nextRun } from "@/lib/schedule";
import { db, schema } from "../db";
import { catalogFor, libraryFor } from "../providers";
import { NotFoundError, addVersion, adoptRemote, currentItems, getOwnedPlaylist, getVersionItems, markPushing, markSynced, readRemote, rotationMemory, userFeedback } from "../playlists";
import { allowanceFor, LimitError, recordUsage } from "../allowances";
import { pgErrorCode } from "../db/errors";
import { notifyAutomationPaused } from "../notifications";
import { managedLimitProblem, scheduleProblem, withinManagedLimit } from "../automation-policy";
import { errorMessage, log } from "../log";
import { getFeatureFlags } from "../settings";
import { settleOwnerRole } from "../auth/session";
import { refreshV2 } from "../curation/engine";
import { acquireWriteLease, releaseWriteLease, type WriteLease } from "../write-lease";

/*
  One playlist refresh (scheduled or "refresh now"). The steps follow docs/AUTOMATION.md:
   1. Take the per-playlist run slot (a partial unique index: one running refresh per playlist).
   2. Read the provider's current state; detect edits made outside AFTERIMAGE.
   3. Adopt external edits as the new baseline (or skip the run, per the playlist's setting).
   4. Rotate ~N% of unlocked, unpinned tracks against the stored identity (no drift), avoiding
      recently rotated-out tracks, keeping duration, artist diversity and order.
   5. Save the new version first, then write it to the provider as a full replacement — idempotent,
      so a retry after a partial failure simply writes the same version again.
   6. Record the run, the counts and the next schedule; surface the result in the app.
*/

export interface RefreshPayload {
  playlistId: string;
  userId: string;
  trigger: "schedule" | "manual";
  scheduledFor?: string;
  /** Set on retry after the version was saved but the provider write failed. */
  pushVersion?: number;
}

export type RefreshOutcome = { status: "succeeded" | "skipped"; message: string } | { status: "retry"; message: string; retryAfterSeconds?: number; pushVersion?: number; dropPush?: boolean } | { status: "defer"; message: string; retryAfterSeconds: number } | { status: "failed"; message: string };

export async function runRefresh(payload: RefreshPayload): Promise<RefreshOutcome> {
  // 1. Run slot.
  let runId: string;
  try {
    const [run] = await db()
      .insert(schema.refreshRuns)
      .values({ playlistId: payload.playlistId, userId: payload.userId, trigger: payload.trigger, scheduledFor: payload.scheduledFor ? new Date(payload.scheduledFor) : null })
      .returning({ id: schema.refreshRuns.id });
    runId = run!.id;
  } catch (err) {
    // Drizzle wraps the driver's error ("Failed query: …"); the Postgres error code is on its cause.
    const code = pgErrorCode(err);
    if (code === "23505") return { status: "retry", message: "Another refresh of this playlist is in progress.", retryAfterSeconds: 120 };
    if (code === "23503") return { status: "failed", message: "The playlist no longer exists." };
    throw err;
  }

  const finish = async (status: "succeeded" | "failed" | "skipped", message: string, extra: Partial<typeof schema.refreshRuns.$inferInsert> = {}) => {
    await db().update(schema.refreshRuns).set({ status, message, finishedAt: new Date(), ...extra }).where(eq(schema.refreshRuns.id, runId));
  };

  // The playlist's write lease (src/server/write-lease.ts), held from reading Spotify to writing it.
  let lease: WriteLease | null = null;
  try {
    const playlist = await getOwnedPlaylist(payload.userId, payload.playlistId);
    const [automation] = await db().select().from(schema.automations).where(eq(schema.automations.playlistId, playlist.id)).limit(1);
    const [row] = await db().select().from(schema.users).where(eq(schema.users.id, payload.userId)).limit(1);
    // A removed owner loses unlimited automation even if they never sign in again.
    const user = row ? await settleOwnerRole(row) : null;
    if (!user) {
      await finish("failed", "The account no longer exists.");
      return { status: "failed", message: "Account missing" };
    }
    if (payload.trigger === "schedule" && !(await getFeatureFlags()).automation) {
      await finish("skipped", "Automatic refreshes are paused for everyone at the moment.");
      return { status: "skipped", message: "Automation switched off globally" };
    }
    if (payload.trigger === "schedule" && (!automation || !automation.enabled || automation.paused)) {
      await finish("skipped", "Automation is off for this playlist.");
      return { status: "skipped", message: "Automation off" };
    }
    const allowance = await allowanceFor(user);
    if (payload.trigger === "schedule" && automation) {
      // The limits may have changed since the schedule was set (the owner lowered them).
      const problem = scheduleProblem(automation, allowance) ?? ((await withinManagedLimit(user.id, playlist.id, allowance)) ? null : managedLimitProblem(allowance));
      if (problem) {
        await db().update(schema.automations).set({ paused: true, lastStatus: `Paused: ${problem}`.slice(0, 200), updatedAt: new Date() }).where(eq(schema.automations.id, automation.id));
        await finish("skipped", `${problem} Automation was paused; change the schedule to resume.`);
        return { status: "skipped", message: "Limit" };
      }
    }

    // One writer per playlist: a Sync running now keeps this refresh waiting for a later try.
    const got = await acquireWriteLease(playlist.id, "refresh");
    if (!got.ok) {
      await finish("skipped", "The playlist was being updated on Spotify by a Sync, so this refresh will try again shortly.");
      return { status: "defer", message: "A Sync was running; trying again shortly", retryAfterSeconds: Math.max(60, got.retryAfterSeconds) };
    }
    lease = got.lease;
    // Read again under the lease: a Sync or a save that finished just before may have changed it.
    const current = await getOwnedPlaylist(payload.userId, payload.playlistId);

    const library = await libraryFor(user.id);
    const rotation = automation?.rotationPercent ?? 15;

    // Resume: push an already-saved version (idempotent full replacement).
    if (payload.pushVersion) {
      // Only while that version is still the current one and nobody changed the Spotify playlist
      // since: otherwise the resume would write an older version over newer changes.
      if (current.currentVersion !== payload.pushVersion) {
        await clearPending(current.id);
        await finish("skipped", "A newer version was saved since this refresh, so it was not written again.");
        await afterSuccess(automation?.id, "Skipped: newer version saved");
        return { status: "skipped", message: "Superseded" };
      }
      const items = await getVersionItems(current.id, payload.pushVersion);
      if (!items || !current.providerPlaylistId) throw new Error("Nothing to resume.");
      const before = await readRemote(library, current);
      if (before.remoteMissing) {
        // As in a normal run: the Spotify playlist was deleted, so automation stops.
        if (automation) await db().update(schema.automations).set({ enabled: false, lastStatus: "Playlist was deleted on the music service", updatedAt: new Date() }).where(eq(schema.automations.id, automation.id));
        await finish("failed", "The playlist no longer exists on the music service, so automation was turned off.");
        return { status: "failed", message: "Remote missing" };
      }
      if (before.externalChange) {
        await clearPending(current.id);
        // Changed on Spotify since: a normal refresh (no pushVersion) applies the playlist's own
        // setting for outside edits (keep them, or skip).
        await finish("failed", "The playlist was edited on Spotify before the saved refresh could be written; it will be refreshed again.", { externalChangeDetected: true });
        return { status: "retry", message: "Edited on Spotify before the saved refresh was written", retryAfterSeconds: 60, dropPush: true };
      }
      await lease.confirm();
      await markPushing(db(), current.id, payload.pushVersion);
      const res = await library.replaceItems(current.providerPlaylistId, items.map((i) => i.track.id));
      await markSynced(db(), current.id, res.snapshotId);
      await finish("succeeded", "The saved refresh was written to your playlist.", { toVersion: payload.pushVersion });
      await afterSuccess(automation?.id);
      return { status: "succeeded", message: "Resumed" };
    }

    // Curation v2 (docs/CURATION_ENGINE.md) runs only for playlists it made, and only while switched on.
    const flags = await getFeatureFlags();
    const v2State = flags.curationV2 ? current.request?.curation : undefined;

    // 2–3. External changes.
    let base = current;
    let items = await currentItems(current);
    const remote = await readRemote(library, current);
    if (remote.remoteMissing) {
      if (automation) await db().update(schema.automations).set({ enabled: false, lastStatus: "Playlist was deleted on the music service", updatedAt: new Date() }).where(eq(schema.automations.id, automation.id));
      await finish("failed", "The playlist no longer exists on the music service, so automation was turned off.");
      return { status: "failed", message: "Remote missing" };
    }
    let externalChangeDetected = false;
    if (remote.externalChange && remote.remoteTracks) {
      externalChangeDetected = true;
      if (automation?.onExternalChange === "skip") {
        await finish("skipped", "The playlist was edited outside AFTERIMAGE, so this refresh was skipped to avoid overwriting your changes.", { externalChangeDetected: true });
        await afterSuccess(automation.id, "Skipped: edited elsewhere");
        return { status: "skipped", message: "External change" };
      }
      const adopted = adoptRemote(items, remote.remoteTracks);
      const catalog = await catalogFor(user.id);
      // v2 never reads Spotify genres: tracks added elsewhere are kept as they are, unjudged.
      const enriched = v2State ? adopted.map((i) => i.track) : await catalog.enrichGenres(adopted.map((i) => i.track));
      items = adopted.map((i, k) => ({ ...i, track: enriched[k] ?? i.track }));
      const v = await addVersion(db(), base, items, { reason: "external", author: "automation", note: "Edits made outside AFTERIMAGE were kept as the new starting point.", keep: allowance.limits.versionsKept, patch: { providerSnapshotId: remote.snapshotId } });
      base = { ...base, currentVersion: v, providerSnapshotId: remote.snapshotId };
    }

    // 4. Rotation.
    // v2 builds no identity from Spotify genres; v1 keeps its own behaviour.
    const identity = base.identity ?? (v2State ? null : buildIdentity(items, null));
    const catalog = await catalogFor(user.id);
    const memory = await rotationMemory(current.id);
    const feedback = await userFeedback(user.id);
    const seed = hashString(`${current.id}:${runId}`);
    let request = base.request;
    const out = v2State && base.request
      ? await refreshV2({ source: catalog, userId: user.id, flags }, { items, state: v2State, targetDurationMs: base.targetDurationMs, rotationPercent: rotation }).then((r) => {
          request = { ...base.request!, curation: r.state };
          return r;
        })
      : await refreshPlaylist({ source: catalog, feedback, maxCalls: 40 }, { items, identity: identity ?? buildIdentity(items, null), targetDurationMs: base.targetDurationMs, rotationPercent: rotation, memory, seed });
    const diff = diffPlaylists(items, out.items);
    if (diff.added.length === 0 && diff.removed.length === 0) {
      await finish("succeeded", out.notes.join(" ") || "No suitable changes were found this time; the playlist was left as it was.", { fromVersion: base.currentVersion, toVersion: base.currentVersion, externalChangeDetected });
      await afterSuccess(automation?.id, "No changes");
      return { status: "succeeded", message: "No changes" };
    }

    // 5. Save, then write.
    const version = await addVersion(db(), base, out.items, { reason: "refreshed", author: "automation", note: out.notes.join(" "), keep: allowance.limits.versionsKept, patch: { ...(identity === base.identity || !identity ? {} : { identity }), ...(request === base.request ? {} : { request }) } });
    await db().update(schema.refreshRuns).set({ fromVersion: base.currentVersion, toVersion: version, added: diff.added.length, removed: diff.removed.length, externalChangeDetected }).where(eq(schema.refreshRuns.id, runId));
    if (base.providerPlaylistId) {
      // Last check right before writing: if the playlist changed again in the meantime, don't overwrite it.
      const latest = await library.getPlaylist(base.providerPlaylistId);
      if (latest && remote.snapshotId && latest.snapshotId !== remote.snapshotId && latest.snapshotId !== base.providerSnapshotId) {
        await finish("failed", "The playlist changed on the music service during the refresh; it will be retried.", { externalChangeDetected: true });
        return { status: "retry", message: "Changed during refresh", retryAfterSeconds: 300 };
      }
      try {
        // Still ours: if the lease ran out and a Sync took the playlist, this write is skipped and retried.
        await lease.confirm();
        await markPushing(db(), current.id, version);
        const res = await library.replaceItems(base.providerPlaylistId, out.items.map((i) => i.track.id));
        await markSynced(db(), current.id, res.snapshotId);
      } catch (err) {
        // Members read this in History: a provider's message is written for people; anything else
        // (a database or network error) could carry technical text, so it gets a plain sentence.
        const why = err instanceof ProviderError ? err.message : "the connection failed.";
        await finish("failed", `Saved in AFTERIMAGE, but writing to the music service failed: ${why} It will be retried.`, { toVersion: version });
        if (err instanceof ProviderError && err.kind === "auth") throw err;
        return { status: "retry", message: "push", retryAfterSeconds: err instanceof ProviderError ? err.retryAfterSeconds : undefined, pushVersion: version };
      }
    }

    // 6. Record.
    const message = `${diff.added.length} added, ${diff.removed.length} removed.${externalChangeDetected ? " Edits made outside AFTERIMAGE were kept." : ""}`;
    await finish("succeeded", message);
    await recordUsage({ userId: user.id }, "refresh");
    await afterSuccess(automation?.id, `Refreshed: ${message}`);
    return { status: "succeeded", message };
  } catch (err) {
    const msg = errorMessage(err);
    if (err instanceof ProviderError) {
      if (err.kind === "auth") {
        await finish("failed", "Spotify access has expired or was revoked. Reconnect Spotify to resume automation.");
        await db().update(schema.automations).set({ paused: true, lastStatus: "Paused: reconnect Spotify", updatedAt: new Date() }).where(eq(schema.automations.playlistId, payload.playlistId));
        return { status: "failed", message: "auth" };
      }
      if (err.kind === "rate_limited" || err.kind === "unavailable" || err.kind === "quota") {
        await finish("failed", `${msg} It will be retried automatically.`);
        return { status: "retry", message: msg, retryAfterSeconds: err.retryAfterSeconds };
      }
    }
    // Something retrying can't fix (the playlist grew past what AFTERIMAGE holds): each retry would
    // re-read every page from Spotify for nothing, so the automation is paused with the reason.
    if (err instanceof LimitError) {
      await finish("failed", `${msg} Automation was paused.`);
      await db().update(schema.automations).set({ paused: true, lastStatus: msg.slice(0, 200), updatedAt: new Date() }).where(eq(schema.automations.playlistId, payload.playlistId));
      return { status: "failed", message: "limit" };
    }
    if (err instanceof NotFoundError) {
      await finish("failed", "The playlist no longer exists.");
      return { status: "failed", message: "Playlist missing" };
    }
    log.error("refresh failed", { playlistId: payload.playlistId, error: msg });
    await finish("failed", "The refresh failed unexpectedly. It will be retried.");
    return { status: "retry", message: msg };
  } finally {
    // A failed release leaves the lease to run out by itself.
    if (lease) await releaseWriteLease(payload.playlistId, lease.holder).catch(() => undefined);
  }
}

/** The version that was being written will not be finished: stop treating the remote's start of it as ours. */
async function clearPending(playlistId: string) {
  await db().update(schema.playlists).set({ pendingPushVersion: null }).where(eq(schema.playlists.id, playlistId));
}

async function afterSuccess(automationId: string | undefined, status = "Refreshed") {
  if (!automationId) return;
  await db()
    .update(schema.automations)
    .set({ lastRunAt: new Date(), lastStatus: status.slice(0, 200), consecutiveFailures: 0, updatedAt: new Date() })
    .where(eq(schema.automations.id, automationId));
}

export async function recordAutomationFailure(playlistId: string, message: string, final: boolean) {
  const rows = await db()
    .update(schema.automations)
    .set({
      consecutiveFailures: sql`${schema.automations.consecutiveFailures} + 1`,
      lastStatus: (final ? `Paused after repeated failures: ${message}` : `Retrying: ${message}`).slice(0, 200),
      ...(final ? { paused: true } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(schema.automations.playlistId, playlistId)))
    .returning({ id: schema.automations.id });
  if (final && rows[0]) await notifyAutomationPaused(rows[0].id);
}

export { nextRun };
