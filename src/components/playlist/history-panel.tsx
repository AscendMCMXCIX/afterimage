"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { markRunsSeenAction } from "@/server/actions/automation";
import { restoreVersionAction } from "@/server/actions/playlists";
import { formatDateTime, plural } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState } from "@/components/ui/misc";

/*
  Version history (every saved state, restorable) and refresh history (every automatic or manual
  run with its outcome). Restoring creates a new version, so nothing is ever lost by restoring.
*/

const REASON: Record<string, string> = {
  generated: "Created",
  edited: "Edited",
  imported: "Imported",
  refreshed: "Refreshed",
  restored: "Restored",
  external: "Edited on Spotify",
  optimised: "Order optimised",
  rebuilt: "Rebuilt",
};

export interface VersionView {
  version: number;
  reason: string;
  author: "user" | "automation";
  note: string | null;
  createdAt: string;
  trackCount: number;
}

export interface RunView {
  id: string;
  trigger: "schedule" | "manual";
  status: "running" | "succeeded" | "failed" | "skipped";
  startedAt: string;
  added: number;
  removed: number;
  message: string | null;
  toVersion: number | null;
  externalChangeDetected: boolean;
}

export function HistoryPanel({ playlistId, currentVersion, versions, runs, tz }: { playlistId: string; currentVersion: number; versions: VersionView[]; runs: RunView[]; tz: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<number | null>(null);
  const [message, setMessage] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);

  React.useEffect(() => {
    if (runs.length) void markRunsSeenAction({ playlistId }).catch(() => undefined);
  }, [runs.length, playlistId]);

  const restore = async (version: number) => {
    setBusy(version);
    setMessage(null);
    const res = await restoreVersionAction({ id: playlistId, version });
    setBusy(null);
    if (!res.ok) return setMessage({ tone: "bad", text: res.error });
    setMessage({ tone: "good", text: `Version ${version} restored as version ${res.data.version}.` });
    router.refresh();
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section aria-labelledby="versions-title" className="min-w-0">
        <h2 id="versions-title" className="label-text mb-2">
          Versions
        </h2>
        {message ? (
          <p role={message.tone === "bad" ? "alert" : "status"} className={message.tone === "bad" ? "mb-2 text-sm text-bad" : "mb-2 text-sm text-good"}>
            {message.text}
          </p>
        ) : null}
        <ol className="panel divide-y divide-border p-0">
          {versions.map((v) => (
            <li key={v.version} className="flex items-start gap-3 px-3 py-3 sm:px-4">
              <span className="tabular mt-0.5 w-8 shrink-0 text-xs text-fg-subtle">v{v.version}</span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm text-fg">
                  {REASON[v.reason] ?? v.reason}
                  {v.author === "automation" ? <Badge>Automatic</Badge> : null}
                  {v.version === currentVersion ? <Badge tone="accent">Current</Badge> : null}
                </p>
                <p className="mt-0.5 text-xs text-fg-subtle">
                  {formatDateTime(v.createdAt, tz)} · {plural(v.trackCount, "track")}
                </p>
                {v.note ? <p className="mt-1 text-xs text-fg-subtle">{v.note}</p> : null}
              </div>
              {v.version !== currentVersion ? (
                <Button size="sm" variant="ghost" busy={busy === v.version} disabled={busy !== null} onClick={() => restore(v.version)}>
                  Restore
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-fg-subtle">Older versions are removed when the limit on kept versions is reached. Restoring writes to AFTERIMAGE; sync to update Spotify.</p>
      </section>

      <section aria-labelledby="runs-title" className="min-w-0">
        <h2 id="runs-title" className="label-text mb-2">
          Refreshes
        </h2>
        {runs.length === 0 ? (
          <EmptyState title="No refreshes yet">Automatic and manual refreshes appear here with what changed.</EmptyState>
        ) : (
          <ol className="panel divide-y divide-border p-0">
            {runs.map((r) => (
              <li key={r.id} className="px-3 py-3 sm:px-4">
                <p className="flex flex-wrap items-center gap-2 text-sm text-fg">
                  <StatusBadge status={r.status} />
                  <span>{r.trigger === "schedule" ? "Scheduled" : "Manual"}</span>
                  <span className="text-xs text-fg-subtle">{formatDateTime(r.startedAt, tz)}</span>
                </p>
                {r.status === "succeeded" && (r.added || r.removed) ? (
                  <p className="tabular mt-1 text-xs text-fg-muted">
                    {r.added} added, {r.removed} removed{r.toVersion ? ` · version ${r.toVersion}` : ""}
                  </p>
                ) : null}
                {r.message ? <p className="mt-1 text-xs text-fg-subtle">{r.message}</p> : null}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function StatusBadge({ status }: { status: RunView["status"] }) {
  if (status === "succeeded") return <Badge tone="good">Done</Badge>;
  if (status === "failed") return <Badge tone="bad">Failed</Badge>;
  if (status === "skipped") return <Badge tone="warn">Skipped</Badge>;
  return <Badge tone="info">Running</Badge>;
}
