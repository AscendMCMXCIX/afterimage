/*
  What went wrong, in words a person can act on. Every failed operation carries a `code` (from the
  server's ActionResult, or set in the browser when the request never got an answer); this maps it
  to one of a few kinds people can tell apart, with a title, an explanation and what to do next.
  The server's own message is used where it is already written for people (limits, invalid input,
  Spotify's specific refusals); internal details never reach here. Browser-safe.
*/

export type ErrorKind =
  | "offline" // this device has no internet connection
  | "unreachable" // the device is online, but AFTERIMAGE didn't answer
  | "timeout" // we stopped waiting; the server may still finish
  | "session" // signed out or session expired
  | "spotify" // Spotify is unavailable, refused, or needs reconnecting
  | "rate_limited" // too many requests (ours or Spotify's)
  | "limit" // a daily allowance or saved-playlist limit
  | "invalid" // the input needs changing
  | "conflict" // changed elsewhere since it was opened
  | "not_found"
  | "updated" // this page is from an older deployment; reloading fixes it
  | "service"; // something failed inside AFTERIMAGE

export interface AppError {
  kind: ErrorKind;
  code: string;
  title: string;
  message: string;
  /** Worth trying the same thing again as it is. */
  retryable: boolean;
  /** A link that fixes it, when there is one (sign in, reconnect). `reload` loads the page in full. */
  fix?: { label: string; href: string; reload?: boolean };
  /** Server reference for "internal" failures, to quote when reporting a problem. */
  reference?: string;
  /** Seconds the server asked us to wait, when it said. */
  retryAfterSeconds?: number;
}

export interface FailedResult {
  ok: false;
  error: string;
  code?: string;
  ref?: string;
  retryAfterSeconds?: number;
  /** With code "limit": the account's allowance ran out, not something about this request. */
  allowance?: boolean;
}

const here = () => (typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search}`);

/** Classifies a failed result. `write` says whether the operation changes something (affects the timeout advice). */
export function describeError(res: FailedResult, opts: { write?: boolean } = {}): AppError {
  const code = res.code ?? "internal";
  const base = { code, reference: res.ref, retryAfterSeconds: res.retryAfterSeconds };
  switch (code) {
    case "offline":
      return { ...base, kind: "offline", title: "You're offline", message: opts.write ? "Your device lost its internet connection, so this may or may not have gone through. Your changes are still here: try again once you're back online." : "Your device lost its internet connection. Your changes are still here. Try again once you're back online.", retryable: true };
    case "network":
      return { ...base, kind: "unreachable", title: "Couldn't reach AFTERIMAGE", message: opts.write ? "The connection dropped before we heard back, so this may or may not have gone through. Check, then try again if it didn't." : "The connection dropped before an answer came back. Your changes are still here. Try again in a moment.", retryable: true };
    case "timeout":
      return { ...base, kind: "timeout", title: "This took too long", message: opts.write ? "We stopped waiting for an answer. It may still finish on our side, so check before trying again." : "We stopped waiting for an answer. Try again; if it keeps happening, the service may be busy.", retryable: true };
    case "in_progress":
      return { ...base, kind: "timeout", title: "Still working on it", message: res.error, retryable: false };
    case "unauthenticated":
      return { ...base, kind: "session", title: "You're signed out", message: "Your session ended. Sign in again to carry on; this page keeps what you entered where it can.", retryable: false, fix: { label: "Sign in again", href: `/signin?next=${encodeURIComponent(here())}` } };
    case "age":
      return { ...base, kind: "session", title: "Confirm your age first", message: res.error, retryable: false, fix: { label: "Confirm", href: `/confirm-age?next=${encodeURIComponent(here())}` } };
    case "forbidden":
      return { ...base, kind: "service", title: "Not allowed", message: res.error, retryable: false };
    case "session_changed":
      return { ...base, kind: "session", title: "Signed in as someone else", message: "This page was opened by another account. Reload it to carry on as the account that's signed in now.", retryable: false, fix: { label: "Reload", href: here(), reload: true } };
    case "rate_limited":
      return { ...base, kind: "rate_limited", title: "Too many requests", message: res.error || "Please wait a moment before trying again.", retryable: true };
    case "limit":
      return { ...base, kind: "limit", title: "Limit reached", message: res.error, retryable: false };
    case "invalid":
    case "input":
      return { ...base, kind: "invalid", title: "Check the details", message: res.error, retryable: false };
    case "stale_version":
      return { ...base, kind: "updated", title: "AFTERIMAGE was updated", message: "This page is from the previous version, so it can't save or fetch anything. Reload it to carry on; unsaved playlist edits are kept.", retryable: false, fix: { label: "Reload", href: here(), reload: true } };
    case "blocked":
      return { ...base, kind: "timeout", title: "Still waiting for an earlier answer", message: "Something sent from this page earlier hasn't answered yet, and nothing else can be sent until it does. Reload the page to carry on; unsaved playlist edits are kept.", retryable: false, fix: { label: "Reload", href: here(), reload: true } };
    case "busy":
      return { ...base, kind: "conflict", title: "Busy right now", message: res.error, retryable: true };
    case "conflict":
      return { ...base, kind: "conflict", title: "Changed somewhere else", message: res.error, retryable: false };
    case "not_found":
      return { ...base, kind: "not_found", title: "Not found", message: res.error || "It may have been deleted.", retryable: false };
    case "provider_auth":
      return { ...base, kind: "spotify", title: "Reconnect Spotify", message: res.error, retryable: false, fix: { label: "Reconnect Spotify", href: `/api/auth/spotify?next=${encodeURIComponent(here())}` } };
    case "provider_rate_limited":
    case "provider_quota":
      return { ...base, kind: "rate_limited", title: "Spotify is busy", message: res.error, retryable: true };
    case "provider_unavailable":
      return { ...base, kind: "spotify", title: "Spotify isn't responding", message: res.error, retryable: true };
    case "provider_uncertain":
      return { ...base, kind: "spotify", title: "Not sure it went through", message: res.error, retryable: false };
    case "provider_unconfigured":
      return { ...base, kind: "spotify", title: "Spotify isn't set up", message: res.error, retryable: false };
    default:
      if (code.startsWith("provider_")) return { ...base, kind: "spotify", title: "Spotify refused this", message: res.error, retryable: false };
      return { ...base, kind: "service", title: "Something went wrong", message: res.error || "Something went wrong on our side. Please try again.", retryable: true };
  }
}

/** Codes worth retrying automatically for operations that change nothing. */
export function isTransient(code: string | undefined): boolean {
  return code === "network" || code === "timeout" || code === "offline" || code === "provider_unavailable" || code === "internal" || code === "busy";
}
