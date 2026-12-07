import { cn } from "@/lib/cn";

/** The mark: a solid disc and the faint ring it leaves behind, offset — an afterimage. */
export function BrandMark({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className}>
      <circle cx="14.5" cy="12" r="7" fill="none" stroke="var(--color-accent)" strokeOpacity="0.45" strokeWidth="1.5" />
      <circle cx="9.5" cy="12" r="6" fill="var(--color-fg)" />
    </svg>
  );
}

export function Wordmark({ className, subtitle = false }: { className?: string; subtitle?: boolean }) {
  return (
    <span className={cn("inline-flex flex-col leading-none", className)}>
      <span className="text-sm font-semibold tracking-[var(--tracking-wordmark)] text-fg">AFTERIMAGE</span>
      {subtitle ? <span className="mt-1.5 text-2xs tracking-wide text-fg-subtle">Playlist creation &amp; management</span> : null}
    </span>
  );
}
