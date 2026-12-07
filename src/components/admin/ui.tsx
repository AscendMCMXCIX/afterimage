import * as React from "react";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/misc";

/* Server-safe building blocks for the owner dashboard (no hooks). */

export function Panel({ title, description, actions, children, flush, className, id }: { title?: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; flush?: boolean; className?: string; id?: string }) {
  return (
    <section className={cn("panel min-w-0", className)} aria-labelledby={id && title ? `${id}-title` : undefined}>
      {title ? (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 id={id ? `${id}-title` : undefined} className="text-md font-semibold text-fg">
              {title}
            </h2>
            {description ? <p className="mt-0.5 text-xs text-fg-subtle">{description}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={flush ? undefined : "p-4 sm:p-5"}>{children}</div>
    </section>
  );
}

/** A figure tile: label, big tabular value, optional sub-line. */
export function Figure({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "bad" | "warn" | "good" }) {
  return (
    <div className="panel min-w-0 p-4">
      <p className="label-text">{label}</p>
      <p className={cn("tabular mt-1.5 truncate text-xl font-semibold", tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : tone === "good" ? "text-good" : "text-fg")}>{value}</p>
      {sub ? <p className="mt-0.5 text-xs text-fg-subtle">{sub}</p> : null}
    </div>
  );
}

export function FigureGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">{children}</div>;
}

/** Label/value rows (definition list) that stack cleanly on phones. */
export function KeyValues({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="divide-y divide-border">
      {items.map((i) => (
        <div key={i.label} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
          <dt className="shrink-0 text-sm text-fg-subtle">{i.label}</dt>
          <dd className="min-w-0 text-right text-sm break-words text-fg">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

type Tone = "neutral" | "accent" | "good" | "warn" | "bad" | "info";

const STATUS_TONE: Record<string, Tone> = {
  queued: "info",
  running: "info",
  succeeded: "good",
  failed: "bad",
  dead: "bad",
  skipped: "neutral",
  active: "good",
  scheduled: "info",
  expired: "neutral",
  revoked: "neutral",
  used: "neutral",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{label ?? status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
}

export function Muted({ children }: { children: React.ReactNode }) {
  return <span className="text-fg-subtle">{children}</span>;
}

export function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return <code className={cn("font-mono text-xs break-words text-fg-muted", className)}>{children}</code>;
}

export function EmptyRow({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-8 text-center text-sm text-fg-subtle sm:px-5">{children}</p>;
}
