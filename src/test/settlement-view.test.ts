import { describe, expect, it } from "vitest";
import { settlementTerms } from "@/lib/settlement";
import {
  actionLabel,
  amountWarnings,
  chipOf,
  createRideSummary,
  exampleRows,
  expectedPayoutAt,
  initiatorPayoutLine,
  FIXED_PAYOUT_RELEASE_TEXT,
  initiatorStatusText,
  isSettledPayment,
  outcomeAt,
  parseEuroInput,
  receiptPastBookingText,
  receiptPrice,
  receiptTermsOf,
  riderStatusText,
  settledMoneyText,
  settlementBadge,
  settlementStillOpen,
  uploadPreview,
  uploadPreviewText,
  bufferExplainer,
  noShowDialogText,
  receiptLateCancelText,
  refundWaitingText,
} from "@/lib/settlement-view";
import { checkMinSize, originalExtension, scaledSize, IMAGE_TOO_SMALL } from "@/lib/receipt-capture";
import { shortcutsAllowed } from "@/components/settlement/AdminReceipts";

// Intl puts a no-break space before "€"; compare on plain spaces.
const plain = (s: string) => s.replace(/ /g, " ");

// Spec A.1 / F.2 worked example: Kiel, Richtpreis 150 €, 4 seats.
// Pinned to the v1 rules (10 % buffer, capped at R_cap): legacy rides keep this math.
const kiel = settlementTerms(15000, 4, 15, 10, { rulesVersion: 1 });

describe("receipt price (F.2)", () => {
  it("Kiel, 1 person: 47,44 € today, 43,13 € expected, 4,31 € buffer", () => {
    const p = receiptPrice(kiel, 1);
    expect(p).toEqual({ todayCents: 4744, shareCents: 3750, feeCents: 563, bufferCents: 431, expectedCents: 4313 });
  });

  it("example rows at 0.8·R, R and R_cap", () => {
    const rows = exampleRows(kiel, 1).map((r) => plain(`${r.label} | ${r.text}`));
    expect(rows).toEqual([
      "Taxi kostet 120 € | du zahlst 34,50 €, 12,94 € kommen zurück",
      "Taxi kostet 150 € | du zahlst 43,13 €, 4,31 € kommen zurück",
      "Taxi kostet ab 165 € | du zahlst 47,44 €, nichts kommt zurück. Mehr zahlst du nie.",
    ]);
  });

  it("never more than today, whatever the taxi costs", () => {
    for (const persons of [1, 2, 3]) {
      const today = receiptPrice(kiel, persons).todayCents;
      for (let fare = 100; fare <= 40000; fare += 137) {
        const o = outcomeAt(kiel, persons, fare);
        expect(o.payCents).toBeLessThanOrEqual(today);
        expect(o.payCents + o.refundCents).toBe(today);
      }
    }
  });

  it("quote line uses the same math (140 € quote)", () => {
    expect(plain(`${outcomeAt(kiel, 1, 14000).payCents}`)).toBe("4025");
  });

  it("terms come from the frozen ride columns, fixed rides have none", () => {
    const base = { richtpreis_cents: 15000, seat_price_cents: 3750, seat_cap_cents: 4125, fee_pct: 15, buffer_pct: 10, seats_total: 4 };
    expect(receiptTermsOf({ ...base, settlement_model: "fixed" })).toBeNull();
    const t = receiptTermsOf({ ...base, settlement_model: "receipt" })!;
    expect([t.seatShareCents, t.seatCapCents, t.rCapCents]).toEqual([3750, 4125, 16500]);
  });
});

