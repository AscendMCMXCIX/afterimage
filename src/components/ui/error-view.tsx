"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, WifiOff } from "lucide-react";
import { Button, buttonClass } from "./button";
import { reportClientEvent } from "@/lib/client-events";
import { getConnectivity, getServerConnectivity, subscribeConnectivity } from "@/lib/connectivity";

/*
  What a route shows when it fails to load. "Try again" re-fetches the page from the server
  (Next.js retry()), so it can recover from a temporary failure without reloading everything; the
  person's place in the app (the shell, the sidebar) stays. Says whether the device is offline.
  The server's details stay in its logs; the reference lets the owner find them.
*/
export function ErrorView({ error, retry, title = "This page couldn't load", homeHref = "/", homeLabel = "Go home", children }: { error: unknown; retry: () => void; title?: string; homeHref?: string; homeLabel?: string; children?: React.ReactNode }) {
  const digest = error && typeof error === "object" && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  const offline = React.useSyncExternalStore(subscribeConnectivity, getConnectivity, getServerConnectivity) === "offline";
  const [retrying, startRetry] = React.useTransition();
  React.useEffect(() => {
    reportClientEvent("render_error", { ref: digest || undefined });
  }, [digest]);
  const Icon = offline ? WifiOff : AlertCircle;
  return (
    <div className="mx-auto flex min-h-[50dvh] max-w-md flex-col justify-center py-10" role="alert" data-testid="route-error">
      <Icon size={22} aria-hidden className="text-bad" />
      <h1 className="mt-3 text-xl font-semibold tracking-tight text-fg">{offline ? "You're offline" : title}</h1>
      <p className="mt-2 text-sm text-fg-subtle">{offline ? "This page needs a connection to load. Try again once you're back online." : (children ?? "It may be a temporary problem. Try again; if it keeps happening, come back a little later.")}</p>
      {digest ? <p className="mt-2 text-xs text-fg-subtle">Reference: {digest}</p> : null}
      <div className="mt-6 flex gap-2">
        <Button variant="primary" busy={retrying} onClick={() => startRetry(() => retry())}>
          Try again
        </Button>
        <Link href={homeHref} className={buttonClass("ghost")}>
          {homeLabel}
        </Link>
      </div>
    </div>
  );
}
