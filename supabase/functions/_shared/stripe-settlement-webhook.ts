// stripe-webhook additions for the receipt settlement (spec C.3 to C.5).
//
// - checkout.session.completed: receipt rides also store the Checkout AGB
//   consent (H.3) on the payment and the card fingerprint (G.4 linked
//   accounts) in payment_signals, a table only the service role can read.
// - charge.refunded: on a frozen payment (final amounts set, receipt rides
//   only) our own settlement/correction refunds are not "manual partial
//   refunds"; only a dashboard refund ON TOP opens the existing case.
// - refund.created / refund.updated / refund.failed: the refund status comes
//   only from the Refund object (C.3), for metadata.kind 'settlement' and
//   'correction'; every other refund is ignored.
// - charge.dispute.closed: a blocked settlement refund moves on (won: pending,
//   the next cron run refunds under the same key; lost: not needed, the
//   payment is refunded by the bank). charge.dispute.funds_reinstated: log.
//
// Fixed-price payments never carry final amounts or these metadata kinds, so
// every branch here leaves them exactly as before.
//
// Imported by the Vitest suite: only TYPES from ./stripe.ts.
import type { Stripe } from "./stripe.ts";
import { markChargebackLost, type PaymentRow } from "./money.ts";
import { nextRefundStatus, type SettlementRefundStatus } from "./settlement.ts";
import { type Admin, sendMoneyAlert } from "./stripe-settlement-notify.ts";
import {
  alertRefundFailed,
  bookCorrectionReceivable,
  RESOLVED_FOR_MERCHANT_STATUSES,
  refundStatusFromStripe,
  setRefundStatus,
} from "./stripe-settlement.ts";

/** Refund kinds the platform creates itself (metadata.kind). */
export const OWN_REFUND_KINDS = ["settlement", "correction"];

// ---------------------------------------------------------------------------
// checkout.session.completed
// ---------------------------------------------------------------------------

/**
 * Extra payment columns for a completed Checkout of a receipt ride (empty for
 * fixed rides): the Checkout AGB consent.
 */
export async function receiptCheckoutFields(
  _stripe: Stripe,
  session: Pick<Stripe.Checkout.Session, "metadata" | "consent">,
  _chargeId: string | null,
): Promise<Record<string, unknown>> {
  if (session.metadata?.settlement_model !== "receipt") return {};
  return { tos_accepted_via_checkout: session.consent?.terms_of_service === "accepted" };
}

/**
 * The card fingerprint of a receipt ride's charge (null for fixed rides). Best
 * effort: a failed charge read must not fail the payment.
 */
export async function receiptCardFingerprint(
  stripe: Stripe,
  session: Pick<Stripe.Checkout.Session, "metadata">,
  chargeId: string | null,
): Promise<string | null> {
  if (session.metadata?.settlement_model !== "receipt" || !chargeId) return null;
  try {
    const charge = await stripe.charges.retrieve(chargeId);
    return charge.payment_method_details?.card?.fingerprint ?? null;
  } catch (err) {
    console.warn("Card fingerprint not stored (charge read failed)", { charge: chargeId, error: (err as Error).message });
    return null;
  }
}

/**
 * G.4: stores the fingerprint in payment_signals (service role only; payments
 * rows are readable by the ride's initiator). Never fails the payment.
 */
export async function storeCardFingerprint(
  admin: Admin,
  payment: { id: string; user_id: string },
  fingerprint: string | null,
): Promise<void> {
  if (!fingerprint) return;
  const { error } = await admin.from("payment_signals")
    .upsert({ payment_id: payment.id, user_id: payment.user_id, card_fingerprint: fingerprint }, { onConflict: "payment_id" });
  if (error) console.warn("Card fingerprint not stored", { payment: payment.id, error: error.message });
}

// ---------------------------------------------------------------------------
// charge.refunded
// ---------------------------------------------------------------------------

export type ChargeRefundVerdict =
  | { kind: "full" }
  | { kind: "ours_only" }
  | { kind: "manual_on_top"; manualCents: number };

/**
 * C.5: what a charge.refunded means for a FROZEN payment. expected = X (prior
 * manual refunds, stored at the freeze) + our own succeeded/pending refunds.
 */
export function classifyChargeRefund(input: {
  chargeRefunded: boolean;
  amountRefunded: number;
  paymentAmount: number;
  priorRefunded: number | null;
  ourRefunds: number;
}): ChargeRefundVerdict {
  if (input.chargeRefunded || input.amountRefunded >= input.paymentAmount) return { kind: "full" };
  const expected = (input.priorRefunded ?? 0) + input.ourRefunds;
  if (input.amountRefunded <= expected) return { kind: "ours_only" };
  return { kind: "manual_on_top", manualCents: input.amountRefunded - expected };
}

