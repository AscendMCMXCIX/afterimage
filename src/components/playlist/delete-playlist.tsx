"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { deletePlaylistAction } from "@/server/actions/playlists";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";

export function DeletePlaylist({ playlistId, name, linked }: { playlistId: string; name: string; linked: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const confirm = async () => {
    setBusy(true);
    const res = await deletePlaylistAction({ id: playlistId });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.push("/playlists");
    router.refresh();
  };
  return (
    <>
      <Button variant="quiet" size="sm" onClick={() => setOpen(true)} className="px-0">
        Remove from AFTERIMAGE
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Remove this playlist?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" busy={busy} onClick={confirm}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm text-fg-muted">
          “{name}”, its version history and any automatic refreshes will be removed from AFTERIMAGE.{linked ? " The playlist on Spotify is left as it is." : ""}
        </p>
        {error ? (
          <p className="mt-3 text-sm text-bad" role="alert">
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
