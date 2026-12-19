// Regression tests for the copy and display defects of the live E2E of the
// democratic settlement (rules version 2), 2026-12-19.
import { describe, expect, it } from "vitest";
import {
  endSentence,
  formatDeadline,
  receiptPastBookingText,
  riderPriceLine,
  riderRefundLine,
  riderStatusText,
  riderTopupState,
  settledWithoutReceipt,
  topupStatusLabel,
  uploadPreviewText,
} from "@/lib/settlement-view";
import { showFreeSeats, showTaxiOrderCard, TAXI_CARD_GRACE_MS } from "@/lib/ride-visibility";
import type { MyTopupSummary } from "@/integrations/supabase/types";

const plain = (s: string) => s.replace(/\u00a0/g, " ");

const topup = (over: Partial<MyTopupSummary>): MyTopupSummary => ({
  id: "t1",
  amount_cents: 557,
  share_cents: 484,
  fee_cents: 73,
  status: "succeeded",
  due_at: null,
  paid_via: "off_session",
  payable: false,
  ...over,
});

describe("settled card shows the final amount and the top-up (E2E S2, S4, S5)", () => {
  const base = { status: "settled" as const, initiatorName: "Ina I.", amountFinal: true, refundedCents: 0 };

  it("paid top-up: final cost, no 'Vom Puffer wurde alles gebraucht'", () => {
    const text = plain(riderStatusText({ ...base, finalCents: 7457, topup: topup({}) })!);
    expect(text).toBe("Abgerechnet. Insgesamt kostet dich die Fahrt 74,57 €. Darin ist deine Nachzahlung über 5,57 € enthalten.");
    expect(text).not.toMatch(/Puffer/);
  });

  it("open top-up after the default: 'noch offen', never only 'Abgerechnet'", () => {
    for (const status of ["action_required", "defaulted"] as const) {
      expect(plain(riderStatusText({ ...base, finalCents: 5983, topup: topup({ status, amount_cents: 463, paid_via: null }) })!))
        .toBe("Abgerechnet. Insgesamt kostet dich die Fahrt 59,83 €. Deine Nachzahlung über 4,63 € ist noch offen.");
    }
    expect(plain(riderStatusText({ ...base, finalCents: 5983, topup: topup({ status: "scheduled", paid_via: null }) })!))
      .toBe("Abgerechnet. Insgesamt kostet dich die Fahrt 59,83 €. Deine Nachzahlung über 5,57 € buchen wir noch nach.");
  });

  it("waived top-up and the plain cases", () => {
    expect(plain(riderStatusText({ ...base, topup: topup({ status: "waived" }) })!))
      .toBe("Abgerechnet. Vom Puffer wurde alles gebraucht. Die Nachzahlung über 5,57 € musst du nicht zahlen.");
    expect(plain(riderStatusText({ ...base, finalCents: 5520 })!))
      .toBe("Abgerechnet. Insgesamt kostet dich die Fahrt 55,20 €. Vom Puffer wurde alles gebraucht, es kommt nichts zurück.");
    expect(plain(riderStatusText({ ...base, finalCents: 3450, refundedCents: 1294, refundStatus: "succeeded" })!))
      .toBe("Abgerechnet. Insgesamt kostet dich die Fahrt 34,50 €. 12,94 € sind zurück auf deiner Karte (5 bis 10 Werktage).");
    // No final amount known: unchanged short text
    expect(riderStatusText({ ...base })).toBe("Abgerechnet. Vom Puffer wurde alles gebraucht, es kommt nichts zurück.");
  });

  it("approved card: no '0,00 € zurück'", () => {
    expect(plain(riderRefundLine(0))).toBe("Vom Puffer wird voraussichtlich alles gebraucht, es kommt nichts zurück");
    expect(plain(riderRefundLine(920))).toBe("Du bekommst voraussichtlich 9,20 € zurück");
  });
});

