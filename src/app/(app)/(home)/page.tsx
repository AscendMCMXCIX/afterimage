import { AppLink } from "@/components/shell/app-link";
import { PlaylistLink } from "@/components/playlist/playlist-link";
import { and, asc, desc, eq, gt, isNotNull } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { pageContext } from "@/server/page-context";
import { listPlaylists } from "@/server/playlists";
import { formatDateTime, formatDuration, plural, relativeTime } from "@/lib/format";
import { Artwork, Badge, EmptyState } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";

/** Home: for guests, what AFTERIMAGE does; for members, their library at a glance. */
export default async function HomePage() {
  const { user, provider } = await pageContext();
  if (!user) return <Welcome demo={provider === "demo"} />;

  const tz = user.timezone || "UTC";
  const [playlists, upcoming, runs] = await Promise.all([
    listPlaylists(user.id),
    db()
      .select({ playlistId: schema.automations.playlistId, nextRunAt: schema.automations.nextRunAt, name: schema.playlists.name })
      .from(schema.automations)
      .innerJoin(schema.playlists, eq(schema.playlists.id, schema.automations.playlistId))
      .where(and(eq(schema.automations.userId, user.id), eq(schema.automations.enabled, true), eq(schema.automations.paused, false), isNotNull(schema.automations.nextRunAt), gt(schema.automations.nextRunAt, new Date())))
      .orderBy(asc(schema.automations.nextRunAt))
      .limit(5),
    db()
      .select({ id: schema.refreshRuns.id, playlistId: schema.refreshRuns.playlistId, name: schema.playlists.name, status: schema.refreshRuns.status, added: schema.refreshRuns.added, removed: schema.refreshRuns.removed, startedAt: schema.refreshRuns.startedAt, message: schema.refreshRuns.message })
      .from(schema.refreshRuns)
      .innerJoin(schema.playlists, eq(schema.playlists.id, schema.refreshRuns.playlistId))
      .where(eq(schema.refreshRuns.userId, user.id))
      .orderBy(desc(schema.refreshRuns.startedAt))
      .limit(5),
  ]);

  return (
    <>
      <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">Welcome back{user.displayName ? `, ${user.displayName.split(" ")[0]}` : ""}</h1>
          <p className="mt-1 text-sm text-fg-subtle">
            {plural(playlists.length, "playlist")}
            {upcoming.length ? ` · ${plural(upcoming.length, "refresh", "refreshes")} scheduled` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <AppLink href="/import" className={buttonClass("secondary")}>
            Import
          </AppLink>
          <AppLink href="/create" className={buttonClass("primary")}>
            Create a playlist
          </AppLink>
        </div>
      </header>

      {playlists.length === 0 ? (
        <EmptyState title="Start with a playlist" action={<AppLink href="/create" className={buttonClass("primary")}>Create a playlist</AppLink>}>
          Build one from artists, tracks, genres or a mood, or import one of your Spotify playlists to optimise it and keep it fresh automatically.
        </EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <section aria-labelledby="recent">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 id="recent" className="label-text">
                Recently edited
              </h2>
              <AppLink href="/playlists" className="text-sm text-fg-subtle hover:text-fg">
                All playlists
              </AppLink>
            </div>
            <ul className="panel divide-y divide-border p-0">
              {playlists.slice(0, 6).map((p) => {
                const summary = `${plural(Number(p.trackCount), "track")} · ${formatDuration(Number(p.durationMs))}`;
                return (
                  <li key={p.id}>
                    <PlaylistLink id={p.id} name={p.name} summary={summary} className="sm:gap-3">
                      <Artwork src={p.artwork} alt="" size={44} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-fg">{p.name}</p>
                        <p className="truncate text-xs text-fg-subtle">
                          {summary} · {relativeTime(p.updatedAt)}
                        </p>
                      </div>
                      {p.automationEnabled && !p.automationPaused ? <Badge tone="accent">Auto</Badge> : null}
                    </PlaylistLink>
                  </li>
                );
              })}
            </ul>
          </section>
          <div className="flex flex-col gap-6">
            <section aria-labelledby="upcoming" className="panel p-4">
              <h2 id="upcoming" className="label-text">
                Next refreshes
              </h2>
              {upcoming.length === 0 ? (
                <p className="mt-2 text-sm text-fg-subtle">None scheduled. Open a playlist saved to Spotify and turn on automation.</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {upcoming.map((u) => (
                    <li key={u.playlistId} className="text-sm">
                      <PlaylistLink id={u.playlistId} name={u.name} tab="automation" variant="plain" className="block truncate text-fg hover:underline active:opacity-70">
                        {u.name}
                      </PlaylistLink>
                      <span className="text-xs text-fg-subtle">{u.nextRunAt ? formatDateTime(u.nextRunAt, tz) : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="runs" className="panel p-4">
              <h2 id="runs" className="label-text">
                Recent refreshes
              </h2>
              {runs.length === 0 ? (
                <p className="mt-2 text-sm text-fg-subtle">No refreshes yet.</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2.5">
                  {runs.map((r) => (
                    <li key={r.id} className="text-sm">
                      <PlaylistLink id={r.playlistId} name={r.name} tab="history" variant="plain" className="flex items-center gap-2 text-fg hover:underline active:opacity-70">
                        <span className="truncate">{r.name}</span>
                        {r.status === "failed" ? <Badge tone="bad">Failed</Badge> : r.status === "skipped" ? <Badge tone="warn">Skipped</Badge> : null}
                      </PlaylistLink>
                      <span className="text-xs text-fg-subtle">
                        {relativeTime(r.startedAt)}
                        {r.status === "succeeded" ? ` · ${r.added} added, ${r.removed} removed` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}

function Welcome({ demo }: { demo: boolean }) {
  const points = [
    { title: "Create", body: "Start from artists, tracks, albums, genres, moods or a few words, and set the length. Edit, reorder, lock and replace anything before saving." },
    { title: "Import and improve", body: "Bring in a playlist you already have. Keep it and optimise the order, refresh part of it, or rebuild it, with every change shown before it's applied." },
    { title: "Keep it fresh", body: "Schedule refreshes daily or weekly. A share of tracks rotates on time, in the same style, with locked tracks kept and nothing recently removed brought back." },
  ];
  return (
    <div className="mx-auto max-w-3xl py-4 sm:py-10">
      <p className="label-text">Playlist creation &amp; management</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-fg">Create and manage your playlists</h1>
      <p className="mt-3 max-w-xl text-md text-fg-subtle">AFTERIMAGE builds playlists from what you choose, orders them to flow, and keeps them fresh on Spotify on a schedule you set.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <AppLink href="/create" className={buttonClass("primary", "lg")}>
          Create a playlist
        </AppLink>
        <AppLink href="/signin" className={buttonClass("secondary", "lg")}>
          Sign in with {demo ? "a demo account" : "Spotify"}
        </AppLink>
      </div>
      <ul className="mt-12 grid gap-px overflow-hidden rounded-panel border border-border bg-border sm:grid-cols-3">
        {points.map((p) => (
          <li key={p.title} className="bg-surface p-5">
            <h2 className="text-sm font-semibold text-fg">{p.title}</h2>
            <p className="mt-1.5 text-sm text-fg-subtle">{p.body}</p>
          </li>
        ))}
      </ul>
      <p className="mt-8 text-xs text-fg-subtle">You can try it without an account. Saving, importing and automatic refreshes need a Spotify account. AFTERIMAGE isn&apos;t affiliated with Spotify.</p>
    </div>
  );
}
