/* Display helpers for log details (pure; unit-tested). */

const SECRET_KEY = /token|secret|password|authorization|cookie|code|verifier|refresh|access|email|ip$/i;

/**
 * A short, safe one-line summary of a details/context object for display: secret-looking keys are
 * redacted and long values cut, so nothing sensitive that slipped into a log reaches the page whole.
 */
export function summariseDetails(details: Record<string, unknown> | null | undefined, max = 160): string {
  if (!details || typeof details !== "object") return "";
  const parts: string[] = [];
  for (const [k, v] of Object.entries(details).slice(0, 8)) {
    let value: string;
    if (SECRET_KEY.test(k)) value = "[redacted]";
    else if (v === null || v === undefined) value = String(v);
    else if (typeof v === "object") value = Array.isArray(v) ? `[${v.length}]` : "{…}";
    else value = String(v).slice(0, 60);
    parts.push(`${k}: ${value}`);
  }
  const s = parts.join(", ");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
