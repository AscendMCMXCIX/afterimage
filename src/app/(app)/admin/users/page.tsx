import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requirePageOwner } from "@/server/auth/guards";
import { listUsers } from "@/server/admin/users";
import { formatDate, formatDateTime, relativeTime } from "@/lib/format";
import { formatCount } from "@/lib/format";
import { PageHeader, Badge } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";
import { Panel } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";
import { PlanBadge } from "@/components/admin/plan-badge";
import { SearchForm } from "@/components/admin/search-form";

export const metadata = { title: "Admin · Users" };

function pageHref(q: string, page: number) {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (page > 1) p.set("page", String(page));
  const s = p.toString();
  return `/admin/users${s ? `?${s}` : ""}`;
}

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; page?: string | string[] }> }) {
  const owner = await requirePageOwner();
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 100);
  const page = Math.max(1, Number.parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1);
  const result = await listUsers({ q, page });
  const now = new Date();
  const tz = owner.timezone;
  const from = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const to = (result.page - 1) * result.pageSize + result.rows.length;

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Users" description="Display names, plans and activity. Emails and provider ids are never shown here." />
      <div className="mb-4">
        <SearchForm action="/admin/users" q={q} label="Search users by display name" placeholder="Search display names" />
      </div>
      <Panel
        title={q ? `Results for “${q}”` : "All users"}
        description={result.total === 0 ? undefined : `${formatCount(from)}–${formatCount(to)} of ${formatCount(result.total)}, most recently active first`}
        actions={
          q ? (
            <Link href="/admin/users" className={buttonClass("ghost", "sm")}>
              Clear search
            </Link>
          ) : undefined
        }
        flush
      >
        <DataTable
          caption="Users"
          empty={q ? "No users match that name." : "No one has signed up yet."}
          columns={[
            { key: "name", label: "Display name", primary: true },
            { key: "plan", label: "Plan" },
            { key: "created", label: "Joined" },
            { key: "active", label: "Last active" },
            { key: "playlists", label: "Playlists", align: "right" },
            { key: "automations", label: "Automations", align: "right" },
            { key: "open", label: "", desktopOnly: true, align: "right" },
          ]}
          rows={result.rows.map((u) => ({
            key: u.id,
            cells: {
              name: (
                <Link href={`/admin/users/${u.id}`} className="inline-flex max-w-full items-center gap-2 text-fg hover:text-accent">
                  <span className="truncate">{u.displayName}</span>
                  {u.isDemo ? <Badge tone="warn">Demo</Badge> : null}
                  <ChevronRight size={14} aria-hidden className="shrink-0 text-fg-subtle sm:hidden" />
                </Link>
              ),
              plan: (
                <span className="inline-flex flex-col items-end gap-0.5 sm:items-start">
                  <PlanBadge plan={u.plan} />
                  {u.proEndsAt ? <span className="text-xs text-fg-subtle">until {formatDate(u.proEndsAt, tz)}</span> : null}
                </span>
              ),
              created: <span className="tabular">{formatDate(u.createdAt, tz)}</span>,
              active: (
                <time dateTime={u.lastActiveAt.toISOString()} title={formatDateTime(u.lastActiveAt, tz)}>
                  {relativeTime(u.lastActiveAt, now)}
                </time>
              ),
              playlists: <span className="tabular">{formatCount(u.playlists)}</span>,
              automations: <span className="tabular">{formatCount(u.automations)}</span>,
              open: (
                <Link href={`/admin/users/${u.id}`} className={buttonClass("ghost", "sm")} aria-label={`Open ${u.displayName}`}>
                  Open
                </Link>
              ),
            },
          }))}
        />
      </Panel>
      {result.page > 1 || result.hasMore ? (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3">
          {result.page > 1 ? (
            <Link href={pageHref(q, result.page - 1)} className={buttonClass("secondary", "sm")}>
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="tabular text-xs text-fg-subtle">Page {formatCount(result.page)}</span>
          {result.hasMore ? (
            <Link href={pageHref(q, result.page + 1)} className={buttonClass("secondary", "sm")}>
              Next
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </>
  );
}
