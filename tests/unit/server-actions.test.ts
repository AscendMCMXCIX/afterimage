import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/*
  Static guard for the public server-action surface and the page access checks.
  - Every module under src/server/actions/ that starts with "use server" exports only async
    functions (each one a public endpoint) and types: no constants, classes or re-exports.
  - Local member()/caller()/owner() guard helpers start with a real guard, and the deliberately
    public redeemInviteAction is rate limited per IP hash before anything else. (That every
    exported action's first await is a guard is checked by src/server/actions/guards.test.ts.)
  - Only src/server/actions declares "use server".
  - Every page under (app)/admin calls requirePageOwner() and every member page calls
    requirePageUser() before any other awaited work (awaiting params/searchParams is allowed).
  Fix the code, not this test, when it fails.
*/

const ROOT = path.resolve(import.meta.dirname, "../..");
const ACTIONS_DIR = path.join(ROOT, "src/server/actions");
const APP_DIR = path.join(ROOT, "src/app/(app)");

const DIRECT_GUARDS = new Set(["requireUser", "requireOwner"]);
const HELPER_GUARDS = new Set(["member", "caller", "owner"]);
const PUBLIC_ACTIONS: Record<string, string> = {
  redeemInviteAction: "The private-preview gate: anyone may try a code; it is rate limited per hashed IP before anything else.",
};

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

function isUseServer(sf: ts.SourceFile): boolean {
  const first = sf.statements[0];
  return !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use server";
}

/** The awaited expressions inside a node, in source order (nested closures included). */
function awaits(node: ts.Node): ts.Expression[] {
  const out: ts.Expression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isAwaitExpression(n)) out.push(n.expression);
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  return out;
}

function describeAwait(e: ts.Expression): string {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  if (ts.isCallExpression(x)) {
    const c = x.expression;
    if (ts.isIdentifier(c)) return c.text;
    if (ts.isPropertyAccessExpression(c)) return `.${c.name.text}`;
    return "<call>";
  }
  if (ts.isIdentifier(x)) return x.text;
  return x.getText().slice(0, 40);
}

function firstAwait(node: ts.Node, skip: (name: string) => boolean = () => false): string | null {
  for (const e of awaits(node)) {
    const name = describeAwait(e);
    if (!skip(name)) return name;
  }
  return null;
}

const actionFiles = readdirSync(ACTIONS_DIR)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .map((f) => ({ name: f, sf: parse(path.join(ACTIONS_DIR, f)) }))
  .filter((m) => isUseServer(m.sf));

