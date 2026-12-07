"use client";

import { useActionState, useRef, useState } from "react";
import { redeemInviteAction } from "@/server/actions/account";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";

/** A server action that redirects rejects its promise with Next's redirect signal while the router navigates. */
function isRedirect(e: unknown): boolean {
  return typeof e === "object" && e !== null && "digest" in e && typeof e.digest === "string" && e.digest.startsWith("NEXT_REDIRECT");
}

export function InviteForm({ next, initialError }: { next: string; initialError: string | null }) {
  // useActionState only serves a submit made before the page's script has loaded (a plain form post).
  // Once it has, onSubmit runs the action itself, so a lost request shows inline and keeps the code.
  const [fallback, formAction] = useActionState(redeemInviteAction, null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const op = useOperation<{ error?: string } | undefined>({ slowAfterMs: 5000 });
  const error = codeError ?? (op.phase === "idle" ? (fallback?.error ?? initialError) : null);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (leaving) return;
    const form = new FormData(e.currentTarget);
    setCodeError(null);
    void op.run(
      async () => {
        try {
          return { ok: true, data: await redeemInviteAction(null, form) };
        } catch (err) {
          // Accepted: the server redirected and the router is already on its way to the next page.
          if (isRedirect(err)) {
            setLeaving(true);
            return { ok: true, data: undefined };
          }
          throw err;
        }
      },
      { onSuccess: (res) => setCodeError(res?.error ?? null) },
    );
  }

  return (
    <form ref={formRef} action={formAction} onSubmit={submit} className="mt-6 flex flex-col gap-3">
      <input type="hidden" name="next" value={next} />
      <div>
        <Label htmlFor="code">Invite code</Label>
        <Input id="code" name="code" required autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX" maxLength={40} className="tracking-wider uppercase" aria-describedby={error ? "code-error" : undefined} aria-invalid={error ? true : undefined} />
      </div>
      {error ? (
        <p id="code-error" role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}
      {leaving ? (
        <p role="status" aria-live="polite" className="text-sm text-fg-muted">
          Code accepted. Opening AFTERIMAGE…
        </p>
      ) : (
        <OpStatus op={op} working="Checking your code…" onRetry={() => formRef.current?.requestSubmit()} />
      )}
      <Button type="submit" variant="primary" size="lg" busy={op.busy || leaving} className="justify-center">
        Continue
      </Button>
    </form>
  );
}
