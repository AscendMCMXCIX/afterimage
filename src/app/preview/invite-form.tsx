"use client";

import { useActionState } from "react";
import { redeemInviteAction } from "@/server/actions/account";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";

export function InviteForm({ next, initialError }: { next: string; initialError: string | null }) {
  const [state, action, pending] = useActionState(redeemInviteAction, null);
  const error = state?.error ?? initialError;
  return (
    <form action={action} className="mt-6 flex flex-col gap-3">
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
      <Button type="submit" variant="primary" size="lg" busy={pending} className="justify-center">
        Continue
      </Button>
    </form>
  );
}
