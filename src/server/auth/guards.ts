import "server-only";
import { redirect } from "next/navigation";
import { getCurrentUser, type SessionUser } from "./session";
import { recordSecurityEvent } from "../audit";

export class AuthError extends Error {
  constructor(public readonly code: "unauthenticated" | "forbidden" | "age" | "session_changed") {
    super(
      code === "unauthenticated"
        ? "Sign in to continue."
        : code === "age"
          ? "Please confirm you're 16 or older first (Account → confirm your age)."
          : code === "session_changed"
            ? "This page was opened by another account. Reload it to carry on as the account that's signed in now."
            : "You don't have permission to do that.",
    );
  }
}

/** For server actions and route handlers: the signed-in user, or an AuthError. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("unauthenticated");
  // Age eligibility (Terms §2): accounts from before the confirmation existed confirm once.
  if (!user.ageConfirmedAt) throw new AuthError("age");
  return user;
}

/**
 * The signed-in user, before the age confirmation: only for what such an account must always be
 * able to do (confirm its age, disconnect, delete itself, sign out everywhere).
 */
export async function requireSession(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("unauthenticated");
  return user;
}

/** For owner-only server actions and route handlers. Denials are recorded as security events. */
export async function requireOwner(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("unauthenticated");
  if (user.role !== "owner") {
    await recordSecurityEvent("admin_denied", { userId: user.id });
    throw new AuthError("forbidden");
  }
  if (!user.ageConfirmedAt) throw new AuthError("age");
  return user;
}

/** For pages: redirect to sign-in instead of throwing. Every member page calls this itself. */
export async function requirePageUser(next: string): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(next)}`);
  if (!user.ageConfirmedAt) redirect(`/confirm-age?next=${encodeURIComponent(next)}`);
  return user;
}

export async function requirePageOwner(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/signin?next=/admin`);
  if (user.role !== "owner") {
    await recordSecurityEvent("admin_denied", { userId: user.id, details: { page: true } });
    redirect("/");
  }
  if (!user.ageConfirmedAt) redirect(`/confirm-age?next=/admin`);
  return user;
}
