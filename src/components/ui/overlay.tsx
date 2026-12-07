"use client";

import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

/*
  Two overlays, both built on platform behaviour:
  - Dialog: the native <dialog> element opened with showModal(), which gives focus containment,
    Escape to close and an inert page behind it. On phones it sits at the bottom as a sheet.
  - Menu: a small list of actions for one row. On phones it opens as a bottom sheet; from a
    pointer it drops down under its button. Arrow keys move between items; Escape closes and
    returns focus to the button.
*/

export function Dialog({ open, onClose, title, description, children, footer, wide }: { open: boolean; onClose: () => void; title: string; description?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cn(
        "m-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-hidden rounded-t-card border border-border-strong bg-surface p-0 text-fg backdrop:bg-black/60",
        "sm:m-auto sm:max-h-[80dvh] sm:rounded-card",
        wide ? "sm:max-w-2xl" : "sm:max-w-lg",
      )}
    >
      {open ? (
        <div className="flex max-h-[inherit] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 pb-3 pt-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-md font-semibold">
                {title}
              </h2>
              {description ? <div className="mt-0.5 text-sm text-fg-subtle">{description}</div> : null}
            </div>
            <button type="button" onClick={onClose} className="-mr-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-fg-subtle hover:bg-surface-2 hover:text-fg" aria-label="Close">
              <X size={18} aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
          {footer ? <div className="safe-bottom flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  tone?: "danger";
  hint?: string;
  href?: string;
}

export function Menu({ label, items, trigger, triggerClassName }: { label: string; items: (MenuItem | "separator")[]; trigger: React.ReactNode; triggerClassName?: string }) {
  const [open, setOpen] = React.useState(false);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const menuId = React.useId();
  // From a pointer the menu drops down, or opens upwards when there isn't room below (rows near the
  // bottom of the window). Measured before the first item takes focus, so focus doesn't scroll the page.
  const [up, setUp] = React.useState(false);
  React.useLayoutEffect(() => {
    const list = listRef.current;
    const button = buttonRef.current;
    if (!open || !list || !button || window.matchMedia("(max-width: 639px)").matches) return;
    const height = list.offsetHeight;
    const rect = button.getBoundingClientRect();
    setUp(rect.bottom + height + 8 > window.innerHeight && rect.top - height - 8 > 0);
  }, [open]);

  const close = React.useCallback((focus = true) => {
    setOpen(false);
    if (focus) buttonRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const first = listRef.current?.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true])");
    first?.focus();
    const onDown = (e: PointerEvent) => {
      if (!listRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, close]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const nodes = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true])") ?? []);
    const i = nodes.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      nodes[(i + 1) % nodes.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      nodes[(i - 1 + nodes.length) % nodes.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      nodes[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      nodes[nodes.length - 1]?.focus();
    } else if (e.key === "Tab") close(false);
  };

  return (
    <div className="relative">
      <button ref={buttonRef} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen((v) => !v)} className={triggerClassName}>
        {trigger}
      </button>
      {open ? (
        <>
          <div aria-hidden className="fixed inset-0 z-40 bg-black/50 sm:hidden" />
          <div
            ref={listRef}
            id={menuId}
            role="menu"
            aria-label={label}
            onKeyDown={onKeyDown}
            className={cn(
              "safe-bottom fixed inset-x-0 bottom-0 z-50 rounded-t-card border border-border-strong bg-elevated p-2 shadow-2xl",
              "sm:absolute sm:inset-x-auto sm:right-0 sm:w-60 sm:rounded-panel sm:p-1",
              up ? "sm:bottom-full sm:top-auto sm:mb-1" : "sm:bottom-auto sm:top-full sm:mt-1",
            )}
          >
            <p className="label-text px-3 pb-2 pt-1 sm:hidden">{label}</p>
            {items.map((item, k) =>
              item === "separator" ? (
                <div key={`s${k}`} role="separator" className="my-1 border-t border-border" />
              ) : item.href ? (
                <a key={item.label} role="menuitem" href={item.href} target="_blank" rel="noopener noreferrer" onClick={() => close(false)} className="flex h-11 w-full items-center rounded-md px-3 text-left text-sm text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:bg-surface-3 focus-visible:text-fg sm:h-9">
                  {item.label}
                </a>
              ) : (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  aria-disabled={item.disabled || undefined}
                  tabIndex={-1}
                  onClick={() => {
                    if (item.disabled) return;
                    close();
                    item.onSelect();
                  }}
                  className={cn(
                    "flex h-11 w-full items-center justify-between gap-3 rounded-md px-3 text-left text-sm outline-none sm:h-9",
                    item.disabled ? "text-fg-disabled" : item.tone === "danger" ? "text-bad hover:bg-bad/10 focus-visible:bg-bad/10" : "text-fg-muted hover:bg-surface-3 hover:text-fg focus-visible:bg-surface-3 focus-visible:text-fg",
                  )}
                >
                  <span>{item.label}</span>
                  {item.hint ? <span className="text-xs text-fg-subtle">{item.hint}</span> : null}
                </button>
              ),
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
