import * as React from "react";
import { cn } from "@/lib/cn";

/*
  Placeholders shown while a page's data arrives (src/components/shell/page-loading.tsx). They match the
  layout of the real page, so nothing jumps when it lands, and say in words what is loading
  (screen readers hear it once, politely). Under reduced motion the shimmer stops.
*/

export function Bar({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <span aria-hidden className={cn("skeleton block h-4", className)} style={style} />;
}

export function LoadingRegion({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div aria-busy="true" className={className} data-testid="route-loading">
      <p role="status" className="sr-only">
        {label}
      </p>
      {children}
    </div>
  );
}

export function HeaderSkeleton({ withActions = false }: { withActions?: boolean }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex flex-col gap-2">
        <Bar className="h-7 w-44" />
        <Bar className="h-4 w-64 max-w-full" />
      </div>
      {withActions ? (
        <div className="flex gap-2">
          <Bar className="h-10 w-24" />
          <Bar className="h-10 w-24" />
        </div>
      ) : null}
    </div>
  );
}

export function RowsSkeleton({ rows = 6, artwork = true }: { rows?: number; artwork?: boolean }) {
  return (
    <ul className="panel divide-y divide-border p-0">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-3 py-3 sm:gap-4 sm:px-4">
          {artwork ? <Bar className="h-12 w-12 shrink-0 rounded-sm" /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Bar className={cn("h-4", i % 3 === 0 ? "w-1/2" : i % 3 === 1 ? "w-2/5" : "w-3/5")} />
            <Bar className="h-3 w-1/3" />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function PanelSkeleton({ lines = 4, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn("panel flex flex-col gap-3 p-5", className)}>
      <Bar className="h-5 w-40" />
      {Array.from({ length: lines }, (_, i) => (
        <Bar key={i} className={cn("h-10", i % 2 ? "w-full" : "w-11/12")} />
      ))}
    </div>
  );
}
