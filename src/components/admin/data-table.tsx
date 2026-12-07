import * as React from "react";
import { cn } from "@/lib/cn";
import { EmptyRow } from "./ui";

/*
  A table on tablets and desktops; on phones each row becomes a stacked card with a label beside
  every value (the label comes from the column, via data-label), so nothing overflows at 375px.
*/

export interface Column {
  key: string;
  label: string;
  /** Shown as the card's heading on phones (no label). */
  primary?: boolean;
  /** Long content: label above the value on phones. */
  wide?: boolean;
  align?: "left" | "right";
  /** Hidden on phones. */
  desktopOnly?: boolean;
  className?: string;
}

export interface Row {
  key: string;
  cells: Record<string, React.ReactNode>;
}

export function DataTable({ columns, rows, caption, empty = "Nothing to show yet.", stack = true }: { columns: Column[]; rows: Row[]; caption: string; empty?: React.ReactNode; /** false: a compact table on phones too (scrolls inside its panel if needed). */ stack?: boolean }) {
  if (rows.length === 0) return <EmptyRow>{empty}</EmptyRow>;
  if (!stack) return <CompactTable columns={columns} rows={rows} caption={caption} />;
  return (
    <div className="sm:overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="hidden sm:table-header-group">
          <tr className="border-b border-border">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn("label-text px-4 py-2.5 whitespace-nowrap first:pl-5 last:pr-5", c.align === "right" ? "text-right" : "text-left", c.className)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="block divide-y divide-border sm:table-row-group">
          {rows.map((r) => (
            <tr key={r.key} className="block px-4 py-3 sm:table-row sm:px-0 sm:py-0 sm:hover:bg-surface-2/50">
              {columns.map((c) => {
                const value = r.cells[c.key];
                const base = "sm:table-cell sm:px-4 sm:py-2.5 sm:align-top sm:first:pl-5 sm:last:pr-5 sm:before:content-none";
                if (c.primary) {
                  return (
                    <td key={c.key} className={cn("block pb-1.5 font-medium text-fg", base, c.className)}>
                      {value}
                    </td>
                  );
                }
                if (c.wide) {
                  return (
                    <td key={c.key} data-label={c.label} className={cn("block py-1 text-fg-muted before:mb-0.5 before:block before:text-xs before:text-fg-subtle before:content-[attr(data-label)]", c.desktopOnly && "hidden", base, c.align === "right" && "sm:text-right", c.className)}>
                      <div className="min-w-0 break-words">{value ?? <span className="text-fg-subtle">—</span>}</div>
                    </td>
                  );
                }
                return (
                  <td
                    key={c.key}
                    data-label={c.label}
                    className={cn("flex items-baseline justify-between gap-4 py-0.5 text-fg-muted before:shrink-0 before:text-xs before:text-fg-subtle before:content-[attr(data-label)]", c.desktopOnly && "hidden", base, c.align === "right" && "sm:text-right", c.className)}
                  >
                    <span className="min-w-0 text-right break-words sm:[text-align:inherit]">{value ?? <span className="text-fg-subtle">—</span>}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Small numeric tables (per-day counts): a real table at every width, scrolling inside its panel. */
function CompactTable({ columns, rows, caption }: { columns: Column[]; rows: Row[]; caption: string }) {
  // Focusable so keyboard users can scroll it sideways on narrow screens (WCAG 2.1.1).
  return (
    <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn("label-text px-2 py-2.5 whitespace-nowrap first:pl-4 last:pr-4 sm:px-4 sm:first:pl-5 sm:last:pr-5", c.align === "right" ? "text-right" : "text-left", c.className)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.key} className="hover:bg-surface-2/50">
              {columns.map((c, i) =>
                i === 0 ? (
                  <th key={c.key} scope="row" className={cn("px-2 py-2 text-left font-normal whitespace-nowrap text-fg first:pl-4 sm:px-4 sm:first:pl-5", c.className)}>
                    {r.cells[c.key]}
                  </th>
                ) : (
                  <td key={c.key} className={cn("px-2 py-2 whitespace-nowrap text-fg-muted last:pr-4 sm:px-4 sm:last:pr-5", c.align === "right" ? "text-right" : "text-left", c.className)}>
                    {r.cells[c.key] ?? <span className="text-fg-subtle">—</span>}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
