// stripe-webhook additions for the democratic settlement (rules version 2,
// D2.C1 and C.4). The webhook only records states here; money for top-ups
// moves in cron-payout / cron-settlement under the per-top-up lease.
//
// - checkout.session.completed of a v2 booking: storePaymentMandate (the
//   saved payment method and the consent to a top-up up to a maximum)
// - payment_intent.* with metadata.kind 'settlement_topup': status of the
//   top-up (every other PaymentIntent event is ignored, amendment 13)
// - checkout.session.completed / expired with metadata.kind
//   'settlement_topup': the link payment (routed BEFORE the booking branch)
// - charge.dispute.created / closed on a top-up charge
// - refund.* with metadata.kind 'topup_duplicate' (and 'correction_topup')
//
// Imported by the Vitest suite: only TYPES from ./stripe.ts.
import type { Stripe } from "./stripe.ts";
import { type Admin, sendMoneyAlert } from "./stripe-settlement-notify.ts";
import {
  clearTopupCheckoutSession,
  markTopupActionRequired,
  readTopup,
  recordTopupIntent,
  refundDuplicateTopup,
  setTopupStatus,
  type TopupRow,
} from "./stripe-topup.ts";

export const TOPUP_KIND = "settlement_topup";
/** Refund kinds of top-up charges (never on booking charges; OWN_REFUND_KINDS stays as it is). */
export const TOPUP_REFUND_KINDS = ["topup_duplicate", "correction_topup"];

const TEXT_CODE = /^[a-z_]{1,32}$/;
const code = (v: unknown): string | null => (typeof v === "string" && TEXT_CODE.test(v) ? v : null);

/** True for a Stripe object of ours that belongs to a top-up. */
export function isTopupObject(obj: { metadata?: Record<string, string> | null } | null | undefined): boolean {
  return obj?.metadata?.kind === TOPUP_KIND && typeof obj.metadata?.topup_id === "string";
}

function iso(unix: number): string {
  return new Date(unix * 1000).toISOString();
}

// ---------------------------------------------------------------------------
// Mandate (D2.C1, amendment 12)
// ---------------------------------------------------------------------------

export interface MandateFields {
  stripe_payment_method_id: string | null;
  pm_type: string | null;
  pm_saved_before: boolean;
  wallet: string | null;
  card_brand: string | null;
  card_last4: string | null;
}

/**
 * Pure: the mandate columns from the booking's PaymentIntent (payment_method
 * expanded). The method only counts when it was set up for off-session use on
 * this customer; otherwise the PM stays NULL (top-ups then go straight to the
 * payment link) and the caller alerts.
 */
export function mandateFields(
  pi: Pick<Stripe.PaymentIntent, "setup_future_usage" | "payment_method">,
  customer: string | null,
): { fields: MandateFields; usable: boolean } {
  const pm = (typeof pi.payment_method === "object" ? pi.payment_method : null) as Stripe.PaymentMethod | null;
  const pmCustomer = pm ? (typeof pm.customer === "string" ? pm.customer : pm.customer?.id ?? null) : null;
  const usable = !!pm && pi.setup_future_usage === "off_session" && !!customer && pmCustomer === customer;
  const card = pm?.card ?? null;
  const last4 = card?.last4 && /^[0-9]{4}$/.test(card.last4) ? card.last4 : null;
  return {
    usable,
    fields: {
      stripe_payment_method_id: usable && pm ? pm.id : null,
      pm_type: code(pm?.type) ?? null,
      pm_saved_before: (pm as { allow_redisplay?: string } | null)?.allow_redisplay === "always",
      wallet: code(card?.wallet?.type ?? null),
      card_brand: code(card?.brand ?? null),
      card_last4: last4,
    },
  };
}

/**
 * Upsert payment_mandates for a completed v2 booking Checkout. Best effort for
 * the payment itself: a failure here must not lose the paid booking, so it
 * logs and alerts; the top-up then uses the payment link.
 */
