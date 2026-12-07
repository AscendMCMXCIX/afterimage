"use client";

import * as React from "react";
import Link, { useLinkStatus } from "next/link";
import { setOpening } from "./opening";
import { Spinner } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/*
  A row in the playlist list. Pressing it gives feedback at once (pressed style, then a small
  "Opening" spinner if the page isn't ready yet) and hands the name and size to the loading screen.
  Next.js ignores a second click on the same link while it's on its way.
*/

export function PlaylistLink({ id, name, summary, className, children }: { id: string; name: string; summary: string; className?: string; children: React.ReactNode }) {
  return (
    <Link
      href={`/playlists/${id}`}
      onClick={(e) => {
        // A new tab or window opens on its own; this page stays as it is.
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        setOpening({ id, name, summary });
      }}
      className={cn("group relative flex items-center gap-3 px-3 py-3 transition-colors hover:bg-surface-2 active:bg-surface-3 sm:gap-4 sm:px-4", className)}
    >
      {children}
      <PendingHint />
    </Link>
  );
}

/** Always rendered, toggled by opacity, so showing it moves nothing. */
export function PendingHint({ label = "Opening" }: { label?: string }) {
  const { pending } = useLinkStatus();
  return (
    <span className={cn("pointer-events-none flex w-4 shrink-0 items-center justify-center text-fg-subtle transition-opacity duration-150", pending ? "opacity-100" : "opacity-0")} aria-hidden={!pending}>
      <Spinner className="h-3.5 w-3.5" />
      {pending ? <span className="sr-only">{label}…</span> : null}
    </span>
  );
}