describe("initiator texts (F.3, F.4, F.6)", () => {
  it("CreateRide summary", () => {
    const text = plain(createRideSummary({ from: "Kiel", to: "Hamburg Airport", richtpreisCents: 15000, seatShareCents: 3750, rCapCents: 16500 }));
    expect(text).toContain("Richtpreis Kiel → Hamburg Airport: 150,00 €. Anteil pro Platz: 37,50 €.");
    expect(text).toContain("Bis 10 % über dem Richtpreis (hier 165,00 €) tragen die Mitfahrer ihren Teil mit.");
    // Q6 (AGB § 4 Abs. 3): a fixed price only where the taxi tariff offers one
    expect(text).toContain("Tipp: Bietet die Taxizentrale für deine Strecke einen Festpreis an, lass ihn dir bei der Bestellung nennen und trag ihn ein.");
  });

  it("live preview at 120 € with three riders", () => {
    const p = uploadPreview({ terms: kiel, totalCents: 12000, tipCents: 0, privateExtraCents: 0, otherPersons: 3 })!;
    expect(plain(uploadPreviewText(p))).toBe(
      "Verteilt werden 120,00 €. Pro Platz 30,00 €. Du bekommst voraussichtlich 90,00 €. Deine Mitfahrer bekommen pro Platz 12,94 € zurück.",
    );
  });

  it("the tip is not split", () => {
    const p = uploadPreview({ terms: kiel, totalCents: 13000, tipCents: 1000, privateExtraCents: 0, otherPersons: 3 })!;
    expect(p.sharedCents).toBe(12000);
    expect(uploadPreview({ terms: kiel, totalCents: 1000, tipCents: 1000, privateExtraCents: 0, otherPersons: 3 })).toBeNull();
  });

  it("soft warnings: far below usual, above the cap", () => {
    expect(amountWarnings({ sharedCents: 9000, rCapCents: 16500, fareLowCents: 13000 })).toEqual([
      "Das ist deutlich weniger als sonst auf dieser Strecke. Stimmt der Betrag?",
    ]);
    expect(amountWarnings({ sharedCents: 19000, rCapCents: 16500, fareLowCents: 13000 }).map(plain)).toEqual([
      "Über 165,00 € können wir nicht verteilen. Den Rest trägst du. Wir prüfen den Beleg kurz.",
    ]);
    expect(amountWarnings({ sharedCents: 15000, rCapCents: 16500, fareLowCents: 13000 })).toEqual([]);
  });

  it("expected payout at the Richtpreis: 112,50 € for three riders", () => {
    expect(expectedPayoutAt(kiel, 3, 15000)).toBe(11250);
    // above the cap the riders' part stops at R_cap
    expect(expectedPayoutAt(kiel, 3, 19000)).toBe(12375);
  });

  it("status texts", () => {
    expect(plain(initiatorStatusText({ status: "pending_ride", richtpreisCents: 15000, expectedAtRichtpreisCents: 11250 })!)).toBe(
      "Nach der Fahrt lädst du hier den Beleg hoch. Voraussichtliche Auszahlung bei 150,00 €: 112,50 €.",
    );
    expect(
      plain(
        initiatorStatusText({
          status: "in_review",
          richtpreisCents: 15000,
          expectedAtRichtpreisCents: 11250,
          receiptTotalCents: 12500,
          sharedCents: 12000,
          expectedPayoutCents: 9000,
          settleDueAt: "2026-12-16T07:56:00Z",
        })!,
      ),
    ).toBe("Beleg eingereicht: 125,00 €, verteilt 120,00 €. Wir prüfen ihn. Voraussichtliche Auszahlung: 90,00 €, frühestens am Mi, 16.12.");
    expect(initiatorStatusText({ status: "executing", richtpreisCents: 1, expectedAtRichtpreisCents: 0, connectReady: false })).toBe(
      "Wartet auf dein Auszahlungskonto.",
    );
  });
});

