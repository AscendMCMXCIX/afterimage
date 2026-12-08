import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env, devFallbackAllowed, sessionSecret } from "./env";

/*
  Cryptographic helpers.
  - Provider tokens: AES-256-GCM with a random 96-bit IV, stored as "v1.<keyId>.<iv>.<tag>.<ciphertext>"
    (base64url). Two keys may be configured during a rotation (TOKEN_ENCRYPTION_KEY and
    TOKEN_ENCRYPTION_KEY_PREVIOUS); new values always use the current key.
  - Session tokens and invite codes: random, stored only as SHA-256.
  - Cookies that must survive without a database lookup (preview pass, OAuth state): HMAC-SHA256.
*/

const DEV_KEY = createHash("sha256").update("afterimage-development-token-key").digest();

function parseKey(value: string | undefined): Buffer | null {
  if (!value) return null;
  const buf = Buffer.from(value, "base64");
  if (buf.length !== 32) throw new Error("Token encryption keys must be 32 bytes, base64-encoded");
  return buf;
}

function keyId(key: Buffer): string {
  return createHash("sha256").update(key).digest("base64url").slice(0, 8);
}

function keys(): { current: Buffer; all: Map<string, Buffer> } {
  const e = env();
  let current = parseKey(e.TOKEN_ENCRYPTION_KEY);
  if (!current) {
    if (!devFallbackAllowed()) throw new Error("TOKEN_ENCRYPTION_KEY is required on a deployment");
    current = DEV_KEY;
  }
  const all = new Map<string, Buffer>([[keyId(current), current]]);
  const previous = parseKey(e.TOKEN_ENCRYPTION_KEY_PREVIOUS);
  if (previous) all.set(keyId(previous), previous);
  return { current, all };
}

export function encryptSecret(plain: string): string {
  const { current } = keys();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", current, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", keyId(current), iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptSecret(stored: string): string {
  const parts = stored.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") throw new Error("Unrecognised encrypted value");
  const [, kid, ivB, tagB, ctB] = parts as [string, string, string, string, string];
  const key = keys().all.get(kid);
  if (!key) throw new UnknownKeyError("Encrypted with an unknown key");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ctB, "base64url")), decipher.final()]).toString("utf8");
}

/** Decrypting failed because the value was written with a key that is no longer configured. */
export class UnknownKeyError extends Error {}

/** True when a stored value was written with a key other than the current one (re-encrypt it). */
export function needsReencryption(stored: string): boolean {
  return stored.startsWith("v1.") && stored.split(".")[1] !== keyId(keys().current);
}

/** The current key's id (the second field of every value it encrypts). */
export function currentKeyId(): string {
  return keyId(keys().current);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hmac(value: string, purpose: string): string {
  return createHmac("sha256", sessionSecret()).update(`${purpose}:${value}`).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** "payload.signature" where payload is base64url JSON. */
export function signPayload(data: unknown, purpose: string): string {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${payload}.${hmac(payload, purpose)}`;
}

export function verifyPayload<T>(signed: string | undefined | null, purpose: string): T | null {
  if (!signed) return null;
  const dot = signed.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = signed.slice(0, dot);
  const sig = signed.slice(dot + 1);
  if (!safeEqual(sig, hmac(payload, purpose))) return null;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

/** A one-way, keyed hash of an IP address for security events (no raw IPs are stored). */
export function hashIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  return hmac(ip, "ip").slice(0, 16);
}

/**
 * A tag for the work this person's browser keeps between visits (the Import page's queue,
 * src/lib/import-queue-storage.ts): the same for every page they open, different for every
 * account, and not reversible to the account id. Only used to keep one person's work from being
 * shown to another in the same browser.
 */
export function localWorkOwner(userId: string): string {
  return hmac(userId, "local-work").slice(0, 24);
}
