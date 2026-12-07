"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { getOpening, getServerOpening, subscribeOpening } from "./opening";
import { Bar, LoadingRegion } from "@/components/ui/skeletons";

/*
  The playlist page while it loads. Shows the name and size the list already knew (when the
  playlist was opened from the list), then placeholders for the tabs and tracks in the page's real
  layout, so nothing jumps when the tracks arrive.
*/
export function PlaylistLoading({ known: given }: { known?: { name: string; summary?: string } } = {}) {
  const opening = React.useSyncExternalStore(subscribeOpening, getOpening, getServerOpening);
  const path = usePathname();
  const known = given ?? (opening?.id && opening.name && path.startsWith(`/playlists/${opening.id}`) ? { name: opening.name, summary: opening.summary } : null);
  return (
    <LoadingRegion label={known ? `Opening ${known.name}…` : "Opening playlist…"}>
      <header className="mb-5 flex flex-col gap-2">
        <span className="label-text">Playlists</span>
        {known ? <h1 className="truncate text-xl font-semibold tracking-tight text-fg sm:text-2xl">{known.name}</h1> : <Bar className="h-7 w-56" />}
        {known ? <p className="text-sm text-fg-subtle tabular">{known.summary}</p> : <Bar className="h-4 w-40" />}
      </header>
      <div className="-mx-4 mb-5 flex gap-1 border-b border-border px-4 pb-2.5 sm:mx-0 sm:px-0">
        {[56, 60, 82, 58].map((w, i) => (
          <Bar key={i} className="h-5" style={{ width: w }} />
        ))}
      </div>
      <div className="panel mb-4 flex flex-col gap-3 p-4">
        <Bar className="h-4 w-48" />
        <Bar className="h-1.5 w-full" />
      </div>
      <ul className="panel divide-y divide-border p-0">
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
            <Bar className="h-10 w-10 shrink-0 rounded-sm" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Bar className={i % 2 ? "h-4 w-2/5" : "h-4 w-1/2"} />
              <Bar className="h-3 w-1/3" />
            </div>
            <Bar className="h-3 w-10" />
          </li>
        ))}
      </ul>
    </LoadingRegion>
  );
}
