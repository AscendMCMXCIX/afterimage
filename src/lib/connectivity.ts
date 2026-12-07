/*
  Whether this browser can reach AFTERIMAGE, shared by every component that makes requests.

  - "online": nothing known to be wrong.
  - "offline": the device says it has no connection (navigator.onLine and its events).
  - "reconnecting": the device is online, but a request to us failed on the network; we probe a
    tiny endpoint with exponential backoff and jitter until it answers.

  Nothing is shown while everything works. Browser-only; on the server it reports "online".
*/

export type Connectivity = "online" | "offline" | "reconnecting";

type Listener = () => void;
const listeners = new Set<Listener>();
let state: Connectivity = "online";
let probeTimer: ReturnType<typeof setTimeout> | null = null;
let probeAttempt = 0;
// A probe request is on its way (probeTimer is null meanwhile): one probe loop at a time.
let probing = false;
let started = false;

function set(next: Connectivity) {
  if (next === state) return;
  state = next;
  for (const l of listeners) l();
}

/** Delay before probe n (0-based): 1 s, 2 s, 4 s … capped at 30 s, with ±30% jitter. */
export function backoffMs(attempt: number, baseMs = 1000, capMs = 30_000, random = Math.random): number {
  const exp = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.round(exp * (0.7 + random() * 0.6));
}

async function probe() {
  probeTimer = null;
  if (probing) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return set("offline");
  probing = true;
  let reachable = false;
  try {
    const res = await fetch("/api/ping", { method: "GET", cache: "no-store", signal: AbortSignal.timeout(5000) });
    // Any answer below 500 means the service is reachable (a 401 from the preview gate included);
    // 5xx means it is up but in trouble, so keep checking.
    reachable = res.status < 500;
  } catch {
    // still unreachable
  } finally {
    probing = false;
  }
  if (reachable) {
    probeAttempt = 0;
    return set("online");
  }
  // Another request answered meanwhile, or the device went offline: this loop ends.
  if (state !== "reconnecting" || probeTimer) return;
  probeAttempt++;
  probeTimer = setTimeout(probe, backoffMs(probeAttempt));
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  if (!navigator.onLine) state = "offline";
  window.addEventListener("offline", () => {
    if (probeTimer) clearTimeout(probeTimer);
    probeTimer = null;
    set("offline");
  });
  window.addEventListener("online", () => {
    // The device says it's back; confirm we can actually reach the service.
    set("reconnecting");
    probeAttempt = 0;
    if (probeTimer) clearTimeout(probeTimer);
    void probe();
  });
}

export function subscribeConnectivity(l: Listener): () => void {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getConnectivity(): Connectivity {
  start();
  return state;
}

export const getServerConnectivity = (): Connectivity => "online";

/** Called when a request to AFTERIMAGE failed on the network although the device is online. */
export function reportUnreachable(): void {
  if (typeof navigator !== "undefined" && !navigator.onLine) return set("offline");
  if (state === "reconnecting" && (probeTimer || probing)) return;
  set("reconnecting");
  if (!probeTimer && !probing) probeTimer = setTimeout(probe, backoffMs(0));
}

/** Called when any request to AFTERIMAGE succeeded. */
export function reportReachable(): void {
  if (probeTimer) clearTimeout(probeTimer);
  probeTimer = null;
  probeAttempt = 0;
  set("online");
}

/** For tests. */
export function resetConnectivity(): void {
  if (probeTimer) clearTimeout(probeTimer);
  probeTimer = null;
  probeAttempt = 0;
  probing = false;
  state = "online";
}
