import Link from "next/link";
import { requirePageOwner } from "@/server/auth/guards";
import { listGrants, listUsers } from "@/server/admin/users";
import { revokeGrantAction } from "@/server/actions/admin";
import { formatDateTime } from "@/lib/format";
import { formatCount } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";
import { Muted, Panel, StatusBadge } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";
import { PlanBadge } from "@/components/admin/plan-badge";
import { SearchForm } from "@/components/admin/search-form";
import { ActionButton } from "@/components/admin/action-button";

export const metadata = { title: "Admin · Complimentary Pro" };

export default async function AdminProPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const owner = await requirePageOwner();
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 100);
  const tz = owner.timezone;
  const [grants, matches] = await Promise.all([listGrants({ limit: 100 }), q ? listUsers({ q, page: 1 }) : Promise.resolve(null)]);
  const active = grants.filter((g) => g.source === "complimentary" && (g.status === "active" || g.status === "scheduled"));

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Complimentary Pro" description="Give Pro to people for free, permanently or until a date. Grants are independent of billing, and the owner always has full access." />
      <div className="flex flex-col gap-4">
        <Panel title="Grant to a user" description="Find the person, then open their page to choose the duration.">
          <SearchForm action="/admin/pro" q={q} label="Find a user by display name" placeholder="Search display names" />
          {matches ? (
            <div className="mt-4">
              {matches.rows.length === 0 ? (
                <p className="text-sm text-fg-subtle">No users match “{q}”.</p>
              ) : (
                <ul className="divide-y divide-border rounded-panel border border-border">
                  {matches.rows.slice(0, 10).map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <span className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                        <span className="truncate text-sm text-fg">{u.displayName}</span>
                        <PlanBadge plan={u.plan} />
                      </span>
                      {u.plan === "owner" ? (
                        <Muted>Full access</Muted>
                      ) : (
                        <Link href={`/admin/users/${u.id}`} className={buttonClass(u.plan === "free" ? "primary" : "secondary", "sm")}>
                          {u.plan === "pro_complimentary" ? "Change" : "Grant"}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {matches.total > 10 ? <p className="mt-2 text-xs text-fg-subtle">Showing 10 of {formatCount(matches.total)}. Refine the search to narrow it down.</p> : null}
            </div>
          ) : null}
        </Panel>

        <Panel title="Current complimentary grants" description={`${formatCount(active.length)} active or scheduled`} flush>
          <DataTable
            caption="Current complimentary grants"
            empty="No one has complimentary Pro right now."
            columns={[
              { key: "user", label: "User", primary: true },
              { key: "status", label: "Status" },
              { key: "ends", label: "Ends" },
              { key: "note", label: "Note", wide: true },
              { key: "actions", label: "Actions", align: "right" },
            ]}
            rows={active.map((g) => ({
              key: g.id,
              cells: {
                user: g.userName ? (
                  <Link href={`/admin/users/${g.userId}`} className="text-fg hover:text-accent">
                    {g.userName}
                  </Link>
                ) : (
                  <Muted>Deleted user</Muted>
                ),
                status: <StatusBadge status={g.status} />,
                ends: <span className="tabular">{g.endsAt ? formatDateTime(g.endsAt, tz) : "Permanent"}</span>,
                note: g.note ?? <Muted>—</Muted>,
                actions: <ActionButton action={revokeGrantAction} input={{ grantId: g.id }} label="Revoke" confirmLabel="Confirm revoke" variant="danger" />,
              },
            }))}
          />
        </Panel>

        <Panel title="History" description="The latest 100 grants of any source, including revoked and expired" flush>
          <DataTable
            caption="Grant history"
            empty="No grants yet."
            columns={[
              { key: "user", label: "User", primary: true },
              { key: "source", label: "Source" },
              { key: "status", label: "Status" },
              { key: "granted", label: "Granted" },
              { key: "ends", label: "Ends" },
              { key: "revoked", label: "Revoked", wide: true },
            ]}
            rows={grants.map((g) => ({
              key: g.id,
              cells: {
                user: g.userName ? (
                  <Link href={`/admin/users/${g.userId}`} className="text-fg hover:text-accent">
                    {g.userName}
                  </Link>
                ) : (
                  <Muted>Deleted user</Muted>
                ),
                source: g.source === "complimentary" ? "Complimentary" : "Billing",
                status: <StatusBadge status={g.status} />,
                granted: (
                  <span className="tabular">
                    {formatDateTime(g.createdAt, tz)}
                    {g.grantedBy ? <span className="block text-xs text-fg-subtle">by {g.grantedBy}</span> : null}
                  </span>
                ),
                ends: <span className="tabular">{g.endsAt ? formatDateTime(g.endsAt, tz) : "Permanent"}</span>,
                revoked: g.revokedAt ? <span className="tabular">{`${formatDateTime(g.revokedAt, tz)}${g.revokedBy ? ` by ${g.revokedBy}` : ""}`}</span> : <Muted>—</Muted>,
              },
            }))}
          />
        </Panel>
      </div>
    </>
  );
}
