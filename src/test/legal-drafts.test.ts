// The lawyer drafts in docs/drafts quote the published legal pages under
// „Bisher", „Bleibt", „Wandert" and „Gestrichen". Those quotes must be the
// text that is live today (src/pages/AGB.tsx, src/pages/Datenschutz.tsx), or
// applying a draft silently reverts later changes (review finding: the AGB
// draft was written against an older AGB and brought back the 60-minute
// phone-order duty and the old taximeter sentence).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** Visible text of a page component: JSX tags and {" "} removed, whitespace collapsed. */
function pageText(path: string): string {
  return read(path)
    .replace(/\{"\s*"\}/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** „…" quotes in the paragraphs that start with one of the quoting words. */
function quotes(draft: string): string[] {
  const out: string[] = [];
  for (const para of draft.split(/\n\s*\n/)) {
    if (!/^(Bisher|Bleibt|Wandert|Gestrichen)\b/.test(para.trim())) continue;
    for (const m of para.matchAll(/„([^"“]+)["“]/g)) {
      out.push(norm(m[1]).replace(/\s*…$/, ""));
    }
  }
  return out;
}

const DRAFTS = [
  { draft: "docs/drafts/agb-beleg-abrechnung.md", page: "src/pages/AGB.tsx", basis: "AGB-Grundlage" },
  { draft: "docs/drafts/datenschutz-belege.md", page: "src/pages/Datenschutz.tsx", basis: "Datenschutz-Grundlage" },
];

describe.each(DRAFTS)("$draft", ({ draft, page, basis }) => {
  const text = read(draft);
  const live = pageText(page);

  it("names the version of the page it is based on, and that version is live", () => {
    const m = new RegExp(`${basis}: „(Stand: [^"“]+)["“]`).exec(norm(text.replace(/^> ?/gm, "")));
    expect(m, `${basis} missing`).not.toBeNull();
    expect(live).toContain(m![1]);
  });

  it("quotes the live text verbatim", () => {
    const qs = quotes(text);
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect(live, q).toContain(q);
  });
});

describe("AGB draft", () => {
  const text = norm(read("docs/drafts/agb-beleg-abrechnung.md").replace(/^> ?/gm, ""));

  it("does not bring back wording the live audit removed", () => {
    expect(text).not.toMatch(/spätestens 60 Minuten vor der geplanten Abfahrt\) telefonisch zu bestellen/);
    expect(text).not.toMatch(/Weicht der Taxameterpreis vom (festen Preis|Festpreis) ab/);
  });

  it("strikes the live fixed-price rules (receipt model only, no § 5a) and keeps the payout hold in § 4", () => {
    // Owner decision 17.12.2026: the receipt model is the only model for new
    // rides; no § 5a, no transition rule, no 30-day notice.
    expect(text).not.toContain("### § 5a");
    expect(text).not.toMatch(/Übergangsregel \(neu/);
    expect(text).not.toMatch(/mindestens 30 Tage vorher/);
    const s5 = text.slice(text.indexOf("### § 5 "), text.indexOf("### § 6 "));
    const struck = s5.slice(s5.indexOf("Gestrichen"), s5.indexOf("Neu:"));
    for (const rule of [
      "Einen Platz, der frei bleibt, trägt der Initiator.",
      "ändern sich nicht, wenn der Fahrer einen anderen Betrag verlangt",
      "vereinbart der Initiator ihn bei der Bestellung",
      "trägt der Initiator die Differenz",
    ]) expect(struck, rule).toContain(rule);
    const s4 = text.slice(text.indexOf("### § 4"), text.indexOf("### § 5"));
    expect(s4).toContain("für die vereinbarte Abfahrt ein Taxi zu bestellen oder am Taxistand zu nehmen");
    expect(s4).toMatch(/Meldet ein Nutzer bis dahin, dass die Fahrt nicht stattgefunden hat/);
  });
});
