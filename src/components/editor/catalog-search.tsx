"use client";

import * as React from "react";
import { Search } from "lucide-react";
import type { SearchHit } from "@/server/actions/create";
import { getResult } from "@/lib/api-client";
import { describeError, isTransient } from "@/lib/errors";
import { backoffMs } from "@/lib/connectivity";
import { Input } from "@/components/ui/field";
import { Artwork } from "@/components/ui/misc";
import { Spinner } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/*
  Search the music catalogue (and, for signed-in users, their own playlists). Results are a plain
  list of buttons with a polite live region announcing how many came back, which works the same
  with a pointer, a keyboard and a screen reader.

  Requests go to /api/search (a POST, so what is typed stays out of addresses and logs), not
  through a server action: an outdated query is cancelled as
  soon as the text changes, and a search never waits behind a slow action on the page (making a
  playlist, Fill, Replace). Requests are debounced; a dropped connection is retried twice with
  backoff (searching changes nothing); every request ends within 15 seconds.
*/

type Kind = "track" | "artist" | "album" | "playlist";

export function CatalogSearch({
  types,
  onPick,
  placeholder,
  label,
  isPicked,
  actionLabel = "Add",
  autoFocus,
  id,
  source = "catalog",
  delayMs = 320,
}: {
  types: Kind[];
  onPick: (hit: SearchHit) => void;
  placeholder: string;
  label: string;
  isPicked?: (hit: SearchHit) => boolean;
  actionLabel?: string;
  autoFocus?: boolean;
  id: string;
  /** "open": search open music data in place of the catalogue (curation v2). */
  source?: "catalog" | "open";
  delayMs?: number;
}) {
  const [query, setQuery] = React.useState("");
  const [hits, setHits] = React.useState<SearchHit[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ text: string; retryable: boolean } | null>(null);
  const [retryTick, setRetryTick] = React.useState(0);
  const seq = React.useRef(0);
  const typesKey = types.join(",");

  const onChange = (value: string) => {
    setQuery(value);
    const q = value.trim();
    seq.current++;
    if (q.length < 2) {
      setHits([]);
      setError(null);
      setBusy(false);
    } else setBusy(true);
  };

  // Debounced search. Changing the text cancels the request for the old text.
  React.useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const mine = seq.current;
    const ac = new AbortController();
    const body = source === "open" ? { source: "open", q } : { types: typesKey.split(","), q };
    const timer = setTimeout(async () => {
      let res = await getResult<SearchHit[]>("/api/search", { body, signal: ac.signal, timeoutMs: 15_000 });
      for (let i = 0; i < 2 && !res.ok && isTransient(res.code) && res.code !== "offline" && !ac.signal.aborted; i++) {
        await new Promise((r) => setTimeout(r, backoffMs(i, 600, 3000)));
        if (ac.signal.aborted) return;
        res = await getResult<SearchHit[]>("/api/search", { body, signal: ac.signal, timeoutMs: 15_000 });
      }
      if (mine !== seq.current || ac.signal.aborted) return;
      setBusy(false);
      if (res.ok) {
        setHits(res.data);
        setError(null);
      } else {
        setHits([]);
        const err = describeError(res, { write: false });
        setError({ text: err.kind === "invalid" || err.kind === "rate_limited" || err.kind === "spotify" ? err.message : `${err.title}. ${err.kind === "offline" ? "Search needs a connection." : "Search didn't answer."}`, retryable: err.retryable });
      }
    }, delayMs);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [query, typesKey, source, delayMs, retryTick]);

  const retry = () => {
    seq.current++;
    setBusy(true);
    setError(null);
    setRetryTick((t) => t + 1);
  };

  const resultsId = `${id}-results`;
  return (
    <div>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="relative">
        <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
        <Input id={id} type="search" value={query} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" onKeyDown={closeDialogOnEscape} className="pl-9 pr-9" aria-controls={hits.length > 0 ? resultsId : undefined} autoFocus={autoFocus} maxLength={120} />
        {busy ? <Spinner className="absolute right-3 top-3 text-fg-subtle" /> : null}
      </div>
      <p className="sr-only" aria-live="polite">
        {query.trim().length < 2 ? "" : busy ? "Searching…" : error ? "" : `${hits.length} results`}
      </p>
      {error ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-bad" role="alert">
          <span>{error.text}</span>
          {error.retryable ? (
            <button type="button" onClick={retry} className="font-medium text-fg underline underline-offset-2 hover:text-accent">
              Try again
            </button>
          ) : null}
        </p>
      ) : null}
      {hits.length > 0 ? (
        <ul id={resultsId} className="mt-2 divide-y divide-border overflow-hidden rounded-panel border border-border bg-surface">
          {hits.map((hit) => {
            const picked = isPicked?.(hit) ?? false;
            return (
              <li key={`${hit.kind}:${hit.id}`}>
                <button type="button" disabled={picked} onClick={() => onPick(hit)} className={cn("flex w-full items-center gap-3 px-3 py-2 text-left transition-colors", picked ? "opacity-60" : "hover:bg-surface-2 focus-visible:bg-surface-2")}>
                  <Artwork src={hit.imageUrl} alt="" size={36} className={hit.kind === "artist" ? "rounded-full" : undefined} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-fg">{hit.label}</span>
                    <span className="block truncate text-xs text-fg-subtle">{hit.kind === "track" ? `Track · ${hit.sublabel}` : hit.sublabel}</span>
                  </span>
                  <span className={cn("shrink-0 text-xs font-medium", picked ? "text-fg-subtle" : "text-accent")}>{picked ? "Added" : actionLabel}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : query.trim().length >= 2 && !busy && !error ? (
        <p className="mt-2 text-sm text-fg-subtle">Nothing found. Try a shorter or different search.</p>
      ) : null}
    </div>
  );
}

/**
 * Inside a dialog, one Escape closes it. A search field's own Escape (clearing the text) would
 * otherwise use up the first press, so the dialog only closed on the second.
 */
function closeDialogOnEscape(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key !== "Escape") return;
  const dialog = e.currentTarget.closest("dialog");
  if (!dialog?.open) return;
  e.preventDefault();
  dialog.close();
}
