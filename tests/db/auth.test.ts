import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { resetEnvCache } from "@/server/env";
import { sha256Hex } from "@/server/crypto";
import { createSession, destroyAllSessions, destroyCurrentSession, getCurrentUser, OWNER_SESSION_ABSOLUTE_MS, purgeExpiredSessions, SESSION_ABSOLUTE_MS, SESSION_IDLE_MS, settleOwnerRole } from "@/server/auth/session";
import { signInWithProfile, type ProviderProfile } from "@/server/auth/signin";
import { requireOwner, requirePageOwner, requirePageUser, requireUser } from "@/server/auth/guards";
import { setPreviewPass } from "@/server/auth/preview";
import { currentJar, newJar, RedirectError, withJar } from "./next-mocks";
import { createUser, setFlags, signedInJar, truncateAll, unique } from "./helpers";

const COOKIE = "ai_session";
const HOUR = 3_600_000;

function token(): string {
  return currentJar().get(COOKIE)!.value;
}

async function sessionRows(userId: string) {
  return db().select().from(schema.sessions).where(eq(schema.sessions.userId, userId));
}

function spotify(id: string, name = "Listener"): ProviderProfile {
  return { provider: "spotify", providerUserId: id, displayName: name, avatarUrl: null, ageConfirmed: true };
}

