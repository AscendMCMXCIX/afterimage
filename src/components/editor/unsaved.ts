"use client";

import * as React from "react";

/*
  Which saved playlists have edits on screen that aren't saved yet. The editor sets it; other parts
  of the playlist page read it (Sync warns that it would send the last saved version, not what is
  on screen). In memory only, for this tab.
*/

const dirty = new Set<string>();
const listeners = new Set<() => void>();

export function setUnsaved(playlistId: string, value: boolean): void {
  if (dirty.has(playlistId) === value) return;
  if (value) dirty.add(playlistId);
  else dirty.delete(playlistId);
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useUnsaved(playlistId: string): boolean {
  return React.useSyncExternalStore(
    subscribe,
    () => dirty.has(playlistId),
    () => false,
  );
}