describe("no-receipt settlement (E2E S6)", () => {
  it("says 'Abgerechnet ohne Beleg', not 'Taxipreis laut Beleg'", () => {
    const line = plain(riderPriceLine({ withoutReceipt: true, receiptTotalCents: null, sharedCents: 14900, countedCents: 14900, capped: false }));
    expect(line).toBe("Abgerechnet ohne Beleg: verteilt 149,00 €");
    expect(line).not.toMatch(/laut Beleg/);
    expect(plain(riderPriceLine({ withoutReceipt: false, receiptTotalCents: null, sharedCents: 14900, countedCents: 14900, capped: false })))
      .toBe("Taxipreis laut Beleg: 149,00 €");
    expect(plain(riderPriceLine({ withoutReceipt: false, receiptTotalCents: 27200, sharedCents: 27200, countedCents: 24000, capped: true })))
      .toBe("Taxipreis laut Beleg: 272,00 €, verteilt: 240,00 €");
  });

  it("uses the server flag, else the missing receipt", () => {
    expect(settledWithoutReceipt({ settled_without_receipt: true }, [{}])).toBe(true);
    expect(settledWithoutReceipt({ settled_without_receipt: false }, [])).toBe(false);
    expect(settledWithoutReceipt({}, [])).toBe(true);
    expect(settledWithoutReceipt(null, [{}])).toBe(false);
  });

  it("hold text: 'Spätestens am … rechnen wir ab', never 'spätestens nach dem'", () => {
    const text = riderStatusText({
      status: "no_receipt_hold", initiatorName: "Ina", amountFinal: false, backstopAt: "2026-12-24T09:00:00Z",
    })!;
    expect(text).toBe(
      "Der Beleg fehlt noch. Deine Zahlung liegt bis zur Abrechnung bei uns. Spätestens am 24.12. rechnen wir ab. Was dir zusteht, kommt danach automatisch zurück.",
    );
    expect(text).not.toMatch(/spätestens nach dem/);
  });

  it("late cancel: what was paid, what came back, net cost", () => {
    const p = {
      status: "paid" as const, amount_cents: 5520, final_share_cents: 3725, final_fee_cents: 559,
      settlement_refund_cents: 1236, settlement_refund_status: "succeeded" as const,
    };
    expect(plain(receiptPastBookingText("cancelled_late", p)!)).toBe("Gezahlt 55,20 €, 12,36 € erstattet. Deine Kosten: 42,84 €.");
  });
});

describe("abbreviated initiator name (E2E S5)", () => {
  it("never ends in '..'", () => {
    expect(`Den Rest trägt ${endSentence("Ina I.")}`).toBe("Den Rest trägt Ina I.");
    expect(`Den Rest trägt ${endSentence("Ina")}`).toBe("Den Rest trägt Ina.");
    expect(endSentence("der Initiator")).toBe("der Initiator.");
  });
});

describe("top-up page and box (E2E S3, S4)", () => {
  it("badge follows the status", () => {
    expect(topupStatusLabel("action_required")).toBe("Offen");
    expect(topupStatusLabel("defaulted")).toBe("Offen");
    expect(topupStatusLabel("succeeded")).toBe("Bezahlt");
    expect(topupStatusLabel("waived")).toBe("Entfällt");
    expect(topupStatusLabel("canceled")).toBe("Entfällt");
    expect(topupStatusLabel("scheduled")).toBe("Wird nachgebucht");
  });

  it("'Nachgebucht' only when we charged the card", () => {
    expect(riderTopupState({ topup: topup({ paid_via: "off_session" }) })!.title).toBe("Nachgebucht");
    const link = riderTopupState({ topup: topup({ paid_via: "checkout", amount_cents: 463 }) })!;
    expect(link.title).toBe("Nachzahlung bezahlt");
    expect(plain(link.text)).toBe("Danke, deine Nachzahlung über 4,63 € ist da.");
    expect(riderTopupState({ topup: topup({ paid_via: "out_of_band" }) })!.title).toBe("Nachzahlung bezahlt");
  });

  it("deadlines carry the time with 'Uhr'", () => {
    expect(formatDeadline("2026-12-26T10:19:00Z")).toBe("Sa, 26.12., 11:19 Uhr");
    const state = riderTopupState({
      topup: topup({ status: "action_required", paid_via: null, due_at: "2026-12-26T10:19:00Z", payable: true }),
    })!;
    expect(plain(state.text)).toBe("Die Nachbuchung von deiner Zahlungsart hat nicht geklappt. Bitte zahl 5,57 € bis Sa, 26.12., 11:19 Uhr.");
  });
});

