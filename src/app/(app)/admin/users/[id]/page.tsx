import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePageOwner } from "@/server/auth/guards";
import { getUserDetail } from "@/server/admin/users";
import { formatDate, formatDateTime, relativeTime } from "@/lib/format";
import { formatCount } from "@/lib/format";
import { PageHeader, Notice } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";
import { KeyValues, Muted, Panel, StatusBadge } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";
import { DeleteUserForm } from "@/components/admin/delete-user-form";

export const metadata = { title: "Admin · User" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdminUserPage({ params }: { params: Promise<{ id: string }> }) {
  const owner = await requirePageOwner();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const detail = await getUserDetail(id);
  if (!detail) notFound();
  const { user } = detail;
  const tz = owner.timezone;
  const now = new Date();
  const usage = (k: string) => formatCount(detail.usage30d[k] ?? 0);

  return (
    <>
      <Link href="/admin/users" className={buttonClass("quiet", "sm", "-ml-1 mb-3 px-1")}>
        <ArrowLeft size={14} aria-hidden />
        Users
      </Link>
      <PageHeader eyebrow="User" title={user.displayName} description={user.isDemo ? "Demo account (local demo mode only)." : undefined} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Account">
          <KeyValues
            items={[
              { label: "Role", value: user.role === "owner" ? "Owner (from server configuration)" : "Member" },
              { label: "Joined", value: formatDate(user.createdAt, tz) },
              { label: "Last active", value: <time dateTime={user.lastActiveAt.toISOString()} title={formatDateTime(user.lastActiveAt, tz)}>{relativeTime(user.lastActiveAt, now)}</time> },
            ]}
          />
        </Panel>
        <Panel title="Activity" description="Last 30 days">
          <KeyValues
            items={[
              { label: "Playlists", value: <span className="tabular">{formatCount(user.playlists)}</span> },
              { label: "Automations", value: <span className="tabular">{`${formatCount(detail.automations.active)} active · ${formatCount(detail.automations.paused)} paused`}</span> },
              { label: "Generations", value: <span className="tabular">{usage("generate")}</span> },
              { label: "Refreshes", value: <span className="tabular">{usage("refresh")}</span> },
              { label: "Imports · exports", value: <span className="tabular">{`${usage("import")} · ${usage("export")}`}</span> },
            ]}
          />
        </Panel>
      </div>

      <div className="mt-4 flex flex-col gap-4">
        {user.role === "owner" ? <Notice tone="info">The owner always has full access. The owner role comes from server configuration and can&apos;t be changed here.</Notice> : null}

        <Panel title="Recent refreshes" flush>
          <DataTable
            caption="Recent refreshes"
            empty="No refreshes yet."
            columns={[
              { key: "when", label: "Started", primary: true },
              { key: "status", label: "Status" },
              { key: "trigger", label: "Trigger" },
              { key: "change", label: "Changes", align: "right" },
              { key: "message", label: "Message", wide: true },
            ]}
            rows={detail.refreshRuns.map((r) => ({
              key: r.id,
              cells: {
                when: <span className="tabular">{formatDateTime(r.startedAt, tz)}</span>,
                status: <StatusBadge status={r.status} />,
                trigger: r.trigger === "schedule" ? "Scheduled" : "Manual",
                change: <span className="tabular">{`+${formatCount(r.added)} / −${formatCount(r.removed)}`}</span>,
                message: r.message ?? <Muted>—</Muted>,
              },
            }))}
          />
        </Panel>

        {user.role !== "owner" && user.id !== owner.id ? (
          <Panel title="Delete account" description="For an account found to belong to someone under 16, a deletion request or abuse. Recorded in the audit log with the reason.">
            <DeleteUserForm userId={user.id} />
          </Panel>
        ) : null}
      </div>
    </>
  );
}
