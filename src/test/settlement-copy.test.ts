// AGB receipt-2 wording in app, e-mails, Checkout and content (gap list P2,
// P10, P11, P12, P18, Q5, Q6): the shared copy module
// supabase/functions/_shared/settlement-copy.ts and the places that use it.
// Kiel: Richtpreis 160 EUR, 4 seats, buffer 20 %, Höchstgrenze 150 %:
// Puffergrenze 192 EUR, Höchstgrenze 240 EUR, Höchstbetrag der Nachzahlung
// 13,80 EUR for one person and 27,60 EUR for two (AGB § 5 Abs. 12).
import { describe, expect, it, vi } from "vitest";
import { settlementTerms } from "@/lib/settlement";
import {
  noShowMarkRule,
  riderWaitingText,
  SEAT_RULE_LEADS,
  seatRuleText,
  topupLimitSentence,
  topupLimitsOf,
  topupSentence,
} from "@/lib/settlement-copy";
import { noShowDialogText, receiptLateCancelText } from "@/lib/settlement-view";
import { CANCEL_CUTOFF_HOURS, NO_SHOW_WAIT_MAX_MINUTES, NO_SHOW_WAIT_MINUTES } from "../../supabase/functions/_shared/policy";
import { fill } from "@/content/template";
import faqContent from "@/content/pages/faq";
import homeFaq from "@/content/pages/home-faq";
import howContent from "@/content/pages/so-funktionierts";

vi.stubGlobal("Deno", { env: { get: () => undefined } });
vi.spyOn(console, "warn").mockImplementation(() => {});
const { settlementTemplates: mails, templates } = await import("../../supabase/functions/_shared/emails");
const { rideTopupLimits } = await import("../../supabase/functions/_shared/settlement-io");

const plain = (s: string | null | undefined) => (s ?? "").replace(/\u00a0/g, " ");
const DASH = /[\u2013\u2014]/;

const kiel = settlementTerms(16000, 4);
const kielV1 = settlementTerms(15000, 4, 15, 10, { rulesVersion: 1 });
const ONE = topupLimitsOf(kiel, 1);
const TWO = topupLimitsOf(kiel, 2);

const P10_KIEL =
  "Weniger als 24 Stunden vor Abfahrt: Stornierst du jetzt, rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren. " +
  "Was von deiner Vorauszahlung nicht gebraucht wird, bekommst du zurück. " +
  "Kostet das Taxi mehr als 192,00 €, zahlst du wie alle deinen Teil nach, höchstens 13,80 €. " +
  "Wird dein Platz neu gebucht, bekommst du deinen Fahrtanteil zurück; die Servicegebühr bleibt bei uns.";

describe("limits of a booking (AGB § 5 Abs. 3 and 8)", () => {
  it("Puffergrenze and Höchstbetrag der Nachzahlung from the frozen terms", () => {
    expect(ONE).toEqual({ capFareCents: 19200, maxTopupCents: 1380 });
    expect(TWO).toEqual({ capFareCents: 19200, maxTopupCents: 2760 });
  });

  it("version 1 rides have no top-up and no limits", () => {
    expect(topupLimitsOf(kielV1, 1)).toBeNull();
    expect(topupSentence(null)).toBeNull();
    expect(topupLimitSentence(null)).toBeNull();
  });

  it("names the numbers, or the limits without numbers when they are unknown", () => {
    expect(plain(topupSentence(ONE))).toBe("Kostet das Taxi mehr als 192,00 €, zahlst du wie alle deinen Teil nach, höchstens 13,80 €.");
    expect(plain(topupLimitSentence(ONE))).toBe("Kostet das Taxi mehr als 192,00 €, buchen wir höchstens 13,80 € nach.");
    expect(topupSentence(undefined)).toMatch(/mehr als die Puffergrenze, .*höchstens den Höchstbetrag der Nachzahlung/);
    expect(topupLimitSentence(undefined)).toMatch(/mehr als die Puffergrenze, buchen wir höchstens den Höchstbetrag der Nachzahlung nach/);
    expect(topupSentence({ capFareCents: 19200, maxTopupCents: 0 })).toBeNull();
  });
});

