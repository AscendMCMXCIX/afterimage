import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/*
  Signed-in pages have no loading.tsx, on purpose (src/components/shell/page-loading.tsx): once a
  Suspense fallback has been shown, React holds the page back until 300 ms after it appeared, which
  made pages that arrived in about 100 ms appear at about 400 ms. Their immediate loading screens
  come from OpeningBoundary, as ordinary state. Fix the page, not this test.
*/
function loadingFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) loadingFiles(path, out);
    else if (name === "loading.tsx" || name === "loading.ts" || name === "loading.jsx") out.push(path);
  }
  return out;
}

describe("loading boundaries", () => {
  it("no signed-in page, or anything above one, has a loading.tsx", () => {
    const app = join(process.cwd(), "src/app");
    expect(loadingFiles(join(app, "(app)")).map((f) => relative(app, f))).toEqual([]);
    for (const f of ["loading.tsx", "loading.ts"]) expect(loadingFiles(app).map((p) => relative(app, p))).not.toContain(f);
  });
});