describe("rider texts (F.5, F.9)", () => {
  it("per status", () => {
    expect(riderStatusText({ status: "awaiting_receipt", initiatorName: "Lena", amountFinal: false })).toBe(
      "Warten auf den Taxibeleg. Lena lädt ihn nach der Fahrt hoch.",
    );
    expect(riderStatusText({ status: "escalated", initiatorName: "Lena", amountFinal: false })).toBe(
      "Der Beleg ist da, den Betrag prüfen wir noch.",
    );
    expect(riderStatusText({ status: "resubmit_requested", initiatorName: "Lena", amountFinal: false })).toBe(
      "Wir haben Lena um ein besseres Foto gebeten.",
    );
    expect(plain(riderStatusText({ status: "settled", initiatorName: "Lena", amountFinal: true, refundedCents: 1294, refundStatus: "succeeded" })!)).toBe(
      "Abgerechnet. 12,94 € sind zurück auf deiner Karte (5 bis 10 Werktage).",
    );
    // review fix: only a confirmed refund is "zurück auf deiner Karte"
    expect(plain(riderStatusText({ status: "settled", initiatorName: "Lena", amountFinal: true, refundedCents: 1294, refundStatus: "pending" })!)).toBe(
      "Abgerechnet. 12,94 € sind auf dem Weg zurück auf deine Karte (5 bis 10 Werktage).",
    );
    for (const refundStatus of ["failed", "canceled", "blocked_chargeback"]) {
      expect(plain(riderStatusText({ status: "settled", initiatorName: "Lena", amountFinal: true, refundedCents: 1294, refundStatus })!)).toBe(
        "Abgerechnet. Deine Erstattung über 12,94 € verzögert sich. Wir kümmern uns darum und melden uns bei dir.",
      );
    }
    // review fix: after "kein Beleg" the rider is asked about the ride, not told a receipt is there
    expect(riderStatusText({ status: "escalated", initiatorName: "Lena", amountFinal: false, noReceiptHold: true })).toBe(
      "Der Beleg fehlt noch. Deine Zahlung liegt bis zur Abrechnung bei uns.",
    );
    expect(riderStatusText({ status: "executing", initiatorName: "Lena", amountFinal: true })).toBe("Wird gerade abgerechnet.");
  });

  it("settled money and past bookings", () => {
    const p = {
      status: "paid" as const,
      amount_cents: 4744,
      final_share_cents: 3000,
      final_fee_cents: 450,
      settlement_refund_cents: 1294,
      settlement_refund_status: "succeeded" as const,
    };
    expect(isSettledPayment(p)).toBe(true);
    expect(isSettledPayment({ ...p, settlement_refund_status: "pending" })).toBe(false);
    expect(isSettledPayment({ ...p, final_share_cents: null })).toBe(false);
    expect(plain(settledMoneyText(p))).toBe("47,44 € gezahlt, 12,94 € zurück");
    // E2E S6: what was charged, what came back, and the net cost (not "Gezahlt <net>, <refund> erstattet")
    expect(plain(receiptPastBookingText("cancelled_late", p)!)).toBe("Gezahlt 47,44 €, 12,94 € erstattet. Deine Kosten: 34,50 €.");
    expect(plain(receiptPastBookingText("cancelled_late", { ...p, amount_cents: 5520, final_share_cents: 3725, final_fee_cents: 559, settlement_refund_cents: 1236 })!))
      .toBe("Gezahlt 55,20 €, 12,36 € erstattet. Deine Kosten: 42,84 €.");
    expect(plain(receiptPastBookingText("no_show", { ...p, settlement_refund_status: "pending" })!))
      .toBe("Gezahlt 47,44 €, 12,94 € kommen zurück. Deine Kosten: 34,50 €.");
    expect(plain(receiptPastBookingText("no_show", { ...p, settlement_refund_cents: 0, settlement_refund_status: "none" })!))
      .toBe("Gezahlt 47,44 €. Deine Kosten: 34,50 €.");
    expect(plain(receiptPastBookingText("cancelled_late", { ...p, settlement_refund_cents: 0 }, { status: "succeeded", amount_cents: 518 })!))
      .toBe("Gezahlt 47,44 €, 5,18 € nachgezahlt. Deine Kosten: 34,50 €.");
    expect(plain(receiptPastBookingText("cancelled_late", { ...p, settlement_refund_cents: 0 }, { status: "action_required", amount_cents: 518 })!))
      .toBe("Gezahlt 47,44 €. Deine Kosten: 34,50 €. Nachzahlung offen: 5,18 €.");
    expect(receiptPastBookingText("no_show", null)).toBe("Abgerechnet wird nach dem Beleg.");
    expect(receiptPastBookingText("cancelled_free", p)).toBeNull();
  });

  it("badge and still-open", () => {
    expect(settlementBadge("pending_ride")).toBeNull();
    expect(settlementBadge("in_review")).toBe("Abrechnung läuft");
    expect(settlementBadge("settled")).toBe("Abgerechnet");
    expect(settlementStillOpen("approved")).toBe(true);
    expect(settlementStillOpen("settled")).toBe(false);
  });
});

