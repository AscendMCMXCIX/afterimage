/*
  Shared helpers for the database tests: table reset, users and sessions, the demo account flow
  (as src/app/api/auth/demo/route.ts does it) and playlists exported to the demo service.
*/
import { count as sqlCount, eq } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { GenerationRequest, PlaylistDraft, PlaylistItem } from "@/lib/playlist-types";
import { DemoCatalog } from "@/providers/demo/catalog";
import { generatePlaylist } from "@/engine/pipeline";
import { db, rawSql, schema } from "@/server/db";
import { createSession } from "@/server/auth/session";
import { signInWithProfile } from "@/server/auth/signin";
import { seedDemoLibrary } from "@/server/demo/library";
import { createPlaylist, type PlaylistRow } from "@/server/playlists";
import { exportPlaylistAction } from "@/server/actions/playlists";
import { newJar, withJar, type CookieJar } from "./next-mocks";

export type UserRow = typeof schema.users.$inferSelect;

/** Empties every application table (the migrations journal lives in the "drizzle" schema and is kept). */
export async function truncateAll(): Promise<void> {
  const sql = rawSql();
  const tables = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public'`;
  if (tables.length === 0) throw new Error("The test database has no tables: run DATABASE_URL=<test db> pnpm db:migrate");
  await sql.unsafe(`truncate table ${tables.map((t) => `"public"."${t.tablename}"`).join(", ")} restart identity cascade`);
}

let counter = 0;
export function unique(prefix = "u"): string {
  counter++;
  return `${prefix}${Date.now().toString(36)}${counter}${Math.random().toString(36).slice(2, 6)}`;
}

export async function createUser(opts: { role?: "user" | "owner"; displayName?: string; timezone?: string } = {}): Promise<UserRow> {
  const [u] = await db()
    .insert(schema.users)
    // An owner here is a demo owner: the role is honoured only while it is backed by configuration,
    // and in the tests' local demo mode a demo account counts (src/server/auth/session.ts).
    .values({ displayName: opts.displayName ?? "Test listener", role: opts.role ?? "user", previewAccess: true, timezone: opts.timezone ?? "UTC", isDemo: opts.role === "owner", ageConfirmedAt: new Date() })
    .returning();
  return u!;
}

/** A fresh browser signed in as the user (a real session row and cookie). The jar becomes active. */
export async function signedInJar(user: Pick<UserRow, "id" | "role">): Promise<CookieJar> {
  const jar = newJar();
  await createSession(user.id, user.role);
  return jar;
}

export function as<T>(jar: CookieJar, fn: () => Promise<T>): Promise<T> {
  withJar(jar);
  return fn();
}

export interface DemoAccount {
  user: UserRow;
  jar: CookieJar;
  providerUserId: string;
}

/** Signs in through the demo provider exactly like POST /api/auth/demo: account, session, connection, seeded library. */
export async function seedDemoUser(who = unique("listener"), opts: { owner?: boolean } = {}): Promise<DemoAccount> {
  const jar = newJar();
  const providerUserId = opts.owner ? `demo-owner-${who}` : `demo-${who}`;
  const result = await signInWithProfile({ provider: "demo", providerUserId, displayName: opts.owner ? "Demo owner" : "Demo listener", avatarUrl: null, demoOwner: !!opts.owner, ageConfirmed: true });
  if (!result.ok) throw new Error(`demo sign-in refused: ${result.reason}`);
  await db().insert(schema.providerConnections).values({ userId: result.userId, provider: "demo", providerUserId, status: "active", accessTokenEnc: "demo", scopes: "demo" }).onConflictDoNothing();
  await seedDemoLibrary(providerUserId);
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, result.userId));
  return { user: user!, jar, providerUserId };
}

export function request(name = "Late night test", minutes = 60, label = "melodic bass"): GenerationRequest {
  return { name, targetDurationMs: minutes * 60_000, references: [{ kind: "genre", label }], seed: 4242 };
}

export async function makeDraft(name?: string, minutes = 60, label?: string): Promise<PlaylistDraft> {
  const { draft } = await generatePlaylist({ source: new DemoCatalog() }, request(name, minutes, label));
  return draft;
}

export async function savePlaylist(userId: string, draft?: PlaylistDraft, mutate?: (items: PlaylistItem[]) => PlaylistItem[]): Promise<PlaylistRow> {
  const d = draft ?? (await makeDraft());
  const items = mutate ? mutate(d.items) : d.items;
  return createPlaylist(db(), { userId, name: d.name, description: d.description, origin: "generated", targetDurationMs: d.targetDurationMs, items, identity: d.identity, request: d.request, reason: "generated" });
}

/** Saves a generated playlist for a demo account and exports it to the demo service (as the account). */
export async function exportedPlaylist(account: DemoAccount, mutate?: (items: PlaylistItem[]) => PlaylistItem[]): Promise<PlaylistRow> {
  const p = await savePlaylist(account.user.id, undefined, mutate);
  withJar(account.jar);
  const res = await exportPlaylistAction({ id: p.id, target: "new" });
  if (!res.ok) throw new Error(`export failed: ${res.error}`);
  return reload(p.id);
}

export async function reload(playlistId: string): Promise<PlaylistRow> {
  const [p] = await db().select().from(schema.playlists).where(eq(schema.playlists.id, playlistId));
  if (!p) throw new Error("playlist missing");
  return p;
}

export async function versionItems(playlistId: string, version: number): Promise<PlaylistItem[]> {
  const rows = await db().select().from(schema.playlistVersions).where(eq(schema.playlistVersions.playlistId, playlistId));
  const row = rows.find((r) => r.version === version);
  if (!row) throw new Error(`version ${version} missing`);
  return row.items;
}

export async function setFlags(flags: Partial<{ guestMode: boolean; newAccounts: boolean; automation: boolean; inactiveDeletion: boolean }>): Promise<void> {
  const value = { guestMode: true, newAccounts: true, automation: true, inactiveDeletion: true, maintenanceMessage: null, ...flags };
  await db().insert(schema.appSettings).values({ key: "feature_flags", value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
}

export async function rowCount(table: PgTable): Promise<number> {
  const [row] = await db().select({ n: sqlCount() }).from(table);
  return Number(row?.n ?? 0);
}
