"use client";

import * as React from "react";
import { deleteAccountAction, disconnectProviderAction, signOutEverywhereAction } from "@/server/actions/account";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { Dialog } from "@/components/ui/overlay";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";
import { clearLocalWork } from "@/lib/local-work";

type Which = "signout" | "disconnect" | "delete" | null;

export function DangerZone({ isOwner, providerName }: { isOwner: boolean; providerName: string }) {
  const [open, setOpen] = React.useState<Which>(null);
  const [confirm, setConfirm] = React.useState("");
  // Set once the page is being replaced (a full load), so nothing can be pressed in between:
  // "done" after the server confirmed, "check" when its answer was lost and a reload shows the outcome.
  const [leaving, setLeaving] = React.useState<"done" | "check" | null>(null);
  const op = useOperation<unknown>({ slowAfterMs: 5000 });
  const busy = op.busy || leaving !== null;

  const close = () => {
    // The request can't be stopped once sent: keep the dialog open until its outcome is known.
    if (busy) return;
    setOpen(null);
    setConfirm("");
    op.reset();
  };

  const act = () => {
    const which = open;
    if (!which) return;
    void op.run(() => (which === "signout" ? signOutEverywhereAction() : which === "disconnect" ? disconnectProviderAction() : deleteAccountAction({ confirm })), {
      onSuccess: () => {
        // Signed out, disconnected (its playlists are gone) or deleted: this tab's unsaved work goes too.
        clearLocalWork();
        setLeaving("done");
        window.location.assign(which === "disconnect" ? "/settings" : "/");
      },
      onError: (err) => {
        // Signing out everywhere or deleting the account may have finished on the server even though
        // the answer was lost (sessions gone, cookie deleted). A fresh load of the home page shows
        // which: signed out if it went through, still signed in if it didn't.
        if (which !== "disconnect" && (err.code === "network" || err.code === "timeout")) {
          setLeaving("check");
          // A full load on purpose: the session may have ended, and only a fresh page shows it.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign("/");
        }
      },
    });
  };

  const copy = {
    signout: { title: "Sign out everywhere?", body: "Every session on every device is signed out, including this one.", action: "Sign out everywhere", working: "Signing out every session…" },
    disconnect: { title: `Disconnect ${providerName}?`, body: `AFTERIMAGE deletes everything it got from ${providerName} for your account straight away: your playlists in AFTERIMAGE with their history, automatic refreshes and avoided tracks. Your playlists on ${providerName} itself are not touched. To also remove AFTERIMAGE's access on Spotify's side, visit spotify.com/account/apps.`, action: "Disconnect and delete", working: `Disconnecting ${providerName} and deleting its data…` },
    delete: { title: "Delete your account?", body: "Your account and everything AFTERIMAGE stores for it are deleted permanently. Playlists already on Spotify stay there. This can't be undone.", action: "Delete account", working: "Deleting your account…" },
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
              <Button variant="ghost" onClick={close} disabled={busy}>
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
              <Input id="confirm-delete" value={confirm} onChange={(e) => setConfirm(e.target.value)} readOnly={busy} autoComplete="off" autoCapitalize="characters" />
            </div>
          ) : null}
          {leaving ? (
            <p role="status" aria-live="polite" className="mt-3 text-sm text-fg-muted">
              {leaving === "done" ? "Done. Loading the next page…" : "We didn't hear back, so it may already have gone through. Reloading to check…"}
            </p>
          ) : (
            <OpStatus op={op} working={copy[open].working} onRetry={act} className="mt-3" />
          )}
        </Dialog>
      ) : null}
    </div>
  );
}