describe("upload preview names amounts per seat (E2E S1)", () => {
  it("says 'pro Platz', not 'je' (bookings can have several persons)", () => {
    const below = plain(uploadPreviewText({ sharedCents: 12000, countedCents: 12000, seatShareCents: 3000, payoutCents: 9000, riderRefundCents: 2070, democratic: true }));
    expect(below).toContain("Deine Mitfahrer bekommen pro Platz 20,70 € zurück.");
    expect(below).not.toMatch(/\bje\b/);
    const above = plain(uploadPreviewText({
      sharedCents: 21000, countedCents: 21000, seatShareCents: 5250, payoutCents: 15750, riderRefundCents: 0, democratic: true,
      riderTopupCents: 518, payoutNowCents: 14400, payoutPerSeatLaterCents: 450,
    }));
    expect(above).toContain("und pro Platz 4,50 € mehr, sobald die Nachzahlungen da sind.");
    expect(above).toContain("Deine Mitfahrer zahlen pro Platz 5,18 € nach.");
  });
});

describe("ride page after departure (E2E S1, S6)", () => {
  const dep = "2026-12-19T08:00:00Z";
  const at = (iso: string) => new Date(iso).getTime();

  it("'Taxi bestellen' only for a running ride until shortly after departure", () => {
    const base = { status: "locked", departureAt: dep, activeMember: true, hasCompanies: true };
    expect(showTaxiOrderCard({ ...base, now: at("2026-12-19T07:00:00Z") })).toBe(true);
    expect(showTaxiOrderCard({ ...base, now: at(dep) + TAXI_CARD_GRACE_MS - 1 })).toBe(true);
    expect(showTaxiOrderCard({ ...base, now: at(dep) + TAXI_CARD_GRACE_MS })).toBe(false);
    expect(showTaxiOrderCard({ ...base, status: "completed", now: at("2026-12-19T07:00:00Z") })).toBe(false);
    expect(showTaxiOrderCard({ ...base, status: "cancelled", now: at("2026-12-19T07:00:00Z") })).toBe(false);
    expect(showTaxiOrderCard({ ...base, activeMember: false, now: at("2026-12-19T07:00:00Z") })).toBe(false);
    expect(showTaxiOrderCard({ ...base, hasCompanies: false, now: at("2026-12-19T07:00:00Z") })).toBe(false);
  });

  it("free seats only while a seat can still be booked", () => {
    const before = at("2026-12-19T07:00:00Z");
    expect(showFreeSeats({ status: "open", departureAt: dep, seatsLeft: 2, now: before })).toBe(true);
    expect(showFreeSeats({ status: "locked", departureAt: dep, seatsLeft: 2, now: before })).toBe(true);
    expect(showFreeSeats({ status: "open", departureAt: dep, seatsLeft: 0, now: before })).toBe(false);
    expect(showFreeSeats({ status: "open", departureAt: dep, seatsLeft: 2, now: at(dep) + 1 })).toBe(false);
    expect(showFreeSeats({ status: "completed", departureAt: dep, seatsLeft: 2, now: before })).toBe(false);
  });
});

describe("labels in the page sources (E2E S2, S5)", async () => {
  const { readFileSync } = await import("node:fs");
  it("the no-show action reads as an action, not as a status", () => {
    const page = readFileSync("src/pages/RideDetail.tsx", "utf8");
    expect(page).toContain("<UserX /> Als nicht erschienen markieren");
    expect(page).not.toMatch(/<UserX \/> Nicht erschienen\s*</);
  });
  it("the rider card ends the initiator's name without a double period", () => {
    const card = readFileSync("src/components/settlement/SettlementCard.tsx", "utf8");
    expect(card).not.toMatch(/Den Rest trägt \{initiatorName\}\./);
    expect(card).toMatch(/Den Rest trägt \{endSentence\(initiatorName\)\}/);
  });
});
