"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { importPlaylistAction, libraryChangedAction } from "@/server/actions/playlists";
import { Button, buttonClass, Spinner } from "@/components/ui/button";
import { PlaylistLink } from "@/components/playlist/playlist-link";
import { createImportQueue, EMPTY_IMPORT_QUEUE, summarize, type ImportQueueState } from "@/lib/import-queue";
import { reportClientEvent } from "@/lib/client-events";
import type { AppError } from "@/lib/errors";

/*
  The Import page's rows and summary line, drawn from the page-wide import queue
  (src/lib/import-queue.ts). Pressing Import on several rows queues them; they import one at a time
  in the order pressed, and each row shows how its own import is going. Nothing navigates away:
  each finished row offers Open. The queue lives in this module, so it keeps going, and is shown
  again, after leaving the page and coming back.
*/

const queue = createImportQueue({
  importPlaylist: (input) => importPlaylistAction(input),
  libraryChanged: () => libraryChangedAction(),
  onLostAnswer: (code) => reportClientEvent(code === "timeout" ? "action_timeout" : "action_network", { code }),
});

function useImportQueue(): ImportQueueState {
  return React.useSyncExternalStore(queue.subscribe, queue.getState, () => EMPTY_IMPORT_QUEUE);
}

const linkClass = "font-medium text-accent underline-offset-2 hover:underline";

export function ImportButton({ providerPlaylistId, name, summary, disabled, existingId }: { providerPlaylistId: string; name: string; summary: string; disabled?: boolean; existingId: string | null }) {
  const state = useImportQueue();
  const router = useRouter();
  const [checking, startCheck] = React.useTransition();
  const item = state.items[providerPlaylistId];

  if (item?.status === "done" && item.result) {
    return (
      <p className="max-w-48 shrink-0 text-right text-xs text-fg-muted">
        {item.result.existing ? "Already in your library" : <span className="text-good">Imported</span>}
        <span aria-hidden> · </span>
        <PlaylistLink id={item.result.id} name={name} summary={summary} variant="plain" className={linkClass}>
          Open
        </PlaylistLink>
      </p>
    );
  }

  // Already imported (the server says so), and no import of ours is under way for it.
  if (existingId && (!item || item.status === "stopped" || item.status === "failed")) {
    return (
      <PlaylistLink id={existingId} name={name} summary={summary} variant="plain" className={buttonClass("ghost", "sm", "shrink-0")}>
        Open
      </PlaylistLink>
    );
  }

  if (item?.status === "queued") {
    return (
      <div className="flex shrink-0 items-center gap-1 text-xs text-fg-muted">
        <span>Queued</span>
        <Button variant="ghost" size="sm" onClick={() => queue.remove(providerPlaylistId)} aria-label={`Remove ${name} from the queue`}>
          Remove
        </Button>
      </div>
    );
  }

  if (item?.status === "importing") {
    return (
      <div className="flex max-w-48 shrink-0 flex-col items-end gap-0.5 text-right text-xs text-fg-muted">
        <span className="inline-flex h-8 items-center gap-1.5">
          <Spinner className="h-3.5 w-3.5" />
          {item.retries > 0 ? "Trying again…" : "Importing…"}
        </span>
        {item.slow ? (
          <p>
            Still importing…{" "}
            <button type="button" onClick={() => queue.stop(providerPlaylistId)} className="text-fg-subtle underline underline-offset-2 hover:text-fg">
              Stop waiting
            </button>
          </p>
        ) : null}
      </div>
    );
  }

  if (item?.status === "stopped") {
    return (
      <div className="flex max-w-48 shrink-0 flex-col items-end gap-0.5 text-right text-xs text-fg-muted">
        <p>Stopped waiting. The import may still finish.</p>
        <button type="button" onClick={() => startCheck(() => router.refresh())} aria-busy={checking || undefined} className={linkClass}>
          {checking ? "Checking…" : "Check"}
        </button>
      </div>
    );
  }

  const error = item?.status === "failed" ? item.error : null;
  if (error) return <ImportError error={error} onRetry={() => queue.retry(providerPlaylistId)} />;

  return (
    <Button size="sm" className="shrink-0" onClick={() => queue.enqueue(providerPlaylistId, name)} disabled={disabled} aria-label={`Import ${name}`}>
      {disabled ? "Empty" : "Import"}
    </Button>
  );
}

function ImportError({ error, onRetry }: { error: AppError; onRetry: () => void }) {
  return (
    <div role="alert" className="flex max-w-48 shrink-0 flex-col items-end gap-0.5 text-right text-xs text-bad">
      <p>
        <span className="font-medium">{error.title}.</span> {error.message}
      </p>
      {error.fix ? (
        error.fix.href.startsWith("/api/") || error.fix.reload ? (
          <a href={error.fix.href} className={linkClass}>
            {error.fix.label}
          </a>
        ) : (
          <Link href={error.fix.href} className={linkClass}>
            {error.fix.label}
          </Link>
        )
      ) : null}
      {error.retryable ? (
        <button type="button" onClick={onRetry} className={linkClass}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** The line above the list: a hint while idle, progress while the queue runs, the outcome when it's done. */
export function ImportQueueSummary() {
  const state = useImportQueue();
  const [now, setNow] = React.useState(() => Date.now());
  const paused = state.paused;
  React.useEffect(() => {
    if (!paused) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [paused]);
  const summary = summarize(state, now);
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="import-summary">
      {/* Always rendered, so screen readers hear each change politely. */}
      <p role="status" aria-live="polite" className={summary ? "text-fg-muted" : "text-fg-subtle"}>
        {summary?.text ?? "Press Import on as many playlists as you like. They import one at a time."}
      </p>
      {paused ? (
        <>
          {summary?.detail ? <span className="tabular text-fg-subtle">{summary.detail}</span> : null}
          <span className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={queue.resume}>
              Carry on now
            </Button>
            <Button variant="ghost" size="sm" onClick={queue.cancelQueued}>
              Cancel the rest
            </Button>
          </span>
        </>
      ) : null}
    </div>
  );
}
