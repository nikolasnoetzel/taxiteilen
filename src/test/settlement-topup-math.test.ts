// Democratic settlement (rules version 2, owner decisions 17.12.2026): buffer
// 20 %, the real fare split equally over all seats up to R_max, a
// Nachbelastung (top-up) above the cap with 15 % fee on the extra share, the
// worked Kiel example (Richtpreis 160 EUR, 4 seats), the money-conservation
// properties extended to top-ups, the top-up state machine and the pure
// helpers of the top-up path (error classes, cron plan, mandate, funding,
// reconciliation, Checkout).
import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_ONLY_TOPUP_TRANSITIONS,
  SETTLEMENT_BUFFER_PCT,
  SETTLEMENT_RULES_VERSION,
  TOPUP_MAX_PCT,
  TOPUP_MIN_CENTS,
  TOPUP_STATUSES,
  TOPUP_TRANSITIONS,
  advanceAmount,
  aboveCapExampleFare,
  canTopupTransition,
  ceilDiv,
  countedFare,
  divRound,
  exampleRows,
  finalCharge,
  finalSeatShare,
  maxTopup,
  maxTotal,
  outcomeAt,
  planRideSettlement,
  rulesVersionOf,
  settlementTerms,
  topupTransferredCents,
  upfrontCharge,
  type SettlementBooking,
} from "../../supabase/functions/_shared/settlement";
import { classifyTopupError, descriptorSuffix, offSessionKey, topupStatusOfIntent } from "../../supabase/functions/_shared/stripe-topup";
import { planTopupTick } from "../../supabase/functions/_shared/settlement-topup-cron";
import { isTopupObject, mandateFields } from "../../supabase/functions/_shared/stripe-topup-webhook";
import { baseShareCents, needsPlatformFunding } from "../../supabase/functions/_shared/stripe-settlement";
import { reconcilePayment, reconcileTopup, type ReconcileTopupInput } from "../../supabase/functions/_shared/reconcile-settlement";
import { checkoutContent } from "../../supabase/functions/_shared/stripe-checkout";
import { ENDPOINTS } from "../../scripts/stripe-bootstrap.mjs";

vi.stubGlobal("Deno", { env: { get: () => undefined } });

function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  return { next, int };
}

// Kiel <-> Hamburg Airport: Richtpreis 160 EUR, 4 seats, buffer 20 %.
const KIEL = settlementTerms(16000, 4);

describe("defaults of new rides (owner decision 1)", () => {
  it("buffer 20 %, rules version 2, top-up limit 150 %, minimum 0,50 EUR", () => {
    expect(SETTLEMENT_BUFFER_PCT).toBe(20);
    expect(SETTLEMENT_RULES_VERSION).toBe(2);
    expect(TOPUP_MAX_PCT).toBe(150);
    expect(TOPUP_MIN_CENTS).toBe(50);
    expect(KIEL.rulesVersion).toBe(2);
  });

  it("rows without a rules version are version 1 (rides created before)", () => {
    expect(rulesVersionOf(null)).toBe(1);
    expect(rulesVersionOf(undefined)).toBe(1);
    expect(rulesVersionOf(1)).toBe(1);
    expect(rulesVersionOf("2")).toBe(2);
    expect(rulesVersionOf(2)).toBe(2);
  });
});

