"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Clock, WifiOff } from "lucide-react";
import type { AppError } from "@/lib/errors";
import type { Operation } from "./use-operation";
import { Button, Spinner } from "./button";
import { cn } from "@/lib/cn";

/*
  The inline line under a control that says where its operation is. Words always, never colour
  alone; an icon beside them. Pending is announced politely, failures assertively. Renders nothing
  while idle, so it adds no clutter (the space is reserved only while there is something to say).
*/

export function OpStatus<T>({
  op,
  working,
  slow = "Taking longer than usual. Still working on it…",
  done,
  className,
  onRetry,
  allowCancel,
}: {
  op: Operation<T>;
  /** What is happening, in a few words: "Saving…", "Building your playlist…". */
  working?: string;
  slow?: string;
  /** Said briefly once it worked; leave out when the page itself shows the result. */
  done?: string;
  className?: string;
  /** Overrides the default retry (op.retry). */
  onRetry?: () => void;
  /** Lets the person stop waiting (the late answer is ignored). */
  allowCancel?: boolean;
}) {
  const { phase, error, attempt } = op;
  if (phase === "idle" || phase === "cancelled") return <span className="sr-only" aria-live="polite" />;
  if (phase === "failed" && error) return <ErrorLine error={error} onRetry={error.retryable ? (onRetry ?? op.retry) : undefined} className={className} />;
  const text = phase === "done" ? done : phase === "slow" ? slow : phase === "retrying" ? `Connection trouble, trying again (${attempt})…` : working;
  if (!text) return <span className="sr-only" aria-live="polite" />;
  return (
    <p role="status" aria-live="polite" className={cn("flex min-h-5 items-center gap-2 text-sm", phase === "done" ? "text-good" : "text-fg-muted", className)}>
      {phase === "done" ? <CheckCircle2 size={15} aria-hidden /> : phase === "slow" ? <Clock size={15} aria-hidden /> : <Spinner className="h-3.5 w-3.5" />}
      <span>{text}</span>
      {allowCancel && (phase === "slow" || phase === "retrying") ? (
        <button type="button" onClick={op.cancel} className="text-fg-subtle underline underline-offset-2 hover:text-fg">
          Stop waiting
        </button>
      ) : null}
    </p>
  );
}

export function ErrorLine({ error, onRetry, className }: { error: AppError; onRetry?: () => void; className?: string }) {
  const Icon = error.kind === "offline" || error.kind === "unreachable" ? WifiOff : AlertCircle;
  return (
    <div role="alert" className={cn("flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-panel border border-bad/40 bg-surface-2 px-3 py-2 text-sm text-fg-muted", className)}>
      <Icon size={16} aria-hidden className="mt-0.5 shrink-0 text-bad" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-fg">{error.title}</p>
        <p>{error.message}</p>
        {error.reference ? <p className="mt-0.5 text-xs text-fg-subtle">Reference: {error.reference}</p> : null}
      </div>
      {error.fix || onRetry ? (
        <div className="flex shrink-0 items-center gap-2 self-center">
          {error.fix ? (
            error.fix.href.startsWith("/api/") || error.fix.reload ? (
              <a href={error.fix.href} className="font-medium text-accent underline-offset-2 hover:underline">
                {error.fix.label}
              </a>
            ) : (
              <Link href={error.fix.href} className="font-medium text-accent underline-offset-2 hover:underline">
                {error.fix.label}
              </Link>
            )
          ) : null}
          {onRetry ? (
            <Button size="sm" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