describe("dashboard (F.8)", () => {
  it("actions and chips", () => {
    expect(actionLabel("upload_receipt")).toBe("Beleg hochladen");
    expect(actionLabel("check_receipt")).toBe("Passt der Beleg?");
    expect(actionLabel("attest_ride")).toBe("Fahrt bestätigen");
    expect(chipOf({ chip: "receipt_missing", due_at: null, amount_cents: null })).toEqual({ label: "Beleg fehlt", tone: "amber" });
    expect(chipOf({ chip: "resubmit_needed", due_at: null, amount_cents: null })?.tone).toBe("red");
    expect(chipOf({ chip: "payout_expected", due_at: "2026-12-16T07:56:00Z", amount_cents: 9000 })?.label).toBe(
      "Auszahlung voraussichtlich Mi, 16.12.",
    );
    expect(plain(chipOf({ chip: "paid_out", due_at: null, amount_cents: 9000 })!.label)).toBe("Ausgezahlt 90,00 €");
    expect(plain(chipOf({ chip: "refund_expected", due_at: null, amount_cents: 1294 })!.label)).toBe("Beleg da: 12,94 € zurück erwartet");
    expect(plain(chipOf({ chip: "refunded", due_at: null, amount_cents: 1294 })!.label)).toBe("Erstattet 12,94 €");
    expect(chipOf({ chip: null, due_at: null, amount_cents: null })).toBeNull();
  });
});

describe("amount input (F.4)", () => {
  it.each([
    ["150", 15000],
    ["150,00", 15000],
    ["150.50", 15050],
    ["150,5", 15050],
    ["1.234,56", 123456],
    ["1,234.56", 123456],
    ["1.500", 150000],
    [" 99,90 € ", 9990],
    ["0,99", 99],
  ])("%s -> %i cents", (input, cents) => {
    expect(parseEuroInput(input)).toBe(cents);
  });

  it.each(["", "abc", "1,2,3", "12,345", "15.05.0", "-5", "1.23.4"])("%s is rejected", (input) => {
    expect(parseEuroInput(input)).toBeNull();
  });
});

