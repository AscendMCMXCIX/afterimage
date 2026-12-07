import "server-only";
import { and, count, eq, gt, gte, isNull, or } from "drizzle-orm";
import { db, lockFor, schema, type Tx } from "./db";
import { mergeLimits, type PlanId, type PlanLimits } from "@/lib/plans";
import type { SessionUser } from "./auth/session";

/*
  Entitlements: which plan a user is on and whether an action fits its allowance.
  - The owner always has unrestricted access, independent of any subscription.
  - Pro comes from an active grant: complimentary (owner-issued, permanent or time-limited) or,
    later, billing. Revoked or expired grants don't count.
  - Usage is counted from usage_events over a rolling 24 hours. A limited action reserves its use
    first (withAllowance): the count and the insert run in one transaction under a per-subject lock,
    so parallel requests can't overspend, and the use is given back if the action fails.
*/

export interface Entitlement {
  plan: PlanId;
  limits: PlanLimits;
  unlimited: boolean;
  grant: { source: "complimentary" | "billing"; endsAt: Date | null } | null;
}

export class LimitError extends Error {
  constructor(message: string, public readonly upgradable: boolean) {
    super(message);
  }
}

export async function planLimits(): Promise<Record<PlanId, PlanLimits>> {
  const rows = await db().select().from(schema.appSettings).where(eq(schema.appSettings.key, "plan_limits")).limit(1);
  return mergeLimits((rows[0]?.value as Parameters<typeof mergeLimits>[0]) ?? null);
}

export async function activeGrant(userId: string, now = new Date()) {
  const rows = await db()
    .select()
    .from(schema.entitlementGrants)
    .where(and(eq(schema.entitlementGrants.userId, userId), isNull(schema.entitlementGrants.revokedAt), or(isNull(schema.entitlementGrants.endsAt), gt(schema.entitlementGrants.endsAt, now))))
    .limit(5);
  const started = rows.filter((g) => g.startsAt <= now);
  // A permanent grant wins over a time-limited one; otherwise the latest end.
  started.sort((a, b) => (a.endsAt ? a.endsAt.getTime() : Infinity) - (b.endsAt ? b.endsAt.getTime() : Infinity)).reverse();
  return started[0] ?? null;
}

export async function entitlementFor(user: SessionUser | null): Promise<Entitlement> {
  const limits = await planLimits();
  if (!user) return { plan: "guest", limits: limits.guest, unlimited: false, grant: null };
  if (user.role === "owner") return { plan: "pro", limits: limits.pro, unlimited: true, grant: null };
  const grant = await activeGrant(user.id);
  if (grant) return { plan: "pro", limits: limits.pro, unlimited: false, grant: { source: grant.source, endsAt: grant.endsAt } };
  return { plan: "free", limits: limits.free, unlimited: false, grant: null };
}

type UsageKind = (typeof schema.usageEvents.$inferInsert)["kind"];

export async function usageInLastDay(subject: { userId?: string; guestKey?: string }, kind: UsageKind, tx: Tx = db()): Promise<number> {
  const since = new Date(Date.now() - 86_400_000);
  const who = subject.userId ? eq(schema.usageEvents.userId, subject.userId) : eq(schema.usageEvents.guestKey, subject.guestKey ?? "none");
  const [row] = await tx.select({ n: count() }).from(schema.usageEvents).where(and(who, eq(schema.usageEvents.kind, kind), gte(schema.usageEvents.createdAt, since)));
  return Number(row?.n ?? 0);
}

const DAILY: Record<UsageKind, keyof PlanLimits | null> = { generate: "generationsPerDay", replace: "replacementsPerDay", import: "importsPerDay", refresh: null, export: null };

function limitMessage(ent: Entitlement, kind: UsageKind, max: number): LimitError {
  const what = kind === "generate" ? "playlist generations" : kind === "replace" ? "replacements" : "imports";
  if (ent.plan === "guest") return new LimitError(`You've used today's ${max} guest ${what}. Sign in for a larger allowance.`, false);
  return new LimitError(`You've used today's ${max} ${what}. ${ent.plan === "free" ? "Afterimage Pro raises this limit." : "Please try again tomorrow."}`, ent.plan === "free");
}

function usageRow(subject: { userId?: string; guestKey?: string }, kind: UsageKind) {
  return { userId: subject.userId ?? null, guestKey: subject.userId ? null : (subject.guestKey ?? null), kind };
}

/**
 * Reserves one use of a daily allowance, or throws LimitError when it is used up. The count and
 * the insert happen under a lock per subject and kind, so a burst of parallel requests gets exactly
 * the allowance. Returns the reservation's id (give it back with releaseAllowance if the work fails).
 */
export async function reserveAllowance(ent: Entitlement, subject: { userId?: string; guestKey?: string }, kind: UsageKind): Promise<string> {
  const key = DAILY[kind];
  if (ent.unlimited || !key) {
    const [row] = await db().insert(schema.usageEvents).values(usageRow(subject, kind)).returning({ id: schema.usageEvents.id });
    return row!.id;
  }
  const max = ent.limits[key] as number;
  return db().transaction(async (tx) => {
    await lockFor(tx, `allowance:${subject.userId ? `u:${subject.userId}` : `g:${subject.guestKey ?? "none"}`}:${kind}`);
    if ((await usageInLastDay(subject, kind, tx)) >= max) throw limitMessage(ent, kind, max);
    const [row] = await tx.insert(schema.usageEvents).values(usageRow(subject, kind)).returning({ id: schema.usageEvents.id });
    return row!.id;
  });
}

/** Gives back a reservation whose action did not happen. */
export async function releaseAllowance(id: string): Promise<void> {
  await db().delete(schema.usageEvents).where(eq(schema.usageEvents.id, id));
}

/** Runs `work` with one use of the allowance reserved; the use is given back if `work` throws. */
export async function withAllowance<T>(ent: Entitlement, subject: { userId?: string; guestKey?: string }, kind: UsageKind, work: () => Promise<T>): Promise<T> {
  const id = await reserveAllowance(ent, subject, kind);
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