describe("late cancellation and no-show (P10, AGB § 8 Abs. 1 and 3)", () => {
  it("one wording: the note's sentence with the ride's numbers", () => {
    expect(plain(seatRuleText("cancelNow", ONE))).toBe(P10_KIEL);
    expect(plain(receiptLateCancelText(kiel, 1))).toBe(P10_KIEL);
    expect(plain(receiptLateCancelText(kiel, 2))).toContain("höchstens 27,60 €.");
  });

  it("a no-show drops the resale sentence (§ 8 Abs. 3 does not apply)", () => {
    for (const lead of ["noShowIf", "noShowMarked"] as const) {
      const text = plain(seatRuleText(lead, ONE));
      expect(text).toContain("rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren.");
      expect(text).toContain("höchstens 13,80 €.");
      expect(text).not.toMatch(/neu gebucht/);
    }
    for (const lead of ["cancelNow", "cancelLater", "cancelled"] as const) {
      expect(seatRuleText(lead, ONE)).toMatch(/Wird dein Platz neu gebucht, bekommst du deinen Fahrtanteil zurück/);
    }
  });

  it("version 1 rides: no top-up sentence; never 'behalten wir ein' or 'Den Puffer ... bekommst du zurück'", () => {
    const text = receiptLateCancelText(kielV1, 1);
    expect(text).not.toMatch(/Nachzahlung|zahlst du wie alle/);
    expect(text).not.toMatch(/einbehalten|behalten wir|Den Puffer und/);
  });

  it("the 24 hours come from policy.ts", () => {
    expect(SEAT_RULE_LEADS.cancelNow).toContain(`${CANCEL_CUTOFF_HOURS}\u00a0Stunden`);
  });
});

describe("waiting time at the meeting point (Q5, AGB § 8 Abs. 6)", () => {
  it("15 minutes after departure, with a delayed flight 15 minutes after landing, at most 60 minutes", () => {
    expect([NO_SHOW_WAIT_MINUTES, NO_SHOW_WAIT_MAX_MINUTES]).toEqual([15, 60]);
    expect(plain(riderWaitingText())).toBe(
      "Am Treffpunkt wartet die Gruppe 15 Minuten nach der Abfahrtszeit auf dich. Hast du bei einer Fahrt vom Flughafen deine Flugnummer " +
        "eingetragen und landet dein Flug später, endet die Wartezeit 15 Minuten nach der Landung, spätestens 60 Minuten nach der Abfahrtszeit.",
    );
    expect(plain(noShowMarkRule())).toMatch(/^Als nicht erschienen gilt, wer nicht innerhalb von 15 Minuten nach der Abfahrtszeit am Treffpunkt ist\./);
  });

  it("the initiator's no-show dialog names the receipt rule and the waiting time", () => {
    const text = plain(noShowDialogText("Lena"));
    expect(text).toMatch(/^Der Platz von Lena wird nach dem Taxibeleg abgerechnet wie ein Platz, der mitgefahren ist\./);
    expect(text).toContain("spätestens 60 Minuten nach der Abfahrtszeit.");
    expect(plain(noShowDialogText(null))).toMatch(/^Der Platz dieser Person wird/);
  });
});

