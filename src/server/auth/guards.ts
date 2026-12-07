import "server-only";
import { redirect } from "next/navigation";
import { getCurrentUser, type SessionUser } from "./session";
import { recordSecurityEvent } from "../audit";

export class AuthError extends Error {
  constructor(public readonly code: "unauthenticated" | "forbidden") {
    super(code === "unauthenticated" ? "Sign in to continue." : "You don't have permission to do that.");
  }
}

/** For server actions and route handlers: the signed-in user, or an AuthError. */
export async function requireUser(): Promise<SessionUser> {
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
  return user;
}

/** For pages: redirect to sign-in instead of throwing. Every member page calls this itself. */
export async function requirePageUser(next: string): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(next)}`);
  return user;
}

export async function requirePageOwner(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/signin?next=/admin`);
  if (user.role !== "owner") {
    await recordSecurityEvent("admin_denied", { userId: user.id, details: { page: true } });
    redirect("/");
  }
  return user;
}
