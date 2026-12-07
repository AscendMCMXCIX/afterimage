"use server";

import "server-only";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "../db";
import { requireOwner } from "../auth/guards";
import { enforceRateLimit, LIMITS } from "../rate-limit";
import { recordAudit } from "../audit";
import { retryJob } from "../jobs/queue";
import { normaliseInviteCode } from "../auth/preview";
import { sha256Hex } from "../crypto";
import { NotFoundError } from "../playlists";
import { allUsageLimitsSchema, featureFlagsSchema, getFeatureFlags, getUsageLimitSettings, resetUsageLimitOverrides, setFeatureFlags, setUsageLimitOverrides } from "../settings";
import { endOfLocalDay } from "../admin/dates";
import { generateInviteCode } from "../admin/invite-code";
import { DEFAULT_LIMITS } from "@/lib/limits";
import { markAllNotificationsRead, markNotificationRead } from "../notifications";
import { run, type ActionResult } from "./result";

/*
  Owner-only actions. Every export here is a public endpoint, so each one establishes the owner
  first, rate-limits, validates its input with zod and records every change in the audit log.
  There is deliberately no action that changes roles: the owner role comes from server
  configuration (OWNER_SPOTIFY_USER_IDS).
*/

const uuid = z.string().uuid();
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date.");
const MAX_FUTURE_MS = 10 * 365 * 86_400_000;

/** A readable validation failure (run() shows the message as is). */
function invalid(message: string): z.ZodError {
  return new z.ZodError([{ code: "custom", message, path: [], input: undefined }]);
}

function futureDate(value: string, timeZone: string, what: string): Date {
  const at = endOfLocalDay(value, timeZone);
  if (!at) throw invalid(`Choose a valid ${what} date.`);
  if (at.getTime() <= Date.now()) throw invalid(`The ${what} date must be in the future.`);
  if (at.getTime() > Date.now() + MAX_FUTURE_MS) throw invalid(`The ${what} date can be at most 10 years ahead.`);
  return at;
}

function clean(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
}

/** Changed fields as "old → new", for a readable audit entry. */
function changes(before: Record<string, unknown>, after: Record<string, unknown>, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const b = before[key];
    const a = after[key];
    if (b && a && typeof b === "object" && typeof a === "object") Object.assign(out, changes(b as Record<string, unknown>, a as Record<string, unknown>, `${prefix}${key}.`));
    else if (b !== a) out[`${prefix}${key}`] = `${String(b ?? "none")} → ${String(a ?? "none")}`;
  }
  return out;
}

function refreshAdmin() {
  revalidatePath("/admin", "layout");
}

/** Re-queues a failed or dead job. */
export async function retryJobAction(input: unknown): Promise<ActionResult<null>> {
  return run("admin.retryJob", async () => {
    const owner = await requireOwner();
    await enforceRateLimit(LIMITS.adminAction, owner.id);
    const { jobId } = z.object({ jobId: uuid }).parse(input);
    const ok = await retryJob(jobId);
    if (!ok) throw invalid("Only failed or dead jobs can be retried. It may already be queued again.");
    await recordAudit(owner.id, "admin.retry_job", { type: "job", id: jobId });
    refreshAdmin();
    return null;
  });
}

export async function updateFeatureFlagsAction(input: unknown): Promise<ActionResult<null>> {
  return run("admin.updateFlags", async () => {
    const owner = await requireOwner();
    await enforceRateLimit(LIMITS.adminAction, owner.id);
    const flags = featureFlagsSchema.parse(input);
    const before = await getFeatureFlags();
    const after = await setFeatureFlags(flags, owner.id);
    await recordAudit(owner.id, "admin.update_flags", { type: "app_settings", id: "feature_flags" }, changes({ ...before }, { ...after }));
    refreshAdmin();
    return null;
  });
}

export async function updateUsageLimitsAction(input: unknown): Promise<ActionResult<null>> {
  return run("admin.updateUsageLimits", async () => {
    const owner = await requireOwner();
    await enforceRateLimit(LIMITS.adminAction, owner.id);
    const limits = allUsageLimitsSchema.parse(input);
    const before = (await getUsageLimitSettings()).limits;
    await setUsageLimitOverrides(limits, owner.id);
    await recordAudit(owner.id, "admin.update_usage_limits", { type: "app_settings", id: "usage_limits" }, changes({ ...before }, { ...limits }));
    refreshAdmin();
    return null;
  });
}

export async function resetUsageLimitsAction(input: unknown): Promise<ActionResult<null>> {
  return run("admin.resetUsageLimits", async () => {
    const owner = await requireOwner();
    await enforceRateLimit(LIMITS.adminAction, owner.id);
    z.object({ confirm: z.literal(true) }).parse(input);
    const before = (await getUsageLimitSettings()).limits;
    await resetUsageLimitOverrides(owner.id);
    await recordAudit(owner.id, "admin.reset_usage_limits", { type: "app_settings", id: "usage_limits" }, changes({ ...before }, { ...DEFAULT_LIMITS }));
    refreshAdmin();
    return null;
  });
}

