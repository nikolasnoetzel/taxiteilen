// Copy rule for the app pages (live audit F26): no em dash in anything a
// visitor reads. German uses a full stop, colon or comma there. Comments may
// keep theirs, so only string literals, template text and JSX text count.
// (The content pages have their own check in seo-content.test.ts.)
import ts from "typescript";
import { describe, expect, it } from "vitest";

const sources = import.meta.glob(
  [
    "/src/pages/RideDetail.tsx",
    "/src/pages/Dashboard.tsx",
    "/src/pages/Auth.tsx",
    "/src/pages/CreateRide.tsx",
    "/src/pages/SearchResults.tsx",
    "/src/pages/NotFound.tsx",
    "/src/lib/api.ts",
    "/src/lib/otp.ts",
    "/src/lib/money.ts",
    "/src/lib/format.ts",
    "/src/hooks/*.ts",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

/** Every piece of text in `code` that can end up on screen, with its line. */
function visibleTexts(file: string, code: string): { line: number; text: string }[] {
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
      out.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: node.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

describe("app copy", () => {
  it("covers the app pages", () => {
    expect(Object.keys(sources)).toContain("/src/pages/RideDetail.tsx");
    expect(Object.keys(sources).length).toBeGreaterThan(8);
  });

  it("has no em dash in visible text", () => {
    const hits: string[] = [];
    for (const [file, code] of Object.entries(sources)) {
      for (const { line, text } of visibleTexts(file, code)) {
        if (text.includes("—")) hits.push(`${file}:${line}: ${text.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