export async function storePaymentMandate(
  admin: Admin,
  stripe: Stripe,
  session: Pick<Stripe.Checkout.Session, "id" | "metadata" | "customer" | "payment_intent">,
  payment: { id: string; user_id: string; ride_group_id: string },
  eventCreatedUnix: number,
): Promise<"stored" | "no_method" | "skipped"> {
  if (session.metadata?.rules_version !== "2") return "skipped";
  const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  const customer = typeof session.customer === "string" ? session.customer : session.customer?.id ?? null;
  if (!piId || !customer) return "skipped";
  const max = Number(session.metadata?.max_topup_cents);
  const pi = await stripe.paymentIntents.retrieve(piId, { expand: ["payment_method"] });
  const { fields, usable } = mandateFields(pi, customer);
  const { error } = await admin.from("payment_mandates").upsert({
    payment_id: payment.id,
    user_id: payment.user_id,
    stripe_customer_id: customer,
    consent_version: (session.metadata?.consent_version ?? "topup-1").slice(0, 32),
    max_topup_cents: Number.isSafeInteger(max) && max >= 0 ? max : 0,
    consented_at: iso(eventCreatedUnix),
    ...fields,
  }, { onConflict: "payment_id", ignoreDuplicates: true });
  if (error) throw new Error(`payment_mandates upsert failed (${payment.id}): ${error.message}`);
  if (!usable) {
    await sendMoneyAlert(admin, "topup_mandate_missing", {
      rideId: payment.ride_group_id, paymentId: payment.id,
      detail: "Zahlungsart wurde nicht für spätere Nachbelastungen gespeichert. Eine Nachbelastung läuft über den Zahlungslink.",
    }, { marker: `alert:mandate_missing:${payment.id}` });
    return "no_method";
  }
  return "stored";
}

// ---------------------------------------------------------------------------
// PaymentIntent events (C.4)
// ---------------------------------------------------------------------------

export type TopupEventOutcome =
  | "not_topup"
  | "unknown_topup"
  | "applied"
  | "ignored"
  | "duplicate_refunded";

async function topupOf(admin: Admin, obj: { metadata?: Record<string, string> | null }): Promise<TopupRow | null> {
  const id = obj.metadata?.topup_id;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return await readTopup(admin, id);
}

/** A succeeded PI of ours: record it, or refund it when the top-up is paid already or closed. */
async function applySucceeded(admin: Admin, stripe: Stripe, topup: TopupRow, pi: Stripe.PaymentIntent, eventCreated: string | null): Promise<TopupEventOutcome> {
  const paidOther = topup.status === "succeeded" && topup.stripe_payment_intent_id && topup.stripe_payment_intent_id !== pi.id;
  if (paidOther || topup.status === "waived" || topup.status === "canceled") {
    await refundDuplicateTopup(admin, stripe, topup, pi);
    return "duplicate_refunded";
  }
  if (topup.status === "succeeded") return "ignored";
  const res = await recordTopupIntent(admin, topup, pi, eventCreated);
  return res.applied ? "applied" : "ignored";
}

/**
 * payment_intent.succeeded / payment_failed / requires_action / processing.
 * Non-top-up PaymentIntents (booking charges) answer not_topup at once.
 */
export async function handleTopupIntentEvent(
  admin: Admin,
  stripe: Stripe,
  type: string,
  pi: Stripe.PaymentIntent,
  eventCreatedUnix: number,
): Promise<TopupEventOutcome> {
  if (!isTopupObject(pi)) return "not_topup";
  const topup = await topupOf(admin, pi);
  if (!topup) {
    console.error("Top-up PaymentIntent without a top-up row", { pi: pi.id });
    return "unknown_topup";
  }
  const eventCreated = iso(eventCreatedUnix);
  switch (type) {
    case "payment_intent.succeeded":
      return await applySucceeded(admin, stripe, topup, pi, eventCreated);
    case "payment_intent.processing": {
      if (topup.status !== "scheduled") return "ignored";
      const res = await setTopupStatus(admin, topup.id, "processing", { stripe_payment_intent_id: pi.id }, { kind: "webhook" }, eventCreated);
      return res.applied ? "applied" : "ignored";
    }
    case "payment_intent.payment_failed":
    case "payment_intent.requires_action": {
      // A failed attempt inside the rider's link session is retried there.
      if (topup.status !== "scheduled" && topup.status !== "processing") return "ignored";
      const err = pi.last_payment_error;
      const res = await markTopupActionRequired(admin, stripe, topup, {
        failureCode: type === "payment_intent.requires_action" ? "authentication_required" : code(err?.code) ?? "card_declined",
        declineCode: code(err?.decline_code ?? null),
        paymentIntentId: pi.id,
      }, { eventCreatedAt: eventCreated });
      return res.applied ? "applied" : "ignored";
    }
    default:
      return "ignored";
  }
}

