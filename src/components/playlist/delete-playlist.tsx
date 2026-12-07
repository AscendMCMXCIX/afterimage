"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { deletePlaylistAction } from "@/server/actions/playlists";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";
import { toast } from "@/components/ui/toaster";

/*
  Removes the playlist from AFTERIMAGE. Remove stays working, and the dialog stays open, until the
  playlist list has opened, so a second press can't be sent in between; the list then confirms it
  with a short note.
*/

export function DeletePlaylist({ playlistId, name, linked }: { playlistId: string; name: string; linked: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const op = useOperation<null>();

  const openDialog = () => {
    op.reset();
    setOpen(true);
  };
  const close = () => {
    if (op.busy) return;
    setOpen(false);
  };
  const confirm = () => {
    void op.run(() => deletePlaylistAction({ id: playlistId }), {
      onSuccess: () => {
        toast(`Removed “${name}” from AFTERIMAGE.`);
        router.push("/playlists");
        router.refresh();
      },
    });
  };

  return (
    <>
      <Button variant="quiet" size="sm" onClick={openDialog} className="px-0">
        Remove from AFTERIMAGE
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title="Remove this playlist?"
        footer={
          <>
            <Button variant="ghost" onClick={close} disabled={op.busy}>
              Cancel
            </Button>
            <Button variant="danger" busy={op.busy} onClick={confirm}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm text-fg-muted">
          “{name}”, its version history and any automatic refreshes will be removed from AFTERIMAGE.{linked ? " The playlist on Spotify is left as it is." : ""}
        </p>
        <OpStatus op={op} className="mt-3" working="Removing…" allowCancel />
      </Dialog>
    </>
  );
}
