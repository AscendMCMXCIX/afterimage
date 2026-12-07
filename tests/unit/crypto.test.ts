import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decryptSecret, encryptSecret, hashIp, needsReencryption, randomToken, sha256Hex, signPayload, verifyPayload } from "@/server/crypto";
import { isDemoMode, missingProductionSettings, resetEnvCache, sessionSecret } from "@/server/env";
import { verifyPreviewPass } from "@/lib/preview-policy";

const KEY_A = Buffer.alloc(32, 1).toString("base64");
const KEY_B = Buffer.alloc(32, 2).toString("base64");
const SECRET = "unit-test-session-secret-0123456789-abcdef";
const saved = { ...process.env };

function setEnv(changes: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

beforeEach(() => {
  setEnv({ TOKEN_ENCRYPTION_KEY: KEY_A, TOKEN_ENCRYPTION_KEY_PREVIOUS: undefined, SESSION_SECRET: SECRET, APP_URL: "http://127.0.0.1:3000", VERCEL_ENV: undefined, AFTERIMAGE_DEMO_MODE: undefined });
});

afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  resetEnvCache();
});

function flip(part: string): string {
  const buf = Buffer.from(part, "base64url");
  buf[0] = buf[0]! ^ 0xff;
  return buf.toString("base64url");
}

describe("token encryption", () => {
  it("round-trips, with a fresh IV each time", () => {
    const a = encryptSecret("refresh-token-value");
    const b = encryptSecret("refresh-token-value");
    expect(a).not.toBe(b);
    expect(a).not.toContain("refresh-token-value");
    expect(a.split(".")).toHaveLength(5);
    expect(a.startsWith("v1.")).toBe(true);
    expect(decryptSecret(a)).toBe("refresh-token-value");
    expect(decryptSecret(encryptSecret(""))).toBe("");
    expect(decryptSecret(encryptSecret("ünïcødé ✓"))).toBe("ünïcødé ✓");
  });

  it("detects tampering with the IV, tag or ciphertext", () => {
    const [v, kid, iv, tag, ct] = encryptSecret("secret-value").split(".") as [string, string, string, string, string];
    expect(() => decryptSecret([v, kid, flip(iv), tag, ct].join("."))).toThrow();
    expect(() => decryptSecret([v, kid, iv, flip(tag), ct].join("."))).toThrow();
    expect(() => decryptSecret([v, kid, iv, tag, flip(ct)].join("."))).toThrow();
    expect(() => decryptSecret([v, kid, iv, tag].join("."))).toThrow(/Unrecognised/);
    expect(() => decryptSecret(["v2", kid, iv, tag, ct].join("."))).toThrow(/Unrecognised/);
    expect(() => decryptSecret([v, "unknown1", iv, tag, ct].join("."))).toThrow(/unknown key/);
  });

  it("supports key rotation with TOKEN_ENCRYPTION_KEY_PREVIOUS", () => {
    const old = encryptSecret("written-with-a");
    expect(needsReencryption(old)).toBe(false);

    setEnv({ TOKEN_ENCRYPTION_KEY: KEY_B, TOKEN_ENCRYPTION_KEY_PREVIOUS: KEY_A });
    expect(decryptSecret(old)).toBe("written-with-a");
    expect(needsReencryption(old)).toBe(true);
    const fresh = encryptSecret("written-with-b");
    expect(needsReencryption(fresh)).toBe(false);
    expect(fresh.split(".")[1]).not.toBe(old.split(".")[1]);

    // Once the previous key is removed, old values can no longer be read.
    setEnv({ TOKEN_ENCRYPTION_KEY: KEY_B, TOKEN_ENCRYPTION_KEY_PREVIOUS: undefined });
    expect(() => decryptSecret(old)).toThrow(/unknown key/);
    expect(decryptSecret(fresh)).toBe("written-with-b");
  });

  it("rejects keys that are not 32 bytes", () => {
    setEnv({ TOKEN_ENCRYPTION_KEY: Buffer.alloc(16, 1).toString("base64") });
    expect(() => encryptSecret("x")).toThrow(/32 bytes/);
  });

  it("requires a key on a production deployment", () => {
    setEnv({ TOKEN_ENCRYPTION_KEY: undefined, VERCEL_ENV: "production" });
    expect(() => encryptSecret("x")).toThrow(/required on a deployment/);
    // Preview deployments too, and any public APP_URL.
    setEnv({ TOKEN_ENCRYPTION_KEY: undefined, VERCEL_ENV: "preview" });
    expect(() => encryptSecret("x")).toThrow(/required on a deployment/);
    setEnv({ TOKEN_ENCRYPTION_KEY: undefined, VERCEL_ENV: undefined, APP_URL: "https://afterimage.example" });
    expect(() => encryptSecret("x")).toThrow(/required on a deployment/);
  });
});