// ---------------------------------------------------------------------------
// Link payment (topup-checkout sessions)
// ---------------------------------------------------------------------------

export async function handleTopupCheckoutCompleted(
  admin: Admin,
  stripe: Stripe,
  session: Stripe.Checkout.Session,
  eventCreatedUnix: number,
): Promise<TopupEventOutcome> {
  if (!isTopupObject(session)) return "not_topup";
  const topup = await topupOf(admin, session);
  if (!topup) return "unknown_topup";
  const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!piId) return "ignored";
  const pi = await stripe.paymentIntents.retrieve(piId);
  if (pi.status !== "succeeded") return "ignored";
  return await applySucceeded(admin, stripe, topup, pi, iso(eventCreatedUnix));
}

export async function handleTopupCheckoutExpired(admin: Admin, session: Stripe.Checkout.Session): Promise<TopupEventOutcome> {
  if (!isTopupObject(session)) return "not_topup";
  const topup = await topupOf(admin, session);
  if (!topup) return "unknown_topup";
  if (topup.stripe_checkout_session_id !== session.id) return "ignored";
  return (await clearTopupCheckoutSession(admin, topup.id, session.id)) ? "applied" : "ignored";
}

// ---------------------------------------------------------------------------
// Disputes on top-up charges (C.4, amendments 17 and 19)
// ---------------------------------------------------------------------------

async function topupByCharge(admin: Admin, chargeId: string): Promise<TopupRow | null> {
  const { data, error } = await admin.from("settlement_topups").select("*").eq("stripe_charge_id", chargeId).maybeSingle();
  if (error) throw new Error(`settlement_topups read failed (charge ${chargeId}): ${error.message}`);
  return (data as TopupRow | null) ?? null;
}

/** charge.dispute.created after the payments lookup missed: no disputes row, the ride is not paused. */
export async function handleTopupDisputeCreated(admin: Admin, dispute: Pick<Stripe.Dispute, "id" | "charge">): Promise<TopupEventOutcome> {
  const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
  if (!chargeId) return "not_topup";
  const topup = await topupByCharge(admin, chargeId);
  if (!topup) return "not_topup";
  await setTopupStatus(admin, topup.id, topup.status, { dispute_status: "open" }, { kind: "webhook" });
  await sendMoneyAlert(admin, "topup_disputed", {
    rideId: topup.ride_group_id, paymentId: topup.payment_id,
    detail: `Rückbuchung ${dispute.id} auf die Nachbelastung (${topup.amount_cents} Cent). Der Anteil an die Initiator:in wartet.`,
  }, { marker: `alert:topup_disputed:${dispute.id}` });
  return "applied";
}

/**
 * charge.dispute.closed on a top-up charge: won -> the share transfer goes on;
 * lost -> the platform carries it (no clawback from the initiator), strike
 * topup_unpaid (once per ride) and alert; a share not transferred yet is
 * advanced like a default (cron).
 */
export async function handleTopupDisputeClosed(
  admin: Admin,
  dispute: Pick<Stripe.Dispute, "id" | "charge" | "status">,
): Promise<TopupEventOutcome> {
  const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
  if (!chargeId) return "not_topup";
  const topup = await topupByCharge(admin, chargeId);
  if (!topup) return "not_topup";
  const won = ["won", "warning_closed", "prevented"].includes(dispute.status);
  const lost = dispute.status === "lost";
  if (!won && !lost) return "ignored";
  await setTopupStatus(admin, topup.id, topup.status, { dispute_status: won ? "won" : "lost" }, { kind: "webhook" });
  if (lost) {
    const { error } = await admin.from("strikes").insert({ user_id: topup.user_id, ride_group_id: topup.ride_group_id, reason: "topup_unpaid" });
    if (error && (error as { code?: string }).code !== "23505") console.error("topup_unpaid strike failed", { topup: topup.id, error: error.message });
    await sendMoneyAlert(admin, "topup_disputed", {
      rideId: topup.ride_group_id, paymentId: topup.payment_id,
      detail: `Rückbuchung ${dispute.id} auf die Nachbelastung verloren. Die Plattform trägt den Betrag, Strike eingetragen.`,
    }, { marker: `alert:topup_dispute_lost:${dispute.id}` });
  }
  return "applied";
}

