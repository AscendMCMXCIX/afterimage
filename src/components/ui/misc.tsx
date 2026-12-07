import * as React from "react";
import { cn } from "@/lib/cn";

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "accent" | "good" | "warn" | "bad" | "info"; children: React.ReactNode; className?: string }) {
  const tones = {
    neutral: "border-border-strong text-fg-muted",
    accent: "border-accent/40 text-accent",
    good: "border-good/40 text-good",
    warn: "border-warn/40 text-warn",
    bad: "border-bad/40 text-bad",
    info: "border-info/40 text-info",
  };
  return <span className={cn("inline-flex h-5 items-center rounded-sm border px-1.5 text-2xs font-medium whitespace-nowrap", tones[tone], className)}>{children}</span>;
}

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; eyebrow?: string }) {
  return (
    <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <p className="label-text mb-1">{eyebrow}</p> : null}
        <h1 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-sm text-fg-subtle">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="panel flex flex-col items-start gap-3 p-6 sm:p-8">
      <h2 className="text-md font-semibold text-fg">{title}</h2>
      {children ? <div className="max-w-xl text-sm text-fg-subtle">{children}</div> : null}
      {action}
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn" | "bad" | "good"; title?: string; children: React.ReactNode }) {
  const tones = { info: "border-info/30", warn: "border-warn/35", bad: "border-bad/40", good: "border-good/35" };
  const titleTones = { info: "text-info", warn: "text-warn", bad: "text-bad", good: "text-good" };
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cn("rounded-panel border bg-surface-2 px-4 py-3 text-sm text-fg-muted", tones[tone])}>
      {title ? <p className={cn("mb-0.5 font-medium", titleTones[tone])}>{title}</p> : null}
      {children}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="label-text">{label}</p>
      <p className="tabular mt-1 truncate text-lg font-semibold text-fg">{value}</p>
      {sub ? <p className="mt-0.5 truncate text-xs text-fg-subtle">{sub}</p> : null}
    </div>
  );
}

export function Artwork({ src, alt, size = 40, className }: { src: string | null | undefined; alt: string; size?: number; className?: string }) {
  if (!src) return <span aria-hidden className={cn("inline-block shrink-0 rounded-sm bg-surface-3", className)} style={{ width: size, height: size }} />;
  return <img src={src} alt={alt} width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" className={cn("shrink-0 rounded-sm object-cover", className)} style={{ width: size, height: size }} />;
}