describe("Kiel worked example (Richtpreis 160 EUR, 4 seats, buffer 20 %)", () => {
  it("terms: share 40,00, cap 192 EUR, limit 240 EUR", () => {
    expect(KIEL).toMatchObject({ richtpreisCents: 16000, seats: 4, seatShareCents: 4000, rCapCents: 19200, seatCapCents: 4800, rMaxCents: 24000 });
  });

  it("today: share 40,00 + fee 6,00 + buffer 9,20 = 55,20 per person", () => {
    expect(upfrontCharge(KIEL, 1)).toEqual({ share_cents: 4000, fee_cents: 600, buffer_cents: 920, amount_cents: 5520 });
    expect(upfrontCharge(KIEL, 2)).toEqual({ share_cents: 8000, fee_cents: 1200, buffer_cents: 1840, amount_cents: 11040 });
  });

  it.each([
    [12000, 3000, 450, 2070, 0],
    [16000, 4000, 600, 920, 0],
    [19200, 4800, 720, 0, 0],
    [21000, 5250, 788, 0, 518],
    [24000, 6000, 900, 0, 1380],
  ])("fare %i: seat %i, fee %i, back %i, extra %i", (F, seat, fee, back, extra) => {
    const o = outcomeAt(KIEL, 1, F);
    expect([o.seatShareCents, o.feeCents, o.refundCents, o.topupCents]).toEqual([seat, fee, back, extra]);
    expect(o.totalCents).toBe(seat + fee);
  });

  it("210 EUR: the extra 5,18 is 4,50 share and 0,68 fee", () => {
    const o = outcomeAt(KIEL, 1, 21000);
    expect([o.topupShareCents, o.topupFeeCents]).toEqual([450, 68]);
    // the initiator's own seat bears its equal part: 4 x 52,50 = 210,00
    expect(o.seatShareCents * KIEL.seats).toBe(21000);
  });

  it("above 240 EUR only 240 EUR are split; at most 69,00 in total, 13,80 extra", () => {
    const o = outcomeAt(KIEL, 1, 25000);
    expect(o.countedCents).toBe(24000);
    expect(o.aboveLimit).toBe(true);
    expect(maxTotal(KIEL, 1)).toBe(6900);
    expect(maxTopup(KIEL, 1)).toBe(1380);
    expect(maxTopup(KIEL, 2)).toBe(2760);
  });

  it("example table: 120 / 160 / 192 and the above-cap row at 210 EUR", () => {
    expect(aboveCapExampleFare(KIEL)).toBe(21000);
    const rows = exampleRows(KIEL);
    expect(rows.map((r) => [r.kind, r.fareCents])).toEqual([["below", 12000], ["richtpreis", 16000], ["cap", 19200], ["above_cap", 21000]]);
    expect(rows.map((r) => r.refundCents)).toEqual([2070, 920, 0, 0]);
    expect(rows[3].topupCents).toBe(518);
  });

  it("v1 rides keep the cap: no top-up, no above-cap row", () => {
    const v1 = settlementTerms(16000, 4, 15, 10, { rulesVersion: 1 });
    expect(v1.rMaxCents ?? null).toBeNull();
    expect(aboveCapExampleFare(v1)).toBeNull();
    expect(countedFare(21000, v1)).toBe(17600);
    expect(maxTopup(v1, 1)).toBe(0);
  });
});

describe("finalCharge v2", () => {
  it("below the minimum the platform waives the top-up", () => {
    const amount = upfrontCharge(KIEL, 1).amount_cents;
    // F = 19 300: seat 48,25, fee 7,24, total 55,49 -> 0,29 below the minimum
    const c = finalCharge({ amountCents: amount, seatShareCents: finalSeatShare(19300, 4), persons: 1, feePct: 15, seatCapCents: 4800 });
    expect(c.topup_cents).toBe(0);
    expect(c.topup_waived_cents).toBe(29);
    expect(c.platform_absorbed_cents).toBe(29);
  });

  it("a top-up cap (the amount the rider was told) drops the fee part first", () => {
    const c = finalCharge({
      amountCents: 5520, seatShareCents: 5250, persons: 1, feePct: 15, seatCapCents: 4800, topupCapCents: 460,
    });
    expect([c.topup_cents, c.topup_share_cents, c.topup_fee_cents, c.topup_waived_cents]).toEqual([460, 450, 10, 58]);
  });

  it("needs the seat cap above the cap (never guesses the fee split)", () => {
    expect(() => finalCharge({ amountCents: 5520, seatShareCents: 5250, persons: 1, feePct: 15 })).toThrow(/seatCapCents/);
  });

  it("ceilDiv rounds up (the platform never keeps a rounding cent from the initiator)", () => {
    expect(ceilDiv(10001, 4)).toBe(2501);
    expect(finalSeatShare(10001, 4)).toBe(2501);
    expect(finalSeatShare(10001, 4, 1)).toBe(2500);
  });
});

