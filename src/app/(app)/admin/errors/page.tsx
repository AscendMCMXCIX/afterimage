import { requirePageOwner } from "@/server/auth/guards";
import { appErrorSources7d, listAppErrors } from "@/server/admin/activity";
import { summariseDetails } from "@/server/admin/details";
import { formatDateTime, relativeTime } from "@/lib/format";
import { formatCount } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { Mono, Muted, Panel } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";

export const metadata = { title: "Admin · Errors" };

export default async function AdminErrorsPage() {
  const owner = await requirePageOwner();
  const tz = owner.timezone;
  const now = new Date();
  const [errors, sources] = await Promise.all([listAppErrors(100), appErrorSources7d()]);

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Errors" description="Unexpected server errors. People saw a generic message; the details are here. Secret-looking fields are redacted." />
      <div className="flex flex-col gap-4">
        <Panel title="By source" description="Last 7 days" flush>
          <DataTable
            caption="Errors by source, last 7 days"
            empty="No errors in the last 7 days."
            columns={[
              { key: "source", label: "Source", primary: true },
              { key: "n", label: "Errors", align: "right" },
              { key: "last", label: "Latest" },
            ]}
            rows={sources.map((s) => ({
              key: s.source,
              cells: {
                source: <Mono className="text-fg">{s.source}</Mono>,
                n: <span className="tabular">{formatCount(Number(s.n))}</span>,
                last: s.last ? relativeTime(new Date(s.last), now) : <Muted>—</Muted>,
              },
            }))}
          />
        </Panel>
        <Panel title="Recent errors" description="Latest 100" flush>
          <DataTable
            caption="Recent errors"
            empty="No errors recorded."
            columns={[
              { key: "when", label: "Time", primary: true, className: "sm:whitespace-nowrap" },
              { key: "source", label: "Source" },
              { key: "message", label: "Message", wide: true },
              { key: "context", label: "Context", wide: true },
            ]}
            rows={errors.map((e) => ({
              key: e.id,
              cells: {
                when: (
                  <time className="tabular" dateTime={e.createdAt.toISOString()} title={relativeTime(e.createdAt, now)}>
                    {formatDateTime(e.createdAt, tz)}
                  </time>
                ),
                source: <Mono>{e.source}</Mono>,
                message: <span className="text-fg">{e.message}</span>,
                context: summariseDetails(e.context) || <Muted>—</Muted>,
              },
            }))}
          />
        </Panel>
      </div>
    </>
  );
}
