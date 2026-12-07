import { NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { getCurrentUser } from "@/server/auth/session";
import { db, schema } from "@/server/db";
import { checkRateLimit, LIMITS } from "@/server/rate-limit";
import { recordSecurityEvent } from "@/server/audit";

/*
  Data export (access and portability): everything stored for the signed-in user, as JSON.
  Secrets are never included: no tokens (even encrypted), no session hashes, no IP hashes.
*/
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const limit = await checkRateLimit(LIMITS.mutate, `export:${user.id}`);
  if (!limit.ok) return NextResponse.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

  const d = db();
  const playlists = await d.select().from(schema.playlists).where(eq(schema.playlists.userId, user.id));
  const ids = playlists.map((p) => p.id);
  const [versions, automations, runs, connections, feedback, usage, grants, security] = await Promise.all([
    ids.length ? d.select().from(schema.playlistVersions).where(inArray(schema.playlistVersions.playlistId, ids)) : [],
    d.select().from(schema.automations).where(eq(schema.automations.userId, user.id)),
    d.select().from(schema.refreshRuns).where(eq(schema.refreshRuns.userId, user.id)).orderBy(desc(schema.refreshRuns.startedAt)).limit(1000),
    d.select({ provider: schema.providerConnections.provider, providerUserId: schema.providerConnections.providerUserId, scopes: schema.providerConnections.scopes, status: schema.providerConnections.status, createdAt: schema.providerConnections.createdAt }).from(schema.providerConnections).where(eq(schema.providerConnections.userId, user.id)),
    d.select({ kind: schema.feedback.kind, subjectKey: schema.feedback.subjectKey, label: schema.feedback.label, createdAt: schema.feedback.createdAt }).from(schema.feedback).where(eq(schema.feedback.userId, user.id)),
    d.select({ kind: schema.usageEvents.kind, createdAt: schema.usageEvents.createdAt }).from(schema.usageEvents).where(eq(schema.usageEvents.userId, user.id)).orderBy(desc(schema.usageEvents.createdAt)).limit(5000),
    d.select({ plan: schema.entitlementGrants.plan, source: schema.entitlementGrants.source, startsAt: schema.entitlementGrants.startsAt, endsAt: schema.entitlementGrants.endsAt, revokedAt: schema.entitlementGrants.revokedAt, note: schema.entitlementGrants.note }).from(schema.entitlementGrants).where(eq(schema.entitlementGrants.userId, user.id)),
    d.select({ kind: schema.securityEvents.kind, createdAt: schema.securityEvents.createdAt }).from(schema.securityEvents).where(eq(schema.securityEvents.userId, user.id)).orderBy(desc(schema.securityEvents.createdAt)).limit(1000),
  ]);

  const body = {
    exportedAt: new Date().toISOString(),
    format: "afterimage-export-v1",
    account: { id: user.id, displayName: user.displayName, avatarUrl: user.avatarUrl, role: user.role, timezone: user.timezone, preferences: user.preferences, createdAt: user.createdAt, lastActiveAt: user.lastActiveAt, ageConfirmedAt: user.ageConfirmedAt, deletionScheduledAt: user.deletionScheduledAt },
    connections,
    playlists: playlists.map((p) => ({ ...p, versions: versions.filter((v) => v.playlistId === p.id).sort((a, b) => a.version - b.version), automation: automations.find((a) => a.playlistId === p.id) ?? null })),
    refreshRuns: runs,
    feedback,
    plan: grants,
    usageEvents: usage,
    securityEvents: security,
  };
  await recordSecurityEvent("data_exported", { userId: user.id });
  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="afterimage-data-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
