import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/safe-next";

describe("safeNext", () => {
  it("keeps same-site relative paths with their query", () => {
    expect(safeNext("/playlists")).toBe("/playlists");
    expect(safeNext("/create?from=home&x=1")).toBe("/create?from=home&x=1");
    expect(safeNext("/playlists/abc#tracks")).toBe("/playlists/abc");
    expect(safeNext("/a/../b")).toBe("/b");
  });

  it.each([
    "//evil.example",
    "//evil.example/path",
    "https://evil.example",
    "http://evil.example/",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "evil.example",
    "/\t/evil.example",
    "/ /evil.example\n",
    "/ok\r\nSet-Cookie: x=1",
    "/.//evil.example",
    "/./\\evil.example",
    "/a/..//evil.example",
    "/..//evil.example/x?y",
    "/%2e//evil.example",
    "/%2e%2e//evil.example",
  ])("rejects %j", (value) => {
    const out = safeNext(value, "/fallback");
    expect(out).toBe("/fallback");
  });

  it("never returns anything a browser would treat as another origin", () => {
    const tricky = ["/\u0000//evil.example", "/%5C%5Cevil.example", "/%2F%2Fevil.example", "/@evil.example", "/;//evil.example"];
    for (const v of tricky) {
      const out = safeNext(v, "/fallback");
      expect(out.startsWith("/")).toBe(true);
      expect(out.startsWith("//")).toBe(false);
      expect(out.startsWith("/\\")).toBe(false);
      expect(new URL(out, "https://app.example").origin).toBe("https://app.example");
    }
  });

  it("falls back for empty and non-string values and caps the length", () => {
    expect(safeNext(null)).toBe("/");
    expect(safeNext(undefined, "/x")).toBe("/x");
    expect(safeNext("")).toBe("/");
    expect(safeNext(42 as unknown as string)).toBe("/");
    expect(safeNext(`/${"a".repeat(1000)}`).length).toBeLessThanOrEqual(300);
  });
});
