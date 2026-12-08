/*
  Work in progress kept in this browser tab's sessionStorage, so a reload or a lost connection
  doesn't lose it: an unsaved draft, the Create form, unsaved edits to a saved playlist (keys
  "afterimage:…", src/components/editor/editor.tsx). It never leaves the device and goes when the
  tab closes, or when the person signs out in this browser: the tab that signs out clears its own
  and tells the other open AFTERIMAGE tabs to clear theirs (a BroadcastChannel; listened to in
  OpeningBoundary), so the next person to use the browser can't see it. A session that simply
  expires, or is ended from another device, clears nothing until that tab is closed. Browser-safe.
*/
export const LOCAL_WORK_PREFIX = "afterimage:";
/** The generation being made, in localStorage so a reload or a killed Home Screen app can collect it (src/components/create/generation-store.ts). */
export const PENDING_GENERATION_KEY = `${LOCAL_WORK_PREFIX}generation:v1`;
const CHANNEL = "afterimage";
const SIGNED_OUT = "signed-out";

/** Clears this tab's work in progress and, by default, asks the other open tabs to clear theirs. */
export function clearLocalWork({ broadcast = true }: { broadcast?: boolean } = {}): void {
  if (broadcast) {
    try {
      const channel = new BroadcastChannel(CHANNEL);
      channel.postMessage(SIGNED_OUT);
      channel.close();
    } catch {
      // No BroadcastChannel: only this tab is cleared.
    }
  }
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(LOCAL_WORK_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable (private mode, blocked): nothing was kept.
  }
  try {
    localStorage.removeItem(PENDING_GENERATION_KEY);
  } catch {
    // As above.
  }
}

/** In every page of the app shell: clears this tab's work when another tab signs out. */
export function listenForSignOut(): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (e) => {
    if (e.data === SIGNED_OUT) clearLocalWork({ broadcast: false });
  };
  return () => channel.close();
}
