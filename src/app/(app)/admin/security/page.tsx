import { requirePageOwner } from "@/server/auth/guards";
import { listAudit, listSecurityEvents, securityKinds7d } from "@/server/admin/activity";
import { summariseDetails } from "@/server/admin/details";
import { formatDateTime, relativeTime } from "@/lib/format";
import { formatCount } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { Mono, Muted, Panel } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";

export const metadata = { title: "Admin · Security" };

export default async function AdminSecurityPage() {
  const owner = await requirePageOwner();
  const tz = owner.timezone;
  const now = new Date();
  const [events, kinds, audit] = await Promise.all([listSecurityEvents(100), securityKinds7d(), listAudit(100)]);

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Security" description="Security events and the owner audit log. IP addresses are stored only as keyed hashes." />
      <div className="flex flex-col gap-4">
        <Panel title="Events by kind" description="Last 7 days">
          {kinds.length === 0 ? (
            <p className="text-sm text-fg-subtle">No security events in the last 7 days.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {kinds.map((k) => (
                <li key={k.kind} className="panel-inset flex items-baseline gap-2 px-3 py-1.5">
                  <Mono className="text-fg">{k.kind}</Mono>
                  <span className="tabular text-sm text-fg">{formatCount(Number(k.n))}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Security events" description="Latest 100" flush>
          <DataTable
            caption="Security events"
            empty="No security events recorded."
            columns={[
              { key: "kind", label: "Kind", primary: true },
              { key: "when", label: "Time", className: "sm:whitespace-nowrap" },
              { key: "ip", label: "IP hash" },
              { key: "user", label: "User" },
              { key: "details", label: "Details", wide: true },
            ]}
            rows={events.map((e) => ({
              key: e.id,
              cells: {
                kind: <Mono className="text-fg">{e.kind}</Mono>,
                when: (
                  <time className="tabular" dateTime={e.createdAt.toISOString()} title={relativeTime(e.createdAt, now)}>
                    {formatDateTime(e.createdAt, tz)}
                  </time>
                ),
                ip: e.ipHash ? <Mono>{e.ipHash}</Mono> : <Muted>—</Muted>,
                user: e.userName ?? <Muted>—</Muted>,
                details: summariseDetails(e.details) || <Muted>—</Muted>,
              },
            }))}
          />
        </Panel>
        <Panel title="Audit log" description="Every owner change, latest 100" flush>
          <DataTable
            caption="Audit log"
            empty="No owner changes recorded yet."
            columns={[
              { key: "action", label: "Action", primary: true },
              { key: "when", label: "Time", className: "sm:whitespace-nowrap" },
              { key: "actor", label: "By" },
              { key: "target", label: "Target", wide: true },
              { key: "details", label: "Details", wide: true },
            ]}
            rows={audit.map((a) => ({
              key: a.id,
              cells: {
                action: <Mono className="text-fg">{a.action}</Mono>,
                when: (
                  <time className="tabular" dateTime={a.createdAt.toISOString()} title={relativeTime(a.createdAt, now)}>
                    {formatDateTime(a.createdAt, tz)}
                  </time>
                ),
                actor: a.actorName ?? <Muted>System</Muted>,
                target: a.targetType ? <Mono>{`${a.targetType}${a.targetId ? ` ${/^[0-9a-f-]{36}$/i.test(a.targetId) ? a.targetId.slice(0, 8) : a.targetId}` : ""}`}</Mono> : <Muted>—</Muted>,
                details: summariseDetails(a.details) || <Muted>—</Muted>,
              },
            }))}
          />
        </Panel>
      </div>
    </>
  );
}
