"use server";

import "server-only";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, schema } from "../db";
import { requireSession, requireUser } from "../auth/guards";
import { destroyAllSessions } from "../auth/session";
import { enforceRateLimit, LIMITS, checkRateLimit } from "../rate-limit";
import { recordAudit, recordSecurityEvent, clientIp } from "../audit";
import { redeemInvite, setPreviewPass } from "../auth/preview";
import { hashIp } from "../crypto";
import { sessionCookieName } from "../auth/cookies";
import { safeNext } from "@/lib/safe-next";
import { run, type ActionResult } from "./result";

const prefsSchema = z.object({
  explicit: z.enum(["allow", "avoid"]),
  discovery: z.number().int().min(0).max(100).optional(),
  defaultDurationMin: z.number().int().min(10).max(600),
  defaultRotationPercent: z.number().int().min(5).max(60),
});

export async function updatePreferencesAction(input: unknown): Promise<ActionResult<null>> {
  return run("action.prefs", async () => {
    const user = await requireUser();
    await enforceRateLimit(LIMITS.mutate, user.id);
    const prefs = prefsSchema.parse(input);
    await db().update(schema.users).set({ preferences: { ...user.preferences, ...prefs } }).where(eq(schema.users.id, user.id));
    revalidatePath("/settings");
    return null;
  });
}

/**
 * Disconnects the music service. Spotify's Developer Terms require deleting a user's Spotify data
 * once they disconnect, so their playlists' Spotify-derived contents, automations and feedback in
 * AFTERIMAGE are deleted immediately. The playlists on Spotify itself are not touched.
 */
export async function disconnectProviderAction(): Promise<ActionResult<{ deletedPlaylists: number }>> {
  return run("action.disconnect", async () => {
    const user = await requireSession();
    await enforceRateLimit(LIMITS.mutate, user.id);
    const deleted = await db().delete(schema.playlists).where(eq(schema.playlists.userId, user.id)).returning({ id: schema.playlists.id });
    await db().delete(schema.feedback).where(eq(schema.feedback.userId, user.id));
    await db().delete(schema.providerConnections).where(eq(schema.providerConnections.userId, user.id));
    await db().update(schema.users).set({ avatarUrl: null, preferences: { ...user.preferences, excludedArtists: [] } }).where(eq(schema.users.id, user.id));
    await recordAudit(user.id, "provider.disconnected", { type: "user", id: user.id }, { deletedPlaylists: deleted.length });
    revalidatePath("/", "layout");
    return { deletedPlaylists: deleted.length };
  });
}

/** Deletes the account and everything stored for it (cascades), then signs out everywhere. */
export async function deleteAccountAction(input: unknown): Promise<ActionResult<null>> {
  return run("action.deleteAccount", async () => {
    const user = await requireSession();
    await enforceRateLimit(LIMITS.mutate, user.id);
    const { confirm } = z.object({ confirm: z.literal("DELETE") }).parse(input);
    void confirm;
    if (user.role === "owner") throw new z.ZodError([{ code: "custom", path: [], message: "The owner account can't be deleted from the app. Remove it from OWNER_SPOTIFY_USER_IDS first (docs/OWNER_GUIDE.md)." }]);
    await recordAudit(null, "account.deleted", { type: "user", id: user.id });
    await destroyAllSessions(user.id);
    await db().delete(schema.users).where(eq(schema.users.id, user.id));
    (await cookies()).delete(sessionCookieName());
    return leaveForHome();
  });
}

/*
  Deleting the session cookie in an action makes Next.js render the current page again for the
  answer, and a member page then redirects to sign-in, racing the browser's own move to the home
  page (seen in WebKit: the person landed on /signin?next=/settings). Answering with the redirect
  to the home page decides it.
*/
function leaveForHome(): never {
  redirect("/");
}

export async function signOutEverywhereAction(): Promise<ActionResult<null>> {
  return run("action.signoutAll", async () => {
    const user = await requireSession();
    await destroyAllSessions(user.id);
    await recordSecurityEvent("signout_everywhere", { userId: user.id });
    (await cookies()).delete(sessionCookieName());
    return leaveForHome();
  });
}

/** Private preview gate: redeem an invite code. Rate limited per IP hash; failures are recorded. */
export async function redeemInviteAction(_prev: { error?: string } | null, form: FormData): Promise<{ error?: string }> {
  const ip = hashIp(await clientIp()) ?? "unknown";
  const limit = await checkRateLimit(LIMITS.inviteRedeem, ip);
  if (!limit.ok) return { error: "Too many attempts. Please wait a few minutes and try again." };
  const code = String(form.get("code") ?? "").slice(0, 80);
  const inviteId = await redeemInvite(code);
  if (!inviteId) {
    await recordSecurityEvent("invite_rejected");
    return { error: "That invite code isn't valid, has expired or has already been used." };
  }
  await setPreviewPass(`invite:${inviteId}`);
  await recordSecurityEvent("invite_redeemed", { details: { inviteId } });
  redirect(safeNext(String(form.get("next") ?? ""), "/"));
}

export async function dismissFeedbackForPlaylist(input: unknown): Promise<ActionResult<null>> {
  return run("action.feedback.clear", async () => {
    const user = await requireUser();
    const { playlistId } = z.object({ playlistId: z.string().uuid() }).parse(input);
    await db().delete(schema.feedback).where(and(eq(schema.feedback.userId, user.id), eq(schema.feedback.playlistId, playlistId)));
    return null;
  });
}

/** Records the age confirmation for an account created before it existed (Terms §2). */
export async function confirmAgeAction(input: unknown): Promise<ActionResult<null>> {
  return run("action.confirmAge", async () => {
    const user = await requireSession();
    await enforceRateLimit(LIMITS.mutate, user.id);
    z.object({ confirm: z.literal(true, { message: "Tick the box to confirm you're 16 or older." }) }).parse(input);
    await db().update(schema.users).set({ ageConfirmedAt: new Date() }).where(and(eq(schema.users.id, user.id), isNull(schema.users.ageConfirmedAt)));
    await recordAudit(user.id, "account.age_confirmed", { type: "user", id: user.id });
    return null;
  });
}
