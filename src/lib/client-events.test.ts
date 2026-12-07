import { describe, expect, it } from "vitest";
import { routeTemplate } from "./client-events";

describe("routeTemplate", () => {
  it("removes ids and query strings, so reports carry no identifiers", () => {
    expect(routeTemplate("/playlists/0b2e8f4c-1d2e-4f5a-9b8c-7d6e5f4a3b2c?tab=history")).toBe("/playlists/:id");
    expect(routeTemplate("/admin/users/12345")).toBe("/admin/users/:n");
    expect(routeTemplate("")).toBe("/");
  });
});
