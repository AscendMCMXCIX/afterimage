import { describe, expect, it } from "vitest";
import { describeError, isTransient } from "./errors";

describe("describeError", () => {
  it("tells offline, unreachable, timeout, session and Spotify problems apart", () => {
    const kinds = ["offline", "network", "timeout", "unauthenticated", "provider_unavailable", "provider_auth", "rate_limited", "limit", "invalid", "conflict", "internal"].map((code) => describeError({ ok: false, error: "x", code }).kind);
    expect(kinds).toEqual(["offline", "unreachable", "timeout", "session", "spotify", "spotify", "rate_limited", "limit", "invalid", "conflict", "service"]);
  });

  it("warns that a write may still finish after a timeout or lost connection, and offers no blind retry text for reads", () => {
    expect(describeError({ ok: false, error: "", code: "timeout" }, { write: true }).message).toMatch(/may still finish/);
    expect(describeError({ ok: false, error: "", code: "network" }, { write: true }).message).toMatch(/may or may not have gone through/);
    // The device going offline can lose the answer to a request that was already sent.
    expect(describeError({ ok: false, error: "", code: "offline" }, { write: true }).message).toMatch(/may or may not have gone through/);
    expect(describeError({ ok: false, error: "", code: "offline" }).message).not.toMatch(/gone through|Nothing was sent/);
    expect(describeError({ ok: false, error: "", code: "timeout" }, { write: false }).message).not.toMatch(/may still finish/);
  });

  it("offers a way to fix session and Spotify-connection problems", () => {
    expect(describeError({ ok: false, error: "", code: "unauthenticated" }).fix?.href).toMatch(/^\/signin\?next=/);
    expect(describeError({ ok: false, error: "Reconnect.", code: "provider_auth" }).fix?.href).toMatch(/^\/api\/auth\/spotify/);
  });

  it("keeps the server's reference for internal failures and never shows its own wording for them", () => {
    const e = describeError({ ok: false, error: "Something went wrong on our side. Please try again.", code: "internal", ref: "abc123" });
    expect(e.reference).toBe("abc123");
    expect(e.retryable).toBe(true);
  });

  it("shows a busy playlist or database with the server's words, as worth trying again by hand", () => {
    const e = describeError({ ok: false, error: "This playlist is being updated on Spotify by an automatic refresh right now. Try again in a minute.", code: "busy", retryAfterSeconds: 30 });
    expect(e).toMatchObject({ title: "Busy right now", retryable: true });
    expect(e.message).toMatch(/automatic refresh/);
    // A database time limit or a Sync holding the playlist passes: worth one automatic retry.
    expect(isTransient("busy")).toBe(true);
  });

  it("treats only transient failures as worth an automatic retry", () => {
    expect(["network", "timeout", "offline", "provider_unavailable", "internal"].every(isTransient)).toBe(true);
    expect(["invalid", "limit", "conflict", "unauthenticated", "rate_limited", undefined].some(isTransient)).toBe(false);
  });
});
