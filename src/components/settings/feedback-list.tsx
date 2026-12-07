"use client";

import * as React from "react";
import { X } from "lucide-react";
import { removeFeedbackAction } from "@/server/actions/playlists";

export function FeedbackList({ items }: { items: { id: string; kind: string; label: string }[] }) {
  const [list, setList] = React.useState(items);
  const [error, setError] = React.useState<string | null>(null);
  if (list.length === 0) return null;
  const remove = async (id: string) => {
    setError(null);
    const res = await removeFeedbackAction({ id });
    if (!res.ok) return setError(res.error);
    setList((xs) => xs.filter((x) => x.id !== id));
  };
  return (
    <>
      <ul className="mt-3 max-h-72 divide-y divide-border overflow-y-auto rounded-panel border border-border">
        {list.map((f) => (
          <li key={f.id} className="flex items-center gap-3 px-3 py-2">
            <span className="w-14 shrink-0 text-2xs uppercase tracking-label text-fg-subtle">{f.kind === "dislike_artist" ? "Artist" : f.kind === "like_track" ? "Liked" : "Track"}</span>
            <span className="min-w-0 flex-1 truncate text-sm text-fg-muted">{f.label}</span>
            <button type="button" onClick={() => remove(f.id)} aria-label={`Stop avoiding ${f.label}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-fg-subtle hover:bg-surface-2 hover:text-fg">
              <X size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      ) : null}
    </>
  );
}
