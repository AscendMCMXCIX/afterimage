/*
  Spotify refresh tokens stop working six months after the person authorised the app
  (docs/COMPLIANCE.md §7.1). Automated refreshes then fail until they reconnect, so members are
  reminded three weeks ahead. Pure, so the server and tests share it.
*/
export const SPOTIFY_GRANT_DAYS = 182;
export const REMIND_DAYS_BEFORE = 21;
const DAY = 86_400_000;

export interface ConnectionLike {
  provider: "spotify" | "demo";
  status: "active" | "revoked" | "error";
  authorizedAt: Date;
}

export interface ReconnectReminder {
  expires: Date;
  /** The authorisation has already run out. */
  expired: boolean;
}

/** When the connection runs out, if that is close enough to remind about; otherwise null. */
export function reconnectDue(conn: ConnectionLike | null, now = new Date()): ReconnectReminder | null {
  if (!conn || conn.provider !== "spotify" || conn.status !== "active") return null;
  const expires = new Date(conn.authorizedAt.getTime() + SPOTIFY_GRANT_DAYS * DAY);
  const left = expires.getTime() - now.getTime();
  return left <= REMIND_DAYS_BEFORE * DAY ? { expires, expired: left <= 0 } : null;
}
