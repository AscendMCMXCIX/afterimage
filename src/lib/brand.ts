/*
  Brand constants for places CSS variables can't reach: the browser's theme colour, the web app
  manifest and the logo files. Colours mirror the brand layer in src/app/globals.css; logo files
  are built from the master by design/brand/build-assets.py (docs/DESIGN.md, "Brand").
*/
export const BRAND = {
  name: "AFTERIMAGE",
  /** The page colour (--brand-black). Used for the browser chrome and app icons, so nothing flashes white. */
  background: "#0b0b0d",
  /** The logo beside the wordmark, transparent, by pixel height. Width is height × MARK_ASPECT. */
  mark: { 1: "/brand/afterimage-mark-24.png", 2: "/brand/afterimage-mark-48.png", 3: "/brand/afterimage-mark-72.png", 4: "/brand/afterimage-mark-96.png" },
  /** Width ÷ height of the mark files (the logo's own proportions, with room for its glow). */
  markAspect: 997 / 687,
} as const;
