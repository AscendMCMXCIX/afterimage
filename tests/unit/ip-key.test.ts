import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { rateKeyIp } from "@/server/audit";

// Guests are limited per network: an IPv6 client usually holds a whole /64 (fix review, finding 4).
describe("rateKeyIp", () => {
  it("keys IPv4 by the address", () => {
    expect(rateKeyIp("203.0.113.7")).toBe("203.0.113.7");
    expect(rateKeyIp(null)).toBeNull();
  });

  it("keys IPv6 by its /64, however the address is written", () => {
    const a = rateKeyIp("2001:db8:abcd:12::1");
    expect(a).toBe("2001:db8:abcd:12::/64");
    expect(rateKeyIp("2001:0db8:ABCD:0012:ffff:1:2:3")).toBe(a);
    expect(rateKeyIp("2001:db8:abcd:12:0:0:0:9%eth0")).toBe(a);
    expect(rateKeyIp("2001:db8:abcd:13::1")).not.toBe(a);
    expect(rateKeyIp("::1")).toBe("0:0:0:0::/64");
  });
});
