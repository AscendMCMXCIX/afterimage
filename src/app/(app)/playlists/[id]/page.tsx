import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { requirePageUser } from "@/server/auth/guards";
import { db, schema } from "@/server/db";
import { currentItems, getOwnedPlaylist, listVersions, NotFoundError } from "@/server/playlists";
import { pageContext } from "@/server/page-context";
import { uuid } from "@/lib/validation";
import { buildIdentity } from "@/engine/operations";
import { formatDateTime, formatDuration, plural, relativeTime } from "@/lib/format";
import { totalDuration } from "@/lib/editor-ops";
import { Badge, Notice } from "@/components/ui/misc";
import { Editor } from "@/components/editor/editor";
import { SyncButton } from "@/components/playlist/sync-button";
import { ModesPanel } from "@/components/playlist/modes-panel";
import { AutomationPanel } from "@/components/playlist/automation-panel";
import { HistoryPanel } from "@/components/playlist/history-panel";
import { DeletePlaylist } from "@/components/playlist/delete-playlist";
import { cn } from "@/lib/cn";

export const metadata: Metadata = { title: "Playlist" };

const TABS = [
  { id: "tracks", label: "Tracks" },
  { id: "refresh", label: "Refresh" },
  { id: "automation", label: "Automation" },
  { id: "history", label: "History" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export default async function PlaylistPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; saved?: string }> }) {
  const { id } = await params;
  const user = await requirePageUser(`/playlists/${id}`);
  if (!uuid.safeParse(id).success) notFound();
  const sp = await searchParams;
  const tab: Tab = (TABS.find((t) => t.id === sp.tab)?.id ?? "tracks") as Tab;

  let playlist;
  try {
    playlist = await getOwnedPlaylist(user.id, id);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  const [items, ctx, automationRows] = await Promise.all([currentItems(playlist), pageContext(), db().select().from(schema.automations).where(eq(schema.automations.playlistId, playlist.id)).limit(1)]);
  const automation = automationRows[0] ?? null;
  const tz = user.timezone || "UTC";
  const linked = !!playlist.providerPlaylistId;
  const identity = playlist.identity ?? buildIdentity(items, null);
  const automated = automation?.enabled && !automation.paused;
  const spotifyUrl = linked && playlist.provider === "spotify" ? `https://open.spotify.com/playlist/${encodeURIComponent(playlist.providerPlaylistId!)}` : null;

  return (
    <>
      <header className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <Link href="/playlists" className="label-text hover:text-fg">
            Playlists
          </Link>
          <h1 className="mt-1 truncate text-xl font-semibold tracking-tight text-fg sm:text-2xl">{playlist.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-subtle">
            <span className="tabular">
              {plural(items.length, "track")} · {formatDuration(totalDuration(items))}
            </span>
            {playlist.origin === "imported" ? <Badge>Imported</Badge> : null}
            {linked ? <Badge tone="info">{playlist.provider === "demo" ? "On demo library" : "On Spotify"}</Badge> : <Badge>Only in AFTERIMAGE</Badge>}
            {automated ? <Badge tone="accent">Auto-refresh</Badge> : automation?.enabled && automation.paused ? <Badge tone="warn">Paused</Badge> : null}
            {playlist.lastSyncedAt ? <span>Synced {relativeTime(playlist.lastSyncedAt)}</span> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {spotifyUrl ? (
            <a href={spotifyUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-fg-subtle underline-offset-2 hover:text-fg hover:underline">
              Open in Spotify
            </a>
          ) : null}
          <SyncButton playlistId={playlist.id} linked={linked} origin={playlist.origin} disabled={items.length === 0 || !ctx.connection} providerName={playlist.provider === "demo" || ctx.provider === "demo" ? "the demo library" : "Spotify"} />
        </div>
      </header>

      {sp.saved ? (
        <div className="mb-4">
          <Notice tone="good" title="Saved to your library">
            {linked ? "It's linked to Spotify." : "Save it to Spotify when you're ready; then you can turn on automatic refreshes."}
          </Notice>
        </div>
      ) : null}
      {!ctx.connection ? (
        <div className="mb-4">
          <Notice tone="warn" title="Spotify isn't connected">
            Reconnect Spotify from <Link href="/settings" className="underline">Account</Link> to sync, import and refresh playlists.
          </Notice>
        </div>
      ) : null}
      {automation?.lastStatus && /reconnect|Paused after/i.test(automation.lastStatus) ? (
        <div className="mb-4">
          <Notice tone="warn" title="Automation needs attention">
            {automation.lastStatus}
          </Notice>
        </div>
      ) : null}

      <nav aria-label="Playlist sections" className="-mx-4 mb-5 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
        <ul className="flex gap-1">
          {TABS.map((t) => (
            <li key={t.id}>
              <Link href={t.id === "tracks" ? `/playlists/${playlist.id}` : `/playlists/${playlist.id}?tab=${t.id}`} aria-current={tab === t.id ? "page" : undefined} scroll={false} className={cn("relative inline-flex h-10 items-center px-3 text-sm transition-colors", tab === t.id ? "text-fg after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:rounded-full after:bg-accent" : "text-fg-subtle hover:text-fg")}>
                {t.label}
                {t.id === "automation" && automated && automation?.nextRunAt ? <span className="sr-only"> (on)</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {tab === "tracks" ? (
        <Editor key={playlist.currentVersion} mode="saved" playlistId={playlist.id} version={playlist.currentVersion} linked={linked} name={playlist.name} description={playlist.description} targetDurationMs={playlist.targetDurationMs} items={items} identity={identity} provider={playlist.provider ?? ctx.provider ?? "demo"} maxDurationMinutes={ctx.entitlement.limits.maxDurationMinutes} signedIn />
      ) : null}
      {tab === "refresh" ? <ModesPanel playlistId={playlist.id} origin={playlist.origin} linked={linked} /> : null}
      {tab === "automation" ? (
        <AutomationPanel
          playlistId={playlist.id}
          linked={linked}
          automation={automation ? { enabled: automation.enabled, paused: automation.paused, frequency: automation.frequency, daysOfWeek: automation.daysOfWeek, timeOfDay: automation.timeOfDay, timezone: automation.timezone, rotationPercent: automation.rotationPercent, onExternalChange: automation.onExternalChange, nextRunAt: automation.nextRunAt?.toISOString() ?? null, lastRunAt: automation.lastRunAt?.toISOString() ?? null, lastStatus: automation.lastStatus } : null}
          plan={{ frequency: ctx.entitlement.unlimited ? "daily" : ctx.entitlement.limits.automationFrequency, label: ctx.shellUser?.plan ?? "" }}
          userTimezone={tz}
        />
      ) : null}
      {tab === "history" ? <HistoryTab playlistId={playlist.id} currentVersion={playlist.currentVersion} tz={tz} /> : null}

      <div className="mt-10 border-t border-border pt-5">
        <DeletePlaylist playlistId={playlist.id} name={playlist.name} linked={linked} />
      </div>
      <p className="mt-4 text-xs text-fg-subtle">Created {formatDateTime(playlist.createdAt, tz)}</p>
    </>
  );
}

async function HistoryTab({ playlistId, currentVersion, tz }: { playlistId: string; currentVersion: number; tz: string }) {
  const [versions, runs] = await Promise.all([
    listVersions(playlistId),
    db().select().from(schema.refreshRuns).where(eq(schema.refreshRuns.playlistId, playlistId)).orderBy(desc(schema.refreshRuns.startedAt)).limit(50),
  ]);
  return (
    <HistoryPanel
      playlistId={playlistId}
      currentVersion={currentVersion}
      tz={tz}
      versions={versions.map((v) => ({ version: v.version, reason: v.reason, author: v.author, note: v.note, createdAt: v.createdAt.toISOString(), trackCount: Number(v.trackCount) }))}
      runs={runs.map((r) => ({ id: r.id, trigger: r.trigger, status: r.status, startedAt: r.startedAt.toISOString(), added: r.added, removed: r.removed, message: r.message, toVersion: r.toVersion, externalChangeDetected: r.externalChangeDetected }))}
    />
  );
}