describe("photo checks (F.4 step 2)", () => {
  it("refuses small photos with an actionable text", () => {
    expect(() => checkMinSize(319, 1000)).toThrow(IMAGE_TOO_SMALL);
    expect(() => checkMinSize(320, 320)).not.toThrow();
  });
  it("caps the long edge at 2048 px", () => {
    expect(scaledSize(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(scaledSize(1000, 800)).toEqual({ width: 1000, height: 800 });
  });
  it("keeps the original's type", () => {
    expect(originalExtension({ type: "image/heic", name: "IMG_1.HEIC" })).toBe("heic");
    expect(originalExtension({ type: "", name: "beleg.JPEG" })).toBe("jpg");
    expect(originalExtension({ type: "image/gif", name: "x.gif" })).toBeNull();
  });
});

describe("admin shortcuts (F.7, WCAG 2.1.4)", () => {
  it("only outside text fields and only when switched on", () => {
    const input = document.createElement("input");
    const radio = document.createElement("input");
    radio.type = "radio";
    const div = document.createElement("div");
    expect(shortcutsAllowed(true, input)).toBe(false);
    expect(shortcutsAllowed(true, document.createElement("textarea"))).toBe(false);
    expect(shortcutsAllowed(true, radio)).toBe(true);
    expect(shortcutsAllowed(true, div)).toBe(true);
    expect(shortcutsAllowed(false, div)).toBe(false);
  });
});

describe("payout decoupling texts (section 7, amendment 9)", () => {
  it("a waiting refund names the day the rider's payment is settled at Stripe", () => {
    expect(plain(riderStatusText({
      status: "executing", initiatorName: "Lena", amountFinal: true,
      refundCents: 1294, refundWaiting: true, refundExpectedOn: "2026-12-25",
    })!)).toBe(
      "Wird abgerechnet. Deine Erstattung über 12,94 € ist unterwegs. Sie geht raus, sobald deine Zahlung bei Stripe " +
        "verbucht ist, voraussichtlich am Fr, 25.12. Danach siehst du sie nach 5 bis 10 Werktagen auf deiner Karte.",
    );
    expect(plain(riderStatusText({
      status: "settled", initiatorName: "Lena", amountFinal: true,
      refundedCents: 1294, refundStatus: "pending", refundWaiting: true, refundExpectedOn: "2026-12-25",
    })!)).toMatch(/^Abgerechnet\. Deine Erstattung über 12,94 € ist unterwegs\..*am Fr, 25\.12\./);
  });

  it("a waiting refund without a known day promises no date", () => {
    expect(plain(riderStatusText({
      status: "executing", initiatorName: "Lena", amountFinal: true, refundCents: 1294, refundWaiting: true,
    })!)).toBe(
      "Wird abgerechnet. Deine Erstattung über 12,94 € ist unterwegs und geht in den nächsten Tagen raus. " +
        "Danach siehst du sie nach 5 bis 10 Werktagen auf deiner Karte.",
    );
    expect(plain(refundWaitingText(1294, null))).not.toMatch(/voraussichtlich/);
  });

  it("a refund already created at Stripe reads as on its way, not as waiting", () => {
    expect(plain(riderStatusText({
      status: "executing", initiatorName: "Lena", amountFinal: true, refundCents: 1294, refundCreated: true,
    })!)).toBe("Wird abgerechnet. 12,94 € sind auf dem Weg zurück auf deine Karte (5 bis 10 Werktage).");
    // executing without a refund for this rider stays neutral
    expect(riderStatusText({ status: "executing", initiatorName: "Lena", amountFinal: true, refundCents: 0 })).toBe(
      "Wird gerade abgerechnet.",
    );
  });

  it("the initiator sees Stripe's release date, or no date at all", () => {
    expect(plain(initiatorPayoutLine({ amountCents: 11250, availableOn: "2026-12-25" })!)).toBe(
      "112,50 € sind an dein Auszahlungskonto bei Stripe überwiesen. Stripe gibt das Geld voraussichtlich am Fr, 25.12. " +
        "frei und zahlt es dann automatisch auf dein Bankkonto aus. Die Gutschrift dauert danach meist 1 bis 3 Werktage.",
    );
    expect(plain(initiatorPayoutLine({ amountCents: 11250, availableOn: null })!)).toBe(
      "112,50 € sind an dein Auszahlungskonto bei Stripe überwiesen. Stripe zahlt das Geld automatisch auf dein " +
        "Bankkonto aus. Die Gutschrift dauert meist 1 bis 3 Werktage.",
    );
    expect(initiatorPayoutLine({ amountCents: 0, availableOn: "2026-12-25" })).toBeNull();
  });

  it("review fix: on a ride with top-ups the line says it covers the bookings only", () => {
    // base transfers 135,00 EUR; "Ausgezahlt" above shows 150,00 EUR with the top-up part
    const line = plain(initiatorPayoutLine({ amountCents: 13500, availableOn: "2026-12-25", bookingsOnly: true })!);
    expect(line).toBe(
      "135,00 € aus den Buchungen deiner Mitfahrer sind an dein Auszahlungskonto bei Stripe überwiesen. Stripe gibt das " +
        "Geld voraussichtlich am Fr, 25.12. frei und zahlt es dann automatisch auf dein Bankkonto aus. Die Gutschrift " +
        "dauert danach meist 1 bis 3 Werktage. Den Anteil aus den Nachzahlungen überweisen wir getrennt, dazu bekommst " +
        "du eine eigene E-Mail.",
    );
    expect(plain(initiatorPayoutLine({ amountCents: 13500, bookingsOnly: true })!)).toContain("aus den Buchungen deiner Mitfahrer");
    expect(plain(initiatorPayoutLine({ amountCents: 13500, bookingsOnly: false })!)).not.toContain("Nachzahlungen");
  });

  it("no wrong promises and no dashes in the new texts", () => {
    const texts = [
      refundWaitingText(1294, "2026-12-25"),
      refundWaitingText(1294, null),
      initiatorPayoutLine({ amountCents: 11250, availableOn: "2026-12-25" })!,
      initiatorPayoutLine({ amountCents: 11250 })!,
      initiatorPayoutLine({ amountCents: 11250, availableOn: "2026-12-25", bookingsOnly: true })!,
      FIXED_PAYOUT_RELEASE_TEXT,
    ];
    for (const t of texts) {
      expect(t).not.toMatch(/[—–]/);
      expect(t).not.toMatch(/1-3 Werktage|weniger Werktage/);
      expect(t).not.toMatch(/\bSie\b(?! geht)|\bIhr(e|en)?\b/);
    }
  });
});

describe("copy rules", () => {
  it("no em dashes, no 'Sie', no 'bis zu 75 %' in the new texts", () => {
    const texts = [
      receiptLateCancelText(kiel, 1),
      receiptLateCancelText(null),
      bufferExplainer("Lena", 431),
      noShowDialogText("Lena"),
      createRideSummary({ from: "A", to: "B", richtpreisCents: 15000, seatShareCents: 3750, rCapCents: 16500 }),
      ...exampleRows(kiel, 1).map((r) => r.text),
    ];
    for (const t of texts) {
      expect(t).not.toMatch(/—/);
      expect(t).not.toMatch(/\bSie\b|\bIhr(e|en)?\b/);
      expect(t).not.toMatch(/bis zu 75/);
    }
  });
});
