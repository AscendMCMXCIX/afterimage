/*
  Postgres error codes. Drizzle wraps the driver's error ("Failed query: …"), so the code and the
  constraint name are on its cause, a level or two down.
*/
function walk(err: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 3; e = (e as { cause?: unknown }).cause, depth++) out.push(e as Record<string, unknown>);
  return out;
}

export function pgErrorCode(err: unknown): string | null {
  for (const e of walk(err)) if (typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) return e.code;
  return null;
}

/** A unique violation (23505), optionally of one named constraint or index. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  for (const e of walk(err)) {
    if (e.code !== "23505") continue;
    if (!constraint) return true;
    const name = e.constraint_name ?? e.constraint;
    return name === constraint;
  }
  return false;
}

/**
 * The database ended a statement for taking too long (57014, statement_timeout), a lock wait
 * (55P03, lock_timeout) or an idle transaction (25P03). Migration 0009 sets these limits.
 */
export function isDbTimeout(err: unknown): boolean {
  const code = pgErrorCode(err);
  return code === "57014" || code === "55P03" || code === "25P03";
}
