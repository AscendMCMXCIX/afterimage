"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, AlertCircle, X } from "lucide-react";
import { cn } from "@/lib/cn";

/*
  Brief notes about the outcome of something the person did ("Playlist saved", "Synced to
  Spotify"), for outcomes that aren't visible where they happened (after a navigation, or in a
  closed dialog). One at a time, at the bottom, above the phone tab bar; they go after a few
  seconds, or stay while hovered or focused. Errors belong inline next to what failed; toasts only
  repeat an error when its control is gone (a dialog that closed). Announced through one polite
  live region that is always present, so nothing shifts the layout.
*/

export interface ToastItem {
  id: number;
  tone: "good" | "bad" | "info";
  text: string;
  /** A place to go from the note ("Open"), for an outcome that finished on another page. */
  link?: { href: string; label: string };
}

type Listener = () => void;
let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export function toast(text: string, tone: ToastItem["tone"] = "good", link?: ToastItem["link"]): void {
  items = [{ id: nextId++, tone, text, ...(link ? { link } : {}) }];
  emit();
}

function dismiss(id: number) {
  items = items.filter((t) => t.id !== id);
  emit();
}

const subscribe = (l: Listener) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const get = () => items;
const getServer = (): ToastItem[] => [];

export function Toaster() {
  const list = React.useSyncExternalStore(subscribe, get, getServer);
  const current = list[0];
  const [held, setHeld] = React.useState(false);
  React.useEffect(() => {
    if (!current || held) return;
    const t = setTimeout(() => dismiss(current.id), current.tone === "bad" || current.link ? 8000 : 4500);
    return () => clearTimeout(t);
  }, [current, held]);
  return (
    <div className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4 lg:bottom-6" style={{ bottom: "calc(var(--tabbar-height) + env(safe-area-inset-bottom) + 0.75rem)" }}>
      <div role="status" aria-live="polite" className="contents">
        {current ? (
          <div
            key={current.id}
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
            className={cn("animate-enter pointer-events-auto flex max-w-md items-center gap-2.5 rounded-panel border bg-surface-2 py-2 pl-3 pr-1.5 text-sm text-fg shadow-lg", current.tone === "bad" ? "border-bad/40" : current.tone === "good" ? "border-good/35" : "border-border-strong")}
            data-testid="toast"
          >
            {current.tone === "bad" ? <AlertCircle size={16} aria-hidden className="shrink-0 text-bad" /> : <CheckCircle2 size={16} aria-hidden className={cn("shrink-0", current.tone === "good" ? "text-good" : "text-fg-subtle")} />}
            <span className="min-w-0 flex-1">{current.text}</span>
            {current.link ? (
              <Link href={current.link.href} onClick={() => dismiss(current.id)} className="inline-flex min-h-8 shrink-0 items-center rounded-md px-2 font-medium text-accent hover:bg-surface-3">
                {current.link.label}
              </Link>
            ) : null}
            <button type="button" onClick={() => dismiss(current.id)} aria-label="Dismiss" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-fg-subtle hover:bg-surface-3 hover:text-fg">
              <X size={14} aria-hidden />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
