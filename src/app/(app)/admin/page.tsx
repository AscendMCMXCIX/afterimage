import Link from "next/link";
import { requirePageOwner } from "@/server/auth/guards";
import { getOverview, systemHealth, type Overview } from "@/server/admin/overview";
import { formatBytes, formatCount } from "@/lib/format";
import { PageHeader, Badge, Notice } from "@/components/ui/misc";
import { Figure, FigureGrid, KeyValues, Panel } from "@/components/admin/ui";
import { NoticesPanel } from "@/components/admin/notices-panel";
import { listNotifications, type NotificationRow } from "@/server/notifications";
import { lastTickAt } from "@/server/settings";
import { formatDateTime, relativeTime } from "@/lib/format";

export const metadata = { title: "Admin" };

export default async function AdminOverviewPage() {
  const owner = await requirePageOwner();
  const health = await systemHealth();
  const now = new Date();
  let overview: Overview | null = null;
  let notices: NotificationRow[] = [];
  let tick: Date | null = null;
  if (health.database) [overview, notices, tick] = await Promise.all([getOverview().catch(() => null), listNotifications(12).catch(() => []), lastTickAt().catch(() => null)]);
  // The scheduler calls every 5 minutes; 20 minutes without a call means it has stopped.
  // The scheduler calls at least hourly (housekeeping) and more often only when work is due
  // (scripts/deploy-setup.ts, TICK_GATE), so quiet means no call for well over an hour.
  const schedulerQuiet = !tick || now.getTime() - tick.getTime() > 75 * 60_000;

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Overview" description="How AFTERIMAGE is doing right now. Counts only; no personal data." />
      {!overview ? (
        <div className="mb-6">
          <Notice tone="bad" title="Database unavailable">
            The dashboard couldn&apos;t read from the database. Check DATABASE_URL and the database&apos;s status; the health panel below still reflects the server&apos;s configuration.
          </Notice>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {schedulerQuiet && health.production ? (
            <Notice tone="bad" title="The scheduler isn't calling">
              {tick ? `The last scheduler call was ${relativeTime(tick, now)}.` : "No scheduler call has been recorded yet."} Scheduled refreshes don&apos;t run until it calls again. docs/DEPLOYMENT.md, &ldquo;Scheduler&rdquo;, explains how to check it.
            </Notice>
          ) : null}
          <NoticesPanel notices={notices} timeZone={owner.timezone} now={now} />
          {overview.flags && (!overview.flags.automation || !overview.flags.newAccounts || !overview.flags.guestMode || overview.flags.maintenanceMessage) ? (
            <Notice tone="warn" title="Some features are switched off">
              {[!overview.flags.automation && "scheduled refreshes are paused", !overview.flags.newAccounts && "new accounts are closed", !overview.flags.guestMode && "guest mode is off", overview.flags.maintenanceMessage && "a maintenance message is showing"].filter(Boolean).join("; ")}.{" "}
              <Link href="/admin/settings" className="text-accent underline-offset-2 hover:underline">
                Settings
              </Link>
            </Notice>
          ) : null}
          <section aria-labelledby="ov-people">
            <h2 id="ov-people" className="label-text mb-3">
              People
            </h2>
            <FigureGrid>
              <Figure label="Registered" value={formatCount(overview.users.total)} sub={overview.users.demo > 0 ? `${formatCount(overview.users.demo)} demo` : "all accounts"} />
              <Figure label="Active 7 days" value={formatCount(overview.users.active7)} sub="by last activity" />
              <Figure label="Active 30 days" value={formatCount(overview.users.active30)} sub="by last activity" />
              <Figure label="Pro" value={formatCount(overview.pro.complimentary + overview.pro.billing)} sub={`${formatCount(overview.pro.complimentary)} complimentary · ${formatCount(overview.pro.billing)} billing`} />
            </FigureGrid>
          </section>
          <section aria-labelledby="ov-activity">
            <h2 id="ov-activity" className="label-text mb-3">
              Activity
            </h2>
            <FigureGrid>
              <Figure label="Generations today" value={formatCount(overview.generations.today)} sub={`${formatCount(overview.generations.week)} in 7 days (UTC)`} />
              <Figure label="Managed playlists" value={formatCount(overview.automations.active)} sub={`${formatCount(overview.automations.paused)} paused`} />
              <Figure label="Refreshes due 24 h" value={formatCount(overview.automations.dueNext24h)} sub={overview.flags && !overview.flags.automation ? "automation is off" : "scheduled"} tone={overview.flags && !overview.flags.automation ? "warn" : undefined} />
              <Figure label="Spotify calls today" value={formatCount(overview.spotify.callsToday)} sub={`${formatCount(overview.spotify.rateLimitedToday)} rate-limited · ${formatCount(overview.spotify.errorsToday)} errors`} tone={overview.spotify.rateLimitedToday > 0 ? "warn" : undefined} />
            </FigureGrid>
          </section>
          <section aria-labelledby="ov-problems">
            <h2 id="ov-problems" className="label-text mb-3">
              Problems
            </h2>
            <FigureGrid>
              <Link href="/admin/jobs?status=failed" className="block rounded-card [&>div]:transition-colors hover:[&>div]:border-border-strong">
                <Figure label="Failed jobs" value={formatCount(overview.jobs.failed)} sub="not retried" tone={overview.jobs.failed > 0 ? "bad" : undefined} />
              </Link>
              <Link href="/admin/jobs?status=dead" className="block rounded-card [&>div]:transition-colors hover:[&>div]:border-border-strong">
                <Figure label="Dead jobs" value={formatCount(overview.jobs.dead)} sub="out of attempts" tone={overview.jobs.dead > 0 ? "bad" : undefined} />
              </Link>
              <Link href="/admin/errors" className="block rounded-card [&>div]:transition-colors hover:[&>div]:border-border-strong">
                <Figure label="App errors 24 h" value={formatCount(overview.errors.day)} sub={`${formatCount(overview.errors.week)} in 7 days`} tone={overview.errors.day > 0 ? "warn" : undefined} />
              </Link>
              <Link href="/admin/jobs" className="block rounded-card [&>div]:transition-colors hover:[&>div]:border-border-strong">
                <Figure label="Queue" value={formatCount(overview.jobs.queued)} sub={`${formatCount(overview.jobs.running)} running`} />
              </Link>
            </FigureGrid>
          </section>
        </div>
      )}
      <div className="mt-6">
        <Panel title="System health" id="health">
          <KeyValues
            items={[
              { label: "Database", value: health.database ? <Badge tone="good">Reachable</Badge> : <Badge tone="bad">Unreachable</Badge> },
              { label: "Database size", value: <span className="tabular">{health.dbSizeBytes === null ? "—" : `${formatBytes(health.dbSizeBytes)} of 500 MB free tier`}</span> },
              { label: "Spotify", value: health.spotifyConfigured ? <Badge tone="good">Configured</Badge> : <Badge tone="warn">Not configured</Badge> },
              { label: "Demo mode", value: health.demoMode ? <Badge tone="warn">On</Badge> : <Badge>Off</Badge> },
              { label: "Private preview", value: health.privatePreview ? <Badge tone="info">On</Badge> : <Badge>Open</Badge> },
              { label: "Environment", value: health.production ? "Production" : "Local / preview" },
              {
                label: "Scheduler",
                value: tick ? (
                  <time dateTime={tick.toISOString()} title={formatDateTime(tick, owner.timezone)}>
                    <Badge tone={schedulerQuiet ? "warn" : "good"}>{`Last call ${relativeTime(tick, now)}`}</Badge>
                  </time>
                ) : (
                  <Badge tone={health.production ? "bad" : "neutral"}>No call yet</Badge>
                ),
              },
              {
                label: "Production settings",
                value:
                  health.missingSettings.length === 0 ? (
                    <Badge tone="good">All set</Badge>
                  ) : (
                    <span className="flex flex-wrap justify-end gap-1">
                      {health.missingSettings.map((s) => (
                        <Badge key={s} tone={health.production ? "bad" : "neutral"}>
                          {s}
                        </Badge>
                      ))}
                    </span>
                  ),
              },
            ]}
          />
          {health.missingSettings.length > 0 && !health.production ? <p className="mt-3 text-xs text-fg-subtle">Missing settings are needed on a production deployment only (names shown, never values).</p> : null}
        </Panel>
      </div>
    </>
  );
}
