"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/server/actions/result";
import { Button } from "@/components/ui/button";
import { useOperation } from "@/components/ui/use-operation";

/** How long the confirm step stays armed without a second tap (iOS Safari doesn't focus buttons on tap, so blur alone can't disarm it there). */
const ARMED_MS = 5000;

/**
 * A button that runs one server action, with an optional confirm step (tap once to arm, again to
 * confirm), and shows the action's error message beside it. A lost request shows here, inline,
 * instead of replacing the page.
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
  const [done, setDone] = useState(false);
  const op = useOperation<unknown>({ slowAfterMs: 5000 });

  useEffect(() => {
    if (!armed || op.busy) return;
    const t = setTimeout(() => setArmed(false), ARMED_MS);
    return () => clearTimeout(t);
  }, [armed, op.busy]);

  function onClick() {
    if (confirmLabel && !armed) {
      if (op.phase === "failed") op.reset();
      setArmed(true);
      return;
    }
    void op.run(() => action(input), {
      onSuccess: () => {
        setArmed(false);
        setDone(true);
        router.refresh();
      },
      onError: () => setArmed(false),
    });
  }

  if (done && doneLabel && !op.busy) return <span className="text-xs text-fg-subtle">{doneLabel}</span>;
  const error = op.phase === "failed" ? op.error : null;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      <Button type="button" size="sm" variant={armed ? "danger" : variant} busy={op.busy} onClick={onClick} onBlur={() => !op.busy && setArmed(false)}>
        {armed ? confirmLabel : label}
      </Button>
      {op.phase === "slow" ? (
        <span role="status" className="text-xs text-fg-subtle">
          Taking longer than usual…
        </span>
      ) : null}
      {error ? (
        <span role="alert" className="text-xs text-bad">
          {error.title}. {error.message}
          {error.reference ? ` Reference: ${error.reference}.` : null}
        </span>
      ) : null}
    </span>
  );
}
