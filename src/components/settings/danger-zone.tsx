"use client";

import * as React from "react";
import { deleteAccountAction, disconnectProviderAction, signOutEverywhereAction } from "@/server/actions/account";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { Dialog } from "@/components/ui/overlay";

type Which = "signout" | "disconnect" | "delete" | null;

export function DangerZone({ isOwner, providerName }: { isOwner: boolean; providerName: string }) {
  const [open, setOpen] = React.useState<Which>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState("");

  const close = () => {
    setOpen(null);
    setError(null);
    setConfirm("");
  };

  const act = async () => {
    setBusy(true);
    setError(null);
    const res = open === "signout" ? await signOutEverywhereAction() : open === "disconnect" ? await disconnectProviderAction() : await deleteAccountAction({ confirm });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    window.location.assign(open === "disconnect" ? "/settings" : "/");
  };

  const copy = {
    signout: { title: "Sign out everywhere?", body: "Every session on every device is signed out, including this one.", action: "Sign out everywhere" },
    disconnect: { title: `Disconnect ${providerName}?`, body: `AFTERIMAGE deletes everything it got from ${providerName} for your account straight away: your playlists in AFTERIMAGE with their history, automatic refreshes and avoided tracks. Your playlists on ${providerName} itself are not touched. To also remove AFTERIMAGE's access on Spotify's side, visit spotify.com/account/apps.`, action: "Disconnect and delete" },
    delete: { title: "Delete your account?", body: "Your account and everything AFTERIMAGE stores for it are deleted permanently. Playlists already on Spotify stay there. This can't be undone.", action: "Delete account" },
  } as const;

  return (
    <div className="mt-6 border-t border-border pt-4">
      <h3 className="text-sm font-medium text-fg-muted">Sessions and deletion</h3>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onClick={() => setOpen("signout")}>
          Sign out everywhere
        </Button>
        <Button size="sm" variant="danger" onClick={() => setOpen("disconnect")}>
          Disconnect {providerName}
        </Button>
        <Button size="sm" variant="danger" onClick={() => setOpen("delete")} disabled={isOwner} title={isOwner ? "The owner account can't be deleted from the app." : undefined}>
          Delete account
        </Button>
      </div>
      {open ? (
        <Dialog
          open
          onClose={close}
          title={copy[open].title}
          footer={
            <>
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button variant="danger" busy={busy} onClick={act} disabled={open === "delete" && confirm !== "DELETE"}>
                {copy[open].action}
              </Button>
            </>
          }
        >
          <p className="text-sm text-fg-muted">{copy[open].body}</p>
          {open === "delete" ? (
            <div className="mt-4">
              <Label htmlFor="confirm-delete">Type DELETE to confirm</Label>
              <Input id="confirm-delete" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" autoCapitalize="characters" />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="mt-3 text-sm text-bad">
              {error}
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}
