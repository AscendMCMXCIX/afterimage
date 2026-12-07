import type { Metadata } from "next";
import Link from "next/link";
import { PlaylistLink } from "@/components/playlist/playlist-link";
import { and, eq, isNotNull } from "drizzle-orm";
import { requirePageUser } from "@/server/auth/guards";
import { db, schema } from "@/server/db";
import { libraryFor, ProviderUnavailableError } from "@/server/providers";
import { ProviderError, type PlaylistInfo } from "@/providers/types";
import { recordAppError } from "@/server/audit";
import { plural } from "@/lib/format";
import { Artwork, EmptyState, Notice, PageHeader } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";
import { ImportButton } from "@/components/playlist/import-button";

export const metadata: Metadata = { title: "Import" };

const PAGE = 50;

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = await requirePageUser("/import");
  const sp = await searchParams;
  const page = Math.max(0, Math.min(200, Number.parseInt(sp.page ?? "0", 10) || 0));

  let result: { items: PlaylistInfo[]; total: number } | null = null;
  let problem: string | null = null;
  try {
    const library = await libraryFor(user.id);
    result = await library.listPlaylists({ limit: PAGE, offset: page * PAGE });
  } catch (err) {
    if (err instanceof ProviderUnavailableError) problem = "No music service is configured on this server yet.";
    else if (err instanceof ProviderError && err.kind === "auth") problem = "Spotify access has expired or was revoked. Reconnect Spotify from Account to import playlists.";
    else if (err instanceof ProviderError && err.kind === "rate_limited") problem = "Spotify is limiting requests right now. Please try again in a minute.";
    else {
      await recordAppError("page.import", err);
      problem = "Your playlists couldn't be loaded from Spotify. Please try again shortly.";
    }
  }

  const imported = await db()
    .select({ id: schema.playlists.id, providerPlaylistId: schema.playlists.providerPlaylistId })
    .from(schema.playlists)
    .where(and(eq(schema.playlists.userId, user.id), isNotNull(schema.playlists.providerPlaylistId)));
  const byRemote = new Map(imported.map((r) => [r.providerPlaylistId!, r.id]));

  const editable = result?.items.filter((p) => p.editable) ?? [];
  const others = result?.items.filter((p) => !p.editable) ?? [];
  const pages = result ? Math.ceil(result.total / PAGE) : 0;

  return (
    <>
      <PageHeader title="Import a playlist" description="Bring in a playlist from your Spotify library. After importing, choose how to improve it: optimise the order, refresh part of it, or rebuild it. Nothing changes on Spotify until you sync." />
      {problem ? (
        <Notice tone="warn">{problem}</Notice>
      ) : !result || result.items.length === 0 ? (
        <EmptyState title="No playlists found" action={<Link href="/create" className={buttonClass("primary")}>Create one instead</Link>}>
          Your Spotify library has no playlists yet.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-6">
          <ul className="panel divide-y divide-border p-0" data-testid="import-list">
            {editable.map((p) => (
              <Row key={p.id} p={p} existing={byRemote.get(p.id) ?? null} />
            ))}
          </ul>
          {others.length ? (
            <section aria-labelledby="others">
              <h2 id="others" className="label-text mb-1">
                Followed playlists
              </h2>
              <p className="mb-2 text-sm text-fg-subtle">Spotify only lets this app read playlists you own or collaborate on, so these can&apos;t be imported. Use one as a reference by creating a new playlist instead.</p>
              <ul className="panel divide-y divide-border p-0 opacity-75">
                {others.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
                    <Artwork src={p.imageUrl} alt="" size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-fg-muted">{p.name}</p>
                      <p className="truncate text-xs text-fg-subtle">By {p.ownerName}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {pages > 1 ? (
            <nav aria-label="Pages" className="flex items-center justify-between text-sm">
              {page > 0 ? (
                <Link href={`/import?page=${page - 1}`} className={buttonClass("ghost", "sm")}>
                  Previous
                </Link>
              ) : (
                <span />
              )}
              <span className="tabular text-fg-subtle">
                Page {page + 1} of {pages}
              </span>
              {page + 1 < pages ? (
                <Link href={`/import?page=${page + 1}`} className={buttonClass("ghost", "sm")}>
                  Next
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </div>
      )}
    </>
  );
}

function Row({ p, existing }: { p: PlaylistInfo; existing: string | null }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
      <Artwork src={p.imageUrl} alt="" size={44} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg">{p.name}</p>
        <p className="truncate text-xs text-fg-subtle">{plural(p.trackCount, "track")}</p>
      </div>
      {existing ? (
        <PlaylistLink id={existing} name={p.name} summary={plural(p.trackCount, "track")} variant="plain" className={buttonClass("ghost", "sm")}>
          Open
        </PlaylistLink>
      ) : (
        <ImportButton providerPlaylistId={p.id} name={p.name} disabled={p.trackCount === 0} />
      )}
    </li>
  );
}