/** Sum of our own (settlement, correction) succeeded/pending refunds on a charge, from Stripe. */
export async function ownRefundCents(stripe: Stripe, chargeId: string): Promise<number> {
  let total = 0;
  let startingAfter: string | undefined;
  for (let page = 0; ; page++) {
    if (page >= 10) throw new Error(`refund list: too many refunds on charge ${chargeId}`);
    const params: Stripe.RefundListParams = { charge: chargeId, limit: 100 };
    if (startingAfter) params.starting_after = startingAfter;
    const list: Stripe.ApiList<Stripe.Refund> = await stripe.refunds.list(params);
    for (const r of list.data) {
      if (OWN_REFUND_KINDS.includes(r.metadata?.kind ?? "") && ["succeeded", "pending", "requires_action"].includes(r.status ?? "")) {
        total += r.amount;
      }
    }
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return total;
}

// ---------------------------------------------------------------------------
// refund.created / refund.updated / refund.failed
// ---------------------------------------------------------------------------

export type RefundEventOutcome =
  | "ignored"
  | "unknown_payment"
  | "other_refund"
  | "applied"
  | "unchanged"
  | "ignored_stale"
  | "ignored_sticky"
  | "not_allowed"
  | "not_found";

/**
 * C.3: apply a Refund object to the settlement refund (or correction) it
 * belongs to. Throws on DB errors (the webhook answers 500, Stripe retries).
 */
export async function handleRefundEvent(
  admin: Admin,
  stripe: Stripe,
  refund: Stripe.Refund,
  eventCreatedUnix: number,
): Promise<RefundEventOutcome> {
  const kind = refund.metadata?.kind;
  if (!kind || !OWN_REFUND_KINDS.includes(kind)) return "ignored";
  const eventCreated = new Date(eventCreatedUnix * 1000).toISOString();
  const to = refundStatusFromStripe(refund.status);
  return kind === "settlement"
    ? await applySettlementRefund(admin, stripe, refund, to, eventCreated)
    : await applyCorrectionRefund(admin, refund, to, eventCreated);
}

async function applySettlementRefund(
  admin: Admin,
  stripe: Stripe,
  refund: Stripe.Refund,
  to: SettlementRefundStatus,
  eventCreated: string,
): Promise<RefundEventOutcome> {
  const paymentId = refund.metadata?.payment_id;
  if (!paymentId) return "unknown_payment";
  const { data: payment, error } = await admin
    .from("payments")
    .select("id, ride_group_id, settlement_refund_status, stripe_settlement_refund_id")
    .eq("id", paymentId)
    .maybeSingle();
  if (error) throw new Error(`payments read failed (${paymentId}): ${error.message}`);
  if (!payment) {
    console.error("Settlement refund for an unknown payment", { refund: refund.id, payment: paymentId });
    return "unknown_payment";
  }
  const rideId = (payment as { ride_group_id: string }).ride_group_id;

  if (!payment.stripe_settlement_refund_id) {
    // The cron run's response or DB write was lost: record it here (same guard as C.2 step 7).
    const { error: recordError } = await admin
      .from("payments")
      .update({ stripe_settlement_refund_id: refund.id, settlement_refunded_at: new Date().toISOString() })
      .eq("id", paymentId)
      .is("stripe_settlement_refund_id", null);
    if (recordError) throw new Error(`recording settlement refund failed (${paymentId}): ${recordError.message}`);
  } else if (payment.stripe_settlement_refund_id !== refund.id) {
    await sendMoneyAlert(admin, "second_settlement_refund", {
      rideId, paymentId,
      detail: `Stripe meldet Erstattung ${refund.id}, gespeichert ist ${payment.stripe_settlement_refund_id}.`,
    }, { marker: `alert:second_refund:${paymentId}` });
    return "other_refund";
  }

  let outcome = await setRefundStatus(admin, paymentId, to, eventCreated);
  if (outcome === "ignored_stale" && payment.settlement_refund_status !== to) {
    // Two events in the same second (created: pending, updated: succeeded)
    // must not leave the older status behind: ask Stripe for the current one.
    const fresh = await stripe.refunds.retrieve(refund.id);
    outcome = await setRefundStatus(admin, paymentId, refundStatusFromStripe(fresh.status), null);
    if (outcome === "applied" && ["failed", "canceled"].includes(fresh.status ?? "")) {
      await alertRefundFailed(admin, rideId, paymentId, fresh);
    }
    return outcome as RefundEventOutcome;
  }
  if (outcome === "applied" && (to === "failed" || to === "canceled")) {
    await alertRefundFailed(admin, rideId, paymentId, refund);
  }
  return outcome as RefundEventOutcome;
}

interface CorrectionRow {
  id: string;
  payment_id: string;
  ride_group_id: string;
  amount_cents: number;
  status: SettlementRefundStatus;
  stripe_refund_id: string | null;
  last_refund_event_at: string | null;
}

/**
 * Corrections (B.6): same status machine on settlement_corrections, written
 * with a compare-and-swap on the status read (there is no SQL helper for it).
 */
async function applyCorrectionRefund(
  admin: Admin,
  refund: Stripe.Refund,
  to: SettlementRefundStatus,
  eventCreated: string,
): Promise<RefundEventOutcome> {
  const correctionId = refund.metadata?.correction_id;
  let query = admin.from("settlement_corrections").select("id, payment_id, ride_group_id, amount_cents, status, stripe_refund_id, last_refund_event_at");
  query = correctionId ? query.eq("id", correctionId) : query.eq("stripe_refund_id", refund.id);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`settlement_corrections read failed: ${error.message}`);
  const correction = data as CorrectionRow | null;
  if (!correction) {
    console.error("Correction refund without a correction row", { refund: refund.id, correction: correctionId ?? null });
    return "not_found";
  }
  if (correction.stripe_refund_id && correction.stripe_refund_id !== refund.id) {
    console.error("Correction refund id does not match", { correction: correction.id, stored: correction.stripe_refund_id, refund: refund.id });
    return "other_refund";
  }
  const outcome = nextRefundStatus(correction.status, to, { eventCreatedAt: eventCreated, lastEventAt: correction.last_refund_event_at });
  if (outcome !== "applied" && outcome !== "unchanged") return outcome;
  const last = correction.last_refund_event_at && correction.last_refund_event_at > eventCreated
    ? correction.last_refund_event_at
    : eventCreated;
  const { data: updated, error: updateError } = await admin
    .from("settlement_corrections")
    .update({ status: to, last_refund_event_at: last, stripe_refund_id: refund.id })
    .eq("id", correction.id)
    .eq("status", correction.status)
    .select("id");
  if (updateError) throw new Error(`settlement_corrections update failed: ${updateError.message}`);
  // Lost the race against a parallel delivery: Stripe redelivers, decided again then.
  if (!updated || updated.length === 0) throw new Error(`settlement_corrections ${correction.id} changed concurrently`);
  if (to === "pending" || to === "succeeded") {
    // The refund exists at Stripe: the receivable against the initiator must
    // exist too, even when the endpoint's response or write was lost (idempotent).
    await bookCorrectionReceivable(admin, correction);
  }
  if (outcome === "applied" && (to === "failed" || to === "canceled")) {
    await sendMoneyAlert(admin, "correction_refund_failed", {
      rideId: correction.ride_group_id,
      paymentId: correction.payment_id,
      detail: `Korrektur-Erstattung ${refund.id} über ${refund.amount} Cent ist ${refund.status}. Bitte außerhalb von Stripe auszahlen.`,
    }, { marker: `alert:correction_failed:${correction.id}` });
  }
  return outcome;
}

