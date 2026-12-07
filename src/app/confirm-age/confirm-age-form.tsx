"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { confirmAgeAction, deleteAccountAction } from "@/server/actions/account";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/misc";

export function ConfirmAgeForm({ next }: { next: string }) {
  const router = useRouter();
  const [checked, setChecked] = useState(false);
  const [under, setUnder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function confirm(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await confirmAgeAction({ confirm: checked });
      if (!res.ok) return setError(res.error);
      router.replace(next);
      router.refresh();
    });
  }

  function remove() {
    setError(null);
    start(async () => {
      const res = await deleteAccountAction({ confirm: "DELETE" });
      if (!res.ok) return setError(res.error);
      router.replace("/");
      router.refresh();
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
        <Button type="submit" variant="primary" busy={pending && !under} disabled={!checked}>
          Continue
        </Button>
      </form>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="border-t border-border pt-4">
        {!under ? (
          <button type="button" onClick={() => setUnder(true)} className="text-sm text-fg-subtle underline underline-offset-2 hover:text-fg">
            I&apos;m under 16
          </button>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-fg-muted">Thanks for telling us. AFTERIMAGE isn&apos;t available to you yet, so your account and everything in it will be deleted. Playlists already in your Spotify library stay there.</p>
            <div>
              <Button type="button" variant="danger" busy={pending && under} onClick={remove}>
                Delete my account
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
