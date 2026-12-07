import { AppShell } from "@/components/shell/app-shell";
import { pageContext } from "@/server/page-context";
import { getFeatureFlags } from "@/server/settings";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [ctx, flags] = await Promise.all([pageContext(), getFeatureFlags()]);
  return (
    <AppShell user={ctx.shellUser} provider={ctx.provider} unseenRuns={ctx.unseenRuns} ownerNotices={ctx.ownerNotices}>
      {flags.maintenanceMessage ? (
        <p role="status" className="mb-5 rounded-panel border border-warn/35 bg-surface-2 px-4 py-3 text-sm text-fg-muted">
          {flags.maintenanceMessage}
        </p>
      ) : null}
      {children}
    </AppShell>
  );
}
