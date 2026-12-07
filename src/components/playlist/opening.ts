"use client";

/*
  The playlist being opened: what the list already knows about it (its name and size), so the
  loading screen can show them at once, and where it was opened from, so the shell can show that
  loading screen immediately, even while Next.js is still waiting for the page (a link pressed
  before its prefetch has come back shows nothing at all until the page arrives).
  In memory only, for one navigation; nothing is stored.
*/

export interface Opening {
  id: string;
  name: string;
  summary: string;
  /** The page it was pressed on, and when; set by setOpening. */
  from?: string;
  at?: number;
  /** The navigation has left `from` (or was given up on). */
  settled?: boolean;
}

type Listener = () => void;
let current: Opening | null = null;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export function setOpening(o: Opening): void {
  current = { ...o, from: typeof window === "undefined" ? undefined : window.location.pathname, at: Date.now(), settled: false };
  emit();
}

/** The navigation arrived somewhere else, or failed: stop showing the immediate loading screen. */
export function settleOpening(): void {
  if (!current || current.settled) return;
  current = { ...current, settled: true };
  emit();
}

export function subscribeOpening(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const getOpening = (): Opening | null => current;
export const getServerOpening = (): Opening | null => null;
