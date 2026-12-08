"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { getOpening, getServerOpening, pathOf, settleOpening, subscribeOpening } from "./opening";
import { PageLoading } from "@/components/shell/page-loading";
import { toast } from "@/components/ui/toaster";
import { getConnectivity } from "@/lib/connectivity";
import { listenForSignOut } from "@/lib/local-work";
import { noteNavigation } from "@/lib/call-action";

/*
  Shows the target page's loading screen the moment a navigation or playlist link is pressed, in
  place of the page it was pressed on (kept mounted, only hidden), until the navigation leaves that
  page. Without it a press shows nothing until the whole new page has arrived (and with
  loading.tsx, a press before the link's prefetch is back still showed nothing, while a fast page
  was held back 300 ms by React's Suspense throttle: src/components/shell/page-loading.tsx). If
  nothing has arrived after `giveUpMs`, the old page comes back with a message saying why, so it
  never looks stuck.
*/

export function OpeningBoundary({ children, giveUpMs = 20_000 }: { children: React.ReactNode; giveUpMs?: number }) {
  const opening = React.useSyncExternalStore(subscribeOpening, getOpening, getServerOpening);
  const here = usePathname();
  const target = opening ? pathOf(opening.href) : null;
  const waiting = !!opening && !opening.settled && opening.from === here && target !== here;

  // The navigation arrived (or went somewhere else): done.
  React.useEffect(() => {
    if (opening && !opening.settled && opening.from !== here) settleOpening();
  }, [opening, here]);


  // Another tab signed out: this tab's unsaved work goes too (src/lib/local-work.ts).
  React.useEffect(() => listenForSignOut(), []);

  // Back or Forward replaces whatever was being opened.
  React.useEffect(() => {
    if (!waiting) return;
    window.addEventListener("popstate", settleOpening);
    return () => window.removeEventListener("popstate", settleOpening);
  }, [waiting]);

  // Never wait forever.
  React.useEffect(() => {
    if (!waiting || !opening) return;
    const left = Math.max(0, giveUpMs - (Date.now() - (opening.at ?? Date.now())));
    const t = setTimeout(() => {
      settleOpening();
      const what = opening.name ? `“${opening.name}”` : "This page";
      toast(getConnectivity() === "offline" ? `You're offline, so ${opening.name ? "the playlist" : "the page"} couldn't open. Try again once you're back online.` : `${what} is taking too long to open. Check your connection, then try again.`, "bad");
    }, left);
    return () => clearTimeout(t);
  }, [waiting, opening, giveUpMs]);

  return (
    <>
      {/* A route change, query string included, drops an unanswered server action from Next's queue (src/lib/call-action.ts). */}
      <React.Suspense fallback={null}>
        <NavigationWatch />
      </React.Suspense>
      {waiting && target ? <PageLoading path={target} known={opening.name ? { name: opening.name, summary: opening.summary } : undefined} /> : null}
      <div hidden={waiting}>
        {children}
      </div>
    </>
  );
}

function NavigationWatch() {
  const path = usePathname();
  const query = useSearchParams()?.toString() ?? "";
  React.useEffect(() => noteNavigation(), [path, query]);
  return null;
}
