/*
  Encryption for database connections. postgres-js connects in plain text unless told otherwise,
  and Supabase's connection strings name no sslmode, so a remote database is reached over TLS
  (encrypted, as libpq's sslmode=require: Supabase's pooler certificate isn't from a public
  authority) unless the URL sets sslmode or ssl itself, which postgres-js then reads. A database on
  this machine (tests, CI, local development) connects as before.

  No "server-only" import: the build's scripts (scripts/deploy-setup.ts, scripts/migrate.ts) use it
  too.
*/
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export function databaseTls(url: string): "require" | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if (u.searchParams.has("sslmode") || u.searchParams.has("ssl")) return undefined;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (LOCAL_HOSTS.has(host) || host.endsWith(".localhost")) return undefined;
  return "require";
}

/** postgres-js options: { ssl } only when set, since an ssl key, even undefined, stops it reading sslmode from the URL. */
export function tlsOption(url: string): { ssl?: "require" } {
  const ssl = databaseTls(url);
  return ssl ? { ssl } : {};
}