function setEnv(changes: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

beforeEach(async () => {
  await truncateAll();
});

afterEach(() => {
  setEnv({ OWNER_SPOTIFY_USER_IDS: undefined, PREVIEW_MODE: undefined });
});

describe("sessions", () => {
  it("stores only the SHA-256 of the token; the cookie is httpOnly, lax, with a 30-day lifetime", async () => {
    const user = await createUser();
    await signedInJar(user);
    const raw = token();
    expect(raw.length).toBeGreaterThanOrEqual(40);
    const rows = await sessionRows(user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(sha256Hex(raw));
    expect(rows[0]!.id).not.toContain(raw);
    const all = JSON.stringify(await db().select().from(schema.sessions));
    expect(all).not.toContain(raw);
    expect(rows[0]!.userAgent).toBe("vitest");
    const opts = currentJar().options.get(COOKIE)!;
    expect(opts).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_ABSOLUTE_MS / 1000 });
    expect(Math.abs(rows[0]!.expiresAt.getTime() - (Date.now() + SESSION_ABSOLUTE_MS))).toBeLessThan(10_000);
    expect(Math.abs(rows[0]!.idleExpiresAt.getTime() - (Date.now() + SESSION_IDLE_MS))).toBeLessThan(10_000);
    expect((await getCurrentUser())?.id).toBe(user.id);
  });

  it("owner sessions last 7 days", async () => {
    const owner = await createUser({ role: "owner" });
    await signedInJar(owner);
    const [row] = await sessionRows(owner.id);
    expect(Math.abs(row!.expiresAt.getTime() - (Date.now() + OWNER_SESSION_ABSOLUTE_MS))).toBeLessThan(10_000);
    expect(currentJar().options.get(COOKIE)!.maxAge).toBe(OWNER_SESSION_ABSOLUTE_MS / 1000);
  });

  it("expires at the absolute lifetime and at the idle timeout", async () => {
    const user = await createUser();
    await signedInJar(user);
    const id = sha256Hex(token());
    await db().update(schema.sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.sessions.id, id));
    expect(await getCurrentUser()).toBeNull();
    await db().update(schema.sessions).set({ expiresAt: new Date(Date.now() + HOUR), idleExpiresAt: new Date(Date.now() - 1000) }).where(eq(schema.sessions.id, id));
    expect(await getCurrentUser()).toBeNull();
    await db().update(schema.sessions).set({ idleExpiresAt: new Date(Date.now() + HOUR) }).where(eq(schema.sessions.id, id));
    expect((await getCurrentUser())?.id).toBe(user.id);
  });

  it("activity renews the idle timeout (at most hourly, never past the absolute expiry)", async () => {
    const user = await createUser();
    await signedInJar(user);
    const id = sha256Hex(token());
    const expiresAt = new Date(Date.now() + 2 * 86_400_000);
    await db().update(schema.sessions).set({ lastSeenAt: new Date(Date.now() - 2 * HOUR), idleExpiresAt: new Date(Date.now() + HOUR), expiresAt }).where(eq(schema.sessions.id, id));
    expect((await getCurrentUser())?.id).toBe(user.id);
    const [row] = await db().select().from(schema.sessions).where(eq(schema.sessions.id, id));
    expect(row!.idleExpiresAt.getTime()).toBe(expiresAt.getTime());
    expect(Date.now() - row!.lastSeenAt.getTime()).toBeLessThan(10_000);
  });

  it("rejects unknown, malformed and missing tokens", async () => {
    await createUser();
    newJar();
    expect(await getCurrentUser()).toBeNull();
    currentJar().set(COOKIE, "short");
    expect(await getCurrentUser()).toBeNull();
    currentJar().set(COOKIE, "a".repeat(43));
    expect(await getCurrentUser()).toBeNull();
    currentJar().set(COOKIE, "a".repeat(200));
    expect(await getCurrentUser()).toBeNull();
    await expect(requireUser()).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("presenting the stored hash instead of the token does not sign in", async () => {
    const user = await createUser();
    await signedInJar(user);
    const hash = sha256Hex(token());
    const jar = newJar();
    jar.set(COOKIE, hash);
    expect(await getCurrentUser()).toBeNull();
  });

  it("destroyAllSessions signs a user out everywhere, and only that user", async () => {
    const user = await createUser();
    const other = await createUser();
    const jars = [await signedInJar(user), await signedInJar(user), await signedInJar(user)];
    const otherJar = await signedInJar(other);
    expect(await sessionRows(user.id)).toHaveLength(3);
    await destroyAllSessions(user.id);
    for (const j of jars) {
      withJar(j);
      expect(await getCurrentUser()).toBeNull();
    }
    withJar(otherJar);
    expect((await getCurrentUser())?.id).toBe(other.id);
  });

  it("destroyCurrentSession deletes the row and the cookie", async () => {
    const user = await createUser();
    const keep = await signedInJar(user);
    await signedInJar(user);
    await destroyCurrentSession();
    expect(currentJar().has(COOKIE)).toBe(false);
    expect(await sessionRows(user.id)).toHaveLength(1);
    withJar(keep);
    expect((await getCurrentUser())?.id).toBe(user.id);
  });

  it("purgeExpiredSessions removes only expired sessions", async () => {
    const user = await createUser();
    await signedInJar(user);
    const live = sha256Hex(token());
    await signedInJar(user);
    const dead = sha256Hex(token());
    await signedInJar(user);
    const idle = sha256Hex(token());
    await db().update(schema.sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.sessions.id, dead));
    await db().update(schema.sessions).set({ idleExpiresAt: new Date(Date.now() - 1000) }).where(eq(schema.sessions.id, idle));
    expect(await purgeExpiredSessions()).toBe(2);
    expect((await sessionRows(user.id)).map((r) => r.id)).toEqual([live]);
  });
});

