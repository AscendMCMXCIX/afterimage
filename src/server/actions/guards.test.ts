import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { asyncFunctions, firstAwaitedCall, parse } from "../../../tests/unit/ast";

/*
  Every exported server action establishes who is asking before its first other asynchronous step:
  the first `await` in each exported async function of a "use server" module calls a guard (directly,
  or through a local helper whose own first await is a guard). A deliberate exception goes into
  PUBLIC, with its reason. When this fails, fix the action, not the test.
*/

/** Each throws unless the caller is allowed (caller() also admits guests when guest mode is on). */
const GUARDS = new Set(["requireUser", "requireOwner", "requireSession"]);
const GUEST_GUARD = "getCurrentUser"; // only valid as the first step of a caller() helper that then checks the preview pass and guest flag

const PUBLIC: Record<string, string> = {
  redeemInviteAction: "The private-preview gate itself: rate limited per IP hash before any other step.",
};

const modules = readdirSync(import.meta.dirname)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .map((f) => ({ file: f, text: readFileSync(path.join(import.meta.dirname, f), "utf8") }))
  .filter((m) => /^\s*["']use server["'];/m.test(m.text));

describe("server action guards", () => {
  it("finds the action modules", () => {
    expect(modules.map((m) => m.file).sort()).toEqual(expect.arrayContaining(["account.ts", "admin.ts", "automation.ts", "create.ts", "playlists.ts"]));
  });

  for (const { file, text } of modules) {
    const fns = asyncFunctions(parse(file, text));
    const helpers = new Map(fns.filter((f) => !f.exported).map((f) => [f.name, firstAwaitedCall(f.node)]));
    const guarded = (name: string | null): boolean => {
      if (!name) return false;
      if (GUARDS.has(name)) return true;
      const inner = helpers.get(name);
      if (inner === undefined) return false;
      if (name === "caller" && inner === GUEST_GUARD) return /AuthError\("unauthenticated"\)/.test(text);
      return GUARDS.has(inner ?? "");
    };

    for (const fn of fns.filter((f) => f.exported)) {
      it(`${file}: ${fn.name} checks the caller first`, () => {
        if (fn.name in PUBLIC) return;
        const first = firstAwaitedCall(fn.node);
        // `return run(...)` wraps the body in a closure: the first await inside it is the one that counts.
        expect(guarded(first), `${fn.name} first awaits ${first ?? "nothing"}`).toBe(true);
      });
    }
  }

  it("detects an action that touches the database first", () => {
    const bad = parse("bad.ts", `"use server";\nexport async function leakAction() { return run("x", async () => { const rows = await db().select(); await requireUser(); return rows; }); }`);
    const [fn] = asyncFunctions(bad);
    expect(fn ? firstAwaitedCall(fn.node) : null).toBe("select");
  });

  it("the public list names only real actions", () => {
    const all = modules.flatMap((m) => asyncFunctions(parse(m.file, m.text)).filter((f) => f.exported).map((f) => f.name));
    for (const name of Object.keys(PUBLIC)) expect(all).toContain(name);
  });
});