describe("signed payloads", () => {
  it("round-trips and rejects tampering, another purpose or another secret", () => {
    const signed = signPayload({ exp: 123, src: "user:1" }, "preview");
    expect(verifyPayload(signed, "preview")).toEqual({ exp: 123, src: "user:1" });
    const [payload, sig] = signed.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ exp: 123, src: "user:owner" })).toString("base64url");
    expect(verifyPayload(`${forged}.${sig}`, "preview")).toBeNull();
    expect(verifyPayload(`${payload}.${flip(sig)}`, "preview")).toBeNull();
    expect(verifyPayload(`${payload}.`, "preview")).toBeNull();
    expect(verifyPayload(signed, "oauth")).toBeNull();
    expect(verifyPayload("garbage", "preview")).toBeNull();
    expect(verifyPayload(null, "preview")).toBeNull();
    setEnv({ SESSION_SECRET: "another-session-secret-0123456789-abcdefgh" }); // secret-scan: allow (test-only value)
    expect(verifyPayload(signed, "preview")).toBeNull();
  });

  it("preview passes signed here verify in the proxy, and expire", async () => {
    const live = signPayload({ exp: Date.now() + 60_000, src: "invite:1" }, "preview");
    expect(await verifyPreviewPass(live, sessionSecret())).toMatchObject({ src: "invite:1" });
    const expired = signPayload({ exp: Date.now() - 1, src: "invite:1" }, "preview");
    expect(verifyPayload(expired, "preview")).not.toBeNull(); // the signature alone doesn't expire…
    expect(await verifyPreviewPass(expired, sessionSecret())).toBeNull(); // …the pass check does
  });
});

describe("hashing and secrets", () => {
  it("random tokens are long and unique; hashes are stable", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => randomToken(32)));
    expect(tokens.size).toBe(200);
    expect([...tokens][0]!.length).toBe(43);
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("hashIp is keyed and never contains the address", () => {
    const h = hashIp("203.0.113.7");
    expect(h).toHaveLength(16);
    expect(h).not.toContain("203");
    expect(hashIp("203.0.113.7")).toBe(h);
    expect(hashIp(null)).toBeNull();
    setEnv({ SESSION_SECRET: "another-session-secret-0123456789-abcdefgh" }); // secret-scan: allow (test-only value)
    expect(hashIp("203.0.113.7")).not.toBe(h);
  });

  it("the development session secret is refused on a deployment", () => {
    setEnv({ SESSION_SECRET: undefined });
    expect(sessionSecret()).toMatch(/development-only/);
    setEnv({ SESSION_SECRET: "short", VERCEL_ENV: "production" });
    expect(() => sessionSecret()).toThrow(/required on a deployment/);
    setEnv({ SESSION_SECRET: undefined, VERCEL_ENV: "preview" });
    expect(() => sessionSecret()).toThrow(/required on a deployment/);
    expect(missingProductionSettings()).toContain("SESSION_SECRET");
  });

  it("demo mode only ever runs on loopback", () => {
    setEnv({ AFTERIMAGE_DEMO_MODE: "1" });
    expect(isDemoMode()).toBe(true);
    setEnv({ AFTERIMAGE_DEMO_MODE: "1", APP_URL: "https://afterimage.example" });
    expect(isDemoMode()).toBe(false);
    setEnv({ AFTERIMAGE_DEMO_MODE: "1", APP_URL: "http://127.0.0.1:3000", VERCEL_ENV: "preview" });
    expect(isDemoMode()).toBe(false);
  });
});
