import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { headers } from "next/headers";
import { previewIsPrivate } from "@/server/env";
import { BRAND } from "@/lib/brand";

export async function generateMetadata(): Promise<Metadata> {
  const isPrivate = previewIsPrivate();
  return {
    title: { default: "AFTERIMAGE — Playlist creation & management", template: "%s · AFTERIMAGE" },
    description: "Create, sequence and automatically refresh playlists.",
    robots: isPrivate ? { index: false, follow: false, nocache: true } : undefined,
    applicationName: "AFTERIMAGE",
    appleWebApp: { capable: true, title: "AFTERIMAGE", statusBarStyle: "black-translucent" },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: BRAND.background,
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark",
};

/*
  Every page is rendered per request: the Content Security Policy carries a fresh nonce
  (src/proxy.ts), and Next.js can only add it to its scripts when the page is rendered with that
  request. A prerendered page would have no nonce and its scripts would be blocked.
*/
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await headers();
  return (
    <html lang="en-AU" className="bg-bg" style={{ backgroundColor: BRAND.background, colorScheme: "dark" }}>
      <body className="min-h-dvh bg-bg text-fg antialiased">{children}</body>
    </html>
  );
}
