"use client";

import * as React from "react";
import { WifiOff, RefreshCw, Wifi } from "lucide-react";
import { getConnectivity, getServerConnectivity, subscribeConnectivity, type Connectivity } from "@/lib/connectivity";
import { cn } from "@/lib/cn";

/*
  A small pill at the top of the page, shown only when the connection affects what the person is
  doing: offline, or reconnecting after a request didn't get through. It says "Back online" for a
  moment when the connection returns, then disappears. Nothing on the page is lost meanwhile: each
  control keeps what was entered and offers to try again.
*/

export function ConnectionStatus() {
  const state = React.useSyncExternalStore(subscribeConnectivity, getConnectivity, getServerConnectivity);
  const [recovered, setRecovered] = React.useState(false);
  const prev = React.useRef<Connectivity>(state);
  React.useEffect(() => {
    if (prev.current !== "online" && state === "online") {
      setRecovered(true);
      const t = setTimeout(() => setRecovered(false), 2500);
      prev.current = state;
      return () => clearTimeout(t);
    }
    prev.current = state;
  }, [state]);

  const show = state !== "online" || recovered;
  const text = state === "offline" ? "You're offline. What's on this page stays here." : state === "reconnecting" ? "Reconnecting to AFTERIMAGE…" : "Back online";
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-4" style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}>
      <p role="status" aria-live="polite" className="contents">
        {show ? (
          <span data-testid="connection-status" className={cn("animate-enter pointer-events-auto inline-flex items-center gap-2 rounded-full border bg-surface-2 px-3 py-1.5 text-xs text-fg shadow-lg", state === "online" ? "border-good/35" : "border-warn/40")}>
            {state === "offline" ? <WifiOff size={14} aria-hidden className="text-warn" /> : state === "reconnecting" ? <RefreshCw size={14} aria-hidden className="animate-spin text-warn" /> : <Wifi size={14} aria-hidden className="text-good" />}
            {text}
          </span>
        ) : null}
      </p>
    </div>
  );
}