describe("money conservation with top-ups (property, 3000 random rides)", () => {
  it("identity, non-negative parts, fee only on the real share, nobody above the maximum", () => {
    const r = prng(1712);
    for (let i = 0; i < 3000; i++) {
      const R = r.int(2000, 40000);
      const N = r.int(2, 8);
      const terms = settlementTerms(R, N);
      const I = r.int(1, N - 1);
      const bookings: SettlementBooking[] = [];
      let persons = 0;
      while (persons < N - I) {
        const p = r.int(1, Math.min(2, N - I - persons));
        const charge = upfrontCharge(terms, p);
        bookings.push({ id: `b${bookings.length}`, persons: p, kind: "active", amountCents: charge.amount_cents, priorRefundedCents: r.next() < 0.1 ? r.int(1, 500) : 0 } as SettlementBooking);
        persons += p;
        if (r.next() < 0.3) break;
      }
      const F = r.int(Math.floor(R * 0.5), Math.floor(R * 1.8));
      const plan = planRideSettlement({ terms, initiatorPersons: I, sharedFareCents: F, bookings });
      const counted = Math.min(F, terms.rMaxCents!);
      expect(plan.countedFareCents).toBe(counted);
      expect(plan.seatShareCents).toBe(ceilDiv(counted, N));
      // all seats together pay at least the counted fare and less than one cent per seat more
      expect(plan.seatShareCents * N - counted).toBeGreaterThanOrEqual(0);
      expect(plan.seatShareCents * N - counted).toBeLessThan(N);
      let topups = 0;
      for (const b of plan.bookings) {
        const src = bookings.find((x) => x.id === b.id)!;
        const topup = b.topup_cents ?? 0;
        const prior = src.priorRefundedCents ?? 0;
        expect(b.final_share_cents + b.final_fee_cents + b.settlement_refund_cents + prior
          - b.platform_absorbed_cents - topup).toBe(src.amountCents);
        for (const v of [b.final_share_cents, b.final_fee_cents, b.settlement_refund_cents, b.platform_absorbed_cents, topup]) {
          expect(v).toBeGreaterThanOrEqual(0);
        }
        expect((b.topup_share_cents ?? 0) + (b.topup_fee_cents ?? 0)).toBe(topup);
        expect(b.final_fee_cents).toBe(divRound(plan.seatShareCents * src.persons * 15, 100));
        // what the booking costs in the end never exceeds the maximum named at checkout
        expect(src.amountCents + topup - b.settlement_refund_cents - prior).toBeLessThanOrEqual(maxTotal(terms, src.persons));
        expect(topup).toBeLessThanOrEqual(maxTopup(terms, src.persons));
        if (topup > 0) expect(b.settlement_refund_cents).toBe(0);
        if (F <= terms.rCapCents) expect(topup).toBe(0);
        topups += topup;
      }
      expect(plan.topupTotalCents ?? 0).toBe(topups);
    }
  });
});

describe("top-up state machine (D.1)", () => {
  it("matches the design edges; succeeded, waived and canceled are terminal", () => {
    expect([...TOPUP_STATUSES].sort()).toEqual(["action_required", "canceled", "defaulted", "processing", "scheduled", "succeeded", "waived"]);
    expect(TOPUP_TRANSITIONS.scheduled).toEqual(["processing", "succeeded", "action_required", "canceled"]);
    expect(TOPUP_TRANSITIONS.processing).toEqual(["succeeded", "action_required"]);
    expect(TOPUP_TRANSITIONS.defaulted).toEqual(["succeeded", "waived"]);
    for (const s of ["succeeded", "waived", "canceled"] as const) expect(TOPUP_TRANSITIONS[s]).toEqual([]);
  });

  it("only an admin moves action_required back to scheduled", () => {
    expect(ADMIN_ONLY_TOPUP_TRANSITIONS).toEqual([["action_required", "scheduled"]]);
    expect(canTopupTransition("action_required", "scheduled", "admin")).toBe(true);
    expect(canTopupTransition("action_required", "scheduled", "cron")).toBe(false);
    expect(canTopupTransition("action_required", "scheduled", "webhook")).toBe(false);
    expect(canTopupTransition("succeeded", "action_required", "webhook")).toBe(false);
    expect(canTopupTransition("defaulted", "succeeded", "webhook")).toBe(true);
  });
});

