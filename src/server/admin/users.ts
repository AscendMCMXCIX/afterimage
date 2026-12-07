import "server-only";
import { and, count, desc, eq, gte, ilike, sql, type SQL } from "drizzle-orm";
import { db, schema } from "../db";

/*
  Users for the owner dashboard. Personal data is kept to a minimum: display names only, never
  emails, provider ids, tokens or session details.
*/

export interface AdminUserRow {
  id: string;
  displayName: string;
  role: "user" | "owner";
  isDemo: boolean;
  createdAt: Date;
  lastActiveAt: Date;
  playlists: number;
  automations: number;
}

export const USERS_PAGE_SIZE = 50;

const u = schema.users;

export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function searchWhere(q: string | undefined): SQL | undefined {
  const term = q?.trim().slice(0, 100);
  return term ? ilike(u.displayName, `%${escapeLike(term)}%`) : undefined;
}

export async function listUsers(opts: { q?: string; page?: number } = {}): Promise<{ rows: AdminUserRow[]; total: number; page: number; pageSize: number; hasMore: boolean }> {
  const page = Math.max(1, Math.min(10_000, Math.floor(opts.page ?? 1)));
  const where = searchWhere(opts.q);
  const [rows, totals] = await Promise.all([
    db()
      .select({
        id: u.id,
        displayName: u.displayName,
        role: u.role,
        isDemo: u.isDemo,
        createdAt: u.createdAt,
        lastActiveAt: u.lastActiveAt,
        playlists: sql<number>`(select count(*) from playlists p where p.user_id = ${u.id})`.mapWith(Number),
        automations: sql<number>`(select count(*) from automations au where au.user_id = ${u.id} and au.enabled)`.mapWith(Number),
      })
      .from(u)
      .where(where)
      .orderBy(desc(u.lastActiveAt), u.id)
      .limit(USERS_PAGE_SIZE + 1)
      .offset((page - 1) * USERS_PAGE_SIZE),
    db().select({ n: count() }).from(u).where(where),
  ]);
  return {
    rows: rows.slice(0, USERS_PAGE_SIZE).map((r) => ({
      id: r.id,
      displayName: r.displayName,
      role: r.role,
      isDemo: r.isDemo,
      createdAt: r.createdAt,
      lastActiveAt: r.lastActiveAt,
      playlists: r.playlists,
      automations: r.automations,
    })),
    total: Number(totals[0]?.n ?? 0),
    page,
    pageSize: USERS_PAGE_SIZE,
    hasMore: rows.length > USERS_PAGE_SIZE,
  };
}

export interface AdminUserDetail {
  user: AdminUserRow;
  automations: { active: number; paused: number };
  usage30d: Record<string, number>;
  refreshRuns: { id: string; status: string; trigger: string; startedAt: Date; finishedAt: Date | null; added: number; removed: number; message: string | null }[];
}

export async function getUserDetail(id: string): Promise<AdminUserDetail | null> {
  const found = await db()
    .select({
      id: u.id,
      displayName: u.displayName,
      role: u.role,
      isDemo: u.isDemo,
      createdAt: u.createdAt,
      lastActiveAt: u.lastActiveAt,
      playlists: sql<number>`(select count(*) from playlists p where p.user_id = ${u.id})`.mapWith(Number),
    })
    .from(u)
    .where(eq(u.id, id))
    .limit(1);
  const r = found[0];
  if (!r) return null;
  const a = schema.automations;
  const e = schema.usageEvents;
  const rr = schema.refreshRuns;
  const [autos, usage, runs] = await Promise.all([
    db()
      .select({ active: sql<number>`count(*) filter (where not ${a.paused})`.mapWith(Number), paused: sql<number>`count(*) filter (where ${a.paused})`.mapWith(Number) })
      .from(a)
      .where(and(eq(a.userId, id), eq(a.enabled, true))),
    db()
      .select({ kind: e.kind, n: count() })
      .from(e)
      .where(and(eq(e.userId, id), gte(e.createdAt, new Date(Date.now() - 30 * 86_400_000))))
      .groupBy(e.kind),
    db()
      .select({ id: rr.id, status: rr.status, trigger: rr.trigger, startedAt: rr.startedAt, finishedAt: rr.finishedAt, added: rr.added, removed: rr.removed, message: rr.message })
      .from(rr)
      .where(eq(rr.userId, id))
      .orderBy(desc(rr.startedAt))
      .limit(10),
  ]);
  const active = Number(autos[0]?.active ?? 0);
  const paused = Number(autos[0]?.paused ?? 0);
  return {
    user: { id: r.id, displayName: r.displayName, role: r.role, isDemo: r.isDemo, createdAt: r.createdAt, lastActiveAt: r.lastActiveAt, playlists: r.playlists, automations: active + paused },
    automations: { active, paused },
    usage30d: Object.fromEntries(usage.map((x) => [x.kind, Number(x.n)])),
    refreshRuns: runs,
  };
}

export async function userRole(id: string): Promise<"user" | "owner" | null> {
  const rows = await db().select({ role: u.role }).from(u).where(eq(u.id, id)).limit(1);
  return rows[0]?.role ?? null;
}
