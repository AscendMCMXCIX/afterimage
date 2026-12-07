import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_EVENT_ROUTES, routeTemplate } from "@/lib/client-events";

/* The client-events allow-list (src/lib/client-events.ts) names every page, and only pages. */
function pages(dir: string, root: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) pages(path, root, out);
    else if (name === "page.tsx") {
      const route = "/" + relative(root, dir).split("/").filter((s) => s && !/^\(.*\)$/.test(s)).map((s) => (/^\[.*\]$/.test(s) ? ":id" : s)).join("/");
      out.push(route === "/" ? "/" : route.replace(/\/$/, ""));
    }
  }
  return out;
}

describe("client-events route allow-list", () => {
  it("matches the app's pages", () => {
    const root = join(process.cwd(), "src/app");
    expect([...CLIENT_EVENT_ROUTES].sort()).toEqual([...new Set(pages(root, root))].sort());
  });
  it("is what routeTemplate gives for a real address", () => {
    expect(routeTemplate("/playlists/0b2c1e2a-1111-4222-8333-944455556666")).toBe("/playlists/:id");
    expect(CLIENT_EVENT_ROUTES).toContain(routeTemplate("/admin/users/0b2c1e2a-1111-4222-8333-944455556666"));
  });
});
