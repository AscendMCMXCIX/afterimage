/*
  Work in progress kept in this browser, so a reload or a lost connection doesn't lose it: an
  unsaved draft, the Create form, unsaved edits to a saved playlist (this tab's sessionStorage, keys
  "afterimage:…", src/components/editor/editor.tsx), and the Import page's queue (localStorage,
  "afterimage:import-queue:…", so it survives iOS closing a Home Screen app; scoped to the
  signed-in person, src/lib/import-queue-storage.ts) and the generation being made
  (PENDING_GENERATION_KEY, localStorage, src/components/create/generation-store.ts). It never leaves the device. Session work goes
  when the tab closes; all of it goes when the person signs out in this browser: the tab that signs
  out clears its own and tells the other open AFTERIMAGE tabs to clear theirs (a BroadcastChannel;
  listened to in OpeningBoundary), so the next person to use the browser can't see it. A session
  that simply expires, or is ended from another device, clears the tab's session work only when
  the tab closes; what is in localStorage goes on the next page load signed out, or signed in as
  someone else (src/lib/local-work-sweep.ts). Browser-safe.
*/
export const LOCAL_WORK_PREFIX = "afterimage:";
/** The generation being made, in localStorage so a reload or a killed Home Screen app can collect it (src/components/create/generation-store.ts). */
export const PENDING_GENERATION_KEY = `${LOCAL_WORK_PREFIX}generation:v1`;
const CHANNEL = "afterimage";
const SIGNED_OUT = "signed-out";

const onClear = new Set<() => void>();

/** Runs `fn` whenever this tab's work is cleared (to drop what a module holds in memory). */
export function onLocalWorkCleared(fn: () => void): () => void {
  onClear.add(fn);
  return () => {
    onClear.delete(fn);
  };
}

function clearStorage(storage: () => Storage) {
  try {
    const s = storage();
    for (let i = s.length - 1; i >= 0; i--) {
      const key = s.key(i);
      if (key?.startsWith(LOCAL_WORK_PREFIX)) s.removeItem(key);
    }
  } catch {
    // Storage unavailable (private mode, blocked): nothing was kept.
  }
}

/** Clears this tab's work in progress and, by default, asks the other open tabs to clear theirs. */
export function clearLocalWork({ broadcast = true }: { broadcast?: boolean } = {}): void {
  if (broadcast) {
    try {
      const channel = new BroadcastChannel(CHANNEL);
      channel.postMessage(SIGNED_OUT);
      channel.close();
    } catch {
      // No BroadcastChannel: only this tab is cleared (and the storage all tabs share).
    }
  }
  // Memory first, so nothing writes its state back after the storage is cleared.
  for (const fn of onClear) {
    try {
      fn();
    } catch {
      // One module failing doesn't stop the rest being cleared.
    }
  }
  clearStorage(() => sessionStorage);
  clearStorage(() => localStorage);
  // By name too, where a storage can't list its keys.
  try {
    localStorage.removeItem(PENDING_GENERATION_KEY);
  } catch {
    // Storage unavailable: nothing was kept.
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
