import "server-only";

/*
  Structured logging with redaction. Never pass tokens or raw provider responses to it; the
  redactor is a second line of defence, not the first.
*/
const SECRET_KEYS = /token|secret|password|authorization|cookie|code_verifier|refresh|access/i;
const BEARER = /(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[depth]";
  if (typeof value === "string") return value.replace(BEARER, "$1 [redacted]");
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEYS.test(k) ? "[redacted]" : redact(v, depth + 1);
    return out;
  }
  return value;
}

type Level = "info" | "warn" | "error";

function write(level: Level, message: string, context?: Record<string, unknown>) {
  const line = JSON.stringify({ level, message: redact(message), ...(context ? { context: redact(context) } : {}), at: new Date().toISOString() });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else if (process.env.NODE_ENV !== "test") console.log(line);
}

export const log = {
  info: (m: string, c?: Record<string, unknown>) => write("info", m, c),
  warn: (m: string, c?: Record<string, unknown>) => write("warn", m, c),
  error: (m: string, c?: Record<string, unknown>) => write("error", m, c),
};

export function errorMessage(err: unknown): string {
  if (!(err instanceof Error)) return "Unknown error";
  return String(redact(withoutQuery(err))).slice(0, 500);
}

/**
 * Drizzle wraps database errors as "Failed query: <sql> params: <values>". The values can be
 * personal data or ciphertext, so keep only the database's own message and SQLSTATE.
 */
function withoutQuery(err: Error): string {
  if (!err.message.startsWith("Failed query:")) return err.message;
  const cause = (err as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    return `Database error${typeof code === "string" ? ` ${code}` : ""}: ${cause.message}`;
  }
  return "Database error";
}
