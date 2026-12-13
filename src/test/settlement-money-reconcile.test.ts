// C.7 reconciliation: identities per terminal state (pure part).
import { describe, expect, it } from "vitest";
import {
  reconcileCorrections,
  reconcilePayment,
  type ReconcilePaymentRow,
  type StripeRefundLite,
} from "../../supabase/functions/_shared/reconcile-settlement";

const frozen = (over: Partial<ReconcilePaymentRow> = {}): ReconcilePaymentRow => ({
  id: "pay-1", ride_group_id: "ride-1", status: "transferred", amount_cents: 4744, stripe_charge_id: "ch_1",
  final_share_cents: 3750, final_fee_cents: 563, settlement_refund_cents: 431, prior_refunded_cents: 0,
  platform_absorbed_cents: 0, settlement_refund_status: "succeeded", out_of_band_paid_cents: null, ...over,
});
const refund = (amount: number, kind: string | null, status = "succeeded", id = `re_${amount}`): StripeRefundLite => ({ id, amount, status, kind });
const paid = (amount: number) => ({ amount_cents: amount, status: "paid" });
const codes = (issues: Array<{ code: string }>) => issues.map((i) => i.code);

describe("reconcilePayment", () => {
  it("a clean settled payment has no issues", () => {
    expect(reconcilePayment({ payment: frozen(), refunds: [refund(431, "settlement")], transfer: paid(3750), nettedCents: 0 })).toEqual([]);
  });

  it("netting lowers the expected transfer", () => {
    expect(reconcilePayment({ payment: frozen(), refunds: [refund(431, "settlement")], transfer: paid(2750), nettedCents: 1000 })).toEqual([]);
    expect(codes(reconcilePayment({ payment: frozen(), refunds: [refund(431, "settlement")], transfer: paid(3750), nettedCents: 1000 })))
      .toEqual(["transfer_amount"]);
  });

  it("finds a broken amount identity", () => {
    expect(codes(reconcilePayment({ payment: frozen({ settlement_refund_cents: 430 }), refunds: [refund(430, "settlement")], transfer: paid(3750), nettedCents: 0 })))
      .toEqual(["amount_identity"]);
  });

  it("finds a missing transfer and a wrong refund sum", () => {
    expect(codes(reconcilePayment({ payment: frozen(), refunds: [], transfer: null, nettedCents: 0 }))).toEqual(["transfer_missing", "refund_sum"]);
    // a pending or failed Stripe refund does not count as paid back
    expect(codes(reconcilePayment({ payment: frozen(), refunds: [refund(431, "settlement", "failed")], transfer: paid(3750), nettedCents: 0 })))
      .toEqual(["refund_sum"]);
  });

  it("manual refunds before the freeze do not count as settlement refunds", () => {
    const p = frozen({ settlement_refund_cents: 0, prior_refunded_cents: 1000, platform_absorbed_cents: 569, settlement_refund_status: "none" });
    expect(reconcilePayment({ payment: p, refunds: [refund(1000, null)], transfer: paid(3750), nettedCents: 0 })).toEqual([]);
  });

  it("failed refunds stay open until paid by hand", () => {
    expect(codes(reconcilePayment({ payment: frozen({ settlement_refund_status: "failed" }), refunds: [refund(431, "settlement", "failed")], transfer: paid(3750), nettedCents: 0 })))
      .toEqual(["refund_unpaid"]);
    const manual = frozen({ settlement_refund_status: "manual_paid", out_of_band_paid_cents: 431 });
    expect(reconcilePayment({ payment: manual, refunds: [refund(431, "settlement", "failed")], transfer: paid(3750), nettedCents: 0 })).toEqual([]);
    expect(codes(reconcilePayment({ payment: { ...manual, out_of_band_paid_cents: 400 }, refunds: [], transfer: paid(3750), nettedCents: 0 })))
      .toEqual(["out_of_band"]);
  });

  it("pending refunds are not judged yet", () => {
    expect(reconcilePayment({ payment: frozen({ settlement_refund_status: "pending" }), refunds: [refund(431, "settlement", "pending")], transfer: paid(3750), nettedCents: 0 }))
      .toEqual([]);
  });

  it("refunded payments: no standing transfer, full refund or a lost chargeback", () => {
    const refunded = frozen({ status: "refunded", settlement_refund_status: "none" });
    expect(reconcilePayment({ payment: refunded, refunds: [refund(4744, null)], transfer: null, nettedCents: 0 })).toEqual([]);
    expect(codes(reconcilePayment({ payment: refunded, refunds: [refund(4744, null)], transfer: paid(3750), nettedCents: 0 })))
      .toEqual(["refunded_but_transferred"]);
    expect(codes(reconcilePayment({ payment: refunded, refunds: [refund(4000, null)], transfer: null, nettedCents: 0 })))
      .toEqual(["full_refund_sum"]);
    const lost = frozen({ status: "refunded", settlement_refund_status: "not_needed_chargeback" });
    expect(reconcilePayment({ payment: lost, refunds: [], transfer: null, nettedCents: 0 })).toEqual([]);
    expect(codes(reconcilePayment({ payment: lost, refunds: [refund(431, "settlement")], transfer: null, nettedCents: 0 })))
      .toEqual(["refund_after_chargeback"]);
  });

  it("a payment that was never frozen is reported", () => {
    expect(codes(reconcilePayment({ payment: frozen({ final_share_cents: null }), refunds: [], transfer: null, nettedCents: 0 }))).toEqual(["not_frozen"]);
  });
});

describe("reconcileCorrections", () => {
  it("sums succeeded corrections against Stripe and needs a receivable per correction", () => {
    const corrections = [{ id: "c1", amount_cents: 500, status: "succeeded" }, { id: "c2", amount_cents: 300, status: "failed" }];
    expect(reconcileCorrections({ corrections, refunds: [refund(500, "correction")], receivableCorrectionIds: ["c1", "c2"] })).toEqual([]);
    expect(codes(reconcileCorrections({ corrections, refunds: [], receivableCorrectionIds: ["c1"] }))).toEqual(["correction_sum", "correction_receivable"]);
  });
});