describe("server actions", () => {
  it("finds every action module", () => {
    expect(actionFiles.map((m) => m.name).sort()).toEqual(expect.arrayContaining(["account.ts", "admin.ts", "automation.ts", "create.ts", "playlists.ts"]));
  });

  for (const { name, sf } of actionFiles) {
    const localFns = new Map<string, ts.FunctionDeclaration>();
    for (const s of sf.statements) if (ts.isFunctionDeclaration(s) && s.name && s.body && !hasModifier(s, ts.SyntaxKind.ExportKeyword)) localFns.set(s.name.text, s);

    it(`${name} exports only async functions and types`, () => {
      const problems: string[] = [];
      for (const s of sf.statements) {
        if (ts.isExportDeclaration(s)) {
          if (!s.isTypeOnly) problems.push(`re-export: ${s.getText()}`);
          continue;
        }
        if (ts.isExportAssignment(s)) {
          problems.push("default export");
          continue;
        }
        if (!hasModifier(s, ts.SyntaxKind.ExportKeyword)) continue;
        if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue;
        if (ts.isFunctionDeclaration(s) && hasModifier(s, ts.SyntaxKind.AsyncKeyword) && !hasModifier(s, ts.SyntaxKind.DefaultKeyword)) continue;
        problems.push(`${ts.SyntaxKind[s.kind]}: ${s.getText().split("\n")[0]!.slice(0, 80)}`);
      }
      expect(problems).toEqual([]);
    });

    it(`${name}: local guard helpers start with a real guard`, () => {
      for (const helper of HELPER_GUARDS) {
        const fn = localFns.get(helper);
        if (!fn) continue;
        const first = firstAwait(fn.body!);
        if (helper === "caller") {
          // Signed-in user, or a guest admitted by the preview pass and the guest-mode flag; otherwise AuthError.
          expect(["requireUser", "getCurrentUser"]).toContain(first);
          expect(fn.body!.getText()).toMatch(/throw new AuthError\("unauthenticated"\)/);
          expect(fn.body!.getText()).toMatch(/passStillValid/);
          expect(fn.body!.getText()).toMatch(/guestMode/);
        } else {
          expect(DIRECT_GUARDS.has(first ?? ""), `${helper}() first awaits ${first}`).toBe(true);
        }
      }
    });

    // The per-action "first await is a guard" check lives in src/server/actions/guards.test.ts.
    // Here: the deliberately public action is still rate limited before anything else.
    for (const fn of sf.statements.filter((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && !!s.name && s.name.text in PUBLIC_ACTIONS && hasModifier(s, ts.SyntaxKind.ExportKeyword))) {
      it(`${name}: ${fn.name!.text} is rate limited before anything else`, () => {
        expect(awaits(fn.body!).map(describeAwait).slice(0, 2)).toEqual(["clientIp", "checkRateLimit"]);
      });
    }
  }

  it("the public allow-list names real actions only", () => {
    const names = actionFiles.flatMap(({ sf }) => sf.statements.filter((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && !!s.name && hasModifier(s, ts.SyntaxKind.ExportKeyword)).map((s) => s.name!.text));
    for (const n of Object.keys(PUBLIC_ACTIONS)) expect(names).toContain(n);
  });

  it("the export check catches a non-function export", () => {
    const sf = ts.createSourceFile("bad.ts", `"use server";\nexport const leaked = { secret: 1 };\nexport async function ok() {}`, ts.ScriptTarget.Latest, true);
    const bad = sf.statements.filter((s) => hasModifier(s, ts.SyntaxKind.ExportKeyword) && !(ts.isFunctionDeclaration(s) && hasModifier(s, ts.SyntaxKind.AsyncKeyword)));
    expect(bad).toHaveLength(1);
  });

  it("only src/server/actions declares server actions", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry) && !full.startsWith(ACTIONS_DIR)) {
          if (/^\s*["']use server["']/m.test(readFileSync(full, "utf8"))) offenders.push(path.relative(ROOT, full));
        }
      }
    };
    walk(path.join(ROOT, "src"));
    expect(offenders).toEqual([]);
  });
});

function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return pageFiles(full);
    return entry === "page.tsx" ? [full] : [];
  });
}

function defaultExport(sf: ts.SourceFile): ts.FunctionDeclaration | undefined {
  return sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && hasModifier(s, ts.SyntaxKind.ExportKeyword) && hasModifier(s, ts.SyntaxKind.DefaultKeyword));
}

const isRouteInput = (name: string) => name === "params" || name === "searchParams";

describe("page access checks", () => {
  const adminPages = pageFiles(path.join(APP_DIR, "admin"));
  const memberPages = ["playlists/(list)/page.tsx", "playlists/[id]/page.tsx", "playlists/[id]/layout.tsx", "import/page.tsx", "settings/page.tsx"].map((p) => path.join(APP_DIR, p));
  // Helpers a member page may call first instead, each checked below to start with requirePageUser().
  const MEMBER_HELPERS: Record<string, string> = { ownedPlaylistForPage: "playlists/[id]/owned.ts" };

  for (const [helper, file] of Object.entries(MEMBER_HELPERS)) {
    it(`${helper} (${file}) calls requirePageUser() first`, () => {
      const sf = parse(path.join(APP_DIR, file));
      expect(sf.getText()).toContain(`export const ${helper} = cache(async`);
      expect(firstAwait(sf)).toBe("requirePageUser");
    });
  }

  it("finds the admin pages", () => {
    expect(adminPages.length).toBeGreaterThanOrEqual(9);
  });

  for (const file of adminPages) {
    it(`${path.relative(APP_DIR, file)} calls requirePageOwner() first`, () => {
      const fn = defaultExport(parse(file));
      expect(fn?.body, "default export function").toBeDefined();
      expect(firstAwait(fn!.body!, isRouteInput)).toBe("requirePageOwner");
    });
  }

  for (const file of memberPages) {
    it(`${path.relative(APP_DIR, file)} calls requirePageUser() first`, () => {
      const fn = defaultExport(parse(file));
      expect(fn?.body, "default export function").toBeDefined();
      expect(["requirePageUser", ...Object.keys(MEMBER_HELPERS)]).toContain(firstAwait(fn!.body!, isRouteInput));
    });
  }
});
