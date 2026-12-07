/** Only same-site relative paths are allowed as post-login destinations (no open redirects). */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next || typeof next !== "string") return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.includes("\n") || next.includes("\r")) return fallback;
  try {
    const u = new URL(next, "http://x.invalid");
    if (u.host !== "x.invalid") return fallback;
    return `${u.pathname}${u.search}`.slice(0, 300);
  } catch {
    return fallback;
  }
}
