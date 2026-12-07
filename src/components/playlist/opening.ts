"use client";

/*
  What the playlist list already knows about the playlist being opened (its name, track count and
  artwork), kept for the loading screen so it can show them at once instead of a blank skeleton.
  In memory only, for one navigation; nothing is stored.
*/

export interface Opening {
  id: string;
  name: string;
  summary: string;
}

type Listener = () => void;
let current: Opening | null = null;
const listeners = new Set<Listener>();

export function setOpening(o: Opening): void {
  current = o;
  listeners.forEach((l) => l());
}

export function subscribeOpening(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const getOpening = (): Opening | null => current;
export const getServerOpening = (): Opening | null => null;
