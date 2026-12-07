import "server-only";
import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { COHORTS, emptyCostInputs, type Cohort, type CostInputs, type UsageKind } from "@/lib/costs";

/* Usage over time (API calls and product actions), aggregated in SQL, plus inputs for the cost model. */

export const USAGE_KINDS: UsageKind[] = ["generate", "replace", "refresh", "import", "export"];

/** The last `days` UTC calendar days, oldest first, as "YYYY-MM-DD". */
export function lastDays(days: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) out.push(new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

export interface ApiDay {
  day: string;
  calls: number;
  errors: number;
  rateLimited: number;
}

export async function apiUsageDaily(days = 14): Promise<ApiDay[]> {
  const range = lastDays(days);
  const t = schema.apiUsage;
  const rows = await db()
    .select({
      day: t.day,
      calls: sql<number>`sum(${t.calls})`.mapWith(Number),
      errors: sql<number>`sum(${t.errors})`.mapWith(Number),
      rateLimited: sql<number>`sum(${t.rateLimited})`.mapWith(Number),
    })
    .from(t)
    .where(gte(t.day, range[0]!))
    .groupBy(t.day);
  const by = new Map(rows.map((r) => [r.day, r]));
  return range.map((day) => ({ day, calls: by.get(day)?.calls ?? 0, errors: by.get(day)?.errors ?? 0, rateLimited: by.get(day)?.rateLimited ?? 0 }));
}

export async function apiUsageByOperation(days = 14) {
  const t = schema.apiUsage;
  return db()
    .select({
      provider: t.provider,
      operation: t.operation,
      calls: sql<number>`sum(${t.calls})`.mapWith(Number),
      errors: sql<number>`sum(${t.errors})`.mapWith(Number),
      rateLimited: sql<number>`sum(${t.rateLimited})`.mapWith(Number),
    })
    .from(t)
    .where(gte(t.day, lastDays(days)[0]!))
    .groupBy(t.provider, t.operation)
    .orderBy(desc(sql`sum(${t.calls})`))
    .limit(50);
}

export interface UsageDay {
  day: string;
  counts: Record<UsageKind, number>;
  total: number;
}

export async function usageEventsDaily(days = 14): Promise<UsageDay[]> {
  const range = lastDays(days);
  const e = schema.usageEvents;
  const dayExpr = sql<string>`to_char(${e.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`;
  const rows = await db()
    .select({ day: dayExpr, kind: e.kind, n: count() })
    .from(e)
    .where(gte(e.createdAt, new Date(`${range[0]}T00:00:00.000Z`)))
    .groupBy(dayExpr, e.kind);
  return range.map((day) => {
    const counts = Object.fromEntries(USAGE_KINDS.map((k) => [k, 0])) as Record<UsageKind, number>;
    for (const r of rows) if (r.day === day) counts[r.kind] = Number(r.n);
    return { day, counts, total: USAGE_KINDS.reduce((s, k) => s + counts[k], 0) };
  });
}

const CLASSIFIED = sql`
  with active_grants as (
    select user_id, bool_or(source = 'billing') as billing, bool_or(source = 'complimentary') as comp
    from entitlement_grants
    where revoked_at is null and starts_at <= now() and (ends_at is null or ends_at > now())
    group by user_id
  ), classified as (
    select usr.id, usr.last_active_at,
      case when usr.role = 'owner' then 'owner' when g.billing then 'paying' when g.comp then 'complimentary' else 'free' end as cohort
    from users usr left join active_grants g on g.user_id = usr.id
  )`;

/** Last-30-day activity by cohort and the database size: the cost model's inputs. */
export async function costInputs(): Promise<CostInputs> {
  const [events, people, guests, size] = await Promise.all([
    db().execute<{ cohort: string; kind: string; n: number }>(sql`
      ${CLASSIFIED}
      select c.cohort, e.kind, count(*)::int as n
      from usage_events e join classified c on c.id = e.user_id
      where e.created_at >= now() - interval '30 days'
      group by c.cohort, e.kind
      union all
      select 'guest' as cohort, e.kind, count(*)::int as n
      from usage_events e
      where e.user_id is null and e.created_at >= now() - interval '30 days'
      group by e.kind`),
    db().execute<{ cohort: string; n: number }>(sql`
      ${CLASSIFIED}
      select cohort, count(*)::int as n from classified where last_active_at >= now() - interval '30 days' group by cohort`),
    db()
      .select({ n: sql<number>`count(distinct ${schema.usageEvents.guestKey})`.mapWith(Number) })
      .from(schema.usageEvents)
      .where(and(sql`${schema.usageEvents.userId} is null`, gte(schema.usageEvents.createdAt, new Date(Date.now() - 30 * 86_400_000)))),
    db().execute<{ size: string }>(sql`select pg_database_size(current_database())::text as size`),
  ]);
  const inputs = emptyCostInputs();
  inputs.dbSizeBytes = Number(size[0]?.size ?? 0);
  for (const p of people) if ((COHORTS as string[]).includes(p.cohort)) inputs.cohorts[p.cohort as Cohort].users = Number(p.n);
  inputs.cohorts.guest.users = Number(guests[0]?.n ?? 0);
  for (const ev of events) {
    if (!(COHORTS as string[]).includes(ev.cohort) || !(USAGE_KINDS as string[]).includes(ev.kind)) continue;
    const c = inputs.cohorts[ev.cohort as Cohort];
    c.events[ev.kind as UsageKind] = (c.events[ev.kind as UsageKind] ?? 0) + Number(ev.n);
  }
  // Someone acted in the window even if their last-active stamp is older: count at least one person.
  for (const c of COHORTS) {
    const cohort = inputs.cohorts[c];
    const total = Object.values(cohort.events).reduce((s, n) => s + (n ?? 0), 0);
    if (total > 0 && cohort.users === 0) cohort.users = 1;
  }
  return inputs;
}

export async function spotifyCallsInRange(days = 30): Promise<number> {
  const t = schema.apiUsage;
  const rows = await db()
    .select({ n: sql<number>`coalesce(sum(${t.calls}), 0)`.mapWith(Number) })
    .from(t)
    .where(and(eq(t.provider, "spotify"), gte(t.day, lastDays(days)[0]!)));
  return rows[0]?.n ?? 0;
}
