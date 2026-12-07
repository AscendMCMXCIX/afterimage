/** Only same-site relative paths are allowed as post-login destinations (no open redirects). */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next || typeof next !== "string") return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.includes("\n") || next.includes("\r")) return fallback;
  try {
    const u = new URL(next, "http://x.invalid");
    if (u.host !== "x.invalid") return fallback;
    const out = `${u.pathname}${u.search}`.slice(0, 300);
    // Dot segments can normalise into a protocol-relative path ("/.//evil.com" → "//evil.com").
    if (out.startsWith("//") || out.startsWith("/\\")) return fallback;
    return out;
  } catch {
    return fallback;
  }
}
