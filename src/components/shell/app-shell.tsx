import { AppLink } from "@/components/shell/app-link";
import { BrandMark, Wordmark } from "@/components/brand";
import { SidebarLinks, TabBarLinks, type NavItem } from "./nav-links";
import { Badge } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toaster";
import { OpeningBoundary } from "@/components/playlist/opening-boundary";
import { ConnectionStatus } from "./connection-status";
import { ResumeGeneration } from "@/components/create/resume-generation";

export interface ShellUser {
  displayName: string;
  avatarUrl: string | null;
  isOwner: boolean;
  /** "Owner" or "Member": the account's role, shown under the name. */
  role: string;
}

export function AppShell({ user, provider, unseenRuns = 0, ownerNotices = 0, localOwner = null, children }: { user: ShellUser | null; provider: "spotify" | "demo" | null; unseenRuns?: number; ownerNotices?: number; /** The tag work kept in this browser is stored under (src/server/crypto.ts → localWorkOwner); null when signed out. */ localOwner?: string | null; children: React.ReactNode }) {
  const items: NavItem[] = [
    { href: "/", label: "Home", icon: "home" },
    { href: "/create", label: "Create", icon: "create" },
    { href: "/playlists", label: "Playlists", icon: "playlists" },
    { href: "/import", label: "Import", icon: "import" },
  ];
  const secondary: NavItem[] = [{ href: "/settings", label: user ? "Account" : "Settings", icon: "settings" }];
  const admin: NavItem = { href: "/admin", label: "Admin", icon: "admin", badge: ownerNotices, badgeLabel: `${ownerNotices} new owner ${ownerNotices === 1 ? "notice" : "notices"}` };
  if (user?.isOwner) secondary.push(admin);
  const tabs: NavItem[] = [items[0]!, items[1]!, items[2]!, { href: "/settings", label: "Account", icon: "settings" }, ...(user?.isOwner ? [admin] : [])];

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[var(--nav-width)_1fr]">
      <ConnectionStatus />
      <Toaster />
      <ResumeGeneration owner={user ? localOwner : null} />
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface-2 focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border bg-chrome px-3 py-5 lg:flex">
        <AppLink href="/" className="mb-8 flex items-center gap-2.5 px-3" aria-label="AFTERIMAGE home">
          <BrandMark />
          <Wordmark subtitle />
        </AppLink>
        <nav aria-label="Primary" className="flex flex-1 flex-col justify-between">
          <SidebarLinks items={items} />
          <div className="flex flex-col gap-3">
            <SidebarLinks items={secondary} />
            <AccountBlock user={user} provider={provider} unseenRuns={unseenRuns} />
          </div>
        </nav>
      </aside>

      <header className="sticky top-0 z-30 flex items-end justify-between border-b border-border bg-chrome/95 px-4 pb-2.5 backdrop-blur lg:hidden" style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}>
        <AppLink href="/" className="flex items-center gap-2 py-1" aria-label="AFTERIMAGE home">
          <BrandMark size={20} />
          <Wordmark />
        </AppLink>
        <div className="flex items-center gap-2">
          {provider === "demo" ? <Badge tone="warn">Demo</Badge> : null}
          {user ? (
            unseenRuns > 0 ? (
              <AppLink href="/playlists" className="text-xs text-accent">
                {unseenRuns} new refresh{unseenRuns === 1 ? "" : "es"}
              </AppLink>
            ) : null
          ) : (
            <AppLink href="/signin" className={buttonClass("secondary", "sm")}>
              Sign in
            </AppLink>
          )}
        </div>
      </header>

      <main id="main" className="min-w-0 px-4 pt-5 sm:px-6 lg:px-10 lg:pb-12 lg:pt-8" style={{ paddingBottom: "calc(var(--tabbar-height) + env(safe-area-inset-bottom) + 1.5rem)" }}>
        <div className="mx-auto w-full max-w-[var(--content-max)]">
          <OpeningBoundary>{children}</OpeningBoundary>
        </div>
      </main>

      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-chrome/95 backdrop-blur lg:hidden" style={{ height: "calc(var(--tabbar-height) + env(safe-area-inset-bottom))", paddingBottom: "env(safe-area-inset-bottom)" }}>
        <TabBarLinks items={tabs} />
      </nav>
    </div>
  );
}

function AccountBlock({ user, provider, unseenRuns }: { user: ShellUser | null; provider: "spotify" | "demo" | null; unseenRuns: number }) {
  return (
    <div className="rounded-panel border border-border bg-surface p-3">
      {user ? (
        <div className="flex items-center gap-3">
          {user.avatarUrl ? (
            <img src={user.avatarUrl} alt="" width={28} height={28} className="h-7 w-7 rounded-full object-cover" referrerPolicy="no-referrer" />
          ) : (
            <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-3 text-xs font-semibold text-fg-muted">
              {user.displayName.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-fg">{user.displayName}</p>
            <p className="truncate text-xs text-fg-subtle">{user.role}</p>
          </div>
          {unseenRuns > 0 ? <Badge tone="accent">{unseenRuns} new</Badge> : null}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-fg-subtle">You&apos;re browsing as a guest. Sign in to save playlists and automate refreshes.</p>
          <AppLink href="/signin" className={buttonClass("secondary", "sm", "justify-center")}>
            Sign in
          </AppLink>
        </div>
      )}
      {provider === "demo" ? <p className="mt-2 text-2xs text-warn">Demo mode: fictional catalogue, simulated music service.</p> : null}
    </div>
  );
}
