import type { Metadata } from "next";
import { AppLink } from "@/components/shell/app-link";
import { requirePageUser } from "@/server/auth/guards";
import { listPlaylists } from "@/server/playlists";
import { pageContext } from "@/server/page-context";
import { formatDateTime, formatDuration, plural, relativeTime } from "@/lib/format";
import { Artwork, Badge, EmptyState, PageHeader } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";
import { PlaylistLink } from "@/components/playlist/playlist-link";

export const metadata: Metadata = { title: "Playlists" };

export default async function PlaylistsPage() {
  const user = await requirePageUser("/playlists");
  const [rows, ctx] = await Promise.all([listPlaylists(user.id), pageContext()]);
  const limit = ctx.allowance.unlimited ? null : ctx.allowance.limits.savedPlaylists;
  const tz = user.timezone || "UTC";
  return (
    <>
      <PageHeader
        title="Playlists"
        description={limit === null ? plural(rows.length, "playlist") : `${rows.length} of ${limit} playlists`}
        actions={
          <>
            <AppLink href="/import" className={buttonClass("secondary")}>
              Import
            </AppLink>
            <AppLink href="/create" className={buttonClass("primary")}>
              Create
            </AppLink>
          </>
        }
      />
      {rows.length === 0 ? (
        <EmptyState title="No playlists yet" action={<AppLink href="/create" className={buttonClass("primary")}>Create a playlist</AppLink>}>
          Create one from artists, tracks, genres or a mood, or import a playlist you already have on Spotify to optimise it or keep it fresh.
        </EmptyState>
      ) : (
        <ul className="panel divide-y divide-border p-0" data-testid="playlist-list">
          {rows.map((p) => {
            const automated = p.automationEnabled && !p.automationPaused;
            const summary = `${plural(Number(p.trackCount), "track")} · ${formatDuration(Number(p.durationMs))}`;
            return (
              <li key={p.id}>
                <PlaylistLink id={p.id} name={p.name} summary={summary}>
                  <Artwork src={p.artwork} alt="" size={48} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fg">{p.name}</p>
                    <p className="truncate text-xs text-fg-subtle">
                      {summary}
                      <span className="hidden sm:inline"> · edited {relativeTime(p.updatedAt)}</span>
                    </p>
                    {automated && p.nextRunAt ? <p className="mt-0.5 truncate text-xs text-fg-subtle sm:hidden">Next refresh {formatDateTime(p.nextRunAt, tz)}</p> : null}
                  </div>
                  <div className="hidden shrink-0 flex-col items-end gap-1 text-right sm:flex">
                    <div className="flex gap-1.5">
                      {p.origin === "imported" ? <Badge>Imported</Badge> : null}
                      {p.providerPlaylistId ? <Badge tone="info">On Spotify</Badge> : null}
                      {automated ? <Badge tone="accent">Auto-refresh</Badge> : p.automationEnabled && p.automationPaused ? <Badge tone="warn">Paused</Badge> : null}
                    </div>
                    {automated && p.nextRunAt ? <span className="text-xs text-fg-subtle">Next {formatDateTime(p.nextRunAt, tz)}</span> : null}
                  </div>
                  {automated ? <span className="h-2 w-2 shrink-0 rounded-full bg-accent sm:hidden" aria-label="Auto-refresh on" /> : null}
                </PlaylistLink>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