describe("off-session charge helpers (C.2)", () => {
  it("classifies Stripe errors", () => {
    expect(classifyTopupError({ type: "StripeConnectionError" }).kind).toBe("transient");
    expect(classifyTopupError({ type: "StripeAPIError", statusCode: 500 }).kind).toBe("transient");
    expect(classifyTopupError({ type: "StripeInvalidRequestError", code: "resource_missing" })).toMatchObject({ kind: "no_saved_method", failureCode: "no_saved_method" });
    const auth = classifyTopupError({ type: "StripeCardError", code: "authentication_required", raw: { payment_intent: { id: "pi_x" } } });
    expect(auth).toMatchObject({ kind: "action_required", failureCode: "authentication_required", paymentIntentId: "pi_x" });
    expect(classifyTopupError({ type: "StripeCardError", code: "card_declined", decline_code: "insufficient_funds" }).declineCode).toBe("insufficient_funds");
    // never free text from Stripe in our columns
    expect(classifyTopupError({ type: "StripeCardError", code: "Card declined!" }).failureCode).toBe("card_declined");
    expect(classifyTopupError({ type: "StripeInvalidRequestError", code: "parameter_invalid_integer" }).kind).toBe("unknown");
  });

  it("maps PaymentIntent states, keys and the statement suffix", () => {
    expect(topupStatusOfIntent({ status: "succeeded" })).toBe("succeeded");
    expect(topupStatusOfIntent({ status: "processing" })).toBe("processing");
    expect(topupStatusOfIntent({ status: "requires_action" })).toBe("action_required");
    expect(topupStatusOfIntent({ status: "requires_payment_method" })).toBe("action_required");
    expect(topupStatusOfIntent({ status: "canceled" })).toBeNull();
    expect(offSessionKey("t1", 1)).toBe("topup-t1-offsession-1");
    expect(offSessionKey("t1", 0)).toBe("topup-t1-offsession-1");
    // E2E fix: the suffix no longer depends on an account prefix no caller
    // knew (it was never sent); every card top-up carries it.
    expect(descriptorSuffix()).toBe("NACHZAHLUNG");
    expect(descriptorSuffix("card")).toBe("NACHZAHLUNG");
    expect(descriptorSuffix(null)).toBe("NACHZAHLUNG");
    expect(descriptorSuffix("sepa_debit")).toBeNull();
    expect(descriptorSuffix("link")).toBeNull();
  });

  it("recognizes our top-up objects by metadata", () => {
    expect(isTopupObject({ metadata: { kind: "settlement_topup", topup_id: "t1" } })).toBe(true);
    expect(isTopupObject({ metadata: { kind: "settlement" } })).toBe(false);
    expect(isTopupObject(null)).toBe(false);
  });
});

describe("mandate from the booking PaymentIntent (amendment 12)", () => {
  const pm = (over: Record<string, unknown> = {}) => ({
    id: "pm_1", type: "card", customer: "cus_1", allow_redisplay: "unspecified",
    card: { brand: "visa", last4: "4242", wallet: { type: "apple_pay" } }, ...over,
  });

  it("usable only when saved for off-session use on this customer (Apple Pay and Google Pay too)", () => {
    const ok = mandateFields({ setup_future_usage: "off_session", payment_method: pm() as never }, "cus_1");
    expect(ok.usable).toBe(true);
    expect(ok.fields).toMatchObject({ stripe_payment_method_id: "pm_1", wallet: "apple_pay", card_brand: "visa", card_last4: "4242", pm_saved_before: false });
    const gpay = mandateFields({ setup_future_usage: "off_session", payment_method: pm({ card: { brand: "mastercard", last4: "1111", wallet: { type: "google_pay" } } }) as never }, "cus_1");
    expect(gpay.usable).toBe(true);
    expect(gpay.fields.wallet).toBe("google_pay");
  });

  it("not usable without setup_future_usage, on another customer or without a method", () => {
    expect(mandateFields({ setup_future_usage: null, payment_method: pm() as never }, "cus_1").usable).toBe(false);
    expect(mandateFields({ setup_future_usage: "off_session", payment_method: pm({ customer: "cus_2" }) as never }, "cus_1").usable).toBe(false);
    const none = mandateFields({ setup_future_usage: "off_session", payment_method: "pm_1" as never }, "cus_1");
    expect(none.usable).toBe(false);
    expect(none.fields.stripe_payment_method_id).toBeNull();
  });
});

