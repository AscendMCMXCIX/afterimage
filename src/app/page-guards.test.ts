import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/*
  Every member and owner page checks access itself. Layouts render in parallel with their pages,
  so a layout's check never protects a page. Pages under admin/ must call requirePageOwner();
  every other page in (app)/ must call requirePageUser(), unless it is listed in GUEST_PAGES
  (pages guests may use) with its reason.
*/

const APP = path.join(import.meta.dirname, "(app)");

const GUEST_PAGES: Record<string, string> = {
  "page.tsx": "Home: guests see the welcome page; member data loads only for a signed-in user from pageContext().",
  "create/page.tsx": "Guests may create drafts when the guestMode flag is on; the page redirects otherwise, and every action re-checks.",
};

function pages(dir: string, base = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (statSync(full).isDirectory()) return pages(full, rel);
    return name === "page.tsx" ? [rel] : [];
  });
}

describe("page access checks", () => {
  const all = pages(APP);

  it("finds the pages", () => {
    expect(all.length).toBeGreaterThan(10);
  });

  for (const rel of all) {
    it(`(app)/${rel} checks access itself`, () => {
      const text = readFileSync(path.join(APP, rel), "utf8");
      if (rel.startsWith("admin/")) {
        expect(text, "admin pages call requirePageOwner()").toMatch(/await requirePageOwner\(/);
      } else if (rel in GUEST_PAGES) {
        if (rel === "create/page.tsx") expect(text).toMatch(/guestMode/);
      } else {
        expect(text, "member pages call requirePageUser()").toMatch(/await requirePageUser\(/);
      }
    });
  }

  it("the guest list names only real pages", () => {
    for (const rel of Object.keys(GUEST_PAGES)) expect(all).toContain(rel);
  });
});
