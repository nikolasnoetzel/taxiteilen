// Finds every enqueueEmail call in supabase/functions and resolves the label
// it is sent with, also when the label is not a literal at the call site:
// - "a" or cond ? "a" : "b"                      -> the literals
// - `admin_settlement_${kind}`                   -> samples with the gaps filled
//                                                   ("1" and "x"); `pattern` is set
// - a parameter of the enclosing function (cron-settlement's sendOnce `label`,
//   stripe-settlement-notify's enqueueTemplate/sendOnce `key`)
//                                                -> resolved from every caller,
//                                                   across imports
// Used by src/test/mail-labels.test.ts and src/test/account.test.ts.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

export interface ResolvedLabel {
  label: string;
  /** Built from a template literal: `label` is one sample of a family. */
  pattern: boolean;
  /** Where the label value is written down (file:line). */
  origin: string;
}

export interface MailCall {
  file: string;
  line: number;
  /** Source text of the whole enqueueEmail(...) call. */
  text: string;
  labels: ResolvedLabel[];
  /** Label expressions that could not be resolved (always a test failure). */
  unresolved: string[];
}

interface Source {
  path: string;
  rel: string;
  sf: ts.SourceFile;
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsFiles(path);
    return name.endsWith(".ts") ? [path] : [];
  });
}

function calleeName(call: ts.CallExpression): string | null {
  return ts.isIdentifier(call.expression) ? call.expression.text : null;
}

function enclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | null {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) || ts.isArrowFunction(p) || ts.isFunctionExpression(p) || ts.isMethodDeclaration(p)) {
      return p;
    }
  }
  return null;
}

function functionName(fn: ts.FunctionLikeDeclaration): string | null {
  if (ts.isFunctionDeclaration(fn) && fn.name) return fn.name.text;
  if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) return fn.parent.name.text;
  return null;
}

function isExported(fn: ts.FunctionLikeDeclaration): boolean {
  const mods = ts.canHaveModifiers(fn) ? ts.getModifiers(fn) : undefined;
  return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function allCalls(sf: ts.SourceFile, name: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && calleeName(node) === name) out.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Does `importer` import `name` from the module file `modulePath`? */
function importsFrom(importer: Source, name: string, modulePath: string): boolean {
  for (const stmt of importer.sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const target = resolve(dirname(importer.path), stmt.moduleSpecifier.text);
    if (target !== modulePath) continue;
    const named = stmt.importClause?.namedBindings;
    if (named && ts.isNamedImports(named) && named.elements.some((e) => e.name.text === name && !e.propertyName)) return true;
  }
  return false;
}

export function scanMailCalls(root: string): MailCall[] {
  const sources: Source[] = tsFiles(join(root, "supabase/functions")).map((path) => ({
    path,
    rel: path.slice(root.length + 1),
    sf: ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS),
  }));

  const where = (src: Source, node: ts.Node) =>
    `${src.rel}:${src.sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;

  function resolveExpr(src: Source, expr: ts.Expression, depth: number, out: ResolvedLabel[], bad: string[]): void {
    if (depth > 6) {
      bad.push(`${where(src, expr)} (too deep)`);
      return;
    }
    if (ts.isParenthesizedExpression(expr)) return resolveExpr(src, expr.expression, depth, out, bad);
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      out.push({ label: expr.text, pattern: false, origin: where(src, expr) });
      return;
    }
    if (ts.isConditionalExpression(expr)) {
      resolveExpr(src, expr.whenTrue, depth, out, bad);
      resolveExpr(src, expr.whenFalse, depth, out, bad);
      return;
    }
    if (ts.isTemplateExpression(expr)) {
      for (const fill of ["1", "x"]) {
        const label = expr.head.text + expr.templateSpans.map((s) => fill + s.literal.text).join("");
        out.push({ label, pattern: true, origin: where(src, expr) });
      }
      return;
    }
    if (ts.isIdentifier(expr)) {
      // A parameter of the enclosing function: resolve it at every call site.
      const fn = enclosingFunction(expr);
      const index = fn ? fn.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === expr.text) : -1;
      const name = fn ? functionName(fn) : null;
      if (!fn || index < 0 || !name) {
        bad.push(`${where(src, expr)}: ${expr.text}`);
        return;
      }
      const callers = sources.filter((s) => s === src || (isExported(fn) && importsFrom(s, name, src.path)));
      let found = 0;
      for (const caller of callers) {
        for (const call of allCalls(caller.sf, name)) {
          const arg = call.arguments[index];
          if (!arg) continue;
          found++;
          resolveExpr(caller, arg, depth + 1, out, bad);
        }
      }
      if (found === 0) bad.push(`${where(src, expr)}: ${expr.text} (no callers of ${name})`);
      return;
    }
    bad.push(`${where(src, expr)}: ${expr.getText(src.sf)}`);
  }

  const calls: MailCall[] = [];
  for (const src of sources) {
    for (const call of allCalls(src.sf, "enqueueEmail")) {
      const labels: ResolvedLabel[] = [];
      const unresolved: string[] = [];
      const arg = call.arguments[3];
      if (arg) resolveExpr(src, arg, 0, labels, unresolved);
      else unresolved.push(`${where(src, call)}: no label argument`);
      calls.push({
        file: src.rel,
        line: src.sf.getLineAndCharacterOfPosition(call.getStart()).line + 1,
        text: call.getText(src.sf),
        labels,
        unresolved,
      });
    }
  }
  return calls;
}