describe("cron plan of a top-up (D2.D2)", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const base = {
    status: "action_required" as const, action_required_at: "2026-12-14T12:00:00Z", due_at: "2026-12-21T12:00:00Z",
    reminders_sent: 0, dispute_status: "none" as const, share_cents: 450,
  };
  const cfg = { reminderDays: [2, 6], advanceEnabled: true };

  it("reminders on day 2 and 6, the default at the deadline (not while a link session is open)", () => {
    expect(planTopupTick({ ...base, action_required_at: "2026-12-19T12:00:00Z" }, [], now, cfg)).toEqual([]);
    expect(planTopupTick({ ...base, action_required_at: "2026-12-18T00:00:00Z" }, [], now, cfg)).toEqual(["reminder_1"]);
    expect(planTopupTick(base, [], now, cfg)).toEqual(["reminder_2"]);
    expect(planTopupTick({ ...base, reminders_sent: 2 }, [], now, cfg)).toEqual([]);
    const late = new Date("2026-12-21T12:00:01Z");
    expect(planTopupTick({ ...base, reminders_sent: 2 }, [], late, cfg)).toEqual(["default"]);
    expect(planTopupTick({ ...base, reminders_sent: 2, checkoutOpenUntil: "2026-12-21T12:30:00Z" }, [], late, cfg)).toEqual([]);
  });

  // AGB § 5 Abs. 10: an open objection, report or chargeback holds the
  // deadline (no reminder, no default, so no warning); once it is decided
  // the deadline starts anew.
  it("an open objection, report or chargeback holds the deadline; it starts anew after the decision", () => {
    const late = new Date("2026-12-21T12:00:01Z");
    for (const blocker of ["objection_open", "ride_disputed", "booking_chargeback", "topup_disputed"]) {
      expect(planTopupTick({ ...base, reminders_sent: 2, blocker }, [], late, cfg)).toEqual([]);
      expect(planTopupTick({ ...base, blocker }, [], now, cfg)).toEqual([]);
      expect(planTopupTick({ ...base, blocker, deadlineHeld: true }, [], late, cfg)).toEqual([]);
    }
    expect(planTopupTick({ ...base, reminders_sent: 2, deadlineHeld: true }, [], late, cfg)).toEqual(["restart_deadline"]);
    expect(planTopupTick({ ...base, deadlineHeld: true }, [], now, cfg)).toEqual(["restart_deadline"]);
    // other states ignore the hold (a paid or waived top-up has no deadline)
    expect(planTopupTick({ ...base, status: "succeeded", blocker: "objection_open" }, [], now, cfg)).toEqual(["transfer_share"]);
    expect(planTopupTick({ ...base, status: "waived", deadlineHeld: true }, [], now, cfg)).toEqual(["transfer_waive"]);
  });

  it("defaulted: the advance once (OWNER QUESTION key), never when disabled", () => {
    const d = { ...base, status: "defaulted" as const };
    expect(planTopupTick(d, [], now, cfg)).toEqual(["advance"]);
    expect(planTopupTick(d, [], now, { ...cfg, advanceEnabled: false })).toEqual([]);
    expect(planTopupTick(d, [{ kind: "advance", amount_cents: 450, status: "pending" }], now, cfg)).toEqual([]);
  });

  it("succeeded: the share, not while a dispute is open; waived: the platform pays the rest", () => {
    const s = { ...base, status: "succeeded" as const };
    expect(planTopupTick(s, [], now, cfg)).toEqual(["transfer_share"]);
    expect(planTopupTick({ ...s, dispute_status: "open" }, [], now, cfg)).toEqual([]);
    expect(planTopupTick(s, [{ kind: "share", amount_cents: 450, status: "paid" }], now, cfg)).toEqual([]);
    expect(planTopupTick(s, [{ kind: "advance", amount_cents: 300, status: "paid" }], now, cfg)).toEqual(["transfer_share"]);
    expect(planTopupTick({ ...base, status: "waived" }, [], now, cfg)).toEqual(["transfer_waive"]);
  });

  it("transfers count paid and pending; failed ones never", () => {
    expect(topupTransferredCents([
      { kind: "share", amount_cents: 200, status: "paid" },
      { kind: "advance", amount_cents: 100, status: "pending" },
      { kind: "share", amount_cents: 999, status: "failed" },
    ])).toBe(300);
    expect(advanceAmount(450, 300)).toBe(300);
    expect(advanceAmount(450, 0)).toBe(0);
  });
});

