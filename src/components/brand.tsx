import { cn } from "@/lib/cn";
import { BRAND } from "@/lib/brand";

/**
 * The AFTERIMAGE logo (design/brand/afterimage-logo-master.png), as a transparent image beside the
 * wordmark. `size` is its height in pixels; the width keeps the logo's proportions. Decorative: the
 * wordmark next to it carries the name.
 */
export function BrandMark({ size = 22, className }: { size?: number; className?: string }) {
  const width = Math.round(size * BRAND.markAspect);
  return (
    <img
      src={BRAND.mark[2]}
      srcSet={`${BRAND.mark[1]} 1x, ${BRAND.mark[2]} 2x, ${BRAND.mark[3]} 3x, ${BRAND.mark[4]} 4x`}
      width={width}
      height={size}
      alt=""
      aria-hidden
      decoding="async"
      draggable={false}
      className={cn("shrink-0 select-none", className)}
    />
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
