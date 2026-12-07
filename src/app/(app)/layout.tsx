import { AppShell } from "@/components/shell/app-shell";
import { pageContext } from "@/server/page-context";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await pageContext();
  return (
    <AppShell user={ctx.shellUser} provider={ctx.provider} unseenRuns={ctx.unseenRuns}>
      {children}
    </AppShell>
  );
}