describe("base transfer and platform funding (amendment 16)", () => {
  it("v2: the base is final share minus top-up share; funding only after a manual refund", () => {
    expect(baseShareCents({ final_share_cents: 5250, topup_share_cents: 450 })).toBe(4800);
    expect(baseShareCents({ final_share_cents: 4000, topup_share_cents: null })).toBe(4000);
    expect(needsPlatformFunding({ topup_cents: 518, prior_refunded_cents: 0, platform_absorbed_cents: 29 })).toBe(false);
    expect(needsPlatformFunding({ topup_cents: 0, prior_refunded_cents: 100, platform_absorbed_cents: 0 })).toBe(true);
    expect(needsPlatformFunding({ topup_cents: null, prior_refunded_cents: 0, platform_absorbed_cents: 569 })).toBe(true);
    expect(needsPlatformFunding({ topup_cents: null, prior_refunded_cents: 0, platform_absorbed_cents: 0 })).toBe(false);
  });
});

describe("reconciliation with top-ups (D.9)", () => {
  it("the payment identity includes topup_cents; the base transfer excludes the top-up share", () => {
    const issues = reconcilePayment({
      payment: {
        id: "p", ride_group_id: "r", status: "transferred", amount_cents: 5520, stripe_charge_id: "ch",
        final_share_cents: 5250, final_fee_cents: 788, settlement_refund_cents: 0, prior_refunded_cents: 0,
        platform_absorbed_cents: 0, settlement_refund_status: "none", out_of_band_paid_cents: null,
        topup_cents: 518, topup_share_cents: 450,
      },
      refunds: [],
      transfer: { amount_cents: 4800, status: "paid" },
      nettedCents: 0,
    });
    expect(issues).toEqual([]);
  });

  const topup = (over: Partial<ReconcileTopupInput["topup"]> = {}): ReconcileTopupInput["topup"] => ({
    id: "t1", ride_group_id: "r", status: "succeeded", amount_cents: 518, share_cents: 450, refunded_cents: 0,
    dispute_status: "none", stripe_payment_intent_id: "pi_t", stripe_charge_id: "ch_t", ...over,
  });

  it("a clean top-up reconciles; drift is named", () => {
    const clean: ReconcileTopupInput = {
      topup: topup(), intent: { status: "succeeded", amount_received: 518, topup_id: "t1" }, refunds: [],
      transfers: [{ kind: "share", amount_cents: 450, status: "paid" }], rideTopupsDone: true,
    };
    expect(reconcileTopup(clean)).toEqual([]);
    expect(reconcileTopup({ ...clean, intent: { status: "succeeded", amount_received: 500, topup_id: "t1" } }).map((i) => i.code)).toEqual(["topup_amount_received"]);
    expect(reconcileTopup({ ...clean, transfers: [] }).map((i) => i.code)).toEqual(["topup_transfer_sum"]);
    expect(reconcileTopup({ ...clean, transfers: [{ kind: "share", amount_cents: 450, status: "paid" }, { kind: "advance", amount_cents: 10, status: "paid" }] })
      .map((i) => i.code)).toContain("topup_transfer_over_share");
    expect(reconcileTopup({ ...clean, refunds: [{ id: "re", amount: 100, status: "succeeded", kind: "correction_topup" }] }).map((i) => i.code))
      .toEqual(["topup_refund_sum"]);
    expect(reconcileTopup({ ...clean, topup: topup({ status: "defaulted" }) }).map((i) => i.code)).toContain("topup_paid_but_defaulted");
  });
});

