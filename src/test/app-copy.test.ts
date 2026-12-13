// Copy rule for the app pages (live audit F26): no em dash in anything a
// visitor reads. German uses a full stop, colon or comma there. Comments may
// keep theirs, so only string literals, template text and JSX text count.
// The same rule covers the edge functions (mails, the Stripe Checkout product
// name, error texts), where log lines and internal Error messages are not
// copy. A spaced en dash (" – ") used as a dash fails as well; ranges such as
// "5–10" or "Mo–Do" stay allowed.
// (The content pages have their own check in seo-content.test.ts.)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const sources = import.meta.glob(
  [
    "/src/*.tsx",
    "/src/pages/**/*.tsx",
    "/src/components/**/*.{ts,tsx}",
    "/src/lib/*.ts",
    "/src/hooks/*.ts",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

/** console.log/warn/error(...) or new Error(...): text for developers, not copy. */
function isLogOrInternalError(node: ts.Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isCallExpression(p)) {
      const callee = p.expression;
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "console") {
        return true;
      }
    }
    if (ts.isNewExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === "Error") return true;
    if (ts.isBlock(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}

/** Every piece of text in `code` that can end up on screen, with its line. */
function visibleTexts(file: string, code: string, opts: { skipDevText?: boolean } = {}): { line: number; text: string }[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: { line: number; text: string }[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      if (opts.skipDevText && isLogOrInternalError(node)) return;
      out.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: node.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

describe("app copy", () => {
  it("covers the app pages and components", () => {
    const files = Object.keys(sources);
    for (const f of [
      "/src/pages/RideDetail.tsx",
      "/src/pages/StripeOnboarding.tsx",
      "/src/pages/Admin.tsx",
      "/src/pages/AuthConfirm.tsx",
      "/src/components/PolicyNote.tsx",
      "/src/components/SeatConfirmation.tsx",
      "/src/components/FlightStatus.tsx",
    ]) {
      expect(files).toContain(f);
    }
    expect(files.length).toBeGreaterThan(40);
  });

  it("has no em dash in visible text", () => {
    const hits: string[] = [];
    for (const [file, code] of Object.entries(sources)) {
      for (const { line, text } of visibleTexts(file, code)) {
        if (DASH.test(text)) hits.push(`${file}:${line}: ${text.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

/** An em dash anywhere, or an en dash used as a dash between words. */
const DASH = /\u2014|(?:^|\S) \u2013 /;

const ROOT = join(__dirname, "../..");
function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsFiles(path);
    return name.endsWith(".ts") ? [path] : [];
  });
}
const functionSources = tsFiles(join(ROOT, "supabase/functions"));

describe("edge function copy (mails, Checkout, error texts)", () => {
  it("covers the mail templates, the Checkout line items and the functions", () => {
    const files = functionSources.map((f) => f.slice(ROOT.length + 1));
    for (const f of [
      "supabase/functions/_shared/emails.ts",
      "supabase/functions/_shared/email-layout.ts",
      "supabase/functions/_shared/stripe-checkout.ts",
      "supabase/functions/join-ride/index.ts",
      "supabase/functions/resolve-dispute/index.ts",
    ]) {
      expect(files).toContain(f);
    }
    expect(files.length).toBeGreaterThan(60);
  });

  it("has no em dash (and no spaced en dash) in user-facing strings", () => {
    const hits: string[] = [];
    for (const file of functionSources) {
      const code = readFileSync(file, "utf8");
      for (const { line, text } of visibleTexts(file, code, { skipDevText: true })) {
        if (DASH.test(text)) hits.push(`${file.slice(ROOT.length + 1)}:${line}: ${text.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("flags what it should and skips log lines", () => {
    const sample = [
      'const a = "Weniger als 24 Stunden \u2014 bei Stornierung";',
      'const b = `Fahrt ${x} \u2013 jetzt`;',
      'const ok = "5\u201310 Werktage, Mo\u2013Do";',
      'console.error("join-ride: step failed \u2014", err);',
      'throw new Error("internal \u2014 detail");',
    ].join("\n");
    const flagged = visibleTexts("sample.ts", sample, { skipDevText: true }).filter((t) => DASH.test(t.text));
    expect(flagged.map((t) => t.line)).toEqual([1, 2]);
  });
});
