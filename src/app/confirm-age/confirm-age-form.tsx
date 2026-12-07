"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { confirmAgeAction, deleteAccountAction } from "@/server/actions/account";
import { Button } from "@/components/ui/button";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";

export function ConfirmAgeForm({ next }: { next: string }) {
  const router = useRouter();
  const [checked, setChecked] = useState(false);
  const [under, setUnder] = useState(false);
  // Continue and Delete are separate operations, each with its own busy state and message. While one
  // runs the other waits (they contradict each other), but neither takes over the other's spinner.
  const confirmOp = useOperation<null>({ slowAfterMs: 5000 });
  const removeOp = useOperation<null>({ slowAfterMs: 5000 });
  // Set when the answer to Delete was lost and a fresh load of the home page shows the outcome.
  const [checking, setChecking] = useState(false);

  function confirm(e?: React.FormEvent) {
    e?.preventDefault();
    if (!checked || removeOp.busy || checking) return;
    void confirmOp.run(() => confirmAgeAction({ confirm: checked }), {
      onSuccess: () => {
        router.replace(next);
        router.refresh();
      },
    });
  }

  function remove() {
    if (confirmOp.busy) return;
    void removeOp.run(() => deleteAccountAction({ confirm: "DELETE" }), {
      onSuccess: () => {
        router.replace("/");
        router.refresh();
      },
      onError: (err) => {
        // The account may have been deleted even though the answer was lost (the session is then
        // gone): a fresh load of the home page shows which.
        if (err.code === "network" || err.code === "timeout") {
          setChecking(true);
          // A full load on purpose: the session may have ended, and only a fresh page shows it.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign("/");
        }
      },
    });
  }

  return (
    <div className="mt-6 flex flex-col gap-5">
      <form onSubmit={confirm} className="flex flex-col gap-4">
        <label htmlFor="age-confirm" className="flex items-start gap-3 text-sm text-fg-muted">
          <input id="age-confirm" type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} required className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent-fill)]" />
          <span>
            I&apos;m 16 or older, and I agree to the{" "}
            <Link href="/legal/terms" className="text-fg underline underline-offset-2">
              Terms
            </Link>{" "}
            and the{" "}
            <Link href="/legal/privacy" className="text-fg underline underline-offset-2">
              Privacy Policy
            </Link>
            .
          </span>
        </label>
        <Button type="submit" variant="primary" busy={confirmOp.busy} disabled={!checked || removeOp.busy || checking}>
          Continue
        </Button>
        <OpStatus op={confirmOp} working="Saving your confirmation…" onRetry={() => confirm()} />
      </form>
      <div className="border-t border-border pt-4">
        {!under ? (
          <button type="button" onClick={() => setUnder(true)} className="text-sm text-fg-subtle underline underline-offset-2 hover:text-fg active:text-fg">
            I&apos;m under 16
          </button>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-fg-muted">Thanks for telling us. AFTERIMAGE isn&apos;t available to you yet, so your account and everything in it will be deleted. Playlists already in your Spotify library stay there.</p>
            <div>
              <Button type="button" variant="danger" busy={removeOp.busy || checking} disabled={confirmOp.busy} onClick={remove}>
                Delete my account
              </Button>
            </div>
            {checking ? (
              <p role="status" aria-live="polite" className="text-sm text-fg-muted">
                We didn&apos;t hear back, so your account may already be deleted. Reloading to check…
              </p>
            ) : (
              <OpStatus op={removeOp} working="Deleting your account…" />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
