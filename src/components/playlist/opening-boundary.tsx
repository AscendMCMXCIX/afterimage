"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { getOpening, getServerOpening, settleOpening, subscribeOpening } from "./opening";
import { PlaylistLoading } from "./playlist-loading";
import { toast } from "@/components/ui/toaster";
import { getConnectivity } from "@/lib/connectivity";

/*
  Shows the playlist's loading screen the moment a playlist is pressed, in place of the page it was
  pressed on (kept mounted, only hidden), until the navigation leaves that page. Next.js shows its
  own loading screen (loading.tsx) only once it knows the route; a press that lands before the
  link's prefetch has come back would otherwise leave the old page on screen with no response
  until the whole new page arrives. If nothing has arrived after `giveUpMs`, the old page comes
  back with a message saying why, so it never looks stuck.
*/

export function OpeningBoundary({ children, giveUpMs = 20_000 }: { children: React.ReactNode; giveUpMs?: number }) {
  const opening = React.useSyncExternalStore(subscribeOpening, getOpening, getServerOpening);
  const here = usePathname();
  const waiting = !!opening && !opening.settled && opening.from === here && !here.startsWith(`/playlists/${opening.id}`);

  // The navigation arrived (or went somewhere else): done.
  React.useEffect(() => {
    if (opening && !opening.settled && opening.from !== here) settleOpening();
  }, [opening, here]);

  // Never wait forever.
  React.useEffect(() => {
    if (!waiting || !opening) return;
    const left = Math.max(0, giveUpMs - (Date.now() - (opening.at ?? Date.now())));
    const t = setTimeout(() => {
      settleOpening();
      toast(getConnectivity() === "offline" ? "You're offline, so the playlist couldn't open. Try again once you're back online." : `“${opening.name}” is taking too long to open. Check your connection, then try again.`, "bad");
    }, left);
    return () => clearTimeout(t);
  }, [waiting, opening, giveUpMs]);

  return (
    <>
      {waiting ? <PlaylistLoading known={opening} /> : null}
      <div hidden={waiting}>
        {children}
      </div>
    </>
  );
}
