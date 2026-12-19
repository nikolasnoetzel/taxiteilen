// Legal texts against the code.
//
// 1. The Datenschutz draft in docs/drafts quotes the published page under
//    „Bisher", „Bleibt", „Wandert" and „Gestrichen". Those quotes must be the
//    text that is live today (src/pages/Datenschutz.tsx), or applying the
//    draft silently reverts later changes (review finding: the AGB draft was
//    written against an older AGB and brought back the 60-minute phone-order
//    duty and the old taximeter sentence).
// 2. The AGB draft docs/drafts/agb-beleg-abrechnung.md was published on
//    19.12.2026 as the AGB „receipt-2" (src/pages/AGB.tsx). Its quotes refer
//    to the old fixed-price AGB, so instead of quoting, the published AGB is
//    checked against the parameters of the code: every rule, deadline and
//    example figure the AGB promise must be what settlement.ts, policy.ts,
//    stripe-topup.ts and the Checkout consent actually do.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CANCEL_CUTOFF_HOURS,
  CHECKOUT_SESSION_MINUTES,
  MIN_LEAD_TIME_MINUTES,
  STRIKES_UNTIL_BLOCKED,
  TAKEOVER_WINDOW_HOURS,
} from "../../supabase/functions/_shared/policy";
import {
  finalCharge,
  LARGE_VEHICLE_MIN_SEATS,
  MAX_FLIGHT_WAIT_HOURS,
  maxTopup,
  maxTotal,
  outcomeAt,
  SETTLEMENT_BUFFER_PCT,
  SETTLEMENT_CONFIG_DEFAULTS as CFG,
  SETTLEMENT_FEE_PCT,
  SETTLEMENT_RULES_VERSION,
  settlementTerms,
  TERMS_VERSION_RECEIPT,
  TOPUP_MAX_PCT,
  TOPUP_MIN_CENTS,
  TOPUP_PAYMENT_DAYS,
  upfrontCharge,
} from "../../supabase/functions/_shared/settlement";
import { TOPUP_MAX_OFFSESSION_ATTEMPTS } from "../../supabase/functions/_shared/stripe-topup";
import { receiptTermsMessage, receiptTermsMessageV2 } from "../../supabase/functions/_shared/stripe-checkout";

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

/** 5520 -> "55,20 €" */
const eur = (cents: number) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
/** 19200 -> "192 €" (whole euros, as the AGB write fares) */
const eur0 = (cents: number) => {
  expect(cents % 100, `${cents} is not a whole euro amount`).toBe(0);
  return `${cents / 100} €`;
};
/** 150 -> "1,5" */
const factor = (pct: number) => String(pct / 100).replace(".", ",");
const WORDS: Record<number, string> = { 1: "einmal", 2: "zwei", 3: "drei" };
const ORDINALS: Record<number, string> = { 3: "dritten" };
const MAX_ADVANCE_DAYS = Number(/const MAX_ADVANCE_DAYS = (\d+);/.exec(read("supabase/functions/create-ride/index.ts"))![1]);

