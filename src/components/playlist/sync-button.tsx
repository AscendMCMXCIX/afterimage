"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { exportPlaylistAction, type ExportResult } from "@/server/actions/playlists";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { Notice } from "@/components/ui/misc";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";
import { useUnsaved } from "@/components/editor/unsaved";
import { useIntentKey } from "@/components/ui/use-intent-key";
import { cn } from "@/lib/cn";

/*
  Writes the playlist's current version to the music service. For a linked playlist the user
  chooses between updating it and saving a separate copy (the default for imported playlists, so
  the original stays as it was). If the playlist was edited outside AFTERIMAGE since the last
  sync, nothing is overwritten without an explicit second confirmation.

  - The choice is worked out afresh each time the dialog opens, so after the first "Save" the next
    Sync updates that playlist instead of creating another copy.
  - One press carries one idempotency key; "Try again" after a lost answer sends the same key, so
    Spotify never gets the same playlist twice. Changing the choice makes a new intent (a new key).
  - While the request is under way the dialog stays open (Esc, backdrop and ✕ wait), so its answer
    can't land in a later opening; after a while "Stop waiting" lets the person go.
  - Unsaved edits on screen aren't part of the saved version: the dialog says so first.
*/

type Target = "linked" | "new";

export function SyncButton({ playlistId, version, linked, origin, disabled, providerName }: { playlistId: string; version: number; linked: boolean; origin: "generated" | "imported"; disabled?: boolean; providerName: string }) {
  const router = useRouter();
  const unsaved = useUnsaved(playlistId);
  // Saved as a new playlist from here: it is linked now, even before the page has refreshed.
  const [exported, setExported] = React.useState(false);
  const isLinked = linked || exported;
  const defaultTarget = (): Target => (isLinked && (origin === "generated" || exported) ? "linked" : "new");
  const [open, setOpen] = React.useState(false);
  const [target, setTarget] = React.useState<Target>(defaultTarget);
  const [isPublic, setIsPublic] = React.useState(false);
  const [externalChange, setExternalChange] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);
  const op = useOperation<ExportResult>({ slowAfterMs: 8000 });
  const intent = useIntentKey();

  const submit = (overwrite = false) => {
    if (op.busy) return;
    // The saved version is part of the intent: after a new save, Sync sends the new version.
    const key = intent.keyFor({ target, overwrite, isPublic, version });
    const chosen = target;
    void op.run(() => exportPlaylistAction({ id: playlistId, target: chosen, overwrite, isPublic, idempotencyKey: key }), {
      onSuccess: () => {
        intent.settle({ ok: true });
        setExternalChange(false);
        if (chosen === "new") setExported(true);
        setDone(chosen === "linked" ? `Updated on ${providerName}.` : `Saved as a new playlist on ${providerName}.`);
        router.refresh();
      },
      onError: (err) => {
        // A definite answer ends this intent; a lost one keeps its key for "Try again".
        intent.settle({ ok: false, code: err.code });
        // A playlist may now exist on Spotify: the refreshed page links it, so the next Sync updates it.
        if (err.code === "provider_uncertain") router.refresh();
        if (err.code === "conflict") {
          setExternalChange(true);
          op.reset();
        }
      },
    });
  };

  const openDialog = () => {
    op.reset();
    setTarget(defaultTarget());
    setIsPublic(false);
    setExternalChange(false);
    setDone(null);
    setOpen(true);
  };

  const close = () => {
    if (op.busy) return;
    // The person stopped waiting or the answer was lost: the write may still have finished.
    if (op.phase === "cancelled" || (op.phase === "failed" && op.error?.retryable)) router.refresh();
    setOpen(false);
  };

  const reviewFirst = () => {
    close();
    router.push(`/playlists/${playlistId}?tab=refresh`);
  };

  const options: { value: Target; title: string; body: string }[] = [
    { value: "linked", title: "Update the linked playlist", body: origin === "imported" && !exported ? "Replaces the tracks in your original playlist with this version." : "Replaces its tracks with this version." },
    { value: "new", title: "Save as a new playlist", body: isLinked ? "Leaves the linked playlist as it is and creates a separate one." : `Creates the playlist on ${providerName}.` },
  ];

  return (
    <>
      <Button variant="primary" onClick={openDialog} disabled={disabled} data-testid="sync-open">
        {isLinked ? `Sync to ${providerName === "Spotify" ? "Spotify" : "library"}` : `Save to ${providerName === "Spotify" ? "Spotify" : "library"}`}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={isLinked ? `Sync to ${providerName}` : `Save to ${providerName}`}
        footer={
          done ? (
            <Button onClick={close}>Done</Button>
          ) : externalChange ? (
            <>
              <Button variant="ghost" onClick={reviewFirst} disabled={op.busy}>
                Review changes first
              </Button>
              <Button variant="danger" busy={op.busy} onClick={() => submit(true)}>
                Overwrite their edits
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={close} disabled={op.busy}>
                {unsaved ? "Cancel and save first" : "Cancel"}
              </Button>
              <Button variant="primary" busy={op.busy} onClick={() => submit(false)} data-testid="sync-confirm">
                {unsaved ? (target === "linked" ? "Update with saved version" : "Create from saved version") : target === "linked" ? "Update playlist" : "Create playlist"}
              </Button>
            </>
          )
        }
      >
        {done ? (
          <p className="text-sm text-good" role="status">
            {done}
          </p>
        ) : externalChange ? (
          <div className="flex flex-col gap-3">
            <Notice tone="warn" title="Edited outside AFTERIMAGE">
              This playlist was changed on {providerName} since AFTERIMAGE last synced it. Updating now would replace those edits. Open Refresh to start from the latest version instead, or overwrite them.
            </Notice>
            <OpStatus op={op} working={`Updating on ${providerName}…`} allowCancel />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {unsaved ? (
              <div className="rounded-panel border border-warn/35 bg-surface-2 px-4 py-3 text-sm text-fg-muted" data-testid="sync-unsaved">
                <p className="mb-0.5 font-medium text-warn">You have unsaved changes</p>
                Sync sends the last saved version, not what is on screen. Save first to include your changes, or go ahead with the saved version.
              </div>
            ) : null}
            {isLinked ? (
              <fieldset className="flex flex-col gap-2" disabled={op.busy}>
                <legend className="sr-only">Where to save</legend>
                {options.map((o) => (
                  <label key={o.value} className={cn("flex cursor-pointer gap-3 rounded-panel border p-3", target === o.value ? "border-accent bg-accent/5" : "border-border-strong")}>
                    <input type="radio" name="target" value={o.value} checked={target === o.value} onChange={() => setTarget(o.value)} className="mt-1 accent-[var(--color-accent-fill)]" />
                    <span>
                      <span className="block text-sm font-medium text-fg">{o.title}</span>
                      <span className="block text-sm text-fg-subtle">{o.body}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : (
              <p className="text-sm text-fg-subtle">Creates the playlist on {providerName} with the tracks shown here. After that you can turn on automatic refreshes.</p>
            )}
            {target === "new" ? (
              <label className="flex items-center gap-2 text-sm text-fg-muted">
                <input type="checkbox" checked={isPublic} disabled={op.busy} onChange={(e) => setIsPublic(e.target.checked)} className="accent-[var(--color-accent-fill)]" />
                Show on my public profile
              </label>
            ) : null}
            <OpStatus op={op} working={target === "linked" ? `Updating on ${providerName}…` : `Saving to ${providerName}…`} allowCancel />
          </div>
        )}
      </Dialog>
    </>
  );
}
