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
  return String(redact(redactErrorText(withoutQuery(err)))).slice(0, 500);
}

/*
  Error text can quote what went in or came back: Postgres repeats a value it could not read
  (`invalid input syntax for type uuid: "<value>"`), JSON.parse quotes the start of the body it was
  given. So quoted values, long tokens (ids, keys, ciphertext) and email addresses are replaced;
  database object names (`constraint "users_email_key"`) and the app's own messages are kept.
*/
const OBJECT_NAME_BEFORE = /\b(?:constraint|relation|column|table|index|function|type|schema|database|role|sequence|view|trigger|extension|operator|domain|collation)\s+$/i;
const OBJECT_NAME = /^[A-Za-z_][A-Za-z0-9_$.]{0,62}$/;
const REDACTED = "[redacted]";

export function redactErrorText(text: string): string {
  let s = text
    // A value after a colon runs to the last quote: it may itself contain quotes.
    .replace(/: "[\s\S]*"/, `: "${REDACTED}"`)
    .replace(/"([^"]*)"/g, (whole, inner: string, offset: number, all: string) => (OBJECT_NAME.test(inner) && OBJECT_NAME_BEFORE.test(all.slice(Math.max(0, offset - 24), offset)) ? whole : `"${REDACTED}"`));
  // A quote left open (a truncated value) runs to the end.
  if ((s.match(/"/g)?.length ?? 0) % 2 === 1) s = `${s.slice(0, s.lastIndexOf('"'))}"${REDACTED}`;
  return (
    s
      // JSON.parse: Unexpected token 'x'
      .replace(/(\btoken\s+)'[^']*'/gi, `$1'${REDACTED}'`)
      .replace(/[^\s@"'()<>,;:]+@[^\s@"'()<>,;:]+\.[A-Za-z]{2,}/g, REDACTED)
      .replace(/[A-Za-z0-9_\-+/=.~%]{20,}/g, (t) => (/\d/.test(t) ? REDACTED : t))
  );
}

/** A short, data-free label for an error: its code (SQLSTATE, errno), else its kind or name. */
export function errorCode(err: unknown): string {
  let e: unknown = err;
  for (let depth = 0; depth < 3 && e && typeof e === "object"; depth++, e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if ((typeof code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(code)) || (typeof code === "number" && Number.isInteger(code))) return String(code);
  }
  const kind = (err as { kind?: unknown } | null)?.kind;
  if (typeof kind === "string" && /^[a-z_]{1,40}$/.test(kind)) return kind;
  if (err instanceof Error && ERROR_NAME.test(err.name)) return err.name;
  return "unknown";
}

const ERROR_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,59}$/;
const SRC_PATH = /^src\/[A-Za-z0-9_\-./()[\]@+]{1,200}\.[cm]?[jt]sx?$/;

/**
 * Where an error came from, without its message: its name (TypeError…) and the first stack frame
 * in the app's own code, as `src/<path>:<line>:<column>`. Frames in dependencies, Node's internals
 * or compiled chunks without a source map are skipped.
 */
export function errorOrigin(err: unknown): { errorName?: string; errorAt?: string } {
  if (!(err instanceof Error)) return {};
  const out: { errorName?: string; errorAt?: string } = {};
  if (ERROR_NAME.test(err.name)) out.errorName = err.name;
  const at = firstSrcFrame(err.stack);
  if (at) out.errorAt = at;
  return out;
}

function firstSrcFrame(stack: unknown): string | undefined {
  if (typeof stack !== "string") return undefined;
  const root = `${process.cwd().replace(/\\/g, "/").replace(/\/$/, "")}/`;
  for (const line of stack.split("\n").slice(0, 60)) {
    const m = /^\s*at (?:.*? \()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!m) continue;
    let p = m[1]!.replace(/\\/g, "/").replace(/^file:\/\//, "");
    if (p.includes("/node_modules/")) continue;
    if (p.startsWith(root)) p = p.slice(root.length);
    else {
      const i = p.indexOf("/src/");
      if (i < 0) continue;
      p = p.slice(i + 1);
    }
    if (SRC_PATH.test(p)) return `${p}:${m[2]}:${m[3]}`;
  }
  return undefined;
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