describe("sign-in", () => {
  it("rotates the session at sign-in (session fixation)", async () => {
    const first = await signInWithProfile(spotify(unique("sp")));
    expect(first.ok).toBe(true);
    const userId = first.ok ? first.userId : "";
    const before = token();
    // The same browser signs in again: the old session is destroyed, a new token is issued.
    const again = await signInWithProfile(spotify(((await db().select().from(schema.identities))[0]!).providerUserId));
    expect(again).toMatchObject({ ok: true, userId, created: false });
    const after = token();
    expect(after).not.toBe(before);
    const rows = await sessionRows(userId);
    expect(rows.map((r) => r.id)).toEqual([sha256Hex(after)]);
    // A planted (attacker-chosen) cookie is replaced too.
    currentJar().set(COOKIE, "planted-token-planted-token-planted-token");
    await signInWithProfile(spotify(((await db().select().from(schema.identities))[0]!).providerUserId));
    expect(token()).not.toBe("planted-token-planted-token-planted-token");
  });

  it("a normal Spotify sign-in never yields the owner role", async () => {
    setEnv({ OWNER_SPOTIFY_USER_IDS: "the-owner-id, second-owner" });
    newJar();
    const res = await signInWithProfile({ ...spotify("someone-else"), demoOwner: true });
    expect(res.ok).toBe(true);
    const [u] = await db().select().from(schema.users).where(eq(schema.users.id, res.ok ? res.userId : ""));
    expect(u!.role).toBe("user");
    expect(u!.isDemo).toBe(false);
    // Signing in again does not promote.
    newJar();
    await signInWithProfile(spotify("someone-else"));
    expect((await db().select().from(schema.users).where(eq(schema.users.id, u!.id)))[0]!.role).toBe("user");
    await expect(requireOwner()).rejects.toMatchObject({ code: "forbidden" });
  });

  it("the owner role comes only from OWNER_SPOTIFY_USER_IDS", async () => {
    setEnv({ OWNER_SPOTIFY_USER_IDS: "the-owner-id,second-owner" });
    newJar();
    const res = await signInWithProfile(spotify("second-owner", "Boss"));
    const [u] = await db().select().from(schema.users).where(eq(schema.users.id, res.ok ? res.userId : ""));
    expect(u!.role).toBe("owner");
    expect((await requireOwner()).id).toBe(u!.id);
    // Without configuration the same id is an ordinary user.
    setEnv({ OWNER_SPOTIFY_USER_IDS: undefined });
    newJar();
    const plain = await signInWithProfile(spotify("the-owner-id"));
    const [p] = await db().select().from(schema.users).where(eq(schema.users.id, plain.ok ? plain.userId : ""));
    expect(p!.role).toBe("user");
    // Added to the configuration later: promoted at the next sign-in, and audited.
    setEnv({ OWNER_SPOTIFY_USER_IDS: "the-owner-id" });
    newJar();
    await signInWithProfile(spotify("the-owner-id"));
    expect((await db().select().from(schema.users).where(eq(schema.users.id, p!.id)))[0]!.role).toBe("owner");
    expect(await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "role.owner_from_config"))).toHaveLength(1);
  });

  it("removing an id from OWNER_SPOTIFY_USER_IDS demotes the account on its next request", async () => {
    setEnv({ OWNER_SPOTIFY_USER_IDS: "former-owner" });
    newJar();
    const res = await signInWithProfile(spotify("former-owner"));
    const id = res.ok ? res.userId : "";
    expect((await requireOwner()).id).toBe(id);
    // Configuration changes while the session is live.
    setEnv({ OWNER_SPOTIFY_USER_IDS: "someone-else" });
    await expect(requireOwner()).rejects.toMatchObject({ code: "forbidden" });
    expect((await db().select().from(schema.users).where(eq(schema.users.id, id)))[0]!.role).toBe("user");
    expect(await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "role.owner_removed"))).toHaveLength(1);
    // And signing in again does not restore it.
    newJar();
    await signInWithProfile(spotify("former-owner"));
    await expect(requireOwner()).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a deployment with no owners configured doesn't rewrite the owner's role; demotion is audited once", async () => {
    setEnv({ OWNER_SPOTIFY_USER_IDS: "boss-id" });
    newJar();
    const res = await signInWithProfile(spotify("boss-id"));
    const id = res.ok ? res.userId : "";
    // A preview deployment sharing the database, without the setting: not an owner here, but not written.
    setEnv({ OWNER_SPOTIFY_USER_IDS: undefined });
    await expect(requireOwner()).rejects.toMatchObject({ code: "forbidden" });
    expect((await db().select().from(schema.users).where(eq(schema.users.id, id)))[0]!.role).toBe("owner");
    // Removed while another owner is configured: demoted once, however many requests see it.
    setEnv({ OWNER_SPOTIFY_USER_IDS: "someone-else" });
    await Promise.all([settleOwnerRole((await db().select().from(schema.users).where(eq(schema.users.id, id)))[0]!), requireOwner().catch(() => null)]);
    newJar();
    await signInWithProfile(spotify("boss-id"));
    expect(await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "role.owner_removed"))).toHaveLength(1);
  });

  it("an owner identity is never linked into a member's account", async () => {
    setEnv({ OWNER_SPOTIFY_USER_IDS: "fresh-owner" });
    newJar();
    const member = await signInWithProfile(spotify("plain-member"));
    expect(member.ok).toBe(true);
    // The same browser (member signed in) completes OAuth as the configured owner id.
    expect(await signInWithProfile(spotify("fresh-owner"))).toEqual({ ok: false, reason: "conflict" });
    expect(await db().select().from(schema.identities).where(eq(schema.identities.providerUserId, "fresh-owner"))).toHaveLength(0);
    expect((await db().select().from(schema.users).where(eq(schema.users.id, member.ok ? member.userId : "")))[0]!.role).toBe("user");
  });

  it("closing new accounts blocks new people but not existing members or the owner", async () => {
    setEnv({ OWNER_SPOTIFY_USER_IDS: "boss" });
    newJar();
    const existing = await signInWithProfile(spotify("member-1"));
    expect(existing.ok).toBe(true);
    await setFlags({ newAccounts: false });
    const usersBefore = (await db().select().from(schema.users)).length;

    newJar();
    expect(await signInWithProfile(spotify("newcomer"))).toEqual({ ok: false, reason: "closed" });
    expect(currentJar().has(COOKIE)).toBe(false);
    expect((await db().select().from(schema.users)).length).toBe(usersBefore);
    expect(await db().select().from(schema.identities).where(eq(schema.identities.providerUserId, "newcomer"))).toHaveLength(0);

    newJar();
    expect(await signInWithProfile(spotify("member-1"))).toMatchObject({ ok: true, created: false });
    newJar();
    expect(await signInWithProfile(spotify("boss"))).toMatchObject({ ok: true, created: true });
  });

  it("while the preview is private, a new account needs a valid invite pass", async () => {
    setEnv({ PREVIEW_MODE: "private" });
    newJar();
    expect(await signInWithProfile(spotify("stranger"))).toEqual({ ok: false, reason: "preview" });
    expect(await db().select().from(schema.users)).toHaveLength(0);

    const [invite] = await db().insert(schema.previewInvites).values({ codeHash: "e".repeat(64), label: "x" }).returning();
    newJar();
    await setPreviewPass(`invite:${invite!.id}`);
    expect(await signInWithProfile(spotify("invited"))).toMatchObject({ ok: true, created: true });

    await db().update(schema.previewInvites).set({ revokedAt: new Date() }).where(eq(schema.previewInvites.id, invite!.id));
    newJar();
    await setPreviewPass(`invite:${invite!.id}`);
    expect(await signInWithProfile(spotify("too-late"))).toEqual({ ok: false, reason: "preview" });
    // A forged pass (wrong signature) is ignored.
    newJar();
    currentJar().set("ai_preview", "eyJleHAiOjk5OTk5OTk5OTk5OTksInNyYyI6InVzZXI6eCJ9.forged");
    expect(await signInWithProfile(spotify("forger"))).toEqual({ ok: false, reason: "preview" });
    // Members who already have access still get in.
    newJar();
    expect(await signInWithProfile(spotify("invited"))).toMatchObject({ ok: true, created: false });
  });

  it("refuses to link an identity that belongs to a different account", async () => {
    newJar();
    const a = await signInWithProfile(spotify("person-a"));
    newJar();
    await signInWithProfile(spotify("person-b"));
    // Signed in as B, a callback for A's identity must not switch or merge accounts.
    const res = await signInWithProfile(spotify("person-a"));
    expect(res).toEqual({ ok: false, reason: "conflict" });
    expect(a.ok).toBe(true);
  });
});

