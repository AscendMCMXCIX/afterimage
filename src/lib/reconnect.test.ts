import { describe, expect, it } from "vitest";
import { reconnectDue, REMIND_DAYS_BEFORE, SPOTIFY_GRANT_DAYS } from "./reconnect";

const DAY = 86_400_000;
const now = new Date("2026-12-07T00:00:00Z");
const conn = (daysAgo: number, extra: Partial<Parameters<typeof reconnectDue>[0] & object> = {}) => ({ provider: "spotify" as const, status: "active" as const, authorizedAt: new Date(now.getTime() - daysAgo * DAY), ...extra });

describe("reconnectDue", () => {
  it("is quiet until three weeks before the six months run out", () => {
    expect(reconnectDue(conn(SPOTIFY_GRANT_DAYS - REMIND_DAYS_BEFORE - 1), now)).toBeNull();
    const due = reconnectDue(conn(SPOTIFY_GRANT_DAYS - REMIND_DAYS_BEFORE), now);
    expect(due?.expires.getTime()).toBe(now.getTime() + REMIND_DAYS_BEFORE * DAY);
    expect(due?.expired).toBe(false);
  });

  it("keeps reminding once the date has passed", () => {
    expect(reconnectDue(conn(SPOTIFY_GRANT_DAYS + 10), now)?.expired).toBe(true);
  });

  it("only for an active Spotify connection", () => {
    expect(reconnectDue(null, now)).toBeNull();
    expect(reconnectDue(conn(SPOTIFY_GRANT_DAYS, { provider: "demo" }), now)).toBeNull();
    expect(reconnectDue(conn(SPOTIFY_GRANT_DAYS, { status: "revoked" }), now)).toBeNull();
  });
});
