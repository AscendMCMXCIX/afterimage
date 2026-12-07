"use server";

import "server-only";
import { z } from "zod";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { automationSchema, uuid } from "@/lib/validation";
import { nextRun } from "@/lib/schedule";
import { db, lockFor, schema } from "../db";
import { requireUser } from "../auth/guards";
import { enforceRateLimit, LIMITS } from "../rate-limit";
import { allowanceFor, LimitError } from "../allowances";
import { managedLimitProblem, scheduleProblem, withinManagedLimit } from "../automation-policy";
import { getOwnedPlaylist } from "../playlists";
import { enqueueManualRefresh, processJobs } from "../jobs/tick";
import { run, type ActionResult } from "./result";

async function member() {
  const user = await requireUser();
  await enforceRateLimit(LIMITS.mutate, user.id);
  return user;
}

/** Turns automation on or updates its schedule. Requires the playlist to be linked to the music service. */
export async function saveAutomationAction(input: unknown): Promise<ActionResult<{ nextRunAt: string | null }>> {
  return run("action.automation.save", async () => {
    const user = await member();
    const data = z.object({ playlistId: uuid, settings: automationSchema }).parse(input);
    const playlist = await getOwnedPlaylist(user.id, data.playlistId);
    if (!playlist.providerPlaylistId) throw new LimitError("Save this playlist to Spotify first: automated refreshes update the playlist there.");
    const allowance = await allowanceFor(user);
    const s = data.settings;
    if (s.enabled) {
      const problem = scheduleProblem(s, allowance);
      if (problem) throw new LimitError(problem);
    }
    const next = s.enabled ? nextRun(s, new Date()) : null;
    const values = { playlistId: playlist.id, userId: user.id, enabled: s.enabled, paused: false, frequency: s.frequency, daysOfWeek: s.daysOfWeek, timeOfDay: s.timeOfDay, timezone: s.timezone, rotationPercent: s.rotationPercent, onExternalChange: s.onExternalChange, nextRunAt: next, updatedAt: new Date() };
    // The count and the write under one per-user lock, so concurrent saves can't exceed the limit.
    await db().transaction(async (tx) => {
      await lockFor(tx, `automations:${user.id}`);
      if (s.enabled && !(await withinManagedLimit(user.id, playlist.id, allowance, tx))) {
        throw new LimitError(managedLimitProblem(allowance));
      }
      await tx
        .insert(schema.automations)
        .values(values)
        .onConflictDoUpdate({
          target: schema.automations.playlistId,
          set: {
          ...values,
          consecutiveFailures: 0,
          // Turning it on (or back on after a pause) moves it to the front for the limit; editing a running one doesn't.
          enabledAt: sql`case when ${schema.automations.enabled} and not ${schema.automations.paused} then ${schema.automations.enabledAt} else now() end`,
        },
      });
    });
    await db().update(schema.users).set({ timezone: s.timezone }).where(eq(schema.users.id, user.id));
    revalidatePath(`/playlists/${playlist.id}`);
    return { nextRunAt: next?.toISOString() ?? null };
  });
}

export async function setAutomationPausedAction(input: unknown): Promise<ActionResult<null>> {
  return run("action.automation.pause", async () => {
    const user = await member();
    const data = z.object({ playlistId: uuid, paused: z.boolean() }).parse(input);
    const playlist = await getOwnedPlaylist(user.id, data.playlistId);
    const [a] = await db().select().from(schema.automations).where(eq(schema.automations.playlistId, playlist.id)).limit(1);
    if (!a) throw new LimitError("This playlist isn't automated yet.");
    const next = data.paused ? a.nextRunAt : nextRun({ frequency: a.frequency, daysOfWeek: a.daysOfWeek, timeOfDay: a.timeOfDay, timezone: a.timezone }, new Date());
    const allowance = data.paused ? null : await allowanceFor(user);
    await db().transaction(async (tx) => {
      if (allowance && a.enabled) {
        // Resuming must fit the current limits, as turning it on would, under the same per-user lock.
        const problem = scheduleProblem(a, allowance);
        if (problem) throw new LimitError(`${problem} Change the schedule to resume.`);
        await lockFor(tx, `automations:${user.id}`);
        if (!(await withinManagedLimit(user.id, playlist.id, allowance, tx))) {
          throw new LimitError(managedLimitProblem(allowance));
        }
      }
      await tx.update(schema.automations).set({ paused: data.paused, nextRunAt: next, consecutiveFailures: 0, lastStatus: data.paused ? "Paused" : a.lastStatus, updatedAt: new Date(), ...(data.paused || !a.paused ? {} : { enabledAt: new Date() }) }).where(eq(schema.automations.id, a.id));
    });
    revalidatePath(`/playlists/${playlist.id}`);
    return null;
  });
}

/** Refresh now: queues a manual refresh and starts working on it straight away (bounded). */
export async function refreshNowAction(input: unknown): Promise<ActionResult<{ queued: boolean }>> {
  return run("action.automation.now", async () => {
    const user = await member();
    const { playlistId } = z.object({ playlistId: uuid }).parse(input);
    const playlist = await getOwnedPlaylist(user.id, playlistId);
    if (!playlist.providerPlaylistId) throw new LimitError("Save this playlist to Spotify first: refreshes update the playlist there.");
    const allowance = await allowanceFor(user);
    if (allowance.limits.automationFrequency === "none" && !allowance.unlimited) throw new LimitError("Refreshes are turned off on this server right now.");
    // Each refresh costs music-service calls: a per-user cap on top of the one-per-minute collapse.
    await enforceRateLimit(LIMITS.refreshNow, user.id);
    const job = await enqueueManualRefresh(playlist.id, user.id);
    // Work on this job right away so the user sees the result (other users' jobs wait for the
    // scheduler); if it's busy or retrying, the scheduler finishes it.
    await processJobs(25_000, undefined, { onlyJobId: job.id });
    revalidatePath(`/playlists/${playlist.id}`);
    return { queued: job.created };
  });
}

/** Marks one playlist's refresh runs as seen (its history was opened); other playlists' stay unseen. */
export async function markRunsSeenAction(input: unknown): Promise<ActionResult<null>> {
  return run("action.runs.seen", async () => {
    const user = await requireUser();
    const { playlistId } = z.object({ playlistId: uuid }).parse(input);
    await db()
      .update(schema.refreshRuns)
      .set({ seenAt: new Date() })
      .where(and(eq(schema.refreshRuns.userId, user.id), eq(schema.refreshRuns.playlistId, playlistId), isNull(schema.refreshRuns.seenAt), ne(schema.refreshRuns.status, "running")));
    return null;
  });
}
