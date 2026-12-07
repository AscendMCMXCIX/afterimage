import type { NextConfig } from "next";

// Sent with every response. The Content Security Policy (with a per-request nonce) is set by src/proxy.ts.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  ...((process.env.APP_URL ?? "").startsWith("https:") ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  // The build a page came from, so a page left open across a deployment can tell (src/lib/app-version.ts).
  env: { NEXT_PUBLIC_BUILD_VERSION: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local" },
  poweredByHeader: false,
  reactStrictMode: true,
  typedRoutes: false,
  // Artwork is shown as the provider serves it (no resizing or re-hosting), per Spotify's artwork guidelines.
  images: { unoptimized: true },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  experimental: {
    // A save carries the whole track list: MAX_ITEMS (1,000) tracks at about 650 bytes each.
    serverActions: { bodySizeLimit: "1mb" },
  },
};

export default nextConfig;
