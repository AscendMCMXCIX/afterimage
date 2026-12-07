import "server-only";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "../db";

/* Private-preview invites. Codes are never stored or shown again: only their SHA-256 exists. */

export type InviteStatus = "active" | "used" | "expired" | "revoked";

export function inviteStatus(i: { uses: number; maxUses: number; expiresAt: Date | null; revokedAt: Date | null }, now = new Date()): InviteStatus {
  if (i.revokedAt) return "revoked";
  if (i.expiresAt && i.expiresAt <= now) return "expired";
  if (i.uses >= i.maxUses) return "used";
  return "active";
}

export async function listInvites(limit = 100) {
  const p = schema.previewInvites;
  const rows = await db()
    .select({ id: p.id, label: p.label, uses: p.uses, maxUses: p.maxUses, expiresAt: p.expiresAt, revokedAt: p.revokedAt, createdAt: p.createdAt, createdBy: schema.users.displayName })
    .from(p)
    .leftJoin(schema.users, eq(schema.users.id, p.createdBy))
    .orderBy(desc(p.createdAt))
    .limit(Math.min(200, limit));
  const now = new Date();
  return rows.map((r) => ({ ...r, status: inviteStatus(r, now) }));
}
