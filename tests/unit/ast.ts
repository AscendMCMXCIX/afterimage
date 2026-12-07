import ts from "typescript";

/** Name of the function called by the first `await` inside `node` (in source order), or null. */
export function firstAwaitedCall(node: ts.Node): string | null {
  let found: string | null = null;
  let done = false;
  const visit = (n: ts.Node) => {
    if (done) return;
    if (ts.isAwaitExpression(n)) {
      done = true;
      found = calleeName(n.expression);
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

function calleeName(e: ts.Expression): string | null {
  let x: ts.Expression = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  if (!ts.isCallExpression(x)) return null;
  const c = x.expression;
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.name.text;
  return null;
}

export function parse(file: string, text: string) {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** Top-level async functions: name, whether exported, and the node. */
export function asyncFunctions(sf: ts.SourceFile) {
  const out: { name: string; exported: boolean; node: ts.FunctionDeclaration }[] = [];
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name && s.body) {
      const mods = ts.getModifiers(s) ?? [];
      if (!mods.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) continue;
      out.push({ name: s.name.text, exported: mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword), node: s });
    }
  }
  return out;
}
