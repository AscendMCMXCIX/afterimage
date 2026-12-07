import { describe, expect, it } from "vitest";
import { INVITE_ALPHABET, INVITE_CODE_PATTERN, generateInviteCode } from "./invite-code";

describe("generateInviteCode", () => {
  it("formats codes as XXXX-XXXX-XXXX from the unambiguous alphabet", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateInviteCode();
      expect(code).toMatch(INVITE_CODE_PATTERN);
      expect(code).not.toMatch(/[ILO01]/);
    }
  });

  it("leaves out look-alike characters", () => {
    expect(INVITE_ALPHABET).not.toMatch(/[ILO01]/);
    expect(new Set(INVITE_ALPHABET).size).toBe(INVITE_ALPHABET.length);
    expect(INVITE_ALPHABET.length).toBe(31);
  });

  it("draws every character from the random source", () => {
    const seen: number[] = [];
    const code = generateInviteCode((max) => {
      seen.push(max);
      return seen.length % max;
    });
    expect(seen).toHaveLength(12);
    expect(seen.every((m) => m === INVITE_ALPHABET.length)).toBe(true);
    expect(code).toBe("BCDE-FGHJ-KMNP");
  });

  it("does not repeat in practice", () => {
    const codes = new Set(Array.from({ length: 2000 }, () => generateInviteCode()));
    expect(codes.size).toBe(2000);
  });
});
