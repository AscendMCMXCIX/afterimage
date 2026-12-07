import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "./db";
import type { Entitlement } from "./entitlements";

/*
  What a plan allows an automation to do (docs/ENTITLEMENTS.md). One rule set, applied when an
  automation is turned on or edited, when it is resumed, and again before every scheduled run, so a
  plan that changes later (a Pro grant ends, the owner lowers a limit) is honoured too.
*/

export interface ScheduleShape {
  frequency: "daily" | "weekly";
  daysOfWeek: number[];
}

export interface PolicyProblem {
  message: string;
  upgradable: boolean;
}

/** The schedule itself: frequency and number of days. */
export function scheduleProblem(s: ScheduleShape, ent: Entitlement): PolicyProblem | null {
  if (ent.unlimited) return null;
  if (ent.limits.automationFrequency === "none") return { message: "Automated refreshes aren't included in your plan.", upgradable: false };
  if (ent.limits.automationFrequency === "daily") return null;
  if (s.frequency === "daily") return { message: "Daily refreshes are part of Afterimage Pro. Weekly refreshes are included in your plan.", upgradable: true };
  if (s.daysOfWeek.length > 1) return { message: "Your plan includes one refresh a week. Afterimage Pro allows more.", upgradable: true };
  return null;
}

/**
 * Whether this playlist is within the plan's number of automated playlists. The user's active
 * automations count from the most recently turned on or resumed, so when a plan's limit drops, the
 * ones the person chose last keep running and the rest pause with the reason on their next run.
 * A playlist that isn't active yet would come on top of the active ones, so it needs a free place.
 */
export async function withinManagedLimit(userId: string, playlistId: string, ent: Entitlement, tx: Tx = db()): Promise<boolean> {
  if (ent.unlimited) return true;
  const rows = await tx
    .select({ playlistId: schema.automations.playlistId })
    .from(schema.automations)
    .where(and(eq(schema.automations.userId, userId), eq(schema.automations.enabled, true), eq(schema.automations.paused, false)))
    .orderBy(desc(schema.automations.enabledAt), asc(schema.automations.id));
  const position = rows.findIndex((r) => r.playlistId === playlistId);
  const active = position === -1 ? rows.length : position; // not yet active: it needs a free place
  return active < ent.limits.managedPlaylists;
}

export function managedLimitProblem(ent: Entitlement): PolicyProblem {
  return { message: `Your plan automates up to ${ent.limits.managedPlaylists} playlists.`, upgradable: ent.plan === "free" };
}
