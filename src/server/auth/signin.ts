import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";
import { ownerSpotifyIds, previewIsPrivate } from "../env";
import { createSession, destroyCurrentSession, getCurrentUser, settleOwnerRole } from "./session";
import { currentPreviewPass, passStillValid, setPreviewPass } from "./preview";
import { recordAudit, recordSecurityEvent } from "../audit";
import { getFeatureFlags } from "../settings";

export interface ProviderProfile {
  provider: "spotify" | "demo";
  providerUserId: string;
  displayName: string;
  avatarUrl: string | null;
  /** Demo mode only: sign in as the owner. */
  demoOwner?: boolean;
  /** The person ticked "I'm 16 or older" for this sign-in (Terms §2). Needed for a new account. */
  ageConfirmed?: boolean;
}

export type SignInResult = { ok: true; userId: string; created: boolean } | { ok: false; reason: "preview" | "conflict" | "closed" | "age" };

/**
 * Finds or creates the account for a provider identity and starts a fresh session.
 * - The owner role comes only from OWNER_SPOTIFY_USER_IDS (server configuration) or, in demo
 *   mode on loopback, the demo owner button. There is no owner registration endpoint.
 * - While the preview is private, a new account is only created for the owner or a browser that
 *   holds a valid invite pass; nothing is stored for anyone else.
 */
export async function signInWithProfile(p: ProviderProfile): Promise<SignInResult> {
  const isOwner = p.provider === "spotify" ? ownerSpotifyIds().has(p.providerUserId) : !!p.demoOwner;
  const existing = await db()
    .select({ user: schema.users })
    .from(schema.identities)
    .innerJoin(schema.users, eq(schema.users.id, schema.identities.userId))
    .where(and(eq(schema.identities.provider, p.provider), eq(schema.identities.providerUserId, p.providerUserId)))
    .limit(1);

  const pass = await currentPreviewPass();
  const passOk = !!pass && (await passStillValid(pass));
  let user = existing[0]?.user ?? null;
  const allowed = !previewIsPrivate() || isOwner || user?.previewAccess || passOk;
  if (!allowed) {
    await recordSecurityEvent("signin_blocked_preview", { userId: user?.id ?? null });
    return { ok: false, reason: "preview" };
  }

  // Linking a provider identity to the account that is already signed in (connect flow).
  const current = await getCurrentUser();
  if (current && user && current.id !== user.id) return { ok: false, reason: "conflict" };

  // An owner-configured identity is never linked into another account (that would make it owner).
  if (!user && current && isOwner && current.role !== "owner") return { ok: false, reason: "conflict" };

  // Age eligibility (Terms §2, Privacy Policy "Children"): an account exists only for someone who
  // has confirmed they are 16 or older. Existing accounts confirm once, at their next sign-in.
  const confirmedBefore = !!(user?.ageConfirmedAt ?? current?.ageConfirmedAt);
  if (!p.ageConfirmed && !confirmedBefore) return { ok: false, reason: "age" };

  let created = false;
  if (!user && current) {
    await db().insert(schema.identities).values({ userId: current.id, provider: p.provider, providerUserId: p.providerUserId });
    user = current;
  }
  if (!user) {
    // The owner can close new sign-ups (existing members and the owner can still sign in).
    if (!isOwner && !(await getFeatureFlags()).newAccounts) {
      await recordSecurityEvent("signin_blocked_closed");
      return { ok: false, reason: "closed" };
    }
    const [u] = await db()
      .insert(schema.users)
      .values({ displayName: p.displayName.slice(0, 80) || "Listener", avatarUrl: p.avatarUrl, role: isOwner ? "owner" : "user", previewAccess: true, isDemo: p.provider === "demo", ageConfirmedAt: new Date() })
      .returning();
    user = u!;
    await db().insert(schema.identities).values({ userId: user.id, provider: p.provider, providerUserId: p.providerUserId });
    created = true;
    await recordAudit(user.id, "account.created", { type: "user", id: user.id }, { provider: p.provider, viaInvite: pass?.src.startsWith("invite:") ? pass.src.slice(7) : null });
  } else {
    const updates: Partial<typeof schema.users.$inferInsert> = { displayName: p.displayName.slice(0, 80) || user.displayName, avatarUrl: p.avatarUrl, previewAccess: true, lastActiveAt: new Date(), deletionScheduledAt: null, ...(user.ageConfirmedAt ? {} : { ageConfirmedAt: new Date() }) };
    // The role follows configuration both ways (getCurrentUser also re-checks it on every request).
    if (isOwner && user.role !== "owner") updates.role = "owner";
    await db().update(schema.users).set(updates).where(eq(schema.users.id, user.id));
    if (updates.role === "owner") await recordAudit(user.id, "role.owner_from_config", { type: "user", id: user.id });
    user = await settleOwnerRole({ ...user, ...updates } as typeof user);
  }

  // Session fixation: always a new session at sign-in.
  await destroyCurrentSession();
  await createSession(user.id, user.role);
  await setPreviewPass(`user:${user.id}`);
  await recordSecurityEvent("signin_success", { userId: user.id, details: { provider: p.provider } });
  return { ok: true, userId: user.id, created };
}
