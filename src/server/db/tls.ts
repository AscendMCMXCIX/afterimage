import postgres from "postgres";

/*
  Encryption for database connections. postgres-js connects in plain text unless told otherwise,
  and Supabase's connection strings name no sslmode. So a database that isn't on this machine is
  reached over TLS: at least libpq's sslmode=require (encrypted; Supabase's pooler certificate isn't
  from a public authority). A setting that also verifies the certificate, from the URL
  (sslmode=verify-full, sslrootcert=system, ...) or PGSSL, is kept. A database on this machine
  (tests, CI, local development) connects as configured.

  The hosts and the TLS setting are the ones postgres-js itself resolves from the URL and the
  environment (a pool it builds, reads and drops without connecting), so this can't read the URL
  differently from the driver. A URL it can't read gets TLS; postgres-js then refuses it anyway.

  No "server-only" import: the build's scripts (scripts/deploy-setup.ts, scripts/migrate.ts) use it
  too.
*/
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
/** postgres-js TLS settings that don't verify the certificate (or don't encrypt at all). */
const UNVERIFIED = new Set<unknown>([false, "", "disable", "false", "allow", "prefer", "require", undefined, null]);

export function databaseTls(url: string): "require" | undefined {
  let resolved: { host: string[]; ssl: unknown };
  try {
    const probe = postgres(url, { max: 1, onnotice: () => {} });
    resolved = probe.options as unknown as { host: string[]; ssl: unknown };
    void probe.end({ timeout: 0 }).catch(() => undefined);
  } catch {
    return "require";
  }
  // Exact names only: a name such as db.localhost is looked up in DNS, which decides where it goes.
  const local = resolved.host.length > 0 && resolved.host.every((h) => LOCAL_HOSTS.has(h.toLowerCase()));
  if (local) return undefined;
  return UNVERIFIED.has(resolved.ssl) ? "require" : undefined;
}

/** postgres-js options: { ssl } only when set, since an ssl key, even undefined, stops it reading the URL's. */
export function tlsOption(url: string): { ssl?: "require" } {
  const ssl = databaseTls(url);
  return ssl ? { ssl } : {};
}
