import { describe, expect, it } from "vitest";
import { db, schema } from "@/server/db";
import { errorMessage } from "@/server/log";
import { truncateAll } from "./helpers";

// Stored error messages (jobs.last_error, app_errors, logs) must not carry query parameters,
// which can be personal data or token ciphertext.
describe("errorMessage on database errors", () => {
  it("keeps the database's message and code, not the query or its parameters", async () => {
    await truncateAll();
    const marker = "personal-display-name-7f3a";
    let caught: unknown;
    try {
      // A foreign key violation: the user id doesn't exist.
      await db().insert(schema.playlists).values({ userId: "00000000-0000-4000-8000-000000000000", name: marker, origin: "generated", targetDurationMs: 3_600_000 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toContain(marker); // drizzle's own message does carry it
    const msg = errorMessage(caught);
    expect(msg).not.toContain(marker);
    expect(msg).not.toMatch(/insert into|params:/i);
    expect(msg).toMatch(/^Database error 23503: /);
  });

  it("leaves ordinary errors alone", () => {
    expect(errorMessage(new Error("Spotify is unavailable"))).toBe("Spotify is unavailable");
    expect(errorMessage("nope")).toBe("Unknown error");
  });
});
