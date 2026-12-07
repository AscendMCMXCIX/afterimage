/*
  Work in progress kept in this browser tab's sessionStorage, so a reload or a lost connection
  doesn't lose it: an unsaved draft, the Create form, unsaved edits to a saved playlist (keys
  "afterimage:…", src/components/editor/editor.tsx). It never leaves the device and goes when the
  tab closes, or when the person signs out here, so the next person to use the tab can't see it.
  Browser-safe.
*/
export const LOCAL_WORK_PREFIX = "afterimage:";

export function clearLocalWork(): void {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(LOCAL_WORK_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable (private mode, blocked): nothing was kept.
  }
}
