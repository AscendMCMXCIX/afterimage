"use client";

import * as React from "react";
import { Search } from "lucide-react";
import { searchCatalogAction, type SearchHit } from "@/server/actions/create";
import type { ActionResult } from "@/server/actions/result";
import { Input } from "@/components/ui/field";
import { Artwork } from "@/components/ui/misc";
import { Spinner } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/*
  Search the music catalogue (and, for signed-in users, their own playlists). Results are a plain
  list of buttons with a polite live region announcing how many came back, which works the same
  with a pointer, a keyboard and a screen reader. Requests are debounced and stale replies dropped.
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
  search,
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
  /** Another search to run in place of the catalogue (curation v2 searches MusicBrainz). */
  search?: (query: string) => Promise<ActionResult<SearchHit[]>>;
  delayMs?: number;
}) {
  const [query, setQuery] = React.useState("");
  const [hits, setHits] = React.useState<SearchHit[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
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

  // Debounced search; replies to an older query are dropped.
  React.useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const mine = seq.current;
    const timer = setTimeout(async () => {
      const res = search ? await search(q) : await searchCatalogAction(q, typesKey.split(",") as Kind[]);
      if (mine !== seq.current) return;
      setBusy(false);
      if (res.ok) {
        setHits(res.data);
        setError(null);
      } else {
        setHits([]);
        setError(res.error);
      }
    }, delayMs);
    return () => clearTimeout(timer);
  }, [query, typesKey, search, delayMs]);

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
        {query.trim().length >= 2 && !busy ? `${hits.length} results` : ""}
      </p>
      {error ? (
        <p className="mt-2 text-sm text-bad" role="alert">
          {error}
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