describe("docs/drafts/datenschutz-belege.md", () => {
  const text = read("docs/drafts/datenschutz-belege.md");
  const live = pageText("src/pages/Datenschutz.tsx");

  it("names the version of the page it is based on, and that version is live", () => {
    const m = /Datenschutz-Grundlage: „(Stand: [^"“]+)["“]/.exec(norm(text.replace(/^> ?/gm, "")));
    expect(m, "Datenschutz-Grundlage missing").not.toBeNull();
    expect(live).toContain(m![1]);
  });

  it("quotes the live text verbatim", () => {
    const qs = quotes(text);
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect(live, q).toContain(q);
  });
});

describe("AGB draft (published)", () => {
  const draft = norm(read("docs/drafts/agb-beleg-abrechnung.md").replace(/^> ?/gm, ""));

  it("is marked as published in src/pages/AGB.tsx, with the lawyer's review still open", () => {
    expect(draft.startsWith("# UMGESETZT:")).toBe(true);
    expect(draft).toContain("veröffentlicht am 19.12.2026 in `src/pages/AGB.tsx`, anwaltliche Prüfung steht aus.");
    expect(draft).not.toMatch(/Nicht veröffentlichen/);
  });
});

describe("published AGB (src/pages/AGB.tsx)", () => {
  const agb = pageText("src/pages/AGB.tsx");
  // §§ 1 to 17 without the statutory model texts (Anlage 1 and 2, Sie-form by law).
  const rules = agb.slice(agb.indexOf("§ 1 Geltungsbereich"), agb.indexOf("Anlage 1: Widerrufsbelehrung"));

  it("is the version receipt-2 that the server asks users to accept, dated 19 December 2026", () => {
    expect(TERMS_VERSION_RECEIPT).toBe("receipt-2");
    expect(agb).toContain(`Fassung „${TERMS_VERSION_RECEIPT}“, Stand: 19. Dezember 2026`);
    expect(agb).toContain(`Diese Fassung trägt die Kennung „${TERMS_VERSION_RECEIPT}“.`);
  });

  it("keeps § 5 „Abrechnung nach Beleg“, which the Checkout consent names", () => {
    expect(receiptTermsMessage("https://taxi-teilen.de")).toContain("§ 5 (Abrechnung nach Beleg)");
    expect(agb).toContain(" § 5 Abrechnung nach Beleg ");
    // The consent's promises are rules of § 5 Abs. 9.
    const consent = receiptTermsMessageV2("https://taxi-teilen.de", 1380).replace(/\u00a0/g, " ");
    expect(consent).toContain("meine Zahlungsart für diese Fahrt speichert");
    expect(consent).toContain("bis höchstens 13,80 € nachbucht. Vorher bekomme ich eine E-Mail mit Betrag und Datum.");
    expect(agb).toContain("seine Zahlungsart für diese Fahrt bei Stripe zu speichern");
    expect(agb).toContain("Sie gilt nur für diese Fahrt und nur bis zum Höchstbetrag der Nachzahlung.");
    expect(agb).toContain("TaxiTeilen kündigt die Abbuchung vorher per E-Mail mit Betrag und Datum an.");
  });

  it("states fee, buffer, cap and minimum top-up as the code computes them", () => {
    expect(SETTLEMENT_RULES_VERSION).toBe(2);
    expect(agb).toContain(`Servicegebühr: ${SETTLEMENT_FEE_PCT} % auf den Fahrtanteil, kaufmännisch auf volle Cent gerundet;`);
    expect(agb).toContain(`Puffergrenze: Richtpreis zuzüglich ${SETTLEMENT_BUFFER_PCT} %.`);
    expect(agb).toContain(`Höchstgrenze: das ${factor(TOPUP_MAX_PCT)}-fache des Richtpreises.`);
    expect(agb).toContain(`Mindestbetrag einer Nachzahlung: ${eur(TOPUP_MIN_CENTS)}.`);
    expect(agb).toContain(`Nachzahlungen unter ${eur(TOPUP_MIN_CENTS)} erhebt TaxiTeilen nicht.`);
    expect(agb).toContain(`Ab ${LARGE_VEHICLE_MIN_SEATS} Plätzen gilt der Richtpreis für Großraumtaxis`);
  });

  it("states the deadlines of the code", () => {
    // Receipt (§ 6)
    expect(agb).toContain(`spätestens ${CFG.receipt_deadline_hours} Stunden nach der Abfahrt`);
    expect(agb).toContain(`höchstens aber ${MAX_FLIGHT_WAIT_HOURS} Stunden nach der vereinbarten Abfahrt`);
    const [r1, r2] = CFG.receipt_reminder_hours;
    expect(agb).toContain(`${CFG.receipt_nudge_minutes} Minuten vor der Abfahrt an die Quittung und ${r1} sowie ${r2} Stunden nach Beginn der Frist`);
    expect(agb).toContain(`einen hochgeladenen Beleg ${WORDS[CFG.receipt_replace_max]} durch einen anderen ersetzen`);
    expect(agb).toContain(`Die Einspruchsfrist endet ${CFG.objection_window_hours} Stunden nach der letzten Mitteilung`);
    expect(agb).toContain(`dafür hat der Initiator ${CFG.resubmit_hours} Stunden Zeit`);
    expect(agb).toContain(`${CFG.hold_backstop_hours / 24} Tage (${CFG.hold_backstop_hours} Stunden) nach Beginn dieser Wartezeit`);
    expect(agb).toContain(`noch ${CFG.post_settlement_complaint_days} Tage lang Einspruch erheben`);
    // Top-up (§ 5 Abs. 9, 10)
    const [d1, d2] = CFG.topup_reminder_days;
    expect(agb).toContain(`Er hat ${TOPUP_PAYMENT_DAYS} Tage Zeit zu zahlen und wird nach ${d1} und nach ${d2} Tagen erinnert.`);
    expect(agb).toContain(`Insgesamt versucht TaxiTeilen höchstens ${WORDS[TOPUP_MAX_OFFSESSION_ATTEMPTS]} Abbuchungen je Nachzahlung.`);
    // Booking, cancellation, takeover, strikes (§ 4, § 8, § 12)
    expect(agb).toContain(`Die Abfahrt muss mindestens ${MIN_LEAD_TIME_MINUTES} Minuten und höchstens ${MAX_ADVANCE_DAYS} Tage in der Zukunft liegen.`);
    expect(agb).toContain(`Mitfahrende können eine Fahrt bis ${MIN_LEAD_TIME_MINUTES} Minuten vor der Abfahrt buchen`);
    expect(agb).toContain(`Das Zahlungsfenster ist ${CHECKOUT_SESSION_MINUTES} Minuten lang geöffnet`);
    expect(agb).toContain(`Ein Mitfahrender storniert mindestens ${CANCEL_CUTOFF_HOURS} Stunden vor der Abfahrt.`);
    expect(agb).toContain(`Das Angebot gilt ${TAKEOVER_WINDOW_HOURS} Stunden, längstens bis ${CANCEL_CUTOFF_HOURS} Stunden vor der Abfahrt`);
    expect(agb).toContain(`Mit der ${ORDINALS[STRIKES_UNTIL_BLOCKED]} nicht verfallenen Verwarnung sperrt TaxiTeilen das Konto.`);
  });

  it("allows the seat and person counts the code allows", () => {
    expect(() => settlementTerms(16_000, 1)).toThrow();
    expect(() => settlementTerms(16_000, 9)).toThrow();
    expect(settlementTerms(16_000, 2).seats).toBe(2);
    expect(settlementTerms(16_000, 8).seats).toBe(8);
    expect(agb).toContain("Eine Fahrt hat 2 bis 8 Plätze");
    const t = settlementTerms(16_000, 8);
    expect(() => upfrontCharge(t, 8)).toThrow();
    expect(upfrontCharge(t, 7).amount_cents).toBeGreaterThan(0);
    expect(agb).toContain("In einer Buchung können sie 1 bis 7 Personen anmelden");
  });

  it("computes the example of § 5 Abs. 12 (Kiel to Hamburg Airport, 160 €, 4 seats) like the code", () => {
    const t = settlementTerms(16_000, 4);
    const u = upfrontCharge(t, 1);
    expect(agb).toContain(`Puffergrenze ${eur0(t.rCapCents)}, Höchstgrenze ${eur0(t.rMaxCents!)}.`);
    expect(agb).toContain(
      `Vorauszahlung von ${eur(u.amount_cents)} (${eur(u.share_cents)} Anteil am Richtpreis, ${eur(u.fee_cents)} Servicegebühr, ${eur(u.buffer_cents)} Puffer)`,
    );
    expect(agb).toContain(`Der höchste Endbetrag beträgt ${eur(maxTotal(t, 1))}, der Höchstbetrag der Nachzahlung ${eur(maxTopup(t, 1))}.`);

    // The table, one row per fare: fare, final amount, refund, top-up, what the initiator receives.
    const rows = [...read("src/pages/AGB.tsx").matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
      .map((m) => [...m[1].matchAll(/<td data-label="[^"]*"[^>]*>([\s\S]*?)<\/td>/g)].map((c) => norm(c[1].replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " "))))
      .filter((r) => r.length === 5);
    const fares = [12_000, 16_000, t.rCapCents, 21_000, t.rMaxCents!, 25_000];
    expect(rows).toHaveLength(fares.length);
    fares.forEach((fare, i) => {
      const o = outcomeAt(t, 1, fare);
      const [fareCell, totalCell, refundCell, topupCell, initiatorCell] = rows[i];
      expect(fareCell.startsWith(`${eur0(fare)}`), fareCell).toBe(true);
      expect(totalCell, fareCell).toMatch(
        o.aboveLimit
          ? new RegExp(`^${eur(o.totalCents)}, verteilt werden ${eur0(o.countedCents)}$`)
          : new RegExp(`^${eur(o.totalCents)} \\(${eur(o.shareCents)} \\+ ${eur(o.feeCents)}( Servicegebühr)?\\)$`),
      );
      expect(refundCell, fareCell).toBe(o.refundCents > 0 ? eur(o.refundCents) : "keine");
      expect(topupCell, fareCell).toBe(
        o.topupCents === 0
          ? "keine"
          : o.aboveLimit
            ? eur(o.topupCents)
            : `${eur(o.topupCents)} (${eur(o.topupShareCents)} + ${eur(o.topupFeeCents)})`,
      );
      expect(initiatorCell, fareCell).toBe(eur(3 * o.shareCents)); // three riders with one person each
    });

    // Two persons in one booking.
    const u2 = upfrontCharge(t, 2);
    const o2 = outcomeAt(t, 2, 21_000);
    expect(agb).toContain(`Vorauszahlung ${eur(u2.amount_cents)}, Höchstbetrag der Nachzahlung ${eur(maxTopup(t, 2))}.`);
    expect(agb).toContain(
      `bei 210 € zahlt er zum Beispiel ${eur(o2.totalCents)} (${eur(o2.shareCents)} + ${eur(o2.feeCents)}) statt 2 × ${eur(outcomeAt(t, 1, 21_000).totalCents)}`,
    );

    // Opposite direction, Richtpreis 170 €.
    const b = settlementTerms(17_000, 4);
    const ub = upfrontCharge(b, 1);
    const at = (fare: number) => outcomeAt(b, 1, fare);
    expect(agb).toContain(
      `Vorauszahlung ${eur(ub.amount_cents)} (${eur(ub.share_cents)} Anteil, ${eur(ub.fee_cents)} Servicegebühr, ${eur(ub.buffer_cents)} Puffer), ` +
        `Puffergrenze ${eur0(b.rCapCents)}, Höchstgrenze ${eur0(b.rMaxCents!)}.`,
    );
    expect(agb).toContain(
      `Kostet das Taxi 120 €, zahlt der Mitfahrende ${eur(at(12_000).totalCents)} und erhält ${eur(at(12_000).refundCents)} zurück; ` +
        `bei 170 € zahlt er ${eur(at(17_000).totalCents)} und erhält ${eur(at(17_000).refundCents)} zurück; ` +
        `bei ${eur0(b.rCapCents)} zahlt er ${eur(at(b.rCapCents).totalCents)}; ` +
        `bei ${eur0(b.rMaxCents!)} oder mehr zahlt er ${eur(maxTotal(b, 1))}, also ${eur(maxTopup(b, 1))} nach.`,
    );
  });

  it("computes the resale example of § 8 Abs. 3 like the code", () => {
    const t = settlementTerms(16_000, 4);
    const amountCents = upfrontCharge(t, 1).amount_cents;
    const o = outcomeAt(t, 1, 16_000);
    const resold = finalCharge({
      amountCents, seatShareCents: o.seatShareCents, persons: 1, resoldPersons: 1, feePct: t.feePct, seatCapCents: t.seatCapCents,
    });
    expect(agb).toContain(
      `Ohne Neubuchung zahlt der Stornierende ${eur(o.totalCents)} und erhält ${eur(o.refundCents)} zurück; ` +
        `wird sein Platz neu gebucht, zahlt er nur die Servicegebühr von ${eur(resold.final_fee_cents)} und erhält ${eur(resold.settlement_refund_cents)} zurück.`,
    );
  });

  it("names the operator and has no placeholders, dashes or old fixed-price rules", () => {
    expect(agb).toContain("NMLN Verwaltung GmbH, Leopoldstraße 20, 80802 München, Sitz der Gesellschaft: Kiel, Amtsgericht Kiel, HRB 26289 KI");
    expect(agb).not.toMatch(/\[[A-ZÄÖÜ][A-ZÄÖÜ-]{2,}\]/);
    expect(agb).not.toMatch(/[–—]/);
    for (const old of [
      "Einen Platz, der frei bleibt, trägt der Initiator.",
      "ändern sich nicht, wenn der Fahrer einen anderen Betrag verlangt",
      "Jede Strecke hat einen von TaxiTeilen festgelegten Festpreis",
      "treuhänderisch",
      "gelten die neuen AGB als angenommen",
      "§ 5a",
    ]) expect(agb, old).not.toContain(old);
    // Wording the live audit of 12.12.2026 removed stays out.
    expect(agb).not.toMatch(/spätestens 60 Minuten vor der geplanten Abfahrt\) telefonisch zu bestellen/);
    expect(agb).not.toMatch(/Weicht der Taxameterpreis vom (festen Preis|Festpreis) ab/);
  });

  it("speaks of Nutzer, Initiator and Mitfahrende and never addresses the reader in §§ 1 to 17", () => {
    expect(rules.length).toBeGreaterThan(10_000);
    // Sie/Ihr after a lower-case word or a comma is a form of address; at a
    // sentence start (also after a list letter "a)") it is the pronoun of a
    // feminine noun ("Sie gilt nur für diese Fahrt": the Ermächtigung).
    const text = rules.replace(/„[^“]*“/g, " ");
    expect(text).not.toMatch(/(?<=[a-zäöüß,;]\s+)(Sie|Ihnen|Ihr|Ihre|Ihrem|Ihren|Ihrer|Ihres)\b/);
    expect(text).not.toMatch(/\b(du|dich|dir|dein|deine)\b/);
  });
});
