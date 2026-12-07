"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/server/actions/result";
import { Button } from "@/components/ui/button";

/**
 * A button that runs one server action, with an optional confirm step (tap once to arm, again to
 * confirm), and shows the action's error message beside it.
 */
export function ActionButton<I>({
  action,
  input,
  label,
  confirmLabel,
  doneLabel,
  variant = "secondary",
}: {
  action: (input: I) => Promise<ActionResult<unknown>>;
  input: I;
  label: string;
  confirmLabel?: string;
  doneLabel?: string;
  variant?: "secondary" | "danger" | "ghost" | "primary";
}) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  function onClick() {
    setError(null);
    if (confirmLabel && !armed) {
      setArmed(true);
      return;
    }
    start(async () => {
      const res = await action(input);
      setArmed(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDone(true);
      router.refresh();
    });
  }

  if (done && doneLabel) return <span className="text-xs text-fg-subtle">{doneLabel}</span>;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      <Button type="button" size="sm" variant={armed ? "danger" : variant} busy={pending} onClick={onClick} onBlur={() => !pending && setArmed(false)}>
        {armed ? confirmLabel : label}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-bad">
          {error}
        </span>
      ) : null}
    </span>
  );
}
