import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { previewIsPrivate } from "@/server/env";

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
  themeColor: "#0b0b0d",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU" className="bg-bg">
      <body className="min-h-dvh bg-bg text-fg antialiased">{children}</body>
    </html>
  );
}