describe("rider mails (P2, P10, Q5)", () => {
  it("P2: the booking confirmation of a v2 ride names Puffergrenze and Höchstbetrag, no 'zahlst du nie'", () => {
    const m = mails.join_confirmed_receipt({ routeName: "Kiel → Hamburg Airport", departureLabel: "x", rideUrl: "https://x" }, 5520, 4600, true, ONE);
    const text = plain(m.text);
    expect(text).toContain("Kostet das Taxi mehr als 192,00 €, buchen wir höchstens 13,80 € nach.");
    expect(text).toContain("was vom Puffer nicht gebraucht wird, bekommst du nach der Fahrt zurück.");
    expect(text).not.toMatch(/zahlst du nie/);
    expect(text).toContain("Kostenlos stornieren kannst du bis 24 Stunden vor Abfahrt. Stornierst du später, rechnen wir deinen Platz");
    expect(text).toContain("zahlst du wie alle deinen Teil nach, höchstens 13,80 €.");
    // unknown limits never promise a ceiling at the upfront payment either
    const unknown = plain(mails.join_confirmed_receipt({ routeName: "r", departureLabel: "x", rideUrl: "https://x" }, 5520, 4600).text);
    expect(unknown).not.toMatch(/zahlst du nie/);
    expect(unknown).toContain("höchstens den Höchstbetrag der Nachzahlung");
    // version 1: no top-up, the promise is true there
    const v1 = plain(mails.join_confirmed_receipt({ routeName: "r", departureLabel: "x", rideUrl: "https://x" }, 4744, 4313, false, null).text);
    expect(v1).toContain("Mehr als 47,44 € zahlst du nie.");
    expect(v1).toContain("Weniger als 24 Stunden vor Abfahrt: Stornierst du jetzt, rechnen wir deinen Platz");
  });

  it("P2 with P17/P7 (merged): limits and booking details together, as stripe-webhook sends them", () => {
    const ctx = { routeName: "Kiel → Hamburg Airport", departureLabel: "x", rideUrl: "https://x" };
    const m = mails.join_confirmed_receipt(ctx, 5520, 4600, true, ONE, {
      persons: 1, shareCents: 4000, feeCents: 600, bufferCents: 920, feePct: 15, termsVersion: "receipt-2",
    });
    const text = plain(m.text);
    // gaps-a: Puffergrenze and Höchstbetrag der Nachzahlung, no ceiling at the upfront payment
    expect(text).toContain("Kostet das Taxi mehr als 192,00 €, buchen wir höchstens 13,80 € nach.");
    expect(text).not.toMatch(/zahlst du nie/);
    // gaps-c: share, fee and buffer on lines of their own and the ride's AGB version
    expect(text).toContain("Fahrtanteil für 1 Person");
    expect(text).toContain("40,00 €");
    expect(text).toContain("Servicegebühr TaxiTeilen, 15 %");
    expect(text).toContain("6,00 €");
    expect(text).toContain("9,20 €");
    expect(text).toContain("/agb/receipt-2");
    expect(`${m.subject}${text}`).not.toMatch(/[\u2013\u2014]|Obergrenze/);
  });

  it("P10: late cancel, no-show and ride-fixed mails use the same wording; Q5 waiting time in the ride-fixed mail", () => {
    const ctx = { routeName: "r", departureLabel: "x", rideUrl: "https://x" };
    const late = plain(mails.cancelled_late_receipt(ctx, 5520, ONE).text);
    expect(late).toContain(
      "Du hast weniger als 24 Stunden vor Abfahrt storniert. Deshalb rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren.",
    );
    expect(late).toContain("höchstens 13,80 €.");
    expect(late).toContain("Wird dein Platz neu gebucht");
    const noShow = plain(mails.no_show_marked_receipt(ctx, "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10", 5520, TWO).text);
    expect(noShow).toContain("Deshalb rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren.");
    expect(noShow).toContain("höchstens 27,60 €.");
    expect(noShow).not.toMatch(/neu gebucht|der Puffer kommt zurück/);
    const locked = plain(mails.ride_locked_rider_receipt(ctx, "Kiel Hbf", ONE).text);
    expect(locked).toContain("Am Treffpunkt wartet die Gruppe 15 Minuten nach der Abfahrtszeit auf dich.");
    expect(locked).toContain("Erscheinst du nicht, rechnen wir deinen Platz nach dem Taxibeleg ab");
    for (const t of [late, noShow, locked]) expect(t).not.toMatch(/plus Gebühr; der Puffer kommt zurück|Den Puffer und/);
  });

  it("Q6: the capped mail's tip points to the taxi tariff (AGB § 4 Abs. 3)", () => {
    const text = plain(mails.settlement_capped_initiator({ routeName: "r", departureLabel: "x", rideUrl: "https://x" }, "id", 16500).text);
    expect(text).toContain("Bietet die Taxizentrale für deine Strecke einen Festpreis an, lass ihn dir bei der Bestellung nennen und trag ihn ein.");
    expect(text).toContain("Puffergrenze");
  });
});

