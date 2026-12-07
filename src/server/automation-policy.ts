import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "./db";
import type { Allowance } from "./allowances";

/*
  What the usage limits allow an automation to do (docs/LIMITS.md). One rule set, applied when an
  automation is turned on or edited, when it is resumed, and again before every scheduled run, so a
  limit the owner lowers later is honoured too.
*/

export interface ScheduleShape {
  frequency: "daily" | "weekly";
  daysOfWeek: number[];
}

/** The schedule itself: frequency and number of days. Returns the reason it doesn't fit, or null. */
export function scheduleProblem(s: ScheduleShape, allowance: Allowance): string | null {
  if (allowance.unlimited) return null;
  if (allowance.limits.automationFrequency === "none") return allowance.audience === "guest" ? "Sign in to refresh playlists automatically." : "Automatic refreshes are turned off on this server right now.";
  if (allowance.limits.automationFrequency === "daily") return null;
  if (s.frequency === "daily" || s.daysOfWeek.length > 1) return "Automatic refreshes are limited to one day a week on this server right now.";
  return null;
}

/**
 * Whether this playlist is within the number of automated playlists allowed. The user's active
 * automations count from the most recently turned on or resumed, so when the limit drops, the
 * ones the person chose last keep running and the rest pause with the reason on their next run.
 * A playlist that isn't active yet would come on top of the active ones, so it needs a free place.
 */
export async function withinManagedLimit(userId: string, playlistId: string, allowance: Allowance, tx: Tx = db()): Promise<boolean> {
  if (allowance.unlimited) return true;
  const rows = await tx
    .select({ playlistId: schema.automations.playlistId })
    .from(schema.automations)
    .where(and(eq(schema.automations.userId, userId), eq(schema.automations.enabled, true), eq(schema.automations.paused, false)))
    .orderBy(desc(schema.automations.enabledAt), asc(schema.automations.id));
  const position = rows.findIndex((r) => r.playlistId === playlistId);
  const active = position === -1 ? rows.length : position; // not yet active: it needs a free place
  return active < allowance.limits.managedPlaylists;
}

export function managedLimitProblem(allowance: Allowance): string {
  return `You can automate up to ${allowance.limits.managedPlaylists} playlists at once. Turn one off to automate this one.`;
}
