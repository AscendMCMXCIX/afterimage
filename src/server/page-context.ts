import "server-only";
import { and, count, eq, isNull, ne } from "drizzle-orm";
import { cache } from "react";
import { db, schema, withDbRetry } from "./db";
import { getCurrentUser } from "./auth/session";
import { allowanceFor } from "./allowances";
import { activeProvider, connectionFor } from "./providers";
import { unreadNotificationCount } from "./notifications";

/** What every page's shell needs. Display only: each page enforces its own access. */
export const pageContext = cache(() => withDbRetry(loadPageContext));

async function loadPageContext() {
  const user = await getCurrentUser();
  const provider = activeProvider();
  if (!user) return { user: null, provider, shellUser: null, unseenRuns: 0, ownerNotices: 0, allowance: await allowanceFor(null), connection: null };
  const [allowance, connection, unseen, ownerNotices] = await Promise.all([
    allowanceFor(user),
    connectionFor(user.id),
    db()
      .select({ n: count() })
      .from(schema.refreshRuns)
      .where(and(eq(schema.refreshRuns.userId, user.id), isNull(schema.refreshRuns.seenAt), ne(schema.refreshRuns.status, "running"))),
    // Only the owner's shell shows the count (the role is settled against configuration above).
    user.role === "owner" ? unreadNotificationCount().catch(() => 0) : Promise.resolve(0),
  ]);
  return {
    user,
    provider,
    allowance,
    connection,
    unseenRuns: Number(unseen[0]?.n ?? 0),
    ownerNotices,
    shellUser: { displayName: user.displayName, avatarUrl: user.avatarUrl, isOwner: user.role === "owner", role: user.role === "owner" ? "Owner" : "Member" },
  };
}
