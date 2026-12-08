"use client";

import * as React from "react";
import { decodeImportQueue, hasPendingWork, importQueueKey } from "@/lib/import-queue-storage";

/*
  In every signed-in page (src/app/(app)/layout.tsx): when this browser holds unfinished imports
  for this person (a reload, or a Home Screen app iOS closed and that reopens on Home), the import
  queue is loaded and carries on from any page, not only once Import is opened again. Also when
  another tab with work in it closes. Nothing is loaded when there's nothing to carry on.
*/

function pendingFor(owner: string): boolean {
  try {
    const snap = decodeImportQueue(localStorage.getItem(importQueueKey(owner)), Date.now());
    return !!snap && hasPendingWork(snap);
  } catch {
    return false;
  }
}

export function ImportQueueResume({ owner }: { owner: string }) {
  React.useEffect(() => {
    let gone = false;
    let loaded = false;
    const load = () => {
      if (loaded) return;
      loaded = true;
      void import("./import-queue-store").then(
        ({ importQueue }) => {
          if (!gone) importQueue.attach(owner);
        },
        () => {
          loaded = false;
        },
      );
    };
    const check = () => {
      if (pendingFor(owner)) load();
    };
    check();
    const onStorage = (e: StorageEvent) => {
      if (e.key === importQueueKey(owner)) check();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", check);
    return () => {
      gone = true;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", check);
    };
  }, [owner]);
  return null;
}
