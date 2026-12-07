/*
  Anonymous reports of things that went wrong in the browser (a page that failed to render, a
  request that timed out), so recurring problems show up on the owner's Diagnostics page. Only a
  fixed kind, the page's route with ids replaced by ":id", a short code and a server reference are
  sent: never what was typed, track or playlist names, or anything from Spotify. Fire and forget.
*/

export type ClientEventKind = "render_error" | "action_timeout" | "action_network" | "navigation_error";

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

export function reportClientEvent(kind: ClientEventKind, detail: { code?: string; ref?: string } = {}): void {
  if (typeof window === "undefined") return;
  const body = JSON.stringify({ kind, route: routeTemplate(window.location.pathname), code: detail.code?.slice(0, 40), ref: detail.ref?.slice(0, 40) });
  try {
    if (navigator.sendBeacon?.(new URL("/api/client-events", window.location.href), new Blob([body], { type: "application/json" }))) return;
    void fetch("/api/client-events", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
  } catch {
    // Reporting must never break the page.
  }
}
