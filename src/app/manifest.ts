import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

/** Add to Home Screen: a dark standalone app with the logo, so it opens without a white flash. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "AFTERIMAGE — Playlist creation & management",
    short_name: BRAND.name,
    start_url: "/",
    display: "standalone",
    background_color: BRAND.background,
    theme_color: BRAND.background,
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