// ---------------------------------------------------------------------------
// Refunds on top-up charges (amendment 2)
// ---------------------------------------------------------------------------

/**
 * refund.* with kind topup_duplicate: nothing to record on the top-up (the
 * duplicate was never counted); a failed one alerts. correction_topup: the
 * top-up part of a correction (settlement_corrections topup_* columns).
 * Never touches payments.
 */
/** settlement_topups.refunded_cents from the per-refund table (atomic, idempotent). */
export async function recordTopupRefund(
  admin: Admin,
  topupId: string,
  refund: Pick<Stripe.Refund, "id" | "amount">,
  status: string,
  kind: string,
  eventCreated: string | null,
): Promise<void> {
  const { error } = await admin.rpc("record_topup_refund", {
    p_topup: topupId, p_refund_id: refund.id, p_amount: refund.amount, p_status: status, p_kind: kind,
    p_event_created: eventCreated,
  });
  if (error) throw new Error(`record_topup_refund failed (${topupId}, ${refund.id}): ${error.message}`);
}

export async function handleTopupRefundEvent(admin: Admin, refund: Stripe.Refund, eventCreatedUnix: number): Promise<TopupEventOutcome> {
  const kind = refund.metadata?.kind;
  if (!kind || !TOPUP_REFUND_KINDS.includes(kind)) return "not_topup";
  if (kind === "topup_duplicate") {
    if (refund.status === "failed" || refund.status === "canceled") {
      await sendMoneyAlert(admin, "topup_duplicate_refunded", {
        rideId: refund.metadata?.ride_group_id ?? null, paymentId: refund.metadata?.topup_payment_id ?? null,
        detail: `Erstattung ${refund.id} der doppelten Nachzahlung ist ${refund.status}. Bitte von Hand erstatten.`,
      }, { marker: `alert:topup_dup_failed:${refund.id}` });
    }
    return "applied";
  }
  const correctionId = refund.metadata?.correction_id;
  if (!correctionId) return "ignored";
  const status = refund.status === "succeeded" ? "succeeded" : refund.status === "failed" ? "failed"
    : refund.status === "canceled" ? "canceled" : "pending";
  const eventCreated = iso(eventCreatedUnix);
  const { data, error } = await admin.from("settlement_corrections")
    .select("id, amount_cents, status, stripe_topup_refund_id, topup_refund_cents, topup_refund_status, last_topup_refund_event_at")
    .eq("id", correctionId).maybeSingle();
  if (error) throw new Error(`settlement_corrections read failed: ${error.message}`);
  const row = data as {
    id: string;
    amount_cents: number;
    status: string;
    stripe_topup_refund_id: string | null;
    topup_refund_cents: number | null;
    topup_refund_status: string | null;
    last_topup_refund_event_at: string | null;
  } | null;
  if (!row) return "ignored";
  if (row.stripe_topup_refund_id && row.stripe_topup_refund_id !== refund.id) return "ignored";
  if (row.topup_refund_status === "succeeded" && status !== "succeeded") return "ignored";
  if (row.last_topup_refund_event_at && row.last_topup_refund_event_at > eventCreated && status !== "succeeded") return "ignored";
  // A correction taken completely from the top-up charge has no booking
  // refund: its own status follows this refund.
  const topupOnly = (row.topup_refund_cents ?? 0) >= row.amount_cents;
  const { error: updateError } = await admin.from("settlement_corrections").update({
    stripe_topup_refund_id: refund.id, topup_refund_status: status, last_topup_refund_event_at: eventCreated,
    ...(topupOnly && row.status !== "manual_paid" ? { status } : {}),
  }).eq("id", row.id);
  if (updateError) throw new Error(`settlement_corrections update failed: ${updateError.message}`);
  // Keyed by the refund id (record_topup_refund): a redelivered or concurrent
  // event (charge.refunded / refund.updated) never counts twice or gets lost.
  const topupId = refund.metadata?.topup_id;
  if (topupId) await recordTopupRefund(admin, topupId, refund, status, kind, eventCreated);
  return "applied";
}