const inviteInput = z.object({
  label: z.string().trim().min(1, "Give the invite a label.").max(80, "Keep the label under 80 characters."),
  maxUses: z.number().int("Uses must be a whole number.").min(1, "Allow at least one use.").max(1000, "At most 1,000 uses."),
  expires: dateString.nullable(),
});

/** Creates a preview invite. The code is returned once and only its hash is stored. */
export async function createInviteAction(input: unknown): Promise<ActionResult<{ id: string; code: string }>> {
  return run("admin.createInvite", async () => {
    const owner = await requireOwner();
    await enforceRateLimit(LIMITS.adminAction, owner.id);
    const data = inviteInput.parse(input);
    const expiresAt = data.expires ? futureDate(data.expires, owner.timezone, "expiry") : null;
    const label = clean(data.label);
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = generateInviteCode();
      const rows = await db()
        .insert(schema.previewInvites)
        .values({ codeHash: sha256Hex(normaliseInviteCode(code)), label, maxUses: data.maxUses, expiresAt, createdBy: owner.id })
        .onConflictDoNothing({ target: schema.previewInvites.codeHash })
        .returning({ id: schema.previewInvites.id });
      if (rows[0]) {
        await recordAudit(owner.id, "admin.create_invite", { type: "preview_invite", id: rows[0].id }, { label, maxUses: data.maxUses, expiresAt: expiresAt?.toISOString() ?? null });
        refreshAdmin();
        return { id: rows[0].id, code };
      }
    }
    throw new Error("Could not create a unique invite code");
  });
}

/** Revokes an invite; passes issued from it stop working for new actions at once. */
export async function revokeInviteAction(input: unknown): Promise<ActionResult<null>> {
  return run("admin.revokeInvite", async () => {
    const owner = await requireOwner();
    await enforceRateLimit(LIMITS.adminAction, owner.id);
    const { inviteId } = z.object({ inviteId: uuid }).parse(input);
    const p = schema.previewInvites;
    const rows = await db().update(p).set({ revokedAt: new Date() }).where(and(eq(p.id, inviteId), isNull(p.revokedAt))).returning({ id: p.id, label: p.label });
    if (!rows[0]) {
      const exists = await db().select({ id: p.id }).from(p).where(eq(p.id, inviteId)).limit(1);
      if (!exists[0]) throw new NotFoundError("Invite");
      throw invalid("This invite was already revoked.");
    }
    await recordAudit(owner.id, "admin.revoke_invite", { type: "preview_invite", id: inviteId }, { label: rows[0].label });
    refreshAdmin();
    return null;
  });
}

/** Marks one owner notice, or all of them, as read. */
export async function markNoticesReadAction(input: unknown): Promise<ActionResult<{ marked: number }>> {
  return run("admin.markNotices", async () => {
    const owner = await requireOwner();
    await enforceRateLimit(LIMITS.adminAction, owner.id);
    const data = z.union([z.object({ id: uuid }), z.object({ all: z.literal(true) })]).parse(input);
    const marked = "id" in data ? ((await markNotificationRead(data.id)) ? 1 : 0) : await markAllNotificationsRead();
    await recordAudit(owner.id, "admin.notices_read", "id" in data ? { type: "notice", id: data.id } : {}, { marked });
    refreshAdmin();
    return { marked };
  });
}

/**
 * Deletes a member's account and everything it holds, as "Delete account" would. For the Privacy
 * Policy's commitments (an account found to belong to someone under 16, an abuse report). Owners
 * can't be deleted here, and the owner types the account's short id to confirm.
 */
export async function deleteUserAction(input: unknown): Promise<ActionResult<null>> {
  return run("admin.deleteUser", async () => {
    const owner = await requireOwner();
    await enforceRateLimit(LIMITS.adminAction, owner.id);
    const data = z.object({ userId: uuid, confirm: z.string().trim().max(20), reason: z.enum(["under_16", "abuse", "request", "other"]) }).parse(input);
    if (data.confirm.toLowerCase() !== data.userId.slice(0, 8)) throw invalid("Type the account's short id exactly to confirm.");
    if (data.userId === owner.id) throw invalid("You can't delete your own account here.");
    const [target] = await db().select({ id: schema.users.id, role: schema.users.role }).from(schema.users).where(eq(schema.users.id, data.userId)).limit(1);
    if (!target) throw new NotFoundError();
    if (target.role === "owner") throw invalid("Owner accounts can't be deleted here. Remove the id from OWNER_SPOTIFY_USER_IDS first.");
    const gone = await db().delete(schema.users).where(and(eq(schema.users.id, data.userId), eq(schema.users.role, "user"))).returning({ id: schema.users.id });
    if (gone.length === 0) throw new NotFoundError();
    await recordAudit(owner.id, "admin.delete_user", { type: "user", id: data.userId }, { reason: data.reason });
    refreshAdmin();
    return null;
  });
}
