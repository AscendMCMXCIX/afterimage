import "server-only";
import { cookies } from "next/headers";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { PREVIEW_PASS_DAYS, type PreviewPass } from "@/lib/preview-policy";
import { db, schema } from "../db";
import { sha256Hex, signPayload, verifyPayload } from "../crypto";
import { previewIsPrivate } from "../env";
import { baseCookie, previewCookieName } from "./cookies";

/*
  Private preview access. While the preview is private, the proxy admits only requests carrying a
  signed pass. Passes come from redeeming an invite code (created by the owner) or from signing in
  as a user who already has preview access (the owner, or someone who redeemed an invite).
*/

export async function setPreviewPass(src: string): Promise<void> {
  const pass: PreviewPass = { exp: Date.now() + PREVIEW_PASS_DAYS * 86_400_000, src };
  (await cookies()).set(previewCookieName(), signPayload(pass, "preview"), baseCookie(PREVIEW_PASS_DAYS * 86_400));
}

export async function currentPreviewPass(): Promise<PreviewPass | null> {
  const pass = verifyPayload<PreviewPass>((await cookies()).get(previewCookieName())?.value, "preview");
  if (!pass || pass.exp < Date.now()) return null;
  return pass;
}

/** Whether the pass is still backed by the database: its invite isn't revoked, or its account still exists. */
export async function passStillValid(pass: PreviewPass | null): Promise<boolean> {
  if (!previewIsPrivate()) return true;
  if (!pass) return false;
  if (pass.src.startsWith("user:")) {
    // A pass from a sign-in counts only while that account still exists with preview access.
    const id = pass.src.slice(5);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
    const rows = await db().select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, id), eq(schema.users.previewAccess, true))).limit(1);
    return rows.length === 1;
  }
  if (!pass.src.startsWith("invite:")) return false;
  const id = pass.src.slice(7);
  const rows = await db().select({ id: schema.previewInvites.id }).from(schema.previewInvites).where(and(eq(schema.previewInvites.id, id), isNull(schema.previewInvites.revokedAt))).limit(1);
  return rows.length === 1;
}

export function normaliseInviteCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Redeems an invite code atomically (use count, expiry, revocation). Returns the invite id or null. */
export async function redeemInvite(code: string): Promise<string | null> {
  const normalised = normaliseInviteCode(code);
  if (normalised.length < 8 || normalised.length > 64) return null;
  const rows = await db()
    .update(schema.previewInvites)
    .set({ uses: sql`${schema.previewInvites.uses} + 1` })
    .where(
      and(
        eq(schema.previewInvites.codeHash, sha256Hex(normalised)),
        isNull(schema.previewInvites.revokedAt),
        lt(schema.previewInvites.uses, schema.previewInvites.maxUses),
        or(isNull(schema.previewInvites.expiresAt), gt(schema.previewInvites.expiresAt, new Date())),
      ),
    )
    .returning({ id: schema.previewInvites.id });
  return rows[0]?.id ?? null;
}
