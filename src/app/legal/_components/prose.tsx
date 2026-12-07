import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";

/*
  Small typographic building blocks for the legal drafts: modest headings, readable line length
  (set by the layout), and tables that scroll sideways on narrow screens instead of overflowing.
*/

export function PageTitle({ title, intro }: { title: string; intro?: React.ReactNode }) {
  return (
    <header className="mb-8">
      <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
      {intro ? <div className="mt-3 text-md leading-7 text-fg-muted">{intro}</div> : null}
    </header>
  );
}

export function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="mt-10 scroll-mt-6 first:mt-0">
      <h2 id={`${id}-h`} className="text-lg font-semibold tracking-tight text-fg">
        {title}
      </h2>
      <div className="mt-3 space-y-4">{children}</div>
    </section>
  );
}

export function H3({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <h3 id={id} className="pt-2 text-md font-semibold text-fg">
      {children}
    </h3>
  );
}

export function P({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("text-sm leading-7 text-fg-muted", className)}>{children}</p>;
}

export function UL({ children }: { children: React.ReactNode }) {
  return <ul className="list-disc space-y-2 pl-5 text-sm leading-7 text-fg-muted marker:text-fg-subtle">{children}</ul>;
}

export function OL({ children }: { children: React.ReactNode }) {
  return <ol className="list-decimal space-y-2 pl-5 text-sm leading-7 text-fg-muted marker:text-fg-subtle">{children}</ol>;
}

export function Strong({ children }: { children: React.ReactNode }) {
  return <strong className="font-semibold text-fg">{children}</strong>;
}

/** A placeholder the owner must fill in before publishing. */
export function Todo({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-sm border border-warn/40 px-1 font-mono text-xs text-warn">
      {children}
      <span className="sr-only"> (to be configured)</span>
    </span>
  );
}

export function A({ href, children }: { href: string; children: React.ReactNode }) {
  const cls = "text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent";
  if (href.startsWith("/")) {
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} className={cls} rel="noopener noreferrer">
      {children}
    </a>
  );
}

export function Callout({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="panel-inset p-4">
      {title ? <p className="mb-2 text-sm font-semibold text-fg">{title}</p> : null}
      <div className="space-y-2 text-sm leading-6 text-fg-muted">{children}</div>
    </div>
  );
}

export function Table({ caption, head, rows }: { caption: string; head: string[]; rows: React.ReactNode[][] }) {
  // relative: the table's screen-reader-only labels are absolutely positioned; without it they
  // escape this scroll box and widen the whole page on phones.
  return (
    <div className="panel-inset relative overflow-x-auto" role="region" aria-label={caption} tabIndex={0}>
      <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border">
            {head.map((h) => (
              <th key={h} scope="col" className="label-text px-3 py-2 align-bottom">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-border last:border-b-0">
              {row.map((cell, j) =>
                j === 0 ? (
                  <th key={j} scope="row" className="px-3 py-2.5 align-top font-medium text-fg">
                    {cell}
                  </th>
                ) : (
                  <td key={j} className="px-3 py-2.5 align-top leading-6 text-fg-muted">
                    {cell}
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

export function Toc({ items }: { items: { id: string; title: string }[] }) {
  return (
    <nav aria-label="On this page" className="mb-10 border-l border-border pl-4">
      <p className="label-text mb-2">On this page</p>
      <ol className="space-y-1 text-sm">
        {items.map((it) => (
          <li key={it.id}>
            <a href={`#${it.id}`} className="text-fg-subtle hover:text-fg">
              {it.title}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
