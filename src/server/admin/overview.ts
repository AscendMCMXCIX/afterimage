import "server-only";
import { and, count, eq, gte, lte, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { isDemoMode, isProductionDeployment, missingProductionSettings, previewIsPrivate, spotifyConfigured } from "../env";
import { getFeatureFlags, type FeatureFlags } from "../settings";

/* The owner dashboard's overview: counts aggregated in SQL, no personal data. */

export interface SystemHealth {
  database: boolean;
  spotifyConfigured: boolean;
  demoMode: boolean;
  privatePreview: boolean;
  production: boolean;
  missingSettings: string[];
  dbSizeBytes: number | null;
}

export interface Overview {
  users: { total: number; active7: number; active30: number; demo: number };
  pro: { complimentary: number; billing: number };
  generations: { today: number; week: number };
  automations: { active: number; paused: number; dueNext24h: number };
  jobs: { queued: number; running: number; failed: number; dead: number };
  errors: { day: number; week: number };
  spotify: { callsToday: number; rateLimitedToday: number; errorsToday: number };
  flags: FeatureFlags | null;
}

export function utcDay(at = new Date()): string {
  return at.toISOString().slice(0, 10);
}

const n = (v: unknown) => Number(v ?? 0);

export async function systemHealth(): Promise<SystemHealth> {
  let database = true;
  let dbSizeBytes: number | null = null;
  try {
    const rows = await db().execute<{ size: string }>(sql`select pg_database_size(current_database())::text as size`);
    dbSizeBytes = n(rows[0]?.size);
  } catch {
    database = false;
  }
  return {
    database,
    spotifyConfigured: spotifyConfigured(),
    demoMode: isDemoMode(),
    privatePreview: previewIsPrivate(),
    production: isProductionDeployment(),
    missingSettings: missingProductionSettings(),
    dbSizeBytes,
  };
}

/** Throws if the database is unreachable (the page shows the health panel instead). */
export async function getOverview(now = new Date()): Promise<Overview> {
  const day = utcDay(now);
  const startOfDay = new Date(`${day}T00:00:00.000Z`);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const in24h = new Date(now.getTime() + 86_400_000);
  const u = schema.users;
  const a = schema.automations;

  const [users, pro, gens, autos, due, jobs, errors, spotify, flags] = await Promise.all([
    db()
      .select({
        total: count(),
        active7: sql<number>`count(*) filter (where ${u.lastActiveAt} >= now() - interval '7 days')`.mapWith(Number),
        active30: sql<number>`count(*) filter (where ${u.lastActiveAt} >= now() - interval '30 days')`.mapWith(Number),
        demo: sql<number>`count(*) filter (where ${u.isDemo})`.mapWith(Number),
      })
      .from(u),
    db().execute<{ billing: number; complimentary: number }>(sql`
      select count(*) filter (where t.billing)::int as billing,
             count(*) filter (where t.comp and not t.billing)::int as complimentary
      from (
        select g.user_id, bool_or(g.source = 'billing') as billing, bool_or(g.source = 'complimentary') as comp
        from entitlement_grants g
        join users usr on usr.id = g.user_id and usr.role = 'user'
        where g.revoked_at is null and g.starts_at <= now() and (g.ends_at is null or g.ends_at > now())
        group by g.user_id
      ) t`),
    db()
      .select({
        today: sql<number>`count(*) filter (where ${schema.usageEvents.createdAt} >= ${startOfDay.toISOString()}::timestamptz)`.mapWith(Number),
        week: count(),
      })
      .from(schema.usageEvents)
      .where(and(eq(schema.usageEvents.kind, "generate"), gte(schema.usageEvents.createdAt, weekAgo))),
    db()
      .select({
        active: sql<number>`count(*) filter (where not ${a.paused})`.mapWith(Number),
        paused: sql<number>`count(*) filter (where ${a.paused})`.mapWith(Number),
      })
      .from(a)
      .where(eq(a.enabled, true)),
    db()
      .select({ n: count() })
      .from(a)
      .where(and(eq(a.enabled, true), eq(a.paused, false), lte(a.nextRunAt, in24h))),
    db().select({ status: schema.jobs.status, n: count() }).from(schema.jobs).groupBy(schema.jobs.status),
    db()
      .select({
        day: sql<number>`count(*) filter (where ${schema.appErrors.createdAt} >= now() - interval '1 day')`.mapWith(Number),
        week: count(),
      })
      .from(schema.appErrors)
      .where(gte(schema.appErrors.createdAt, weekAgo)),
    db()
      .select({
        calls: sql<number>`coalesce(sum(${schema.apiUsage.calls}), 0)`.mapWith(Number),
        rateLimited: sql<number>`coalesce(sum(${schema.apiUsage.rateLimited}), 0)`.mapWith(Number),
        errors: sql<number>`coalesce(sum(${schema.apiUsage.errors}), 0)`.mapWith(Number),
      })
      .from(schema.apiUsage)
      .where(and(eq(schema.apiUsage.provider, "spotify"), eq(schema.apiUsage.day, day))),
    getFeatureFlags().catch(() => null),
  ]);

  const jobCount = (s: string) => n(jobs.find((j) => j.status === s)?.n);
  return {
    users: { total: n(users[0]?.total), active7: n(users[0]?.active7), active30: n(users[0]?.active30), demo: n(users[0]?.demo) },
    pro: { complimentary: n(pro[0]?.complimentary), billing: n(pro[0]?.billing) },
    generations: { today: n(gens[0]?.today), week: n(gens[0]?.week) },
    automations: { active: n(autos[0]?.active), paused: n(autos[0]?.paused), dueNext24h: n(due[0]?.n) },
    jobs: { queued: jobCount("queued"), running: jobCount("running"), failed: jobCount("failed"), dead: jobCount("dead") },
    errors: { day: n(errors[0]?.day), week: n(errors[0]?.week) },
    spotify: { callsToday: n(spotify[0]?.calls), rateLimitedToday: n(spotify[0]?.rateLimited), errorsToday: n(spotify[0]?.errors) },
    flags,
  };
}
