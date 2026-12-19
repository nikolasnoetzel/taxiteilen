// Legal texts against the code.
//
// 1. The Datenschutz draft docs/drafts/datenschutz-belege.md was published on
//    20.12.2026 in src/pages/Datenschutz.tsx. While it was pending, its quotes
//    had to be the live text, so that applying it could not revert later
//    changes. Now the published page is checked against the code instead:
//    retention periods, who sees receipts and phone numbers, the reasons that
//    block deleting an account, the outside services the server calls and the
//    automated decisions of § 11 Abs. 5 AGB.
// 2. The AGB draft docs/drafts/agb-beleg-abrechnung.md was published on
//    19.12.2026 as the AGB „receipt-2" (src/pages/AGB.tsx). Its quotes refer
//    to the old fixed-price AGB, so instead of quoting, the published AGB is
//    checked against the parameters of the code: every rule, deadline and
//    example figure the AGB promise must be what settlement.ts, policy.ts,
//    stripe-topup.ts and the Checkout consent actually do.
import { readdirSync, readFileSync, statSync } from "node:fs";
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
import { DELETION_BLOCKER_MESSAGES } from "../../supabase/functions/_shared/account";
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

describe("Datenschutz draft (published)", () => {
  const draft = norm(read("docs/drafts/datenschutz-belege.md").replace(/^> ?/gm, ""));
  const live = pageText("src/pages/Datenschutz.tsx");

  it("is marked as published in src/pages/Datenschutz.tsx, with the lawyer's review still open", () => {
    expect(draft.startsWith("# UMGESETZT:")).toBe(true);
    expect(draft).toContain("veröffentlicht am 20.12.2026 in `src/pages/Datenschutz.tsx`, anwaltliche Prüfung steht aus");
    expect(draft).not.toMatch(/Nicht veröffentlichen/);
  });

  it("names the published version, and that version is live", () => {
    const m = /Veröffentlichte Fassung: „(Stand: [^"“]+)["“]/.exec(draft);
    expect(m, "Veröffentlichte Fassung missing").not.toBeNull();
    expect(live).toContain(m![1]);
  });
});

describe("published privacy policy (src/pages/Datenschutz.tsx)", () => {
  // Visible text; a link right before a full stop leaves a space, drop it.
  const page = pageText("src/pages/Datenschutz.tsx").replace(/\s+([.,;:])/g, "$1");
  const src = read("src/pages/Datenschutz.tsx");
  const migration = (name: string) => read(`supabase/migrations/${name}`);

  it("is dated 20 December 2026, in the page and in the sitemap", () => {
    expect(page).toContain("Zuletzt aktualisiert: 20. Dezember 2026");
    expect(page).toContain("Stand: 20. Dezember 2026");
    expect(read("src/content/catalog.ts")).toMatch(/path: "\/datenschutz",[\s\S]{0,400}?lastmod: "2026-12-20"/);
  });

  it("names the controller, its seat and the Bavarian supervisory authority", () => {
    for (const s of [
      "NMLN Verwaltung GmbH",
      "Leopoldstraße 20, 80802 München",
      "Sitz der Gesellschaft: Kiel, Amtsgericht Kiel, HRB 26289 KI",
      "support@taxi-teilen.de",
      "Zuständig ist das Bayerische Landesamt für Datenschutzaufsicht (BayLDA), weil die NMLN Verwaltung GmbH (Sitz Kiel) von München aus geführt wird: Promenade 18, 91522 Ansbach, www.lda.bayern.de.",
    ]) {
      expect(page, s).toContain(s);
    }
    expect(page).not.toMatch(/Sitz in München/);
  });

  it("treats Stripe as an independent controller, not as a processor", () => {
    expect(page).toContain("Stripe Payments Europe, Limited, und Stripe Technology Europe, Limited");
    expect(page).toContain("überwiegend selbst Verantwortlicher im Sinne der DSGVO und nicht unser Auftragsverarbeiter");
    const processors = page.slice(page.indexOf("5. Dienstleister"), page.indexOf("6. Automatisierte"));
    expect(processors).not.toMatch(/Stripe/);
  });

  it("lists every outside service the server functions call", () => {
    const NAMES: Record<string, string> = {
      "api.resend.com": "Resend (Plus Five Five, Inc.)",
      "api.aviationstack.com": "Flugdaten-Dienst",
      "aerodatabox.p.rapidapi.com": "Flugdaten-Dienst",
    };
    // Code imports, our own site and XML namespaces are not data recipients.
    const IGNORED = new Set(["deno.land", "esm.sh", "www.taxi-teilen.de", "taxi-teilen.de", "www.w3.org"]);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(join(ROOT, dir))) {
        const p = `${dir}/${f}`;
        if (statSync(join(ROOT, p)).isDirectory()) walk(p);
        else if (p.endsWith(".ts")) files.push(p);
      }
    };
    walk("supabase/functions");
    const hosts = new Set<string>();
    for (const f of files) for (const m of read(f).matchAll(/https:\/\/([a-z0-9.-]+)/gi)) hosts.add(m[1].toLowerCase());
    for (const h of hosts) {
      if (IGNORED.has(h) || h.endsWith("stripe.com") || h.endsWith("supabase.co")) continue;
      expect(NAMES[h], `outside service ${h} is not in the privacy policy`).toBeDefined();
      expect(page).toContain(NAMES[h]);
    }
    for (const s of ["Supabase Inc.", "Vercel Inc.", "Resend (Plus Five Five, Inc.)", "Frankfurt am Main"]) expect(page).toContain(s);
    // No flight data provider is switched on without a key; the page says so.
    expect(page).toContain("Flugdaten-Dienst (derzeit nicht aktiv)");
  });

  it("states the retention periods the code uses", () => {
    expect(CFG.image_retention_days).toBe(180);
    expect(page).toContain(`${CFG.image_retention_days} Tage, nachdem die Abrechnung der Fahrt ausgeführt (§ 6 Abs. 10 der AGB) oder die Fahrt aufgelöst wurde`);
    expect(page).toContain(`Bild-Fingerabdruck eines Belegs: ${CFG.phash_lookback_days} Tage nach dem Hochladen`);
    // receipt_retention_due: settled or void, nothing open on the ride.
    const due = migration("20261215110000_settlement_lifecycle.sql");
    expect(due).toMatch(/s\.status IN \('settled','void'\)/);
    for (const t of ["receipt_objections", "disputes", "blocked_chargeback", "settlement_corrections"]) expect(due).toContain(t);
    expect(page).toContain("Solange zu der Fahrt ein Einspruch, eine Meldung, eine Rückbuchung, eine nicht ausgeführte Erstattung oder eine Korrektur offen ist, löschen wir nicht.");
    expect(page).toContain("Hochgeladene Fotos, die zu keinem Beleg gehören: nach 24 Stunden.");
    expect(page).toContain("bis zu 10 Jahre (§ 147 AO, § 257 HGB)");
    expect(page).not.toMatch(/3 Jahre nach (der )?letzte[rn]? Aktivität/);
  });

  it("says who sees a receipt, as get-receipt-image allows it", () => {
    const fn = read("supabase/functions/get-receipt-image/index.ts");
    const seconds = Number(/const SIGNED_URL_SECONDS = (\d+);/.exec(fn)![1]);
    expect(page).toContain(`Links aus, die ${seconds / 60} Minuten gelten`);
    expect(fn).toContain('.in("status", ["active", "no_show", "cancelled_late"])');
    expect(page).toContain("sehen der Initiator und jeder Mitfahrende, der in der Fahrt einen Platz bezahlt hat, auch nach später Stornierung oder Markierung als nicht erschienen, solange seine Zahlung für die Fahrt besteht");
  });

  it("states the phone window of get_ride_phones", () => {
    const sql = migration("20261213100000_account.sql");
    expect(sql).toContain("now() >= g.departure_at - interval '24 hours'");
    expect(sql).toContain("now() <= g.departure_at + interval '6 hours'");
    expect(sql).toContain("g.status <> 'cancelled'");
    expect(page).toContain("von 24 Stunden vor bis 6 Stunden nach der Abfahrt");
    expect(page).toContain("Bei einer abgesagten Fahrt sieht sie niemand");
  });

  it("names every reason that blocks deleting the account", () => {
    const PHRASES: Record<keyof typeof DELETION_BLOCKER_MESSAGES, string> = {
      upcoming_ride: "eine anstehende Fahrt hast",
      open_membership: "eine deiner Fahrten weniger als 48 Stunden zurückliegt",
      takeover_pending: "eine von dir abgesagte Fahrt noch übernommen werden kann",
      unsettled_payout: "eine Auszahlung",
      refund_pending: "oder Erstattung aussteht",
      settlement_pending: "eine deiner Fahrten noch nach dem Taxibeleg abgerechnet wird",
      topup_open: "eine Nachzahlung von dir",
      topup_owed: "oder an dich als Initiator offen ist",
      open_dispute: "ein gemeldetes Problem offen ist",
    };
    expect(Object.keys(PHRASES).sort()).toEqual(Object.keys(DELETION_BLOCKER_MESSAGES).sort());
    const section = page.slice(page.indexOf("8. Konto löschen"), page.indexOf("9. Deine Rechte"));
    for (const [k, p] of Object.entries(PHRASES)) expect(section, k).toContain(p);
    // § 14 Abs. 3 AGB: deletion on request, open matters are finished first.
    expect(section).toContain("Du kannst die Löschung auch jederzeit per E-Mail an support@taxi-teilen.de verlangen.");
  });

  it("lists exactly the automated decisions of § 11 Abs. 5 AGB, with the right to a human review", () => {
    const section = page.slice(page.indexOf("6. Automatisierte Entscheidungen"), page.indexOf("7. Speicherdauer"));
    expect(section).toContain("Abrechnung ohne Beleg (§ 6 Abs. 9 der AGB):");
    expect(section).toContain("Verwarnungen (§ 12 Abs. 1 Buchstaben a und c der AGB):");
    expect(section).toContain(`Sperre nach der ${ORDINALS[STRIKES_UNTIL_BLOCKED]} Verwarnung (§ 12 Abs. 4 der AGB):`);
    expect(section).toContain(`Mit der ${ORDINALS[STRIKES_UNTIL_BLOCKED]} nicht verfallenen Verwarnung sperrt das System das Konto.`);
    expect(section).toContain("Buchungssperre bei offener Nachzahlung (§ 12 Abs. 7 der AGB):");
    const items = src.slice(src.indexOf("6. Automatisierte Entscheidungen"), src.indexOf("7. Speicherdauer"));
    expect(items.match(/<li>/g)?.length).toBe(4);
    expect(section).toContain(`${CFG.hold_backstop_hours / 24} Tage (${CFG.hold_backstop_hours} Stunden) nach Beginn der Wartezeit`);
    expect(section).toContain(`weniger als ${CANCEL_CUTOFF_HOURS} Stunden vor der Abfahrt`);
    expect(section).toContain(`innerhalb der Frist von ${TOPUP_PAYMENT_DAYS} Tagen`);
    expect(section).toContain("Art. 22 Abs. 2 lit. a DSGVO");
    expect(section).toContain("Ein Mitarbeiter, der an der Entscheidung nicht beteiligt war, prüft sie");
    // The 80 % repeat rule awaits an owner decision and is not in the AGB.
    expect(section).not.toMatch(/80 ?%/);
    expect(src).toContain('<h2 className={h2Class}>6. Automatisierte Entscheidungen (Art. 22 DSGVO)</h2>');
  });

  it("covers the processing the review found missing (gap P6)", () => {
    for (const s of [
      "Gruppenchat:",
      // chat reports and removals (gap Q2, package B1; AGB § 11 Abs. 4 to 8)
      "Meldest du eine Nachricht, speichern wir den Grund und deinen Hinweis.",
      "den ursprünglichen Text bewahren wir auf, damit ein Widerspruch gegen die Entscheidung geprüft werden kann (§ 11 Abs. 8 der AGB)",
      // staff reasons, revocations and the objection lock are stored (B1, B2) and their free texts go with the account
      "die Begründung, die ein Mitarbeiter dazu schreibt, die Rücknahme einer Verwarnung oder das Aufheben einer Sperre mit Begründung sowie die Warn-Mail vor einer Einspruchssperre und deren Dauer (§ 6 Abs. 7 der AGB)",
      "Die Begründungen, die Mitarbeiter dazu geschrieben haben, löschen wir mit dem Konto.",
      "Dabei löschen wir die Begründungen, die Mitarbeiter zu deinen Verwarnungen und Sperren geschrieben haben, und zu Meldungen von Chat-Nachrichten, die du geschrieben oder gemeldet hast.",
      "Gespeicherte Zahlungsart für eine Fahrt:",
      "Taxibelege:",
      "Einsprüche und Meldungen:",
      "Nach Auflösung einer Fahrt ohne Beleg:",
      "mit den Bankverbindungen gesperrter Konten abgleichen (§ 12 Abs. 5 der AGB)",
      "Widerspruchsrecht (Art. 21 DSGVO):",
      "Datenübertragbarkeit (Art. 20)",
    ]) {
      expect(page, s).toContain(s);
    }
  });

  it("uses the AGB terms and no dashes", () => {
    expect(page).toContain("Puffergrenze");
    expect(page).toContain("Höchstgrenze");
    expect(src).not.toMatch(/Obergrenze/);
    expect(src).not.toMatch(/[\u2013\u2014]/);
    expect(page).not.toMatch(/\[[A-Z][A-Z -]{2,}\]/);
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
