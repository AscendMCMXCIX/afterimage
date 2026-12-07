import Link from "next/link";
import { markNoticesReadAction } from "@/server/actions/admin";
import { formatCount, formatDateTime, relativeTime } from "@/lib/format";
import { Badge } from "@/components/ui/misc";
import { Panel } from "./ui";
import { ActionButton } from "./action-button";

const TONE = { critical: "bad", warning: "warn", info: "info" } as const;

export interface NoticeView {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
  href: string | null;
  occurrences: number;
  firstAt: Date;
  lastAt: Date;
  readAt: Date | null;
}

/** Owner notices (src/server/notifications.ts): open ones first, then recently read ones. */
export function NoticesPanel({ notices, timeZone, now }: { notices: NoticeView[]; timeZone: string; now: Date }) {
  const open = notices.filter((n) => !n.readAt);
  return (
    <Panel
      id="notices"
      title={open.length > 0 ? `Notices (${formatCount(open.length)} new)` : "Notices"}
      description="Dead jobs, failing automations, error spikes and retention deletions. Counts only."
      actions={open.length > 1 ? <ActionButton action={markNoticesReadAction} input={{ all: true as const }} label="Mark all read" variant="ghost" /> : undefined}
    >
      {notices.length === 0 ? (
        <p className="text-sm text-fg-subtle">Nothing needs attention.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border" aria-label="Notices">
          {notices.map((n) => (
            <li key={n.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                  {n.readAt ? <Badge>Read</Badge> : <Badge tone={TONE[n.severity]}>{n.severity === "critical" ? "Critical" : n.severity === "warning" ? "Warning" : "Info"}</Badge>}
                  <span className={n.readAt ? "text-fg-muted" : undefined}>{n.title}</span>
                </p>
                {n.body ? <p className="mt-1 text-sm text-fg-subtle">{n.body}</p> : null}
                <p className="mt-1 text-xs text-fg-subtle">
                  <time dateTime={n.lastAt.toISOString()} title={formatDateTime(n.lastAt, timeZone)}>
                    {relativeTime(n.lastAt, now)}
                  </time>
                  {n.occurrences > 1 ? ` · ${formatCount(n.occurrences)} times since ${formatDateTime(n.firstAt, timeZone)}` : null}
                  {n.href ? (
                    <>
                      {" · "}
                      <Link href={n.href} className="text-accent underline-offset-2 hover:underline">
                        Open
                      </Link>
                    </>
                  ) : null}
                </p>
              </div>
              {!n.readAt ? (
                <div className="shrink-0">
                  <ActionButton action={markNoticesReadAction} input={{ id: n.id }} label="Mark read" doneLabel="Read" variant="ghost" />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
