"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { importPlaylistAction } from "@/server/actions/playlists";
import { Button } from "@/components/ui/button";
import { useOperation } from "@/components/ui/use-operation";
import { newIdempotencyKey } from "@/lib/call-action";

/*
  Import one playlist from the music service. One import at a time on the page: while one is under
  way (until its playlist has opened), the other rows' Import buttons wait, so two quick presses
  can't both use the allowance and land on the wrong playlist. The rows are rendered by the server
  page, so the page-wide "importing" state lives in this module.

  Each press carries an idempotency key; "Try again" after a lost answer reuses it.
*/

let importing: string | null = null;
const listeners = new Set<() => void>();
function setImporting(id: string | null) {
  importing = id;
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function ImportButton({ providerPlaylistId, name, disabled }: { providerPlaylistId: string; name: string; disabled?: boolean }) {
  const router = useRouter();
  const op = useOperation<{ id: string; existing: boolean }>({ slowAfterMs: 8000 });
  const current = React.useSyncExternalStore(
    subscribe,
    () => importing,
    () => null,
  );
  const otherImport = current !== null && current !== providerPlaylistId;
  const keyRef = React.useRef<string | null>(null);

  // Leaving the page (the import opened its playlist) frees the page-wide slot.
  React.useEffect(
    () => () => {
      if (importing === providerPlaylistId) setImporting(null);
    },
    [providerPlaylistId],
  );

  const go = () => {
    if (importing !== null || op.busy) return;
    keyRef.current ??= newIdempotencyKey();
    const key = keyRef.current;
    setImporting(providerPlaylistId);
    void op.run(() => importPlaylistAction({ providerPlaylistId, idempotencyKey: key }), {
      onSuccess: (data) => {
        keyRef.current = null;
        router.push(`/playlists/${data.id}?tab=refresh`);
      },
      onError: (err) => {
        if (!err.retryable) keyRef.current = null;
      },
    });
  };

  // The slot is held while this import is under way, including while its playlist opens; a
  // failure or "Stop waiting" frees it at once.
  React.useEffect(() => {
    if (!op.busy && importing === providerPlaylistId) setImporting(null);
  }, [op.busy, providerPlaylistId]);

  const error = op.phase === "failed" ? op.error : null;
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Button size="sm" onClick={go} busy={op.busy} disabled={disabled || otherImport} aria-label={`Import ${name}`}>
        {disabled ? "Empty" : "Import"}
      </Button>
      {op.phase === "slow" ? (
        <p role="status" className="max-w-48 text-right text-xs text-fg-muted">
          Still importing…{" "}
          <button type="button" onClick={op.cancel} className="text-fg-subtle underline underline-offset-2 hover:text-fg">
            Stop waiting
          </button>
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="flex max-w-48 flex-col items-end gap-0.5 text-right text-xs text-bad">
          <p>
            <span className="font-medium">{error.title}.</span> {error.message}
          </p>
          {error.fix ? (
            error.fix.href.startsWith("/api/") ? (
              <a href={error.fix.href} className="font-medium text-accent underline-offset-2 hover:underline">
                {error.fix.label}
              </a>
            ) : (
              <Link href={error.fix.href} className="font-medium text-accent underline-offset-2 hover:underline">
                {error.fix.label}
              </Link>
            )
          ) : null}
          {error.retryable ? (
            <button type="button" onClick={go} className="font-medium text-accent underline-offset-2 hover:underline">
              Try again
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
