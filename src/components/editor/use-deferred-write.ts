"use client";

import { useCallback, useEffect, useRef } from "react";

/*
  Keeping the editor in sessionStorage means serialising the whole track list (about 230 KB for 400
  tracks), which on every keystroke made typing slow on phones. The write now waits until edits
  pause for `delayMs`, and happens at once when the page is hidden or left (pagehide, or the tab
  going to the background, which on iPhones may be the last chance) and when the editor goes away,
  so the last edit is never lost.

  `write` is the latest write to make (memoise it on what it writes), or null for nothing to write.
  `cancel` drops a waiting write, for when what it would write has just been cleared on purpose.
*/
export function useDeferredWrite(write: (() => void) | null, delayMs = 500) {
  const pending = useRef<(() => void) | null>(null);
  const flush = useCallback(() => {
    const run = pending.current;
    pending.current = null;
    run?.();
  }, []);
  const cancel = useCallback(() => {
    pending.current = null;
  }, []);

  useEffect(() => {
    pending.current = write;
    if (!write) return;
    const timer = setTimeout(flush, delayMs);
    return () => clearTimeout(timer);
  }, [write, delayMs, flush]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
      // The editor is going away (another page, or a new draft): write what is waiting.
      flush();
    };
  }, [flush]);

  return { flush, cancel };
}
