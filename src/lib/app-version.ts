/*
  Which build this page came from, and whether a newer one is live.

  After a deployment, a page that was already open (a Home Screen app can stay in memory for days)
  still runs the old build. Its navigations recover on their own (Next.js loads the new page in
  full when the build differs), but its server actions no longer exist on the server, so every
  Save or Import would fail. callAction reports those as "stale_version"; on top of that, when the
  page comes back to the foreground after a while, it asks /api/ping which build is live. Either
  marks an update as available, and the shell offers a reload (src/components/shell/connection-status.tsx).
  Nothing reloads by itself: that would throw away whatever the page holds.

  Browser-safe; no React.
*/

export const BUILD_VERSION = process.env.NEXT_PUBLIC_BUILD_VERSION || "local";
export const VERSION_HEADER = "x-afterimage-version";

type Listener = () => void;
const listeners = new Set<Listener>();
let updateAvailable = false;

export function markUpdateAvailable(): void {
  if (updateAvailable) return;
  updateAvailable = true;
  for (const l of listeners) l();
}

export const getUpdateAvailable = () => updateAvailable;
export const getServerUpdateAvailable = () => false;

export function subscribeUpdate(listener: Listener): () => void {
  listeners.add(listener);
  startWatching();
  return () => listeners.delete(listener);
}

/** Only checks after the page was out of sight for this long (a short app switch costs nothing). */
export const RESUME_CHECK_AFTER_MS = 5 * 60_000;
let hiddenAt: number | null = null;
let watching = false;

/** The build the server says is live, compared with this page's. Exported for tests. */
export async function checkLiveVersion(fetcher: typeof fetch = fetch): Promise<boolean> {
  if (BUILD_VERSION === "local") return false;
  try {
    const res = await fetcher("/api/ping", { cache: "no-store", signal: AbortSignal.timeout(5000) });
    const live = res.headers.get(VERSION_HEADER);
    if (live && live !== "local" && live !== BUILD_VERSION) {
      markUpdateAvailable();
      return true;
    }
  } catch {
    // Offline or unreachable: the connectivity state deals with that.
  }
  return false;
}

function startWatching() {
  if (watching || typeof document === "undefined") return;
  watching = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    if (away >= RESUME_CHECK_AFTER_MS) void checkLiveVersion();
  });
  // Safari restores a page from its back-forward cache without running it again.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) void checkLiveVersion();
  });
}
