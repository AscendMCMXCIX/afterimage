import { requirePageOwner } from "@/server/auth/guards";
import { diagnostics, findReference } from "@/server/admin/diagnostics";
import { summariseDetails } from "@/server/admin/details";
import { formatCount, formatDateTime, formatDurationMs, relativeTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { Figure, FigureGrid, Mono, Muted, Panel } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";
import type { OperationHealth } from "@/server/admin/diagnostics";

export const metadata = { title: "Admin · Diagnostics" };

/*
  Service health for the owner: how operations end and how long they take, what browsers reported
  (timeouts, lost connections, pages that failed to render), Spotify's answers, jobs and a live
  database round trip. Anonymous counts only; a reference quoted by someone finds its logged error.
*/
export default async function AdminDiagnosticsPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const owner = await requirePageOwner();
  const tz = owner.timezone;
  const now = new Date();
  const { ref } = await searchParams;
  const reference = (ref ?? "").trim().slice(0, 16);
  const [d, found] = await Promise.all([diagnostics(7), reference ? findReference(reference) : Promise.resolve([])]);
  const serverTotal = d.server.reduce((s, h) => s + h.total, 0);
  const serverFailures = d.server.reduce((s, h) => s + h.failures, 0);
  const slow = d.server.reduce((s, h) => s + h.slow, 0);
  const browserFailures = d.browser.reduce((s, h) => s + h.total, 0);

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Diagnostics" description="How requests ended and how long they took over the last 7 days. Anonymous counts only: no people, playlists or Spotify content." />
      <div className="flex flex-col gap-4">
        <FigureGrid>
          <Figure label="Database" value={d.db.ok ? formatDurationMs(d.db.ms) : "Not answering"} sub="Round trip just now" tone={d.db.ok ? (d.db.ms > 500 ? "warn" : "good") : "bad"} />
          <Figure label="Requests" value={formatCount(serverTotal)} sub={`${formatCount(serverFailures)} failed`} tone={serverTotal && serverFailures / serverTotal > 0.05 ? "warn" : undefined} />
          <Figure label="Slow requests" value={formatCount(slow)} sub="5 seconds or more" tone={slow ? "warn" : undefined} />
          <Figure label="Browser reports" value={formatCount(browserFailures)} sub="Timeouts, lost connections, page errors" tone={browserFailures ? "warn" : undefined} />
        </FigureGrid>

        <Panel title="Find a reference" description="People see a reference with unexpected errors. Paste it to find the logged error.">
          <form className="flex flex-wrap gap-2" action="/admin/diagnostics">
            <label htmlFor="ref" className="sr-only">
              Reference
            </label>
            <input id="ref" name="ref" defaultValue={reference} maxLength={16} placeholder="e.g. 3fa9c01b2d" autoComplete="off" spellCheck={false} className="h-10 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-3 font-mono text-base text-fg sm:text-sm" />
            <button type="submit" className="h-10 rounded-md border border-border-strong px-4 text-sm text-fg hover:bg-surface-2 active:bg-surface-3">
              Find
            </button>
          </form>
          {reference ? (
            found.length ? (
              <ul className="mt-3 flex flex-col gap-2 text-sm" data-testid="reference-results">
                {found.map((e) => (
                  <li key={e.id} className="rounded-md border border-border p-3">
                    <p className="text-fg">{e.message}</p>
                    <p className="mt-1 text-xs text-fg-subtle">
                      <Mono>{e.source}</Mono> · {formatDateTime(e.createdAt, tz)} · {summariseDetails(e.context)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-fg-subtle" role="status">
                No error in AFTERIMAGE&rsquo;s own log has that reference (they are kept for 30 days). A reference from a page that failed to load is Next.js&rsquo;s error digest: search for it in the hosting provider&rsquo;s runtime logs (Vercel, the project&rsquo;s Logs).
              </p>
            )
          ) : null}
        </Panel>

        <Panel title="Server operations" description="Per action, last 7 days. Failures by result code." flush>
          <OperationsTable rows={d.server} caption="Server operations, last 7 days" empty="Nothing recorded yet." />
        </Panel>

        <Panel title="Reported by browsers" description="Requests that got no answer in time, lost connections and pages that failed to show, by page." flush>
          <OperationsTable rows={d.browser} caption="Browser reports, last 7 days" empty="No browser reported a problem." countLabel="Reports" />
        </Panel>

        <Panel title="Spotify" description="Calls by operation, last 7 days" flush>
          <DataTable
            caption="Spotify calls, last 7 days"
            empty="No Spotify calls recorded."
            columns={[
              { key: "op", label: "Operation", primary: true },
              { key: "calls", label: "Calls", align: "right" },
              { key: "errors", label: "Errors", align: "right" },
              { key: "rate", label: "Rate limited", align: "right" },
            ]}
            rows={d.spotify.map((s) => ({
              key: s.operation,
              cells: {
                op: <Mono className="text-fg">{s.operation}</Mono>,
                calls: <span className="tabular">{formatCount(Number(s.calls))}</span>,
                errors: <span className="tabular">{formatCount(Number(s.errors))}</span>,
                rate: <span className="tabular">{formatCount(Number(s.rateLimited))}</span>,
              },
            }))}
          />
        </Panel>

        <Panel title="Background jobs" description={d.jobs.byStatus.length ? d.jobs.byStatus.map((s) => `${s.status} ${formatCount(Number(s.n))}`).join(" · ") : "No jobs."} flush>
          <DataTable
            caption="Failed jobs"
            empty="No failed jobs."
            columns={[
              { key: "when", label: "Updated", primary: true },
              { key: "type", label: "Type" },
              { key: "status", label: "Status" },
              { key: "error", label: "Last error", wide: true },
            ]}
            rows={d.jobs.failing.map((j) => ({
              key: j.id,
              cells: {
                when: relativeTime(j.updatedAt, now),
                type: <Mono>{j.type}</Mono>,
                status: `${j.status} after ${formatCount(j.attempts)}`,
                error: j.lastError ? <span className="text-fg">{j.lastError}</span> : <Muted>—</Muted>,
              },
            }))}
          />
        </Panel>
      </div>
    </>
  );
}

function OperationsTable({ rows, caption, empty, countLabel = "Requests" }: { rows: OperationHealth[]; caption: string; empty: string; countLabel?: string }) {
  const browser = countLabel === "Reports";
  return (
    <DataTable
      caption={caption}
      empty={empty}
      columns={[
        { key: "op", label: "Operation", primary: true },
        { key: "n", label: countLabel, align: "right" },
        ...(browser
          ? [{ key: "codes", label: "Kind", wide: true }]
          : [
              { key: "failed", label: "Failed", align: "right" as const },
              { key: "codes", label: "Why", wide: true },
              { key: "avg", label: "Average", align: "right" as const },
              { key: "max", label: "Slowest", align: "right" as const },
            ]),
      ]}
      rows={rows.map((h) => ({
        key: h.operation,
        cells: {
          op: <Mono className="text-fg">{browser ? h.operation.replace(/^client\./, "") : h.operation.replace(/^action\./, "")}</Mono>,
          n: <span className="tabular">{formatCount(h.total)}</span>,
          failed: <span className={h.failures ? "tabular text-bad" : "tabular"}>{formatCount(h.failures)}</span>,
          codes: h.codes.length || browser ? (browser ? (h.codes.map((c) => c.code).join(", ") || "error") : h.codes.map((c) => `${c.code} ${formatCount(c.count)}`).join(" · ")) : <Muted>—</Muted>,
          avg: <span className="tabular">{formatDurationMs(h.avgMs)}</span>,
          max: <span className="tabular">{formatDurationMs(h.maxMs)}</span>,
        },
      }))}
    />
  );
}
