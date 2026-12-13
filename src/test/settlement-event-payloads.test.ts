// settlement_events is append-only and no retention job or anonymize_account
// touches it, so its payloads carry codes and amounts only, never free text
// (table contract in 20261215100000_receipt_settlement.sql; review finding
// "review-receipt informed_otherwise stores admin free text"). Checks every
// logSettlementEvent call in supabase/functions with the TypeScript AST.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../..");
const FUNCTIONS = join(ROOT, "supabase/functions");

/** Keys that hold free text somewhere in the settlement schema or requests. */
// ("reason" is not listed: access_refused uses it for a code, conflict_of_interest.)
const FREE_TEXT = /^(note|notes|text|message|comment|reason_text|initiator_response|decision_note|body|description|explanation|details|free_text)$/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
  });
}

interface Site { where: string; keys: string[]; literal: boolean }

function sites(): Site[] {
  const out: Site[] = [];
  for (const file of files(FUNCTIONS)) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("logSettlementEvent(")) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "logSettlementEvent") {
        const payload = node.arguments[4];
        const where = `${file.slice(ROOT.length + 1)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
        if (payload && ts.isObjectLiteralExpression(payload)) {
          const keys = payload.properties.map((p) =>
            p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : `<${ts.SyntaxKind[p.kind]}>`);
          out.push({ where, keys, literal: true });
        } else {
          out.push({ where, keys: [], literal: false });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

describe("settlement_events payloads", () => {
  const all = sites();

  it("finds the call sites", () => {
    expect(all.length).toBeGreaterThanOrEqual(6);
  });

  it("are object literals with plain keys (so they can be checked here)", () => {
    for (const s of all) {
      expect(s.literal, s.where).toBe(true);
      for (const k of s.keys) expect(k, s.where).not.toMatch(/^</);
    }
  });

  it("carry no free-text key", () => {
    for (const s of all) for (const k of s.keys) expect(k, `${s.where} ${k}`).not.toMatch(FREE_TEXT);
  });

  it("informed_otherwise records only that a note exists", () => {
    const site = all.find((s) => s.keys.includes("informed_otherwise"));
    expect(site?.keys).toContain("has_note");
    expect(site?.keys).not.toContain("note");
  });
});