describe("rideTopupLimits: the numbers the edge functions put into the mails", () => {
  const row = {
    settlement_model: "receipt", richtpreis_cents: 16000, fee_pct: 15, buffer_pct: 20, seat_cap_cents: 4800, seat_price_cents: 4000,
    seats_total: 4, settlement_rules_version: 2, topup_max_pct: 150, topup_min_cents: 50,
  } as const;

  it("matches the Checkout (join-ride) for 1 and 2 persons", () => {
    expect(rideTopupLimits(row, 1)).toEqual({ capFareCents: 19200, maxTopupCents: 1380 });
    expect(rideTopupLimits(row, 2)).toEqual({ capFareCents: 19200, maxTopupCents: 2760 });
  });

  it("null without a top-up (fixed or version 1), undefined when a v2 row cannot be read", () => {
    expect(rideTopupLimits({ ...row, settlement_model: "fixed" }, 1)).toBeNull();
    expect(rideTopupLimits({ ...row, settlement_rules_version: 1 }, 1)).toBeNull();
    expect(rideTopupLimits({ ...row, settlement_rules_version: null }, 1)).toBeNull();
    expect(rideTopupLimits({ ...row, seat_cap_cents: null }, 1)).toBeUndefined();
    expect(rideTopupLimits(row, null)).toBeUndefined();
  });
});

describe("content pages (P10, P11, Q5 and AGB § 5, § 6, § 8)", () => {
  const t = (s: string) => fill(s, { where: "settlement-copy test" });
  const faqText = faqContent.groups.flatMap((g) => g.items.map((i) => t(i.a))).join(" ");
  const homeText = homeFaq.items.map((i) => t(i.a)).join(" ");
  const howText = howContent.sections.flatMap((s) => [...(s.paragraphs ?? []), ...(s.list ?? [])]).map((p) => t(String(p))).join(" ");
  const all = plain([faqText, homeText, howText].join(" "));

  it("never says the amount is simply kept, checked 'im Einzelfall' or shared 'automatisch' up to a limit", () => {
    expect(all).not.toMatch(/behalten wir den Betrag ein|dein Anteil wird nicht erstattet/);
    expect(all).not.toMatch(/Einzelfall|Höchstgrenze von [\d,.]+ € automatisch/);
    expect(all).not.toMatch(/Jeden Beleg über dem Puffer|Solche Belege prüfen wir/);
    expect(all).not.toMatch(/Obergrenze/);
  });

  it("late cancellation: settled by receipt, unused prepayment back, a top-up possible", () => {
    for (const text of [faqText, homeText, howText].map(plain)) {
      expect(text).toContain("rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren.");
      expect(text).toContain("Was von deiner Vorauszahlung nicht gebraucht wird, bekommst du zurück.");
      expect(text).toContain("Kostet das Taxi mehr als die Puffergrenze (Richtpreis plus 20 %), zahlst du wie alle deinen Teil nach");
    }
  });

  it("the waiting time comes from policy.ts", () => {
    expect(plain(faqText)).toContain("Nicht erschienen ist, wer nicht innerhalb von 15 Minuten nach der Abfahrtszeit am Treffpunkt ist.");
    expect(plain(homeText)).toContain("spätestens bis 60 Minuten nach der Abfahrtszeit");
  });

  it("over the Höchstgrenze the initiator bears the rest (P11)", () => {
    expect(plain(faqText)).toContain(
      "bis zur Höchstgrenze von 240 €. Was darüber liegt, trägt der Initiator; auf die Mitfahrenden wird nie mehr als die Höchstgrenze verteilt.",
    );
    expect(plain(faqText)).toContain("Jeden Beleg prüft ein Mitarbeiter, bevor abgerechnet wird");
  });

  it("no en or em dash in any of the new texts", () => {
    const texts = [
      all,
      seatRuleText("cancelLater", ONE),
      seatRuleText("cancelled", undefined),
      riderWaitingText(),
      noShowMarkRule(),
      noShowDialogText("Lena"),
      receiptLateCancelText(null),
    ];
    for (const text of texts) expect(text).not.toMatch(DASH);
  });
});

