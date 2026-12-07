"use server";

import "server-only";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { automationSchema, uuid } from "@/lib/validation";
import { nextRun } from "@/lib/schedule";
import { db, schema } from "../db";
import { requireUser } from "../auth/guards";
import { enforceRateLimit, LIMITS } from "../rate-limit";
import { entitlementFor, LimitError, managedPlaylistCount } from "../entitlements";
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
    if (!playlist.providerPlaylistId) throw new LimitError("Save this playlist to Spotify first: automated refreshes update the playlist there.", false);
    const ent = await entitlementFor(user);
    const s = data.settings;
    if (s.enabled) {
      if (ent.limits.automationFrequency === "none") throw new LimitError("Automated refreshes aren't included in your plan.", false);
      if (s.frequency === "daily" && ent.limits.automationFrequency !== "daily" && !ent.unlimited) throw new LimitError("Daily refreshes are part of Afterimage Pro. Weekly refreshes are included in your plan.", true);
      if (s.frequency === "weekly" && s.daysOfWeek.length > 1 && ent.limits.automationFrequency !== "daily" && !ent.unlimited) throw new LimitError("Your plan includes one refresh a week. Afterimage Pro allows more.", true);
      const [existing] = await db().select({ enabled: schema.automations.enabled }).from(schema.automations).where(eq(schema.automations.playlistId, playlist.id)).limit(1);
      if (!existing?.enabled && !ent.unlimited && (await managedPlaylistCount(user.id)) >= ent.limits.managedPlaylists) throw new LimitError(`Your plan automates up to ${ent.limits.managedPlaylists} playlists.`, ent.plan === "free");
    }
    const next = s.enabled ? nextRun(s, new Date()) : null;
    const values = { playlistId: playlist.id, userId: user.id, enabled: s.enabled, paused: false, frequency: s.frequency, daysOfWeek: s.daysOfWeek, timeOfDay: s.timeOfDay, timezone: s.timezone, rotationPercent: s.rotationPercent, onExternalChange: s.onExternalChange, nextRunAt: next, updatedAt: new Date() };
    await db().insert(schema.automations).values(values).onConflictDoUpdate({ target: schema.automations.playlistId, set: { ...values, consecutiveFailures: 0 } });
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
    if (!a) throw new LimitError("This playlist isn't automated yet.", false);
    const next = data.paused ? a.nextRunAt : nextRun({ frequency: a.frequency, daysOfWeek: a.daysOfWeek, timeOfDay: a.timeOfDay, timezone: a.timezone }, new Date());
    await db().update(schema.automations).set({ paused: data.paused, nextRunAt: next, consecutiveFailures: 0, lastStatus: data.paused ? "Paused" : a.lastStatus, updatedAt: new Date() }).where(eq(schema.automations.id, a.id));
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
    if (!playlist.providerPlaylistId) throw new LimitError("Save this playlist to Spotify first: refreshes update the playlist there.", false);
    const ent = await entitlementFor(user);
    if (ent.limits.automationFrequency === "none" && !ent.unlimited) throw new LimitError("Refreshing isn't included in your plan.", false);
    const job = await enqueueManualRefresh(playlist.id, user.id);
    // Process right away so the user sees the result; the scheduler finishes it otherwise.
    await processJobs(25_000);
    revalidatePath(`/playlists/${playlist.id}`);
    return { queued: job.created };
  });
}

export async function markRunsSeenAction(): Promise<ActionResult<null>> {
  return run("action.runs.seen", async () => {
    const user = await requireUser();
    await db().update(schema.refreshRuns).set({ seenAt: new Date() }).where(and(eq(schema.refreshRuns.userId, user.id), isNull(schema.refreshRuns.seenAt)));
    return null;
  });
}
