import "server-only";
import { and, count, eq, gte } from "drizzle-orm";
import { db, lockFor, schema, type Tx } from "./db";
import { mergeLimits, type Audience, type UsageLimits } from "@/lib/limits";
import type { SessionUser } from "./auth/session";

/*
  Allowances: whether an action fits the usage limits (docs/LIMITS.md). There are no paid tiers:
  - guests (not signed in) have the guest limits; every signed-in member has the member limits;
  - the owner, as administrator, is not limited.
  - Usage is counted from usage_events over a rolling 24 hours. A limited action reserves its use
    first (withAllowance): the count and the insert run in one transaction under a per-subject lock,
    so parallel requests can't overspend, and the use is given back if the action fails.
*/

export interface Allowance {
  audience: Audience;
  limits: UsageLimits;
  unlimited: boolean;
}

export class LimitError extends Error {
  /**
   * `allowance`: the account's own allowance ran out (today's uses, or saved playlists), not
   * something about this request, so every other request of the kind is refused the same way
   * until it frees up. The Import page's queue stops sending the rest when it sees one.
   */
  constructor(
    message?: string,
    readonly allowance = false,
  ) {
    super(message);
  }
}

/** The longest playlist the owner may make: the top of the range the owner can set for members. */
export const OWNER_MAX_DURATION_MINUTES = 600;

/** The saved-playlist limit, in one wording wherever it is checked. */
export function savedPlaylistLimitError(max: number): LimitError {
  return new LimitError(`You can keep up to ${max} playlists. Delete one to save another.`, true);
}

export async function usageLimits(): Promise<Record<Audience, UsageLimits>> {
  const rows = await db().select().from(schema.appSettings).where(eq(schema.appSettings.key, "usage_limits")).limit(1);
  return mergeLimits((rows[0]?.value as Parameters<typeof mergeLimits>[0]) ?? null);
}

export async function allowanceFor(user: SessionUser | null): Promise<Allowance> {
  const limits = await usageLimits();
  if (!user) return { audience: "guest", limits: limits.guest, unlimited: false };
  if (user.role !== "owner") return { audience: "member", limits: limits.member, unlimited: false };
  // The owner is not limited: counts are skipped (unlimited), every version is kept (0 keeps all)
  // and playlists can be as long as the server allows, whatever the member limits say.
  return { audience: "member", limits: { ...limits.member, automationFrequency: "daily", versionsKept: 0, maxDurationMinutes: OWNER_MAX_DURATION_MINUTES }, unlimited: true };
}

type UsageKind = (typeof schema.usageEvents.$inferInsert)["kind"];

export async function usageInLastDay(subject: { userId?: string; guestKey?: string }, kind: UsageKind, tx: Tx = db()): Promise<number> {
  const since = new Date(Date.now() - 86_400_000);
  const who = subject.userId ? eq(schema.usageEvents.userId, subject.userId) : eq(schema.usageEvents.guestKey, subject.guestKey ?? "none");
  const [row] = await tx.select({ n: count() }).from(schema.usageEvents).where(and(who, eq(schema.usageEvents.kind, kind), gte(schema.usageEvents.createdAt, since)));
  return Number(row?.n ?? 0);
}

const DAILY: Record<UsageKind, keyof UsageLimits | null> = { generate: "generationsPerDay", replace: "replacementsPerDay", import: "importsPerDay", refresh: null, export: null };

function limitMessage(allowance: Allowance, kind: UsageKind, max: number): LimitError {
  const what = kind === "generate" ? "playlist generations" : kind === "replace" ? "replacements" : "imports";
  if (allowance.audience === "guest") return new LimitError(`You've used today's ${max} guest ${what}. Sign in to keep going and save your playlists.`, true);
  return new LimitError(`You've used today's ${max} ${what}. The allowance resets over the next 24 hours.`, true);
}

function usageRow(subject: { userId?: string; guestKey?: string }, kind: UsageKind) {
  return { userId: subject.userId ?? null, guestKey: subject.userId ? null : (subject.guestKey ?? null), kind };
}

/**
 * Reserves one use of a daily allowance, or throws LimitError when it is used up. The count and
 * the insert happen under a lock per subject and kind, so a burst of parallel requests gets exactly
 * the allowance. Returns the reservation's id (give it back with releaseAllowance if the work fails).
 */
export async function reserveAllowance(allowance: Allowance, subject: { userId?: string; guestKey?: string }, kind: UsageKind): Promise<string> {
  const key = DAILY[kind];
  if (allowance.unlimited || !key) {
    const [row] = await db().insert(schema.usageEvents).values(usageRow(subject, kind)).returning({ id: schema.usageEvents.id });
    return row!.id;
  }
  const max = allowance.limits[key] as number;
  return db().transaction(async (tx) => {
    await lockFor(tx, `allowance:${subject.userId ? `u:${subject.userId}` : `g:${subject.guestKey ?? "none"}`}:${kind}`);
    if ((await usageInLastDay(subject, kind, tx)) >= max) throw limitMessage(allowance, kind, max);
    const [row] = await tx.insert(schema.usageEvents).values(usageRow(subject, kind)).returning({ id: schema.usageEvents.id });
    return row!.id;
  });
}

/** Gives back a reservation whose action did not happen. */
export async function releaseAllowance(id: string): Promise<void> {
  await db().delete(schema.usageEvents).where(eq(schema.usageEvents.id, id));
}

/** Runs `work` with one use of the allowance reserved; the use is given back if `work` throws. */
export async function withAllowance<T>(allowance: Allowance, subject: { userId?: string; guestKey?: string }, kind: UsageKind, work: () => Promise<T>): Promise<T> {
  const id = await reserveAllowance(allowance, subject, kind);
  try {
    return await work();
  } catch (e) {
    await releaseAllowance(id).catch(() => undefined);
    throw e;
  }
}

/** Records a use that has no allowance to check (exports, refreshes). */
export async function recordUsage(subject: { userId?: string; guestKey?: string }, kind: UsageKind): Promise<void> {
  await db().insert(schema.usageEvents).values(usageRow(subject, kind));
}

export async function savedPlaylistCount(userId: string): Promise<number> {
  const [row] = await db().select({ n: count() }).from(schema.playlists).where(eq(schema.playlists.userId, userId));
  return Number(row?.n ?? 0);
}

export async function managedPlaylistCount(userId: string): Promise<number> {
  const [row] = await db().select({ n: count() }).from(schema.automations).where(and(eq(schema.automations.userId, userId), eq(schema.automations.enabled, true)));
  return Number(row?.n ?? 0);
}
