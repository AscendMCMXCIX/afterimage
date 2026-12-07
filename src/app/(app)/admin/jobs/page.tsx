import Link from "next/link";
import { requirePageOwner } from "@/server/auth/guards";
import { JOB_STATUSES, jobStatusCounts, listJobs, listRefreshRuns, refreshRunCounts7d, type JobStatus } from "@/server/admin/activity";
import { retryJobAction } from "@/server/actions/admin";
import { formatDateTime, relativeTime } from "@/lib/format";
import { formatCount } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { cn } from "@/lib/cn";
import { Mono, Muted, Panel, StatusBadge } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";
import { ActionButton } from "@/components/admin/action-button";

export const metadata = { title: "Admin · Jobs" };

const LABEL: Record<JobStatus | "all", string> = { all: "All", queued: "Queued", running: "Running", succeeded: "Succeeded", failed: "Failed", dead: "Dead" };

export default async function AdminJobsPage({ searchParams }: { searchParams: Promise<{ status?: string | string[] }> }) {
  const owner = await requirePageOwner();
  const sp = await searchParams;
  const status = (JOB_STATUSES as readonly string[]).includes(typeof sp.status === "string" ? sp.status : "") ? (sp.status as JobStatus) : null;
  const tz = owner.timezone;
  const now = new Date();
  const [jobs, counts, runs, runCounts] = await Promise.all([listJobs(status, 50), jobStatusCounts(), listRefreshRuns(50), refreshRunCounts7d()]);
  const total = Object.values(counts).reduce((s, n) => s + n, 0);

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Jobs & refreshes" description="The background queue and recent playlist refreshes. Failed and dead jobs can be retried." />
      <div className="flex flex-col gap-4">
        <nav aria-label="Filter jobs by status" className="flex flex-wrap gap-2">
          {(["all", ...JOB_STATUSES] as const).map((s) => {
            const selected = (s === "all" && !status) || s === status;
            const n = s === "all" ? total : counts[s];
            return (
              <Link
                key={s}
                href={s === "all" ? "/admin/jobs" : `/admin/jobs?status=${s}`}
                aria-current={selected ? "true" : undefined}
                className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm transition-colors", selected ? "border-accent/50 bg-accent-soft text-fg" : "border-border-strong text-fg-subtle hover:text-fg")}
              >
                {LABEL[s]}
                <span className={cn("tabular text-xs", (s === "failed" || s === "dead") && n > 0 ? "text-bad" : "text-fg-subtle")}>{formatCount(n)}</span>
              </Link>
            );
          })}
        </nav>

        <Panel title={status ? `${LABEL[status]} jobs` : "Recent jobs"} description="Latest 50, most recently updated first" flush>
          <DataTable
            caption="Jobs"
            empty={status ? `No ${LABEL[status].toLowerCase()} jobs.` : "The queue is empty."}
            columns={[
              { key: "type", label: "Job", primary: true },
              { key: "status", label: "Status" },
              { key: "attempts", label: "Attempts", align: "right" },
              { key: "updated", label: "Updated" },
              { key: "runAt", label: "Run at", desktopOnly: true },
              { key: "error", label: "Last error", wide: true },
              { key: "actions", label: "Actions", align: "right" },
            ]}
            rows={jobs.map((j) => ({
              key: j.id,
              cells: {
                type: (
                  <span>
                    {j.type}
                    {j.trigger ? <span className="ml-2 text-xs font-normal text-fg-subtle">{j.trigger}</span> : null}
                  </span>
                ),
                status: <StatusBadge status={j.status} />,
                attempts: <span className="tabular">{`${formatCount(j.attempts)} / ${formatCount(j.maxAttempts)}`}</span>,
                updated: (
                  <time dateTime={j.updatedAt.toISOString()} title={formatDateTime(j.updatedAt, tz)}>
                    {relativeTime(j.updatedAt, now)}
                  </time>
                ),
                runAt: <span className="tabular">{formatDateTime(j.runAt, tz)}</span>,
                error: j.lastError ? <Mono>{j.lastError}</Mono> : <Muted>—</Muted>,
                actions: j.status === "failed" || j.status === "dead" ? <ActionButton action={retryJobAction} input={{ jobId: j.id }} label="Retry" doneLabel="Queued again" /> : <Muted>—</Muted>,
              },
            }))}
          />
        </Panel>

        <Panel
          title="Recent refreshes"
          description={`Latest 50. Last 7 days: ${formatCount(runCounts.succeeded ?? 0)} succeeded, ${formatCount(runCounts.failed ?? 0)} failed, ${formatCount(runCounts.skipped ?? 0)} skipped`}
          flush
        >
          <DataTable
            caption="Recent refreshes"
            empty="No refreshes have run yet."
            columns={[
              { key: "when", label: "Started", primary: true },
              { key: "user", label: "User" },
              { key: "status", label: "Status" },
              { key: "trigger", label: "Trigger" },
              { key: "change", label: "Changes", align: "right" },
              { key: "message", label: "Message", wide: true },
            ]}
            rows={runs.map((r) => ({
              key: r.id,
              cells: {
                when: (
                  <time className="tabular" dateTime={r.startedAt.toISOString()}>
                    {formatDateTime(r.startedAt, tz)}
                  </time>
                ),
                user: r.userName ? (
                  <Link href={`/admin/users/${r.userId}`} className="hover:text-accent">
                    {r.userName}
                  </Link>
                ) : (
                  <Muted>—</Muted>
                ),
                status: <StatusBadge status={r.status} />,
                trigger: r.trigger === "schedule" ? "Scheduled" : "Manual",
                change: <span className="tabular">{`+${formatCount(r.added)} / −${formatCount(r.removed)}`}</span>,
                message: (
                  <span>
                    {r.message ?? <Muted>—</Muted>}
                    {r.externalChangeDetected ? <span className="block text-xs text-fg-subtle">Edited outside AFTERIMAGE</span> : null}
                  </span>
                ),
              },
            }))}
          />
        </Panel>
      </div>
    </>
  );
}
