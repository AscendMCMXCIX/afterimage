"use client";

import * as React from "react";
import Link, { useLinkStatus } from "next/link";
import { isPlainClick, setOpening } from "./opening";
import { Spinner } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/*
  Every link that opens a playlist. Pressing it gives feedback at once: the playlist's loading
  screen with its name (OpeningBoundary, src/components/playlist/opening-boundary.tsx), and for a
  row in a list a pressed style and a small "Opening" spinner. Next.js ignores a second click on the
  same link while it's on its way.

  The playlist route deliberately has no loading.tsx: once a Suspense fallback has been shown,
  React holds the real content back until at least 300 ms after it appeared, which made a
  playlist that arrived in 90 ms show its tracks at about 400 ms. The loading screen shown here is
  ordinary state, so the page appears the moment it arrives.

  `variant="row"` (default) is a full-width list row; `variant="plain"` takes only `className`.
*/

export function PlaylistLink({ id, name, summary = "", tab, variant = "row", className, children }: { id: string; name: string; summary?: string; tab?: "automation" | "history" | "refresh"; variant?: "row" | "plain"; className?: string; children: React.ReactNode }) {
  return (
    <Link
      href={tab ? `/playlists/${id}?tab=${tab}` : `/playlists/${id}`}
      onClick={(e) => {
        // A new tab or window opens on its own; this page stays as it is.
        if (isPlainClick(e)) setOpening({ id, name, summary });
      }}
      className={variant === "row" ? cn("group relative flex items-center gap-3 px-3 py-3 transition-colors hover:bg-surface-2 active:bg-surface-3 sm:gap-4 sm:px-4", className) : className}
    >
      {children}
      {variant === "row" ? <PendingHint /> : null}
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
