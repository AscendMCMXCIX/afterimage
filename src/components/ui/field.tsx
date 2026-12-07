import * as React from "react";
import { cn } from "@/lib/cn";

/*
  Fields are 16px on phones: iOS Safari zooms the whole page into any field under 16px when it is
  focused, and the page stays zoomed after the keyboard closes. From the sm breakpoint up they are
  14px. Without a font size, for fields that set their own (still 16px or more below sm).
*/
export const inputBase =
  "w-full h-10 rounded-md bg-elevated border border-border-control px-3 text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent disabled:text-fg-disabled";
export const inputClass = `${inputBase} text-base sm:text-sm`;

export function Label({ htmlFor, children, hint }: { htmlFor?: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 flex items-baseline justify-between gap-3 text-sm font-medium text-fg-muted">
      <span>{children}</span>
      {hint ? <span className="text-xs font-normal text-fg-subtle">{hint}</span> : null}
    </label>
  );
}

const noop = () => () => {};
/** False while the server's HTML is showing and React hasn't taken over the page yet. */
function useHydrated(): boolean {
  return React.useSyncExternalStore(noop, () => true, () => false);
}

type TextField = HTMLInputElement | HTMLTextAreaElement;

/*
  Typing before the page has hydrated. The server's HTML takes typing at once, but hydration then
  puts back the value React holds (empty), so on a slow phone the first words typed into Describe,
  search or the ChatGPT answer vanished (measured in WebKit and Chromium with scripts arriving
  late). While hydrating, a controlled field with an id reads what was typed into it, and once
  mounted passes it to its own onChange, as if typed now.
*/
function useEarlyTyping<E extends TextField>(props: { id?: string; value?: unknown; onChange?: React.ChangeEventHandler<E> }, forwarded: React.ForwardedRef<E>) {
  const hydrated = useHydrated();
  const [early] = React.useState(() => {
    if (hydrated || !props.id || props.value === undefined || typeof document === "undefined") return null;
    const el = document.getElementById(props.id) as TextField | null;
    return el && el.value !== String(props.value) ? el.value : null;
  });
  const own = React.useRef<E | null>(null);
  const latest = React.useRef(props.onChange);
  React.useLayoutEffect(() => {
    latest.current = props.onChange;
  });
  React.useLayoutEffect(() => {
    const el = own.current;
    if (early === null || !el || !latest.current) return;
    el.value = early;
    latest.current({ target: el, currentTarget: el } as React.ChangeEvent<E>);
  }, [early]);
  React.useImperativeHandle(forwarded, () => own.current as E, []);
  return own;
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  const setRef = useEarlyTyping(rest, ref);
  return <input ref={setRef} className={cn(inputClass, className)} {...rest} />;
});

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  const setRef = useEarlyTyping(rest, ref);
  return <textarea ref={setRef} className={cn(inputClass, "h-auto min-h-20 py-2 leading-relaxed", className)} {...rest} />;
});

/*
  Only rendered by client components. Until the page has hydrated it ignores taps: Safari (WebKit)
  lets a select be changed in the server's HTML, and hydration then puts back the value React holds,
  so the choice was silently lost (measured in WebKit; Chromium kept it). Text fields keep what
  was typed instead (useEarlyTyping). The select looks the same meanwhile; hydration takes a moment.
*/
export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const hydrated = useHydrated();
  return (
    <select data-hydrated={hydrated ? "" : undefined} className={cn(inputClass, "appearance-none bg-[length:1rem] bg-[right_0.6rem_center] bg-no-repeat pr-8", !hydrated && "pointer-events-none", className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23a3a19b' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }} {...rest}>
      {children}
    </select>
  );
}

export function Switch({ checked, onChange, label, description, id, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; id: string; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-fg">
          {label}
        </label>
        {description ? <p className="mt-0.5 text-xs text-fg-subtle">{description}</p> : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative mt-0.5 inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors", checked ? "border-accent bg-accent-fill" : "border-border-control bg-surface-3", disabled && "opacity-50")}
      >
        <span className={cn("inline-block h-4 w-4 rounded-full transition-transform", checked ? "translate-x-5 bg-accent-ink" : "translate-x-1 bg-fg-muted")} />
      </button>
    </div>
  );
}

export function Range({ id, value, onChange, min, max, step = 1, label, display, describe }: { id: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; label: string; display: string; describe?: string }) {
  return (
    <div>
      <Label htmlFor={id} hint={<span className="tabular text-fg-muted">{display}</span>}>
        {label}
      </Label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-valuetext={display} className="w-full accent-[var(--color-accent-fill)]" />
      {describe ? <p className="mt-1 text-xs text-fg-subtle">{describe}</p> : null}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-border-strong bg-surface-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn("h-8 rounded-[5px] px-3 text-sm transition-colors", value === o.value ? "bg-surface-3 text-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]" : "text-fg-subtle hover:text-fg")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
