"use client";

/*
  The page being opened by a press of a navigation or playlist link: where it goes, what the
  pressed link already knew (a playlist's name and size), and where it was pressed, so the shell
  can show that page's loading screen at once (OpeningBoundary). In memory only, for one
  navigation; nothing is stored.
*/

export interface Opening {
  /** Where the press goes. */
  href: string;
  /** For a playlist: what the list already knew about it. */
  id?: string;
  name?: string;
  summary?: string;
  /** The page it was pressed on, and when; set by setPending. */
  from?: string;
  at?: number;
  /** The navigation has left `from` (or was given up on). */
  settled?: boolean;
}

type Listener = () => void;
let current: Opening | null = null;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

/** A link to `href` was pressed (a plain click, not a new tab). */
export function setPending(o: Opening): void {
  current = { ...o, from: typeof window === "undefined" ? undefined : window.location.pathname, at: Date.now(), settled: false };
  emit();
}

/** A playlist link was pressed: its loading screen can show the name and size at once. */
export function setOpening(o: { id: string; name: string; summary?: string }): void {
  setPending({ href: `/playlists/${o.id}`, ...o });
}

/** The navigation arrived somewhere, or was given up on: stop showing the immediate loading screen. */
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

/** The path part of an in-app href. */
export function pathOf(href: string): string {
  return href.split(/[?#]/)[0] || "/";
}

/** Pages rendered inside the app shell, where OpeningBoundary can show a loading screen. */
const IN_SHELL = /^\/(?:$|playlists(?:\/|$)|create$|import$|settings$|admin(?:\/|$))/;

/**
 * A link to `href` was clicked: show its page's loading screen at once, or, if it goes to the page
 * already shown (or out of the app shell), drop any earlier pending one, since this navigation
 * replaces it.
 */
export function pressLink(e: { defaultPrevented: boolean; button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, href: string): void {
  if (!isPlainClick(e) || typeof window === "undefined") return;
  const path = pathOf(href);
  if (path === window.location.pathname || !IN_SHELL.test(path)) settleOpening();
  else setPending({ href });
}

/** A plain left click without modifier keys: the page itself navigates. */
export function isPlainClick(e: { defaultPrevented: boolean; button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}
