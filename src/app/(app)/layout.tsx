import { AppShell } from "@/components/shell/app-shell";
import { pageContext } from "@/server/page-context";
import { getFeatureFlags } from "@/server/settings";
import { reconnectDue } from "@/lib/reconnect";
import { formatDate } from "@/lib/format";
import { localWorkOwner } from "@/server/crypto";
import { ImportQueueResume } from "@/components/playlist/import-queue-resume";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [ctx, flags] = await Promise.all([pageContext(), getFeatureFlags()]);
  const reconnect = reconnectDue(ctx.connection);
  const owner = ctx.user ? localWorkOwner(ctx.user.id) : null;
  return (
    <AppShell user={ctx.shellUser} provider={ctx.provider} unseenRuns={ctx.unseenRuns} ownerNotices={ctx.ownerNotices} localOwner={owner}>
      {/* Unfinished imports stored in this browser carry on from any page. */}
      {owner ? <ImportQueueResume owner={owner} /> : null}
      {flags.maintenanceMessage ? (
        <p role="status" className="mb-5 rounded-panel border border-warn/35 bg-surface-2 px-4 py-3 text-sm text-fg-muted">
          {flags.maintenanceMessage}
        </p>
      ) : null}
      {reconnect && ctx.user ? (
        <p role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-warn/35 bg-surface-2 px-4 py-3 text-sm text-fg-muted">
          <span>
            {reconnect.expired ? "Your Spotify connection has run out." : `Your Spotify connection runs out on ${formatDate(reconnect.expires, ctx.user.timezone)}.`} Reconnect to keep automated refreshes running.
          </span>
          <a href="/api/auth/spotify?next=/settings" className="font-medium text-accent underline-offset-2 hover:underline">
            Reconnect Spotify
          </a>
        </p>
      ) : null}
      {children}
    </AppShell>
  );
}
