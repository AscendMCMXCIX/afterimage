import { NextResponse } from "next/server";
import { destroyCurrentSession, getCurrentUser } from "@/server/auth/session";
import { assertSameOrigin } from "@/server/auth/origin";
import { recordSecurityEvent } from "@/server/audit";
import { env } from "@/server/env";

export async function POST(request: Request) {
  if (!(await assertSameOrigin(request))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const user = await getCurrentUser();
  await destroyCurrentSession();
  if (user) await recordSecurityEvent("signout", { userId: user.id });
  return NextResponse.redirect(new URL("/", env().APP_URL), 303);
}
