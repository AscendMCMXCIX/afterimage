import { describe, expect, it } from "vitest";
import { summariseDetails } from "./details";

describe("summariseDetails", () => {
  it("summarises simple values", () => {
    expect(summariseDetails({ bucket: "admin", page: true })).toBe("bucket: admin, page: true");
    expect(summariseDetails({})).toBe("");
    expect(summariseDetails(null)).toBe("");
  });

  it("redacts secret-looking keys and collapses nested values", () => {
    expect(summariseDetails({ accessToken: "abc", email: "x@y.z", ip: "1.2.3.4", list: [1, 2], obj: { a: 1 } })).toBe("accessToken: [redacted], email: [redacted], ip: [redacted], list: [2], obj: {…}");
  });

  it("caps the length", () => {
    const out = summariseDetails({ a: "x".repeat(100), b: "y".repeat(100), c: "z".repeat(100) }, 50);
    expect(out.length).toBe(50);
    expect(out.endsWith("…")).toBe(true);
  });
});
