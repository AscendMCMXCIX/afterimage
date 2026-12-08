/*
  Encryption for database connections. postgres-js connects in plain text unless told otherwise,
  and Supabase's connection strings name no sslmode, so a remote database is reached over TLS
  (encrypted, as libpq's sslmode=require: Supabase's pooler certificate isn't from a public
  authority). TLS settings in the URL (sslmode, ssl, sslrootcert) or in PGSSL win: postgres-js reads
  those itself, and an explicit option here would override them. A database on this machine (tests,
  CI, local development) connects as before. When in doubt, TLS is required.

  No "server-only" import: the build's scripts (scripts/deploy-setup.ts, scripts/migrate.ts) use it
  too.
*/
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const URL_TLS_SETTINGS = ["sslmode", "ssl", "sslrootcert"];

/** The hosts postgres-js will connect to, read as it reads them (it allows several, comma-separated). */
function hostsOf(url: string): string[] {
  let list = url.slice(url.indexOf("://") + 3).split(/[?/]/)[0] ?? "";
  list = decodeURIComponent(list.slice(list.indexOf("@") + 1));
  return list
    .split(",")
    .map((h) => (h.startsWith("[") ? h.slice(1, h.indexOf("]")) : h.split(":")[0]!).toLowerCase())
    .map((h) => h || (process.env.PGHOST ?? "localhost").toLowerCase());
}

export function databaseTls(url: string): "require" | undefined {
  if (process.env.PGSSL) return undefined;
  const queryAt = url.indexOf("?");
  const query = new URLSearchParams(queryAt >= 0 ? url.slice(queryAt + 1).split("#")[0] : "");
  if (URL_TLS_SETTINGS.some((k) => query.has(k))) return undefined;
  let hosts: string[];
  try {
    hosts = hostsOf(url);
  } catch {
    return "require";
  }
  return hosts.every((h) => LOCAL_HOSTS.has(h) || h.endsWith(".localhost")) ? undefined : "require";
}

/** postgres-js options: { ssl } only when set, since an ssl key, even undefined, stops it reading sslmode from the URL. */
export function tlsOption(url: string): { ssl?: "require" } {
  const ssl = databaseTls(url);
  return ssl ? { ssl } : {};
}
