/*
  Anonymous reports of things that went wrong in the browser (a page that failed to render, a
  request that timed out), so recurring problems show up on the owner's Diagnostics page. Only a
  fixed kind, the page's route with ids replaced by ":id", and a short code are sent: never what was typed, track or playlist names, or anything from Spotify. Fire and forget.
*/

export const CLIENT_EVENT_KINDS = ["render_error", "action_timeout", "action_network", "navigation_error"] as const;
export type ClientEventKind = (typeof CLIENT_EVENT_KINDS)[number];

/** The only codes a report may carry. */
export const CLIENT_EVENT_CODES = ["timeout", "network", "offline", "internal"] as const;

/**
 * Every page's route template (src/app/client-events-routes.test.ts keeps this in step with the
 * pages). A report from anywhere else is counted under "other", so nobody can fill the owner's
 * Diagnostics page with made-up routes.
 */
export const CLIENT_EVENT_ROUTES = [
  "/",
  "/admin",
  "/admin/diagnostics",
  "/admin/errors",
  "/admin/invites",
  "/admin/jobs",
  "/admin/security",
  "/admin/settings",
  "/admin/usage",
  "/admin/users",
  "/admin/users/:id",
  "/confirm-age",
  "/create",
  "/import",
  "/legal",
  "/legal/acceptable-use",
  "/legal/attribution",
  "/legal/cookies",
  "/legal/data",
  "/legal/privacy",
  "/legal/terms",
  "/playlists",
  "/playlists/:id",
  "/preview",
  "/settings",
  "/signin",
] as const;

/** "/playlists/0b2…-uuid?tab=history" → "/playlists/:id". */
export function routeTemplate(pathname: string): string {
  return (
    pathname
      .split("?")[0]!
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
      .replace(/\/\d+(?=\/|$)/g, "/:n")
      .slice(0, 80) || "/"
  );
}

export function reportClientEvent(kind: ClientEventKind, detail: { code?: (typeof CLIENT_EVENT_CODES)[number] } = {}): void {
  if (typeof window === "undefined") return;
  const body = JSON.stringify({ kind, route: routeTemplate(window.location.pathname), code: detail.code });
  try {
    if (navigator.sendBeacon?.(new URL("/api/client-events", window.location.href), new Blob([body], { type: "application/json" }))) return;
    void fetch("/api/client-events", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
  } catch {
    // Reporting must never break the page.
  }
}