describe("Checkout of a rules version 2 ride (C.1)", () => {
  const charge = upfrontCharge(KIEL, 1);
  const input = {
    model: "receipt" as const, routeName: "Kiel → Hamburg Airport", persons: 1, amountCents: charge.amount_cents,
    shareCents: charge.share_cents, feeCents: charge.fee_cents, bufferCents: charge.buffer_cents, feePct: 15,
    freeCancellation: true, siteUrl: "https://www.taxi-teilen.de", rulesVersion: 2 as const,
    capFareCents: KIEL.rCapCents, maxFareCents: KIEL.rMaxCents!, maxTopupCents: maxTopup(KIEL, 1), consentVersion: "topup-1",
  };

  it("saves the payment method for this ride (setup_future_usage off_session) and names the maximum", () => {
    const c = checkoutContent(input);
    expect(c.paymentIntentDataExtra).toEqual({ setup_future_usage: "off_session" });
    expect(c.extraMetadata).toMatchObject({ rules_version: "2", consent_version: "topup-1", max_topup_cents: "1380" });
    const submit = c.custom_text!.submit.message;
    const terms = c.custom_text!.terms_of_service_acceptance.message;
    expect(submit).toContain("55,20");
    expect(submit).toContain("13,80");
    expect(terms).toContain("13,80");
    for (const text of [submit, terms]) {
      expect(text).not.toMatch(/\u2014|\u2013| - /);
      expect(text).not.toMatch(/\b(Sie|Ihnen|Ihr|Ihre)\b/);
    }
  });

  it("a v2 Checkout without the maximum is refused", () => {
    expect(() => checkoutContent({ ...input, maxTopupCents: undefined })).toThrow(/maxTopupCents/);
  });

  it("P12: the top-up hint names the Puffergrenze, the Höchstgrenze and the Höchstbetrag (AGB § 5 Abs. 3 and 8)", () => {
    const submit = checkoutContent(input).custom_text!.submit.message.replace(/\u00a0/g, " ");
    expect(submit).toContain(
      "Kostet das Taxi mehr als 192,00 €, teilen sich alle Plätze den Mehrbetrag zu gleichen Teilen, auch die des Initiators, " +
        "bis zu einem Fahrpreis von 240,00 €. Deinen Teil buchen wir dann nach, höchstens 13,80 €.",
    );
    // Stripe limits custom_text messages to 1200 characters
    expect(submit.length).toBeLessThanOrEqual(1200);
    expect(() => checkoutContent({ ...input, maxFareCents: undefined })).toThrow(/maxFareCents/);
    expect(() => checkoutContent({ ...input, maxFareCents: KIEL.rCapCents - 1 })).toThrow(/maxFareCents/);
  });

  it("P12: the late cancellation note of a v2 ride mentions the possible top-up; the AGB reference stays", () => {
    const late = checkoutContent({ ...input, freeCancellation: false });
    expect(late.line_items[0].price_data.product_data.description).toContain(
      "Weniger als 24 Stunden bis zur Abfahrt: Stornierst du, rechnen wir deinen Platz trotzdem nach dem Taxibeleg ab; eine Nachzahlung ist möglich.",
    );
    expect(late.custom_text!.terms_of_service_acceptance.message).toContain("insbesondere § 5 (Abrechnung nach Beleg).");
    const v1 = checkoutContent({
      ...input, freeCancellation: false, rulesVersion: undefined, capFareCents: undefined, maxFareCents: undefined, maxTopupCents: undefined,
    });
    expect(v1.line_items[0].price_data.product_data.description).toMatch(/nach dem Taxibeleg ab\.$/);
    expect(v1.line_items[0].price_data.product_data.description).not.toMatch(/Nachzahlung/);
  });

  it("the platform webhook receives the PaymentIntent events of top-ups", () => {
    const platform = ENDPOINTS.find((e: { connect: boolean }) => !e.connect)!;
    for (const e of ["payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.requires_action", "payment_intent.processing"]) {
      expect(platform.events).toContain(e);
    }
  });
});
