import "server-only";
import { and, count, eq, isNull, ne } from "drizzle-orm";
import { cache } from "react";
import { db, schema } from "./db";
import { getCurrentUser } from "./auth/session";
import { entitlementFor } from "./entitlements";
import { activeProvider, connectionFor } from "./providers";
import { PLAN_LABEL } from "@/lib/plans";

/** What every page's shell needs. Display only: each page enforces its own access. */
export const pageContext = cache(async () => {
  const user = await getCurrentUser();
  const provider = activeProvider();
  if (!user) return { user: null, provider, shellUser: null, unseenRuns: 0, entitlement: await entitlementFor(null), connection: null };
  const [ent, connection, unseen] = await Promise.all([
    entitlementFor(user),
    connectionFor(user.id),
    db()
      .select({ n: count() })
      .from(schema.refreshRuns)
      .where(and(eq(schema.refreshRuns.userId, user.id), isNull(schema.refreshRuns.seenAt), ne(schema.refreshRuns.status, "running"))),
  ]);
  const planLabel = user.role === "owner" ? "Owner" : ent.grant?.source === "complimentary" ? `${PLAN_LABEL.pro} (complimentary)` : PLAN_LABEL[ent.plan];
  return {
    user,
    provider,
    entitlement: ent,
    connection,
    unseenRuns: Number(unseen[0]?.n ?? 0),
    shellUser: { displayName: user.displayName, avatarUrl: user.avatarUrl, isOwner: user.role === "owner", plan: planLabel },
  };
});
