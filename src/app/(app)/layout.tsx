import { AppShell } from "@/components/shell/app-shell";
import { pageContext } from "@/server/page-context";
import { getFeatureFlags } from "@/server/settings";
import { reconnectDue } from "@/lib/reconnect";
import { formatDate } from "@/lib/format";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [ctx, flags] = await Promise.all([pageContext(), getFeatureFlags()]);
  const reconnectBy = reconnectDue(ctx.connection);
  return (
    <AppShell user={ctx.shellUser} provider={ctx.provider} unseenRuns={ctx.unseenRuns} ownerNotices={ctx.ownerNotices}>
      {flags.maintenanceMessage ? (
        <p role="status" className="mb-5 rounded-panel border border-warn/35 bg-surface-2 px-4 py-3 text-sm text-fg-muted">
          {flags.maintenanceMessage}
        </p>
      ) : null}
      {reconnectBy && ctx.user ? (
        <p role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-warn/35 bg-surface-2 px-4 py-3 text-sm text-fg-muted">
          <span>
            {reconnectBy.getTime() > Date.now() ? `Your Spotify connection runs out on ${formatDate(reconnectBy, ctx.user.timezone)}.` : "Your Spotify connection has run out."} Reconnect to keep automated refreshes running.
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
