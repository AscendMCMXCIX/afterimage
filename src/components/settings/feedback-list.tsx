"use client";

import * as React from "react";
import { X } from "lucide-react";
import { removeFeedbackAction } from "@/server/actions/playlists";
import { Spinner } from "@/components/ui/button";
import { ErrorLine } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";

type Item = { id: string; kind: string; label: string };

export function FeedbackList({ items }: { items: Item[] }) {
  const [list, setList] = React.useState(items);
  if (list.length === 0) return null;
  return (
    <ul className="mt-3 max-h-72 divide-y divide-border overflow-y-auto rounded-panel border border-border">
      {list.map((f) => (
        <FeedbackRow key={f.id} item={f} onRemoved={() => setList((xs) => xs.filter((x) => x.id !== f.id))} />
      ))}
    </ul>
  );
}

/* Each row removes itself independently: its own busy state and its own error, so one slow or failed removal doesn't hold up the others. */
function FeedbackRow({ item: f, onRemoved }: { item: Item; onRemoved: () => void }) {
  const op = useOperation<null>({ slowAfterMs: 5000 });
  const remove = () => void op.run(() => removeFeedbackAction({ id: f.id }), { onSuccess: onRemoved });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
      <span className="w-14 shrink-0 text-2xs uppercase tracking-label text-fg-subtle">{f.kind === "dislike_artist" ? "Artist" : f.kind === "like_track" ? "Liked" : "Track"}</span>
      <span className="min-w-0 flex-1 truncate text-sm text-fg-muted">{f.label}</span>
      {op.busy ? <span className="shrink-0 text-xs text-fg-subtle">Removing…</span> : null}
      <button
        type="button"
        onClick={() => {
          if (!op.busy) remove();
        }}
        aria-label={`Stop avoiding ${f.label}`}
        aria-busy={op.busy || undefined}
        className="relative inline-flex h-8 w-8 shrink-0 touch-manipulation items-center justify-center rounded-md text-fg-subtle transition-colors after:absolute after:-inset-1.5 hover:bg-surface-2 hover:text-fg active:bg-surface-3 aria-busy:cursor-progress"
      >
        {op.busy ? <Spinner className="h-3.5 w-3.5" /> : <X size={14} aria-hidden />}
      </button>
      {op.phase === "failed" && op.error ? <ErrorLine error={op.error} onRetry={op.error.retryable ? remove : undefined} className="basis-full" /> : null}
    </li>
  );
}
