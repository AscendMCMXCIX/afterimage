import { requirePageOwner } from "@/server/auth/guards";
import { USAGE_KINDS, apiUsageByOperation, apiUsageDaily, costInputs, usageEventsDaily } from "@/server/admin/usage";
import { formatDate } from "@/lib/format";
import { formatCount } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { Mono, Panel } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";
import { CostEstimator } from "@/components/admin/cost-estimator";

export const metadata = { title: "Admin · Usage & costs" };

const KIND_LABEL: Record<string, string> = { generate: "Generate", replace: "Replace", refresh: "Refresh", import: "Import", export: "Export" };

function shortDay(day: string): string {
  return formatDate(`${day}T12:00:00Z`).replace(/ \d{4}$/, "");
}

export default async function AdminUsagePage() {
  await requirePageOwner();
  const [api, ops, events, inputs] = await Promise.all([apiUsageDaily(14), apiUsageByOperation(14), usageEventsDaily(14), costInputs()]);
  const apiTotal = api.reduce((s, d) => ({ calls: s.calls + d.calls, errors: s.errors + d.errors, rateLimited: s.rateLimited + d.rateLimited }), { calls: 0, errors: 0, rateLimited: 0 });
  const eventsNewestFirst = [...events].reverse();
  const apiNewestFirst = [...api].reverse();

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Usage & costs" description="Music-service API calls and product actions over the last 14 days (UTC), and what running AFTERIMAGE is estimated to cost." />
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="API calls per day" description={`${formatCount(apiTotal.calls)} calls, ${formatCount(apiTotal.rateLimited)} rate-limited, ${formatCount(apiTotal.errors)} errors in 14 days`} flush>
            <DataTable
              caption="API calls per day"
              stack={false}
              columns={[
                { key: "day", label: "Day" },
                { key: "calls", label: "Calls", align: "right" },
                { key: "rate", label: "Rate-limited", align: "right" },
                { key: "errors", label: "Errors", align: "right" },
              ]}
              rows={apiNewestFirst.map((d) => ({
                key: d.day,
                cells: {
                  day: <span className="tabular">{shortDay(d.day)}</span>,
                  calls: <span className="tabular text-fg">{formatCount(d.calls)}</span>,
                  rate: <span className={d.rateLimited > 0 ? "tabular text-warn" : "tabular"}>{formatCount(d.rateLimited)}</span>,
                  errors: <span className={d.errors > 0 ? "tabular text-bad" : "tabular"}>{formatCount(d.errors)}</span>,
                },
              }))}
            />
          </Panel>
          <Panel title="API calls by operation" description="Last 14 days, busiest first" flush>
            <DataTable
              caption="API calls by operation"
              empty="No API calls in the last 14 days."
              columns={[
                { key: "op", label: "Operation", primary: true },
                { key: "calls", label: "Calls", align: "right" },
                { key: "rate", label: "Rate-limited", align: "right" },
                { key: "errors", label: "Errors", align: "right" },
              ]}
              rows={ops.map((o) => ({
                key: `${o.provider}:${o.operation}`,
                cells: {
                  op: (
                    <span>
                      <Mono className="text-fg">{o.operation}</Mono>
                      {o.provider !== "spotify" ? <span className="ml-2 text-xs text-fg-subtle">{o.provider}</span> : null}
                    </span>
                  ),
                  calls: <span className="tabular text-fg">{formatCount(o.calls)}</span>,
                  rate: <span className={o.rateLimited > 0 ? "tabular text-warn" : "tabular"}>{formatCount(o.rateLimited)}</span>,
                  errors: <span className={o.errors > 0 ? "tabular text-bad" : "tabular"}>{formatCount(o.errors)}</span>,
                },
              }))}
            />
          </Panel>
        </div>

        <Panel title="Actions per day" description="Members and guests together, newest first" flush>
          <DataTable
            caption="Product actions per day by kind"
            stack={false}
            columns={[{ key: "day", label: "Day" }, ...USAGE_KINDS.map((k) => ({ key: k, label: KIND_LABEL[k] ?? k, align: "right" as const })), { key: "total", label: "Total", align: "right" as const }]}
            rows={eventsNewestFirst.map((d) => ({
              key: d.day,
              cells: {
                day: <span className="tabular">{shortDay(d.day)}</span>,
                ...Object.fromEntries(USAGE_KINDS.map((k) => [k, <span key={k} className="tabular">{formatCount(d.counts[k])}</span>])),
                total: <span className="tabular text-fg">{formatCount(d.total)}</span>,
              },
            }))}
          />
        </Panel>

        <section aria-labelledby="costs-title" className="mt-2">
          <h2 id="costs-title" className="mb-3 text-lg font-semibold text-fg">
            Operating costs
          </h2>
          <CostEstimator inputs={inputs} />
        </section>
      </div>
    </>
  );
}
