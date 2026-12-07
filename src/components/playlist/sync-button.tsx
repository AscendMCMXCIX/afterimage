"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { exportPlaylistAction } from "@/server/actions/playlists";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { Notice } from "@/components/ui/misc";
import { cn } from "@/lib/cn";

/*
  Writes the playlist's current version to the music service. For a linked playlist the user
  chooses between updating it and saving a separate copy (the default for imported playlists, so
  the original stays as it was). If the playlist was edited outside AFTERIMAGE since the last
  sync, nothing is overwritten without an explicit second confirmation.
*/

type Target = "linked" | "new";

export function SyncButton({ playlistId, linked, origin, disabled, providerName }: { playlistId: string; linked: boolean; origin: "generated" | "imported"; disabled?: boolean; providerName: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [target, setTarget] = React.useState<Target>(linked && origin === "generated" ? "linked" : "new");
  const [isPublic, setIsPublic] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [externalChange, setExternalChange] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);

  const submit = async (overwrite = false) => {
    setBusy(true);
    setError(null);
    const res = await exportPlaylistAction({ id: playlistId, target, overwrite, isPublic });
    setBusy(false);
    if (!res.ok) {
      if (/changed outside AFTERIMAGE/i.test(res.error)) return setExternalChange(true);
      return setError(res.error);
    }
    setExternalChange(false);
    setDone(target === "linked" ? `Updated on ${providerName}.` : `Saved as a new playlist on ${providerName}.`);
    router.refresh();
  };

  const close = () => {
    setOpen(false);
    setError(null);
    setExternalChange(false);
    setDone(null);
  };

  const options: { value: Target; title: string; body: string }[] = [
    { value: "linked", title: "Update the linked playlist", body: origin === "imported" ? "Replaces the tracks in your original playlist with this version." : "Replaces its tracks with this version." },
    { value: "new", title: "Save as a new playlist", body: linked ? "Leaves the linked playlist as it is and creates a separate one." : `Creates the playlist on ${providerName}.` },
  ];

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)} disabled={disabled} data-testid="sync-open">
        {linked ? `Sync to ${providerName === "Spotify" ? "Spotify" : "library"}` : `Save to ${providerName === "Spotify" ? "Spotify" : "library"}`}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={linked ? `Sync to ${providerName}` : `Save to ${providerName}`}
        footer={
          done ? (
            <Button onClick={close}>Done</Button>
          ) : externalChange ? (
            <>
              <Button variant="ghost" onClick={() => router.push(`/playlists/${playlistId}?tab=refresh`)}>
                Review changes first
              </Button>
              <Button variant="danger" busy={busy} onClick={() => submit(true)}>
                Overwrite their edits
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button variant="primary" busy={busy} onClick={() => submit(false)} data-testid="sync-confirm">
                {target === "linked" ? "Update playlist" : "Create playlist"}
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
          <Notice tone="warn" title="Edited outside AFTERIMAGE">
            This playlist was changed on {providerName} since AFTERIMAGE last synced it. Updating now would replace those edits. Open Refresh to start from the latest version instead, or overwrite them.
          </Notice>
        ) : (
          <div className="flex flex-col gap-4">
            {linked ? (
              <fieldset className="flex flex-col gap-2">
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
                <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="accent-[var(--color-accent-fill)]" />
                Show on my public profile
              </label>
            ) : null}
            {error ? (
              <p className="text-sm text-bad" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </Dialog>
    </>
  );
}