// ---------------------------------------------------------------------------
// charge.dispute.closed
// ---------------------------------------------------------------------------

export type DisputeClosedOutcome = "not_ours" | "not_blocked" | "retry_refund" | "chargeback_lost" | "still_open";

/**
 * C.4: only a payment whose settlement refund waits for the bank
 * (blocked_chargeback) changes here. Fixed rides and payments not frozen yet
 * are left to the existing flows (internal dispute, cron-payout's freeze).
 */
export async function handleDisputeClosed(
  admin: Admin,
  stripe: Stripe,
  dispute: Pick<Stripe.Dispute, "id" | "charge" | "status">,
  eventCreatedUnix: number,
): Promise<DisputeClosedOutcome> {
  const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
  if (!chargeId) return "not_ours";
  const { data, error } = await admin.from("payments").select("*").eq("stripe_charge_id", chargeId).maybeSingle();
  if (error) throw new Error(`payments read failed (charge ${chargeId}): ${error.message}`);
  const payment = data as (PaymentRow & { settlement_refund_status: string | null }) | null;
  if (!payment) return "not_ours";
  if (payment.settlement_refund_status !== "blocked_chargeback") {
    console.info("charge.dispute.closed: no blocked settlement refund on this payment", {
      payment: payment.id, dispute: dispute.id, status: dispute.status,
    });
    return "not_blocked";
  }
  const eventCreated = new Date(eventCreatedUnix * 1000).toISOString();
  if (RESOLVED_FOR_MERCHANT_STATUSES.includes(dispute.status)) {
    await setRefundStatus(admin, payment.id, "pending", eventCreated);
    return "retry_refund";
  }
  if (dispute.status === "lost") {
    await setRefundStatus(admin, payment.id, "not_needed_chargeback", eventCreated);
    const outcome = await markChargebackLost(admin, stripe, payment);
    if (outcome === "already_transferred") {
      await sendMoneyAlert(admin, "chargeback_lost_after_transfer", {
        rideId: payment.ride_group_id,
        paymentId: payment.id,
        detail: `Rückbuchung ${dispute.id} verloren, der Anteil war schon ausgezahlt. Bitte von Hand klären.`,
      }, { marker: `alert:chargeback_lost:${payment.id}` });
    }
    return "chargeback_lost";
  }
  return "still_open";
}