describe("report decisions by e-mail (AGB § 9 Abs. 3, § 11 Abs. 7 and 8)", () => {
  const ctx = { routeName: "Kiel → Hamburg Airport", departureLabel: "x", rideUrl: "https://x" };
  const note = "Der Fahrer hat bestätigt, dass die Fahrt stattfand.";

  it("both parties get the reason, the rule, who decided and the objection", () => {
    const reporter = plain(templates.dispute_resolved_reporter(ctx, "resolved_payout", 0, { note, rule: "c" }).text);
    const initiator = plain(templates.dispute_resolved_initiator(ctx, "resolved_payout", { withheldCents: 0, payout: "receipt", strike: false, note, rule: "c" }).text);
    for (const text of [reporter, initiator]) {
      expect(text).toContain(`Begründung: ${note}`);
      expect(text).toContain("Grundlage ist § 9 Abs. 3 Buchstabe c der AGB: In allen anderen Fällen wird die Abrechnung nach § 5 und § 6 der AGB fortgesetzt.");
      expect(text).toContain("Diese Entscheidung hat ein Mitarbeiter von TaxiTeilen getroffen.");
      expect(text).toContain("(§ 11 Abs. 8 der AGB)");
      expect(text).not.toMatch(DASH);
    }
  });

  it("rules a and b follow the AGB wording", () => {
    const a = plain(templates.dispute_resolved_reporter(ctx, "resolved_dissolve", 5520, { note, rule: "a" }).text);
    expect(a).toContain("Buchstabe a der AGB: Hat die Fahrt nicht stattgefunden oder ist der Initiator nicht erschienen, wird die Fahrt aufgelöst.");
    const b = plain(templates.dispute_resolved_initiator(ctx, "resolved_refund", { withheldCents: 4600, payout: "receipt", strike: false, note, rule: "b" }).text);
    expect(b).toContain("Buchstabe b der AGB: Wurde ein Mitfahrender zu Unrecht als nicht erschienen markiert, wird die Markierung aufgehoben.");
    expect(b).toContain("Ihr Anteil von 46,00 € wird deshalb nicht an dich ausgezahlt.");
  });

  it("a receipt ride promises the payout after the receipt review, not 48 hours after departure (§ 7 Abs. 3)", () => {
    const text = plain(templates.dispute_resolved_initiator(ctx, "resolved_payout", { withheldCents: 0, payout: "receipt", strike: false, note }).text);
    expect(text).toContain("sobald wir den Taxibeleg geprüft und die Abrechnung ausgeführt haben, in der Regel spätestens 14 Tage nach der Abfahrt (§ 7 Abs. 3 der AGB)");
    expect(text).not.toMatch(/48 Stunden/);
  });

  it("an empty note adds no empty reason line; Stripe cases keep the staff and objection lines", () => {
    const text = plain(templates.dispute_resolved_reporter(ctx, "resolved_payout", 0, {}).text);
    expect(text).not.toContain("Begründung:");
    expect(text).not.toContain("Buchstabe");
    expect(text).toContain("Diese Entscheidung hat ein Mitarbeiter von TaxiTeilen getroffen.");
  });
});
