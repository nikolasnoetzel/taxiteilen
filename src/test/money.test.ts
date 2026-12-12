import { describe, expect, it } from "vitest";
import { moneyOutcome, type MoneyOutcome } from "@/lib/money";
import type { MembershipStatus, PaymentRow, PaymentStatus } from "@/integrations/supabase/types";

// Every payment status (plus "no payment row") × every membership status.
// Typed as Records, so a new status in types.ts fails the type check until it
// is added here.
const N: MoneyOutcome = "none";
const P: MoneyOutcome = "paid";
const R: MoneyOutcome = "refunded";
const K: MoneyOutcome = "kept";
const B: MoneyOutcome = "processing"; // "wird gerade verbucht"

type Row = Record<MembershipStatus, MoneyOutcome>;
const row = (live: MoneyOutcome, gone: MoneyOutcome): Row => ({
  pending_payment: live,
  active: live,
  cancelled_free: gone,
  cancelled_late: gone,
  no_show: gone,
  expired: gone,
});

const expected: Record<PaymentStatus | "no_row", Row> = {
  // Nothing was charged, whatever happened to the seat
  no_row: row(N, N),
  requires_payment: row(N, N),
  failed: row(N, N),
  // Back on the card: also after a dissolve or a won dispute (membership keeps cancelled_late / no_show)
  refunded: row(R, R),
  // Retained by the cancellation rules
  retained: row(K, K),
  // Charged: the seat is live, or the refund / retention is still being booked
  paid: row(P, B),
  // Paid out to the initiator: still "paid" for a live seat, "kept" once the seat is gone
  transferred: row(P, K),
  transfer_failed: row(P, K),
};

describe("moneyOutcome", () => {
  for (const [payment, byMembership] of Object.entries(expected)) {
    for (const [membership, outcome] of Object.entries(byMembership)) {
      it(`${payment} × ${membership} → ${outcome}`, () => {
        const paymentRow = payment === "no_row" ? null : { status: payment as PaymentStatus };
        expect(moneyOutcome(membership as MembershipStatus, paymentRow)).toBe(outcome);
      });
    }
  }

  it("covers all 48 combinations", () => {
    const cases = Object.values(expected).reduce((n, r) => n + Object.keys(r).length, 0);
    expect(cases).toBe(8 * 6);
  });

  it("takes the full payment row the pages pass in", () => {
    const full: PaymentRow = {
      id: "p1",
      membership_id: "m1",
      ride_group_id: "g1",
      user_id: "u1",
      stripe_checkout_session_id: "cs_1",
      stripe_payment_intent_id: "pi_1",
      stripe_charge_id: "ch_1",
      share_cents: 2000,
      fee_cents: 300,
      buffer_cents: 0,
      amount_cents: 2300,
      currency: "eur",
      status: "paid" as const,
      stripe_refund_id: null,
      paid_at: "2026-12-01T10:00:00Z",
      refunded_at: null,
      created_at: "2026-12-01T09:55:00Z",
      updated_at: "2026-12-01T10:00:00Z",
      // Beleg-Abrechnung: Festpreis-Zahlungen lassen diese Spalten leer
      final_share_cents: null,
      final_fee_cents: null,
      settlement_refund_cents: null,
      prior_refunded_cents: null,
      platform_absorbed_cents: null,
      resold_persons: null,
      settlement_refund_status: null,
      stripe_settlement_refund_id: null,
      settlement_refunded_at: null,
      last_refund_event_at: null,
      out_of_band_paid_cents: null,
      card_fingerprint: null,
      tos_accepted_via_checkout: null,
    };
    expect(moneyOutcome("active", full)).toBe("paid");
    expect(moneyOutcome("cancelled_free", full)).toBe("processing");
  });
});