describe("page guards", () => {
  it("requirePageUser redirects signed-out visitors to sign-in with the next path", async () => {
    newJar();
    const err = await requirePageUser("/playlists").catch((e) => e);
    expect(err).toBeInstanceOf(RedirectError);
    expect((err as RedirectError).url).toBe("/signin?next=%2Fplaylists");
  });

  it("requirePageOwner redirects members home and records the denial", async () => {
    const user = await createUser();
    await signedInJar(user);
    const err = await requirePageOwner().catch((e) => e);
    expect((err as RedirectError).url).toBe("/");
    expect(await db().select().from(schema.securityEvents).where(eq(schema.securityEvents.kind, "admin_denied"))).toHaveLength(1);
    newJar();
    expect(((await requirePageOwner().catch((e) => e)) as RedirectError).url).toBe("/signin?next=/admin");
    const owner = await createUser({ role: "owner" });
    await signedInJar(owner);
    expect((await requirePageOwner()).id).toBe(owner.id);
  });

  it("createSession sets the cookie only in the active jar", async () => {
    const user = await createUser();
    const jar = newJar();
    await createSession(user.id, "user");
    expect(jar.has(COOKIE)).toBe(true);
  });
});

describe("age eligibility (Terms §2)", () => {
  it("no account is created without the 16+ confirmation", async () => {
    newJar();
    expect(await signInWithProfile({ ...spotify("young"), ageConfirmed: false })).toEqual({ ok: false, reason: "age" });
    expect(await db().select().from(schema.identities).where(eq(schema.identities.providerUserId, "young"))).toHaveLength(0);
    const ok = await signInWithProfile(spotify("young"));
    expect(ok).toMatchObject({ ok: true, created: true });
    const [u] = await db().select().from(schema.users).where(eq(schema.users.id, ok.ok ? ok.userId : ""));
    expect(u!.ageConfirmedAt).not.toBeNull();
  });

  it("a confirmed account signs in again without ticking the box (reconnecting)", async () => {
    newJar();
    await signInWithProfile(spotify("returning"));
    newJar();
    expect(await signInWithProfile({ ...spotify("returning"), ageConfirmed: false })).toMatchObject({ ok: true, created: false });
  });

  it("an older account without a confirmation must confirm at its next sign-in", async () => {
    newJar();
    const first = await signInWithProfile(spotify("legacy"));
    const id = first.ok ? first.userId : "";
    await db().update(schema.users).set({ ageConfirmedAt: null }).where(eq(schema.users.id, id));
    newJar();
    expect(await signInWithProfile({ ...spotify("legacy"), ageConfirmed: false })).toEqual({ ok: false, reason: "age" });
    expect(await signInWithProfile(spotify("legacy"))).toMatchObject({ ok: true });
    expect((await db().select().from(schema.users).where(eq(schema.users.id, id)))[0]!.ageConfirmedAt).not.toBeNull();
  });

  it("an unconfirmed session is sent to confirm, its member actions refuse, and it can still delete itself", async () => {
    const user = await createUser();
    await db().update(schema.users).set({ ageConfirmedAt: null }).where(eq(schema.users.id, user.id));
    await signedInJar(user);
    expect(((await requirePageUser("/playlists").catch((e) => e)) as RedirectError).url).toBe("/confirm-age?next=%2Fplaylists");
    const { updatePreferencesAction, confirmAgeAction, deleteAccountAction } = await import("@/server/actions/account");
    expect(await updatePreferencesAction({ explicit: "avoid" })).toMatchObject({ ok: false, code: "age" });
    // The guest-capable create actions refuse it too, rather than serving it as a member.
    const { searchCatalogAction } = await import("@/server/actions/create");
    expect(await searchCatalogAction("night", ["playlist"])).toMatchObject({ ok: false, code: "age" });
    expect(await confirmAgeAction({ confirm: false })).toMatchObject({ ok: false });
    expect(await confirmAgeAction({ confirm: true })).toEqual({ ok: true, data: null });
    expect((await requirePageUser("/playlists")).id).toBe(user.id);
    // And deletion works for an unconfirmed account (someone under 16 must be able to leave).
    const other = await createUser();
    await db().update(schema.users).set({ ageConfirmedAt: null }).where(eq(schema.users.id, other.id));
    await signedInJar(other);
    // It answers with the redirect to the home page (src/server/actions/account.ts, leaveForHome).
    expect(((await deleteAccountAction({ confirm: "DELETE" }).catch((e) => e)) as RedirectError).url).toBe("/");
    expect(await db().select().from(schema.users).where(eq(schema.users.id, other.id))).toHaveLength(0);
  });
});

