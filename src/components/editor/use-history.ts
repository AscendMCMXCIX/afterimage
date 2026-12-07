"use client";

import { useCallback, useReducer } from "react";

/*
  Undo/redo for the editor. Each committed change is one step with a short label, so the buttons
  can say what they will undo ("Undo: remove track"). History is capped to keep memory bounded.
*/

const LIMIT = 100;

interface State<T> {
  past: { value: T; label: string }[];
  present: T;
  presentLabel: string;
  future: { value: T; label: string }[];
}

type Action<T> = { type: "commit"; value: T; label: string } | { type: "update"; fn: (present: T) => T; label: string } | { type: "undo" } | { type: "redo" } | { type: "reset"; value: T };

function reducer<T>(state: State<T>, action: Action<T>): State<T> {
  switch (action.type) {
    case "commit":
      return { past: [...state.past, { value: state.present, label: state.presentLabel }].slice(-LIMIT), present: action.value, presentLabel: action.label, future: [] };
    case "update": {
      // Applied to the latest value, so a change that finishes later (a reply from the server)
      // never overwrites edits made while it was on its way.
      const value = action.fn(state.present);
      if (value === state.present) return state;
      return { past: [...state.past, { value: state.present, label: state.presentLabel }].slice(-LIMIT), present: value, presentLabel: action.label, future: [] };
    }
    case "undo": {
      const prev = state.past[state.past.length - 1];
      if (!prev) return state;
      return { past: state.past.slice(0, -1), present: prev.value, presentLabel: prev.label, future: [{ value: state.present, label: state.presentLabel }, ...state.future] };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return { past: [...state.past, { value: state.present, label: state.presentLabel }], present: next.value, presentLabel: next.label, future: state.future.slice(1) };
    }
    case "reset":
      return { past: [], present: action.value, presentLabel: "", future: [] };
  }
}

export function useHistory<T>(initial: T) {
  const [state, dispatch] = useReducer(reducer<T>, { past: [], present: initial, presentLabel: "", future: [] });
  const commit = useCallback((value: T, label: string) => dispatch({ type: "commit", value, label }), []);
  /** Commits `fn(latest value)`; use it for changes that arrive after an await. */
  const update = useCallback((fn: (present: T) => T, label: string) => dispatch({ type: "update", fn, label }), []);
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const reset = useCallback((value: T) => dispatch({ type: "reset", value }), []);
  return {
    value: state.present,
    commit,
    update,
    undo,
    redo,
    reset,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    undoLabel: state.past.length ? state.presentLabel : "",
    redoLabel: state.future[0]?.label ?? "",
    steps: state.past.length,
  };
}
