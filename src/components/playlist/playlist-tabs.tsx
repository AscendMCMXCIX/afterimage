"use client";

import * as React from "react";
import Link from "next/link";
import { PendingHint } from "./playlist-link";
import { setOpening } from "./opening";
import { cn } from "@/lib/cn";

/*
  The playlist's section tabs. A pressed tab is marked at once (and shows a small spinner if its
  section isn't ready yet), and the loading screen keeps the playlist's name and size, so switching
  sections never looks like nothing happened.
*/

export interface TabLink {
  id: string;
  label: string;
  href: string;
  note?: string;
}

export function PlaylistTabs({ tabs, current, playlist }: { tabs: TabLink[]; current: string; playlist: { id: string; name: string; summary: string } }) {
  const [pressed, setPressed] = React.useState<string | null>(null);
  // The server's answer wins once it arrives.
  const [lastCurrent, setLastCurrent] = React.useState(current);
  if (lastCurrent !== current) {
    setLastCurrent(current);
    setPressed(null);
  }
  const shown = pressed ?? current;
  return (
    <nav aria-label="Playlist sections" className="-mx-4 mb-5 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
      <ul className="flex gap-1">
        {tabs.map((t) => (
          <li key={t.id}>
            <Link
              href={t.href}
              aria-current={current === t.id ? "page" : undefined}
              scroll={false}
              onClick={(e) => {
                if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                setPressed(t.id);
                setOpening(playlist);
              }}
              className={cn("relative inline-flex h-10 items-center gap-1 px-3 text-sm transition-colors active:text-fg", shown === t.id ? "text-fg after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:rounded-full after:bg-accent" : "text-fg-subtle hover:text-fg")}
            >
              {t.label}
              {t.note ? <span className="sr-only"> ({t.note})</span> : null}
              <PendingHint label={`Opening ${t.label}`} />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
