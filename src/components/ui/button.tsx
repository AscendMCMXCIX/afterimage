import * as React from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "quiet";
type Size = "sm" | "md" | "lg" | "icon";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent-fill text-accent-ink hover:bg-accent-fill-hover hover:shadow-glow font-semibold",
  secondary: "bg-surface-2 text-fg border border-border-strong hover:bg-surface-3",
  ghost: "text-fg-muted hover:text-fg hover:bg-surface-2",
  quiet: "text-fg-subtle hover:text-fg",
  danger: "bg-transparent text-bad border border-bad/50 hover:bg-bad/10",
};
const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 text-sm gap-1.5",
  md: "h-10 px-4 text-sm gap-2",
  lg: "h-12 px-5 text-md gap-2",
  icon: "h-10 w-10 justify-center",
};

export function buttonClass(variant: Variant = "secondary", size: Size = "md", extra?: string): string {
  return cn(
    "inline-flex items-center rounded-md whitespace-nowrap transition-[color,background-color,border-color,box-shadow] duration-150 select-none",
    "disabled:pointer-events-none disabled:text-fg-disabled disabled:bg-surface-2 disabled:border-border aria-disabled:pointer-events-none aria-disabled:opacity-60",
    "touch-manipulation",
    VARIANTS[variant],
    SIZES[size],
    extra,
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  busy?: boolean;
}

export function Button({ variant = "secondary", size = "md", busy, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button className={buttonClass(variant, size, className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Spinner /> : null}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span aria-hidden className={cn("inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent", className)} />;
}
