// Receipt settlement: the money path in cron-payout (spec C.2 to C.4;
// money math A.4 to A.7 in ./settlement.ts). Fixed-price rides never get here
// (cron-payout selects them with settlement_model = 'fixed'); the one fixed
// ride change, the resale cap of A.6, is applyFixedResaleCap below and is
// switched off unless settlement_config.fixed_resale_cap_enabled = true.
//
// Per ride, after the approved -> executing CAS (transition 14):
//  1. Freeze (once per payment, before any Stripe money call): charge read at
//     Stripe (disputed? amount_refunded = X), final amounts from A.4 written
//     with a guarded update (`final_share_cents IS NULL`), capacity assertion
//     sum(final_share) <= f * K. A frozen row is never recomputed.
//  2. Refund half: lookup by metadata, dispute re-check, create with the key
//     `settle-refund-<payment id>` (after a balance refusal
//     `settle-refund-<payment id>-a<n>`), record id + status from the Refund
//     object. Then refunds_done_at. Rider mails go out per booking (once per
//     payment), also while another booking's refund waits.
//  3. Transfer half (also needs Connect, no payout hold, initiator not
//     blocked): transfer of final_share minus netted receivables, without
//     source_transaction when the platform absorbed a manual refund (A.7).
//     Then transfers_done_at and payout_sent.
//  4. Both done: ride locked -> completed, settlement executing -> settled.
//
// Refunds and transfers with source_transaction never wait for the platform
// balance; only movements funded from it wait, per item, under one lease
// (_shared/platform-funds.ts, money_waits). The old ride-wide balance guard
// (C.6) is gone (payout decoupling, 19.12.2026).
//
// Every step is idempotent (B.5): guarded DB writes, Stripe idempotency keys,
// a Stripe lookup before every create. A failed read never reads as "nothing
// to do". Riders' refunds never wait for the initiator's Connect account.
//
// Imported by the Vitest suite: only TYPES from ./stripe.ts, no Deno globals.
import type { Stripe } from "./stripe.ts";
import {
  findTransferForPayment,
  HELD_STATUSES,
  isChargeDisputedError,
  markChargebackLost,
  type PaymentRow,
  type PayoutMembership,
  payoutBlocker,
  recordTransfer,
  refundPayment,
  stripeErrorCode,
  transferIdempotencyKey,
} from "./money.ts";
import {
  finalCharge,
  finalSeatShare,
  type RulesVersion,
  rulesVersionOf,
  type SettlementRefundStatus,
  TOPUP_MIN_CENTS,
  topupCapApplied,
} from "./settlement.ts";
import { loadGroup, loadProfiles } from "./rides.ts";
import { sharePersonsOf } from "./pricing.ts";
import {
  type Admin,
  claimMarker,
  enqueueTemplate,
  hasTemplate,
  markersWithPrefix,
  releaseMarker,
  sendMoneyAlert,
  sendOnce,
} from "./stripe-settlement-notify.ts";
import { paidTopupTransfersCents, runTopupsForRide, sendInitiatorTopupPayout } from "./settlement-topup-cron.ts";
import {
  alertPlatformBalance,
  availableOnOf,
  futureOrNull,
  isBalanceRefusal,
  noteMoneyWait,
  openMoneyWaits,
  PLATFORM_FUNDS_STRIPE_OPTIONS,
  resolveMoneyWait,
  settlementRefundKey,
  syncSettlementRefundWait,
  withPlatformFunds,
} from "./platform-funds.ts";
import { endMandate } from "./stripe-topup.ts";

/** Executing settlements per run (each costs a few Stripe calls per payment). */
export const SETTLEMENT_EXEC_BATCH = 50;
/** Approved settlements started per run. */
export const SETTLEMENT_START_BATCH = 25;

/** Stripe dispute states in which the bank has not decided yet. */
export const OPEN_DISPUTE_STATUSES = ["needs_response", "under_review", "warning_needs_response", "warning_under_review"];
/** Stripe dispute states after which the charge counts as normal again. */
export const RESOLVED_FOR_MERCHANT_STATUSES = ["won", "warning_closed", "prevented"];

/** Refund states in which a payment's refund half is done for now (C.2 step 8). */
export const REFUND_DONE_STATUSES: readonly string[] = [
  "none", "succeeded", "failed", "canceled", "manual_paid", "not_needed_chargeback", "not_needed_refunded",
];

export interface SettlementPaymentRow extends PaymentRow {
  buffer_cents?: number | null;
  final_share_cents: number | null;
  final_fee_cents: number | null;
  settlement_refund_cents: number | null;
  prior_refunded_cents: number | null;
  platform_absorbed_cents: number | null;
  resold_persons: number | null;
  settlement_refund_status: string | null;
  stripe_settlement_refund_id: string | null;
  settlement_refunded_at?: string | null;
  /** v2: top-up of this booking (0 = none, null = v1 or not frozen) */
  topup_cents?: number | null;
  topup_share_cents?: number | null;
  topup_fee_cents?: number | null;
  topup_waived_cents?: number | null;
  topup_notified_cents?: number | null;
  /** when the booking's charge becomes available at Stripe (balance transaction) */
  charge_available_on?: string | null;
  /** attempt of the settlement refund's idempotency key (1 = the old key) */
  settlement_refund_attempt?: number | null;
  /** pending_reason of the recorded Refund (null = not pending) */
  settlement_refund_pending_reason?: string | null;
}

/**
 * Amendment 16, the one funding predicate: true when the base transfer of a
 * frozen payment cannot use the booking's charge as source_transaction and
 * must come from the platform balance. v2 (topup_cents set at the freeze):
 * when money was refunded by hand before the freeze, or when the base
 * transfer (final share minus the charged top-up share) is more than the
 * charge still holds after the settlement refund. The second case is a top-up
 * that was capped (notice, consent maximum) or waived below its due share:
 * the platform pays that part of the initiator's share. v1: when the
 * platform absorbed a part.
 */
export function needsPlatformFunding(
  p: Pick<SettlementPaymentRow, "topup_cents" | "prior_refunded_cents" | "platform_absorbed_cents"> &
    Partial<Pick<SettlementPaymentRow, "amount_cents" | "final_share_cents" | "topup_share_cents" | "settlement_refund_cents">>,
): boolean {
  if (p.topup_cents != null) {
    const x = p.prior_refunded_cents ?? 0;
    if (x > 0) return true;
    if (p.final_share_cents == null || p.amount_cents == null) return false;
    return baseShareCents({ final_share_cents: p.final_share_cents, topup_share_cents: p.topup_share_cents ?? 0 }) >
      p.amount_cents - (p.settlement_refund_cents ?? 0) - x;
  }
  return (p.platform_absorbed_cents ?? 0) > 0;
}

/** v2: the base transfer of a frozen payment is its final share minus the top-up share (paid by the top-up). */
export function baseShareCents(p: Pick<SettlementPaymentRow, "final_share_cents" | "topup_share_cents">): number {
  if (p.final_share_cents == null) throw new Error("final_share_cents missing: payment not frozen");
  return Math.max(0, p.final_share_cents - (p.topup_share_cents ?? 0));
}

/** The ride_settlements columns the money path reads. */
export interface ExecSettlement {
  ride_group_id: string;
  status: string;
  version: number;
  richtpreis_cents: number;
  seats_total: number;
  r_cap_cents: number;
  approved_total_cents: number | null;
  approved_amount_cents: number | null;
  counted_amount_cents: number | null;
  final_seat_share_cents: number | null;
  decision: string | null;
  settle_due_at: string | null;
  execution_started_at: string | null;
  refunds_done_at: string | null;
  transfers_done_at: string | null;
  escalation_reasons: string[] | null;
  /** frozen rules version (1 = cap, 2 = top-up) */
  rules_version?: number | null;
  /** v2: R_max, the most that is split */
  r_max_cents?: number | null;
  /** c, the seat cap */
  seat_cap_cents?: number | null;
  topup_total_cents?: number | null;
  topups_open_until?: string | null;
  topups_done_at?: string | null;
}

interface RideRow {
  id: string;
  initiator_id: string;
  seats_total: number;
  fee_pct: number;
  status: string;
  settlement_model: string;
  settlement_rules_version?: number | null;
  topup_min_cents?: number | null;
}

/** A row of ride_resale_allocation (A.6). */
export interface AllocationRow {
  membership_id: string;
  payment_id: string;
  user_id: string;
  kind: string;
  num_persons: number;
  cancelled_at: string | null;
  payment_status: string;
  resold_persons: number;
  capacity: number;
  held_persons: number;
  unassigned_excess: number;
}

interface MembershipRow extends PayoutMembership {
  num_persons: number;
}

export interface SettlementRunResults {
  settlements_started: number;
  settled: number;
  waiting_for_settlement: number;
  settlement_paused: number;
  settlement_refunds: number;
  settlement_refunds_recovered: number;
  settlement_refund_errors: number;
  /** refunds Stripe refused for lack of balance (retried next tick under a new attempt key) */
  settlement_refunds_waiting_balance: number;
  settlement_blocked_chargeback: number;
  settlement_transfers: number;
  settlement_transfer_errors: number;
  /** transfers that wait for the platform balance (pre-check or Stripe refusal) */
  settlement_transfers_waiting_balance: number;
  settlement_errors: number;
}

export function emptySettlementResults(): SettlementRunResults {
  return {
    settlements_started: 0, settled: 0, waiting_for_settlement: 0, settlement_paused: 0,
    settlement_refunds: 0, settlement_refunds_recovered: 0, settlement_refund_errors: 0,
    settlement_refunds_waiting_balance: 0, settlement_blocked_chargeback: 0, settlement_transfers: 0,
    settlement_transfer_errors: 0, settlement_transfers_waiting_balance: 0, settlement_errors: 0,
  };
}

export interface SettlementDeps {
  /**
   * Live Connect check (cron-payout: syncConnectStatus). Injected because
   * ./stripe.ts loads the Stripe SDK at runtime. Throws when Stripe cannot be asked.
   */
  connectReady: (userId: string, accountId: string | null, mirrored: boolean) => Promise<boolean>;
  now?: () => Date;
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

/**
 * F_eff and f of an approved settlement: counted_amount_cents (set at the
 * decision), else min(F, R_cap); f = final_seat_share_cents, else
 * divRound(F_eff, N). Null when the amount is missing or does not add up: no
 * money moves on a settlement that cannot be explained.
 */
export function settlementAmounts(
  s: Pick<ExecSettlement, "counted_amount_cents" | "approved_amount_cents" | "final_seat_share_cents" | "r_cap_cents" | "seats_total">
    & Partial<Pick<ExecSettlement, "rules_version" | "r_max_cents">>,
): { countedCents: number; seatShareCents: number } | null {
  const version = settlementVersion(s);
  // v2 splits up to R_max (D2.A4), v1 up to R_cap.
  const limit = version === 2 ? s.r_max_cents ?? null : s.r_cap_cents;
  if (limit == null || !Number.isSafeInteger(limit) || limit < s.r_cap_cents) return null;
  const counted = s.counted_amount_cents ??
    (s.approved_amount_cents != null ? Math.min(s.approved_amount_cents, limit) : null);
  if (counted == null || !Number.isSafeInteger(counted) || counted <= 0 || counted > limit) return null;
  if (!Number.isInteger(s.seats_total) || s.seats_total < 2) return null;
  const expected = finalSeatShare(counted, s.seats_total, version);
  const f = s.final_seat_share_cents ?? expected;
  if (f !== expected) return null;
  return { countedCents: counted, seatShareCents: f };
}

/** The frozen rules version of a settlement row (missing = 1, the rows before the democratic migration). */
export function settlementVersion(s: { rules_version?: number | null }): RulesVersion {
  return rulesVersionOf(s.rules_version ?? 1);
}

/** A.4 never profit: sum(final_share) <= f * K. */
export function withinCapacity(finalShares: number[], seatShareCents: number, capacity: number): boolean {
  return finalShares.reduce((sum, v) => sum + v, 0) <= seatShareCents * Math.max(0, capacity);
}

/** settlement_refund_status from a Stripe Refund object's status. */
export function refundStatusFromStripe(status: string | null | undefined): SettlementRefundStatus {
  switch (status) {
    case "succeeded":
      return "succeeded";
    case "failed":
      return "failed";
    case "canceled":
      return "canceled";
    default:
      // pending, requires_action: Stripe still completes or fails it
      return "pending";
  }
}

/** True when the payment's refund half is done for now (C.2 step 8). */
export function refundHalfDone(p: Pick<SettlementPaymentRow, "status" | "settlement_refund_status" | "stripe_settlement_refund_id" | "final_share_cents">): boolean {
  if (p.status === "refunded") return true;
  if (p.final_share_cents == null) return false;
  const st = p.settlement_refund_status;
  if (st === "pending") return !!p.stripe_settlement_refund_id;
  return st != null && REFUND_DONE_STATUSES.includes(st);
}

/** C.2 step 9: the transfer amount (never below 0). */
export function settlementTransferCents(finalShareCents: number | null, nettedCents: number): number {
  if (finalShareCents == null) throw new Error("final_share_cents missing: payment not frozen");
  return Math.max(0, finalShareCents - Math.max(0, nettedCents));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

const SETTLEMENT_COLUMNS =
  "ride_group_id, status, version, richtpreis_cents, seats_total, r_cap_cents, approved_total_cents, " +
  "approved_amount_cents, counted_amount_cents, final_seat_share_cents, decision, settle_due_at, " +
  "execution_started_at, refunds_done_at, transfers_done_at, escalation_reasons, rules_version, r_max_cents, " +
  "seat_cap_cents, topup_total_cents, topups_open_until, topups_done_at";

async function readSettlement(admin: Admin, rideId: string): Promise<ExecSettlement | null> {
  const { data, error } = await admin.from("ride_settlements").select(SETTLEMENT_COLUMNS).eq("ride_group_id", rideId).maybeSingle();
  if (error) throw new Error(`ride_settlements read failed (${rideId}): ${error.message}`);
  return data as unknown as ExecSettlement | null;
}

async function readRide(admin: Admin, rideId: string): Promise<RideRow | null> {
  const { data, error } = await admin
    .from("ride_groups")
    .select("id, initiator_id, seats_total, fee_pct, status, settlement_model, settlement_rules_version, topup_min_cents")
    .eq("id", rideId)
    .maybeSingle();
  if (error) throw new Error(`ride_groups read failed (${rideId}): ${error.message}`);
  return data as RideRow | null;
}

async function readPaymentRow(admin: Admin, paymentId: string): Promise<SettlementPaymentRow | null> {
  const { data, error } = await admin.from("payments").select("*").eq("id", paymentId).maybeSingle();
  if (error) throw new Error(`payments read failed (${paymentId}): ${error.message}`);
  return data as SettlementPaymentRow | null;
}

export async function resaleAllocation(admin: Admin, rideId: string): Promise<AllocationRow[]> {
  const { data, error } = await admin.rpc("ride_resale_allocation", { p_group: rideId });
  if (error) throw new Error(`ride_resale_allocation failed (${rideId}): ${error.message}`);
  return (data ?? []) as AllocationRow[];
}

async function countOpen(admin: Admin, table: "disputes" | "receipt_objections", rideId: string): Promise<number> {
  const { count, error } = await admin
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("ride_group_id", rideId)
    .eq("status", "open");
  if (error) throw new Error(`${table} lookup failed (${rideId}): ${error.message}`);
  return count ?? 0;
}

type Transition = { applied: boolean; reason?: string; status?: string; version?: number };

async function transition(
  admin: Admin,
  rideId: string,
  from: string[],
  to: string,
  patch: Record<string, unknown>,
  expectedVersion: number | null,
): Promise<Transition> {
  const { data, error } = await admin.rpc("settlement_transition", {
    p_ride: rideId,
    p_from: from,
    p_to: to,
    p_patch: patch,
    p_actor_kind: "cron",
    p_actor_id: null,
    p_expected_version: expectedVersion,
  });
  if (error) throw new Error(`settlement_transition ${from.join("|")} -> ${to} failed (${rideId}): ${error.message}`);
  return data as Transition;
}

/** set_settlement_refund_status (C.3); throws on DB errors. */
export async function setRefundStatus(
  admin: Admin,
  paymentId: string,
  to: SettlementRefundStatus,
  eventCreated: string | null = null,
): Promise<string> {
  const { data, error } = await admin.rpc("set_settlement_refund_status", {
    p_payment: paymentId,
    p_to: to,
    p_event_created: eventCreated,
  });
  if (error) throw new Error(`set_settlement_refund_status ${to} failed (payment ${paymentId}): ${error.message}`);
  return String(data);
}

// ---------------------------------------------------------------------------
// Stripe helpers
// ---------------------------------------------------------------------------

async function chargeIdOf(stripe: Stripe, payment: PaymentRow): Promise<string | null> {
  if (payment.stripe_charge_id) return payment.stripe_charge_id;
  if (!payment.stripe_payment_intent_id) return null;
  const intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
  const latest = intent.latest_charge;
  return typeof latest === "string" ? latest : latest?.id ?? null;
}

/** The latest Stripe dispute of a charge, or null. Throws when Stripe cannot be asked. */
export async function latestDispute(stripe: Stripe, chargeId: string): Promise<Stripe.Dispute | null> {
  const list = await stripe.disputes.list({ charge: chargeId, limit: 10 });
  const sorted = [...list.data].sort((a, b) => b.created - a.created);
  return sorted[0] ?? null;
}

export type DisputeState = "none" | "open" | "lost" | "resolved";

/** Where a disputed charge stands (C.4). `charge.disputed` stays true after a won dispute. */
export async function disputeState(stripe: Stripe, charge: Stripe.Charge): Promise<DisputeState> {
  if (!charge.disputed) return "none";
  const dispute = await latestDispute(stripe, charge.id);
  if (!dispute) return "open"; // disputed without a readable dispute: never "resolved"
  if (dispute.status === "lost") return "lost";
  if (RESOLVED_FOR_MERCHANT_STATUSES.includes(dispute.status)) return "resolved";
  return "open";
}

/**
 * Our settlement refunds of this payment at Stripe (metadata kind 'settlement'
 * + payment_id), newest first. Throws when Stripe cannot be asked: a failed
 * lookup must never lead to a second refund.
 */
export async function findSettlementRefunds(stripe: Stripe, chargeId: string, paymentId: string): Promise<Stripe.Refund[]> {
  const found: Stripe.Refund[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; ; page++) {
    if (page >= 10) throw new Error(`refund lookup: too many refunds on charge ${chargeId}`);
    const params: Stripe.RefundListParams = { charge: chargeId, limit: 100 };
    if (startingAfter) params.starting_after = startingAfter;
    const list: Stripe.ApiList<Stripe.Refund> = await stripe.refunds.list(params);
    found.push(...list.data.filter((r: Stripe.Refund) => r.metadata?.kind === "settlement" && r.metadata?.payment_id === paymentId));
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return found.sort((a, b) => b.created - a.created);
}

// ---------------------------------------------------------------------------
// Corrections after settlement (B.6, G.6)
// ---------------------------------------------------------------------------

/**
 * The correction refund of `correctionId` at Stripe (metadata.correction_id),
 * newest first; [] when there is none. Every refund of the payment's charge
 * is listed (a lost create response must never lead to a second refund).
 */
export async function findCorrectionRefunds(
  stripe: Stripe,
  ref: { chargeId?: string | null; paymentIntentId?: string | null },
  correctionId: string,
): Promise<Stripe.Refund[]> {
  if (!ref.chargeId && !ref.paymentIntentId) throw new Error(`correction ${correctionId}: no charge to look up`);
  const found: Stripe.Refund[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; ; page++) {
    if (page >= 10) throw new Error(`correction lookup: too many refunds (${correctionId})`);
    const params: Stripe.RefundListParams = ref.chargeId
      ? { charge: ref.chargeId, limit: 100 }
      : { payment_intent: ref.paymentIntentId!, limit: 100 };
    if (startingAfter) params.starting_after = startingAfter;
    const list: Stripe.ApiList<Stripe.Refund> = await stripe.refunds.list(params);
    found.push(...list.data.filter((r: Stripe.Refund) => r.metadata?.kind === "correction" && r.metadata?.correction_id === correctionId));
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return found.sort((a, b) => b.created - a.created);
}

/**
 * G.6: the receivable of a correction against the ride's initiator, at most
 * once (unique on correction_id). Called by settlement-correction and by the
 * refund webhook, so a lost response still books it.
 */
export async function bookCorrectionReceivable(
  admin: Admin,
  correction: { id: string; ride_group_id: string; amount_cents: number },
  initiatorId?: string | null,
): Promise<"booked" | "exists"> {
  const { data: existing, error: readError } = await admin
    .from("initiator_receivables").select("id").eq("correction_id", correction.id).maybeSingle();
  if (readError) throw new Error(`initiator_receivables read failed (${correction.id}): ${readError.message}`);
  if (existing) return "exists";
  let userId = initiatorId ?? null;
  if (!userId) {
    const { data: ride, error } = await admin.from("ride_groups").select("initiator_id").eq("id", correction.ride_group_id).maybeSingle();
    if (error || !ride) throw new Error(`ride_groups read failed (${correction.ride_group_id}): ${error?.message ?? "not found"}`);
    userId = (ride as { initiator_id: string }).initiator_id;
  }
  const { error } = await admin.from("initiator_receivables").insert({
    user_id: userId, source_ride_group_id: correction.ride_group_id, correction_id: correction.id, amount_cents: correction.amount_cents,
  });
  if (!error) return "booked";
  if (error.code === "23505") return "exists";
  throw new Error(`initiator_receivables insert failed (${correction.id}): ${error.message}`);
}

// ---------------------------------------------------------------------------
// Marking payments
// ---------------------------------------------------------------------------

/**
 * The charge is fully refunded at Stripe (by hand, or a retry after the key
 * expired): the payment is 'refunded' and never transferred. Guarded on the
 * held statuses. A settlement refund still waiting to be created (pending,
 * no Refund id) is not needed any more: not_needed_refunded, so it neither
 * holds up refunds_done_at nor is reserved any more.
 */
async function markRefundedByHand(admin: Admin, payment: SettlementPaymentRow, rideId: string): Promise<void> {
  const { error } = await admin
    .from("payments")
    .update({ status: "refunded", refunded_at: new Date().toISOString() })
    .eq("id", payment.id)
    .in("status", HELD_STATUSES);
  if (error) throw new Error(`payments update to refunded failed (${payment.id}): ${error.message}`);
  await resolveUnneededRefund(admin, payment.id);
  await sendMoneyAlert(admin, "payment_refunded_by_hand", {
    rideId,
    paymentId: payment.id,
    detail: "Die Zahlung ist bei Stripe schon voll erstattet. Sie wird nicht ausgezahlt und nicht abgerechnet.",
  }, { marker: `alert:refunded_by_hand:${payment.id}` });
}

/**
 * pending -> not_needed_refunded, only while no Refund of ours was recorded
 * (the caller has looked up Stripe or knows the charge is fully refunded).
 */
async function resolveUnneededRefund(admin: Admin, paymentId: string): Promise<void> {
  const fresh = await readPaymentRow(admin, paymentId);
  if (!fresh || fresh.settlement_refund_status !== "pending" || fresh.stripe_settlement_refund_id) return;
  await setRefundStatus(admin, paymentId, "not_needed_refunded");
}

/**
 * A payment refunded in full outside the settlement (dashboard, webhook set
 * 'refunded') while its settlement refund was still pending without a Refund
 * id: record our refund if Stripe has one, else mark it not needed.
 */
async function settlePendingOnRefunded(admin: Admin, stripe: Stripe, rideId: string, payment: SettlementPaymentRow): Promise<void> {
  const chargeId = payment.stripe_charge_id ?? await chargeIdOf(stripe, payment);
  if (!chargeId) return;
  const found = await findSettlementRefunds(stripe, chargeId, payment.id);
  const refund = found.find((r) => r.status !== "failed" && r.status !== "canceled") ?? found[0] ?? null;
  if (!refund) {
    await resolveUnneededRefund(admin, payment.id);
    return;
  }
  const { data: recorded, error } = await admin
    .from("payments")
    .update({ stripe_settlement_refund_id: refund.id, settlement_refunded_at: new Date().toISOString() })
    .eq("id", payment.id)
    .eq("settlement_refund_status", "pending")
    .is("stripe_settlement_refund_id", null)
    .select("id");
  if (error) throw new Error(`recording settlement refund ${refund.id} failed (payment ${payment.id}): ${error.message}`);
  if (recorded && recorded.length > 0) {
    const to = refundStatusFromStripe(refund.status);
    if (to !== "pending") await setRefundStatus(admin, payment.id, to);
  }
  console.info("Settlement refund recorded on a fully refunded payment", { ride: rideId, payment: payment.id, refund: refund.id });
}

/** Chargeback lost (C.4): refund status not_needed_chargeback, payment refunded (never transferred). */
async function chargebackLost(admin: Admin, stripe: Stripe, payment: SettlementPaymentRow, rideId: string): Promise<void> {
  if (payment.settlement_refund_status === "pending") await setRefundStatus(admin, payment.id, "blocked_chargeback");
  if (payment.settlement_refund_status != null) await setRefundStatus(admin, payment.id, "not_needed_chargeback");
  const outcome = await markChargebackLost(admin, stripe, payment);
  if (outcome === "already_transferred") {
    await sendMoneyAlert(admin, "chargeback_lost_after_transfer", {
      rideId,
      paymentId: payment.id,
      detail: "Die Bank hat die Zahlung zurückgebucht, der Anteil war aber schon an die Initiator:in ausgezahlt. Bitte von Hand klären.",
    }, { marker: `alert:chargeback_lost:${payment.id}` });
  }
}

// ---------------------------------------------------------------------------
// Netting (G.6): open receivables of the initiator against this transfer
// ---------------------------------------------------------------------------

/**
 * Cents of this payment's transfer kept back for the initiator's open
 * receivables. Idempotent: recoveries already written for the payment are
 * reused (the retry of a failed transfer nets the same amount, so its key
 * matches). A receivable's recovered_cents is always set to the sum of its
 * recovery rows, so a crash between the two writes heals on the next run.
 */
export async function netReceivables(admin: Admin, payment: SettlementPaymentRow, initiatorId: string, maxCents: number): Promise<number> {
  const { data: existing, error } = await admin
    .from("receivable_recoveries")
    .select("receivable_id, amount_cents")
    .eq("payment_id", payment.id);
  if (error) throw new Error(`receivable_recoveries read failed (${payment.id}): ${error.message}`);
  const rows = (existing ?? []) as Array<{ receivable_id: string; amount_cents: number }>;
  if (rows.length > 0) {
    for (const r of rows) await syncReceivable(admin, r.receivable_id);
    return rows.reduce((s, r) => s + r.amount_cents, 0);
  }
  if (maxCents <= 0) return 0;

  const { data: open, error: openError } = await admin
    .from("initiator_receivables")
    .select("id, amount_cents, created_at")
    .eq("user_id", initiatorId)
    .eq("status", "open")
    .order("created_at", { ascending: true });
  if (openError) throw new Error(`initiator_receivables read failed: ${openError.message}`);

  let left = maxCents;
  let netted = 0;
  for (const receivable of (open ?? []) as Array<{ id: string; amount_cents: number }>) {
    if (left <= 0) break;
    const used = await recoveredSum(admin, receivable.id);
    const remaining = receivable.amount_cents - used;
    if (remaining <= 0) {
      await syncReceivable(admin, receivable.id);
      continue;
    }
    const take = Math.min(remaining, left);
    const { error: insertError } = await admin
      .from("receivable_recoveries")
      .insert({ receivable_id: receivable.id, payment_id: payment.id, amount_cents: take });
    if (insertError) throw new Error(`receivable_recoveries insert failed: ${insertError.message}`);
    // A concurrent run may have netted the same receivable from another payment.
    if (await recoveredSum(admin, receivable.id) > receivable.amount_cents) {
      await admin.from("receivable_recoveries").delete().eq("receivable_id", receivable.id).eq("payment_id", payment.id);
      console.warn("Receivable netted concurrently, this payment keeps its share", { receivable: receivable.id, payment: payment.id });
      break;
    }
    await syncReceivable(admin, receivable.id);
    left -= take;
    netted += take;
  }
  return netted;
}

async function recoveredSum(admin: Admin, receivableId: string): Promise<number> {
  const { data, error } = await admin.from("receivable_recoveries").select("amount_cents").eq("receivable_id", receivableId);
  if (error) throw new Error(`receivable_recoveries read failed (${receivableId}): ${error.message}`);
  return ((data ?? []) as Array<{ amount_cents: number }>).reduce((s, r) => s + r.amount_cents, 0);
}

async function syncReceivable(admin: Admin, receivableId: string): Promise<void> {
  const { data: receivable, error } = await admin
    .from("initiator_receivables")
    .select("id, amount_cents, status")
    .eq("id", receivableId)
    .maybeSingle();
  if (error) throw new Error(`initiator_receivables read failed (${receivableId}): ${error.message}`);
  if (!receivable || receivable.status === "written_off") return;
  const recovered = Math.min(await recoveredSum(admin, receivableId), receivable.amount_cents);
  const { error: updateError } = await admin
    .from("initiator_receivables")
    .update({ recovered_cents: recovered, status: recovered >= receivable.amount_cents ? "recovered" : "open" })
    .eq("id", receivableId)
    .neq("status", "written_off");
  if (updateError) throw new Error(`initiator_receivables update failed (${receivableId}): ${updateError.message}`);
}

/**
 * A correction booked while the settlement is executing (an objection by
 * e-mail upheld before the payout, AGB § 6 Abs. 6): its receivable is netted
 * against the transfer of the corrected payment itself. That transfer then
 * never asks the charge for more than the refunds leave on it
 * (source_transaction), and the initiator never receives the corrected part.
 * Only for a payment that is frozen, still held and not netted yet; otherwise
 * the receivable stays open and nets against the initiator's next transfer
 * (netReceivables). Returns the cents pinned to the payment.
 */
export async function pinCorrectionRecovery(admin: Admin, correctionId: string, paymentId: string): Promise<number> {
  const current = await readPaymentRow(admin, paymentId);
  if (!current || !HELD_STATUSES.includes(current.status) || current.final_share_cents == null) return 0;
  const { data: netted, error: nettedError } = await admin.from("receivable_recoveries").select("receivable_id").eq("payment_id", current.id);
  if (nettedError) throw new Error(`receivable_recoveries read failed (${current.id}): ${nettedError.message}`);
  if ((netted ?? []).length > 0) return 0;
  const { data: receivable, error } = await admin.from("initiator_receivables")
    .select("id, amount_cents, status").eq("correction_id", correctionId).maybeSingle();
  if (error) throw new Error(`initiator_receivables read failed (${correctionId}): ${error.message}`);
  if (!receivable || receivable.status !== "open") return 0;
  const take = Math.min(receivable.amount_cents - await recoveredSum(admin, receivable.id), baseShareCents(current));
  if (take <= 0) return 0;
  const { error: insertError } = await admin.from("receivable_recoveries")
    .insert({ receivable_id: receivable.id, payment_id: current.id, amount_cents: take });
  if (insertError) throw new Error(`receivable_recoveries insert failed: ${insertError.message}`);
  // A transfer of another ride may have netted the same receivable meanwhile.
  if (await recoveredSum(admin, receivable.id) > receivable.amount_cents) {
    await admin.from("receivable_recoveries").delete().eq("receivable_id", receivable.id).eq("payment_id", current.id);
    console.warn("Correction receivable netted concurrently, not pinned", { receivable: receivable.id, payment: current.id });
    return 0;
  }
  await syncReceivable(admin, receivable.id);
  return take;
}

// ---------------------------------------------------------------------------
// C.2 step 9: the transfer of one frozen payment
// ---------------------------------------------------------------------------

export type SettlementTransferOutcome = "created" | "recovered" | "zero" | "skipped" | "waiting_balance";

/** The payment's transfer is done (its money_waits row may close); 'skipped' moved nothing. */
export function settlementTransferMoved(outcome: SettlementTransferOutcome): boolean {
  return outcome === "created" || outcome === "recovered" || outcome === "zero";
}

/**
 * transferShare for receipt rides: amount = final_share - netted receivables,
 * metadata kind 'settlement', source_transaction only when the charge still
 * holds the share (platform_absorbed = 0). A transfer of 0 is recorded as
 * transferred without a Stripe call. Same lookup-before-create and the same
 * idempotency key as money.ts transferShare.
 */
export async function transferSettlementShare(
  admin: Admin,
  stripe: Stripe,
  payment: SettlementPaymentRow,
  destinationAccount: string,
  initiatorId: string,
): Promise<SettlementTransferOutcome> {
  const current = await readPaymentRow(admin, payment.id);
  if (!current || current.status !== payment.status || !HELD_STATUSES.includes(current.status)) {
    console.warn("Settlement transfer skipped: payment changed since it was read", {
      payment: payment.id, read: payment.status, now: current?.status ?? null,
    });
    return "skipped";
  }
  if (current.final_share_cents == null) throw new Error(`payment ${current.id} is not frozen`);

  const existing = await findTransferForPayment(stripe, current);
  if (existing) {
    await recordTransfer(admin, current, existing);
    if (existing.reversed) {
      throw new Error(`transfer ${existing.id} for payment ${current.id} exists but was reversed: decide by hand`);
    }
    return "recovered";
  }

  // Re-read after the Stripe call: a refund that landed meanwhile must not be paid out as well.
  const beforeCreate = await readPaymentRow(admin, payment.id);
  if (beforeCreate?.status !== current.status) {
    console.warn("Settlement transfer skipped: payment changed during the lookup", {
      payment: payment.id, read: current.status, now: beforeCreate?.status ?? null,
    });
    return "skipped";
  }

  // v2: the top-up share is paid by the top-up charge (stripe-topup.ts), not here.
  const base = baseShareCents(current);
  const netted = await netReceivables(admin, current, initiatorId, base);
  const amount = settlementTransferCents(base, netted);

  if (amount === 0) {
    // Fully netted (or k = p): nothing moves, the payment is done.
    const { error: upsertError } = await admin.from("transfers").upsert({
      payment_id: current.id,
      ride_group_id: current.ride_group_id,
      stripe_transfer_id: null,
      destination_account: destinationAccount,
      amount_cents: 0,
      status: "paid",
    }, { onConflict: "payment_id" });
    if (upsertError) throw new Error(`transfers upsert (0) failed (${current.id}): ${upsertError.message}`);
    const { error: markError } = await admin
      .from("payments")
      .update({ status: "transferred" })
      .eq("id", current.id)
      .in("status", HELD_STATUSES);
    if (markError) throw new Error(`payments update to transferred failed (${current.id}): ${markError.message}`);
    return "zero";
  }

  // Sourced transfers (the charge still holds the share) never wait for the
  // platform balance. Only a transfer without source_transaction is paid from
  // the available platform balance: it runs under the platform-funds lease and
  // only when the free balance covers it (payout decoupling, D4).
  const sourced = !!current.stripe_charge_id && !needsPlatformFunding(current);
  const params = (row: SettlementPaymentRow) => ({
    amount,
    currency: "eur",
    destination: destinationAccount,
    transfer_group: row.ride_group_id,
    ...(sourced ? { source_transaction: row.stripe_charge_id as string } : {}),
    metadata: {
      payment_id: row.id,
      ride_group_id: row.ride_group_id,
      kind: "settlement",
      ...(netted > 0 ? { netted_cents: String(netted) } : {}),
    },
  });
  if (sourced) {
    const transfer = await stripe.transfers.create(params(current), { idempotencyKey: transferIdempotencyKey(current) });
    await recordTransfer(admin, current, transfer);
    return "created";
  }

  const gate = await withPlatformFunds(admin, stripe, {
    kind: "settlement_transfer", itemId: current.id, rideId: current.ride_group_id, amountCents: amount,
    excludePaymentId: current.id,
  }, async (): Promise<SettlementTransferOutcome> => {
    // Amendment 7: another worker may have moved this payment while we waited
    // for the lease (a refund landed, a transfer under another key). Re-read,
    // look up again and build the key from the re-read row.
    const again = await readPaymentRow(admin, current.id);
    if (!again || again.status !== current.status || again.updated_at !== current.updated_at) {
      console.warn("Settlement transfer skipped: payment changed while waiting for the platform funds lease", {
        payment: current.id, read: current.status, now: again?.status ?? null,
      });
      return "skipped";
    }
    const found = await findTransferForPayment(stripe, again);
    if (found) {
      await recordTransfer(admin, again, found);
      if (found.reversed) {
        throw new Error(`transfer ${found.id} for payment ${again.id} exists but was reversed: decide by hand`);
      }
      return "recovered";
    }
    const transfer = await stripe.transfers.create(params(again), {
      idempotencyKey: transferIdempotencyKey(again), ...PLATFORM_FUNDS_STRIPE_OPTIONS,
    });
    await recordTransfer(admin, again, transfer);
    return "created";
  }, new Date(), settlementTransferMoved);
  if (gate.status === "waiting") return "waiting_balance";
  return gate.value;
}

// ---------------------------------------------------------------------------
// Fixed rides: A.6 resale cap (dark: settlement_config.fixed_resale_cap_enabled)
// ---------------------------------------------------------------------------

/** The raw switch (parseSettlementConfig does not know it). Missing or unreadable = off. */
export async function fixedResaleCapEnabled(admin: Admin): Promise<boolean> {
  const { data, error } = await admin
    .from("settlement_config")
    .select("value")
    .eq("key", "fixed_resale_cap_enabled")
    .maybeSingle();
  if (error) {
    console.error("settlement_config read failed: fixed resale cap stays off", { error: error.message });
    return false;
  }
  const value = (data as { value?: unknown } | null)?.value;
  return value === true || value === "true";
}

export interface FixedResaleCapResult {
  /** payable minus the bookings with resold persons */
  payable: PaymentRow[];
  /** bookings refunded in full this run */
  refunded: number;
  /** bookings with resold persons still to refund (error or changed): the ride must not complete */
  pending: number;
  errors: number;
  /** capacity_invariant: more persons held than seats even after the cap; no transfers this run */
  capacityViolation: boolean;
}

/**
 * A.6 for fixed rides: a late-cancelled booking whose seat was sold again
 * (resold_persons > 0) is fully refunded through refundPayment (the fixed
 * model has no partial refund); the platform waives its fee. The other
 * bookings are paid out as before.
 */
export async function applyFixedResaleCap(
  admin: Admin,
  stripe: Stripe,
  rideId: string,
  payable: PaymentRow[],
): Promise<FixedResaleCapResult> {
  const allocation = await resaleAllocation(admin, rideId);
  const resold = new Map(allocation.map((a) => [a.payment_id, a.resold_persons]));
  const result: FixedResaleCapResult = { payable: [], refunded: 0, pending: 0, errors: 0, capacityViolation: false };
  if (allocation.some((a) => a.unassigned_excess > 0)) {
    result.capacityViolation = true;
    await sendMoneyAlert(admin, "fixed_resale_capacity", {
      rideId,
      detail: "Mehr Personen halten einen Platz, als die Fahrt Plätze hat, auch nach der Neubuchungs-Regel. Auszahlung angehalten.",
    }, { marker: "alert:fixed_resale_capacity" });
  }
  for (const payment of payable) {
    if ((resold.get(payment.id) ?? 0) <= 0) {
      result.payable.push(payment);
      continue;
    }
    try {
      const outcome = await refundPayment(admin, stripe, payment, { checkTransfers: true });
      if (outcome.outcome === "refunded") {
        result.refunded++;
        console.warn("Fixed ride: late-cancelled seat was sold again, booking refunded (A.6)", { ride: rideId, payment: payment.id });
      } else {
        result.pending++;
      }
    } catch (err) {
      result.errors++;
      result.pending++;
      console.error("Fixed ride resale refund failed: retried next run", { ride: rideId, payment: payment.id, error: (err as Error).message });
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/**
 * cron-payout's receipt part: executing settlements first (they finish what
 * an earlier run started), then approved ones that are due.
 */
export async function runReceiptSettlements(
  admin: Admin,
  stripe: Stripe,
  deps: SettlementDeps,
  results: SettlementRunResults,
): Promise<void> {
  const now = deps.now?.() ?? new Date();

  const { data: executing, error: execError } = await admin
    .from("ride_settlements")
    .select(SETTLEMENT_COLUMNS)
    .eq("status", "executing")
    .order("execution_started_at", { ascending: false })
    .limit(SETTLEMENT_EXEC_BATCH);
  if (execError) {
    console.error("Executing settlements lookup failed: none continued this run", { error: execError.message });
    results.settlement_errors++;
  }
  for (const s of (executing ?? []) as unknown as ExecSettlement[]) {
    try {
      await executeSettlement(admin, stripe, deps, s, results);
    } catch (err) {
      results.settlement_errors++;
      console.error("Settlement step failed: continued next run", { ride: s.ride_group_id, error: (err as Error).message });
    }
  }

  const { data: due, error: dueError } = await admin
    .from("ride_settlements")
    .select(SETTLEMENT_COLUMNS)
    .eq("status", "approved")
    .lte("settle_due_at", now.toISOString())
    .order("settle_due_at", { ascending: true })
    .limit(SETTLEMENT_START_BATCH);
  if (dueError) {
    console.error("Due settlements lookup failed: none started this run", { error: dueError.message });
    results.settlement_errors++;
    return;
  }
  for (const s of (due ?? []) as unknown as ExecSettlement[]) {
    try {
      const started = await startSettlement(admin, s, results);
      if (started) await executeSettlement(admin, stripe, deps, started, results);
    } catch (err) {
      results.settlement_errors++;
      console.error("Settlement start failed: retried next run", { ride: s.ride_group_id, error: (err as Error).message });
    }
  }
}

/** v2 inputs of finalCharge (frozen per ride). */
export interface ChargeTerms {
  rulesVersion: RulesVersion;
  seatCapCents: number | null;
  topupMinCents: number;
}

/** Frozen amounts of a booking with X = 0 (preview for the capacity check). */
function previewBookings(
  allocation: AllocationRow[],
  amounts: Map<string, number>,
  seatShareCents: number,
  feePct: number,
  terms: ChargeTerms,
): { finalShares: number[] } {
  const finalShares: number[] = [];
  for (const a of allocation) {
    if (!HELD_STATUSES.includes(a.payment_status)) continue;
    const amount = amounts.get(a.payment_id);
    if (amount == null) continue;
    const fc = finalCharge({
      amountCents: amount,
      seatShareCents,
      persons: a.num_persons,
      resoldPersons: a.resold_persons,
      feePct,
      rulesVersion: terms.rulesVersion,
      ...(terms.seatCapCents != null ? { seatCapCents: terms.seatCapCents } : {}),
      topupMinCents: terms.topupMinCents,
    });
    finalShares.push(fc.final_share_cents);
  }
  return { finalShares };
}

/**
 * Transition 14 with its preconditions: amounts explainable, capacity (A.4).
 * The platform balance plays no part (payout decoupling): refunds and sourced
 * transfers do not need it, platform-funded items wait per item. Returns the
 * executing row, or null when the ride waits (counted) or was escalated.
 */
async function startSettlement(
  admin: Admin,
  s: ExecSettlement,
  results: SettlementRunResults,
): Promise<ExecSettlement | null> {
  const rideId = s.ride_group_id;
  const ride = await readRide(admin, rideId);
  if (!ride || ride.settlement_model !== "receipt") {
    console.error("Approved settlement without a receipt ride: not started", { ride: rideId, model: ride?.settlement_model ?? null });
    results.settlement_errors++;
    return null;
  }
  const amounts = settlementAmounts(s);
  if (!amounts) {
    results.settlement_errors++;
    await sendMoneyAlert(admin, "settlement_amount_invalid", {
      rideId,
      detail: `Freigegebener Betrag fehlt oder passt nicht (verteilt ${s.counted_amount_cents ?? "?"}, pro Platz ${s.final_seat_share_cents ?? "?"}, Puffergrenze ${s.r_cap_cents}). Nicht gestartet.`,
    }, { marker: `alert:amount_invalid:v${s.version}` });
    return null;
  }

  const allocation = await resaleAllocation(admin, rideId);
  const paymentIds = allocation.map((a) => a.payment_id);
  const amountById = new Map<string, number>();
  if (paymentIds.length > 0) {
    const { data, error } = await admin.from("payments").select("id, amount_cents").in("id", paymentIds);
    if (error) throw new Error(`payments read failed (${rideId}): ${error.message}`);
    for (const p of (data ?? []) as Array<{ id: string; amount_cents: number }>) amountById.set(p.id, p.amount_cents);
  }
  const capacity = allocation[0]?.capacity ?? Math.max(0, ride.seats_total - 1);
  const preview = previewBookings(allocation, amountById, amounts.seatShareCents, ride.fee_pct, chargeTermsOf(s, ride));
  if (allocation.some((a) => a.unassigned_excess > 0) || !withinCapacity(preview.finalShares, amounts.seatShareCents, capacity)) {
    const escalated = await transition(admin, rideId, ["approved"], "escalated", { add_escalation_reasons: ["capacity_invariant"] }, s.version);
    results.settlement_errors++;
    await sendMoneyAlert(admin, "capacity_invariant", {
      rideId,
      detail: `Mehr bezahlte Plätze als angeboten (Kapazität ${capacity}). Abrechnung ${escalated.applied ? "zur Prüfung zurückgestellt" : "nicht gestartet"}.`,
    }, { marker: `alert:capacity:v${s.version}` });
    return null;
  }

  const started = await transition(admin, rideId, ["approved"], "executing", {
    counted_amount_cents: amounts.countedCents,
    final_seat_share_cents: amounts.seatShareCents,
  }, s.version);
  if (!started.applied) {
    // open dispute/objection, not due, version moved, initiator blocked, ...
    results.waiting_for_settlement++;
    console.warn("Settlement not started", { ride: rideId, reason: started.reason ?? null });
    return null;
  }
  results.settlements_started++;
  return await readSettlement(admin, rideId);
}

/** The frozen finalCharge inputs of a ride (rules version, seat cap c, top-up minimum). */
export function chargeTermsOf(
  s: Pick<ExecSettlement, "rules_version" | "seat_cap_cents">,
  ride: Pick<RideRow, "topup_min_cents">,
): ChargeTerms {
  return {
    rulesVersion: settlementVersion(s),
    seatCapCents: s.seat_cap_cents ?? null,
    topupMinCents: ride.topup_min_cents ?? TOPUP_MIN_CENTS,
  };
}

interface PaymentPlanEntry {
  payment: SettlementPaymentRow;
  membership: MembershipRow | undefined;
}

/**
 * One pass over an executing settlement: freeze, refund half, transfer half,
 * completion. Safe to run any number of times and concurrently.
 */
async function executeSettlement(
  admin: Admin,
  stripe: Stripe,
  deps: SettlementDeps,
  s: ExecSettlement,
  results: SettlementRunResults,
): Promise<void> {
  const rideId = s.ride_group_id;
  const ride = await readRide(admin, rideId);
  if (!ride || ride.settlement_model !== "receipt") {
    console.error("Executing settlement without a receipt ride", { ride: rideId });
    results.settlement_errors++;
    return;
  }
  const amounts = settlementAmounts(s);
  if (!amounts) {
    results.settlement_errors++;
    await sendMoneyAlert(admin, "settlement_amount_invalid", {
      rideId,
      detail: "Abrechnung läuft, aber der verteilte Betrag fehlt oder passt nicht. Es wird kein Geld bewegt.",
    }, { marker: `alert:amount_invalid:v${s.version}` });
    return;
  }
  const f = amounts.seatShareCents;
  const chargeTerms = chargeTermsOf(s, ride);
  const v2 = chargeTerms.rulesVersion === 2;

  // Disputes (P8) and open objections pause both halves (C.2).
  if ((await countOpen(admin, "disputes", rideId)) > 0 || (await countOpen(admin, "receipt_objections", rideId)) > 0) {
    results.settlement_paused++;
    return;
  }
  // Items of this ride that wait for the platform balance (keys `${kind}:${id}`);
  // the refund and transfer steps add and remove keys as they go.
  const waits = await openMoneyWaits(admin, rideId);

  const allocation = await resaleAllocation(admin, rideId);
  const allocationById = new Map(allocation.map((a) => [a.payment_id, a]));
  const capacity = allocation[0]?.capacity ?? Math.max(0, ride.seats_total - 1);

  const { data: paymentRows, error: paymentsError } = await admin
    .from("payments")
    .select("*")
    .eq("ride_group_id", rideId)
    .in("status", [...HELD_STATUSES, "transferred", "refunded"]);
  if (paymentsError) throw new Error(`payments lookup failed (${rideId}): ${paymentsError.message}`);
  const payments = (paymentRows ?? []) as SettlementPaymentRow[];
  const memberships = new Map<string, MembershipRow>();
  const membershipIds = [...new Set(payments.map((p) => p.membership_id))];
  if (membershipIds.length > 0) {
    const { data, error } = await admin.from("memberships").select("id, status, role, num_persons").in("id", membershipIds);
    if (error) throw new Error(`memberships lookup failed (${rideId}): ${error.message}`);
    for (const m of (data ?? []) as MembershipRow[]) memberships.set(m.id, m);
  }

  // Which payments are settled (A.6), which belong back to the rider in full.
  const settle: PaymentPlanEntry[] = [];
  let refundPending = 0;
  for (const payment of payments) {
    if (payment.status === "refunded") continue;
    const membership = memberships.get(payment.membership_id);
    if (payment.status === "transferred") {
      if (payment.final_share_cents == null) {
        console.error("Transferred payment without frozen amounts on a receipt ride: check by hand", { ride: rideId, payment: payment.id });
        refundPending++;
      } else {
        settle.push({ payment, membership });
      }
      continue;
    }
    const reason = payoutBlocker(payment, membership, ride.initiator_id);
    if (!reason) {
      settle.push({ payment, membership });
      continue;
    }
    if (reason === "initiator_own_payment") {
      try {
        const outcome = await refundPayment(admin, stripe, payment);
        if (outcome.outcome === "refunded") continue;
      } catch (err) {
        console.error("Refund of the initiator's own payment failed: retried next run", { ride: rideId, payment: payment.id, error: (err as Error).message });
      }
    }
    console.error("Settlement skipped a payment that must be refunded in full", {
      ride: rideId, payment: payment.id, status: payment.status, membership: membership?.status ?? null, reason,
    });
    refundPending++;
  }

  // ---- 1. Freeze ---------------------------------------------------------
  for (const entry of settle) {
    const p = entry.payment;
    if (p.final_share_cents != null || !HELD_STATUSES.includes(p.status)) continue;
    const frozen = await freezePayment(admin, stripe, rideId, p, entry.membership, allocationById.get(p.id), f, ride.fee_pct, chargeTerms);
    // Not frozen: it left the settlement (refunded by hand, chargeback lost) or
    // changed. Use the row as it is now, so a refunded payment does not hold up
    // refunds_done_at until the next run.
    entry.payment = frozen ?? (await readPaymentRow(admin, p.id)) ?? p;
  }
  const frozenShares = settle
    .map((e) => e.payment)
    .filter((p) => p.status !== "refunded" && p.final_share_cents != null)
    .map((p) => p.final_share_cents as number);
  if (allocation.some((a) => a.unassigned_excess > 0) || !withinCapacity(frozenShares, f, capacity)) {
    await transition(admin, rideId, ["executing"], "executing", { add_escalation_reasons: ["capacity_invariant"] }, null);
    results.settlement_errors++;
    await sendMoneyAlert(admin, "capacity_invariant", {
      rideId,
      detail: `Nach dem Einfrieren: Summe der Anteile über ${f} x ${capacity}. Kein Geld bewegt, bitte von Hand klären.`,
    }, { marker: "alert:capacity:executing" });
    return;
  }

  // ---- 1b. Top-up rows (v2): one per payment with a Nachbelastung ---------
  if (v2) {
    const frozen = settle.map((e) => e.payment).filter((p) => p.final_share_cents != null);
    await ensureTopupRows(admin, rideId, frozen);
    const allFrozen = settle.every((e) => e.payment.status === "refunded" || e.payment.final_share_cents != null);
    const fresh = (await readSettlement(admin, rideId)) ?? s;
    if (allFrozen && fresh.topup_total_cents == null) {
      const total = frozen.filter((p) => p.status !== "refunded").reduce((sum, p) => sum + (p.topup_cents ?? 0), 0);
      const res = await transition(admin, rideId, ["executing"], "executing", {
        topup_total_cents: total,
        ...(total === 0 ? { topups_done_at: new Date().toISOString() } : {}),
      }, fresh.version);
      if (!res.applied) console.warn("topup_total_cents not set this run", { ride: rideId, reason: res.reason ?? null });
    }
  }

  // ---- 2. Refund half ----------------------------------------------------
  // A payment refunded in full by hand while its settlement refund was still
  // pending without an id: record ours if Stripe has it, else not needed.
  for (const p of payments) {
    if (p.status !== "refunded" || p.final_share_cents == null) continue;
    if (p.settlement_refund_status !== "pending" || p.stripe_settlement_refund_id) continue;
    try {
      await settlePendingOnRefunded(admin, stripe, rideId, p);
    } catch (err) {
      results.settlement_refund_errors++;
      console.error("Pending refund on a refunded payment not resolved: retried next run", { ride: rideId, payment: p.id, error: (err as Error).message });
    }
  }
  for (const entry of settle) {
    const p = entry.payment;
    if (p.status === "refunded" || p.final_share_cents == null) continue;
    try {
      entry.payment = await refundStep(admin, stripe, rideId, p, results, waits);
    } catch (err) {
      results.settlement_refund_errors++;
      console.error("Settlement refund step failed: retried next run (lookup first)", {
        ride: rideId, payment: p.id, error: (err as Error).message,
      });
    }
  }

  // ---- 2b. Top-up half (v2): off-session charges, links, defaults --------
  // Charged only after the objection window (the ride is executing) and
  // never while the booking's own charge has an open chargeback.
  let topupsResolved = false;
  if (v2) {
    const blocked = new Set(settle.filter((e) => e.payment.settlement_refund_status === "blocked_chargeback").map((e) => e.payment.id));
    const { routeName, emailCtx } = await loadGroup(admin, rideId);
    try {
      topupsResolved = (await runTopupsForRide(admin, stripe, rideId, {
        now: deps.now?.() ?? new Date(),
        blockedPayments: blocked,
        charge: { descriptionLabel: `${routeName}, Fahrt am ${emailCtx.departureLabel}` },
      })).resolved;
    } catch (err) {
      results.settlement_errors++;
      console.error("Top-up half failed: retried next run", { ride: rideId, error: (err as Error).message });
    }
  }

  let current = (await readSettlement(admin, rideId)) ?? s;
  const refundsDone = settle.every((e) => refundHalfDone(e.payment));
  if (refundsDone && !current.refunds_done_at) {
    const res = await transition(admin, rideId, ["executing"], "executing", { refunds_done_at: new Date().toISOString() }, current.version);
    if (!res.applied) console.warn("refunds_done_at not set this run", { ride: rideId, reason: res.reason ?? null });
    current = (await readSettlement(admin, rideId)) ?? current;
  }
  // Result and payout mails are retried while the settlement is executing;
  // completion below waits for them (bounded by MAIL_RETRY_HOURS). Rider
  // results go out per booking (payout decoupling D8): a booking whose refund
  // waits for the platform balance does not hold up the others' mails.
  let mailsOwed = false;
  if (!(await sendRiderResults(admin, rideId, current, settle.map((e) => e.payment), waits))) mailsOwed = true;

  // ---- 3. Transfer half --------------------------------------------------
  const transfersDone = await transferHalf(admin, stripe, deps, ride, current, settle, results, waits);
  current = (await readSettlement(admin, rideId)) ?? current;
  if (transfersDone && !current.transfers_done_at) {
    const res = await transition(admin, rideId, ["executing"], "executing", { transfers_done_at: new Date().toISOString() }, current.version);
    if (!res.applied) console.warn("transfers_done_at not set this run", { ride: rideId, reason: res.reason ?? null });
    current = (await readSettlement(admin, rideId)) ?? current;
  }
  // Once per ride (marker); retried while the ride is still executing.
  if (current.transfers_done_at) {
    if (!(await sendPayoutSent(admin, ride, current, f))) mailsOwed = true;
  }

  // ---- 3b. Top-ups done (v2): every top-up resolved for the initiator -----
  if (v2 && current.topup_total_cents != null && !current.topups_done_at) {
    if (topupsResolved) {
      const res = await transition(admin, rideId, ["executing"], "executing", { topups_done_at: new Date().toISOString() }, current.version);
      if (!res.applied) console.warn("topups_done_at not set this run", { ride: rideId, reason: res.reason ?? null });
      current = (await readSettlement(admin, rideId)) ?? current;
    }
  }
  if (v2 && current.topups_done_at && (current.topup_total_cents ?? 0) > 0) {
    const paid = await paidTopupTransfersCents(admin, rideId);
    if (paid > 0 && !(await sendInitiatorTopupPayout(admin, rideId, paid, "topup_payout_initiator"))) {
      if ((await markersWithPrefix(admin, rideId, "topup_payout_initiator")).size === 0) mailsOwed = true;
    }
  }

  // ---- 4. Completion (transition 15) -------------------------------------
  if (!current.refunds_done_at || !current.transfers_done_at || refundPending > 0) return;
  if (v2 && !current.topups_done_at) return;
  // A result or payout mail could not be queued (enqueue_email failed): stay
  // in 'executing' so the next cron-payout run (every 15 min) sends it. Only
  // 'executing' settlements are ever re-run, so settling now would lose the
  // mail for good. The money is done; after MAIL_RETRY_HOURS the ride is
  // completed anyway, so a queue outage cannot hold it (or trip
  // stuck_executing, 24 h) forever.
  if (mailsOwed) {
    const since = new Date(current.transfers_done_at).getTime();
    if (Date.now() < since + MAIL_RETRY_HOURS * 3_600_000) {
      console.warn("Settlement done, completion waits for result/payout mails (retried next run)", { ride: rideId });
      return;
    }
    console.error("Settlement mails still not queued after the retry window: completing without them", { ride: rideId });
  }
  const { data: completed, error: completeError } = await admin
    .from("ride_groups")
    .update({ status: "completed" })
    .eq("id", rideId)
    .eq("status", "locked")
    .select("id")
    .maybeSingle();
  if (completeError) throw new Error(`completing the ride failed (${rideId}): ${completeError.message}`);
  if (!completed) {
    const now = await readRide(admin, rideId);
    if (now?.status !== "completed") {
      console.error("Settlement done but the ride is not locked: not settled", { ride: rideId, status: now?.status ?? null });
      return;
    }
  }
  const settled = await transition(admin, rideId, ["executing"], "settled", {}, null);
  if (settled.applied) {
    results.settled++;
    // Amendment 15: the consent "für diese Fahrt" ends with the settlement
    // (a top-up still unpaid keeps its mandate until it is paid or waived).
    if (v2) await endRideMandates(admin, stripe, rideId);
  }
}

/** End the mandates of a settled ride whose top-up is resolved (or that had none). */
export async function endRideMandates(admin: Admin, stripe: Stripe | null, rideId: string): Promise<void> {
  const { data, error } = await admin.from("payment_mandates").select("payment_id").is("ended_at", null)
    .in("payment_id", (await admin.from("payments").select("id").eq("ride_group_id", rideId)).data?.map((p: { id: string }) => p.id) ?? []);
  if (error) {
    console.error("payment_mandates lookup failed", { ride: rideId, error: error.message });
    return;
  }
  const { data: topups } = await admin.from("settlement_topups").select("payment_id, status").eq("ride_group_id", rideId);
  const open = new Set(((topups ?? []) as Array<{ payment_id: string; status: string }>)
    .filter((t) => ["scheduled", "processing", "action_required", "defaulted"].includes(t.status)).map((t) => t.payment_id));
  for (const m of (data ?? []) as Array<{ payment_id: string }>) {
    if (open.has(m.payment_id)) continue;
    try {
      await endMandate(admin, stripe, m.payment_id);
    } catch (err) {
      console.warn("Mandate not ended (retried by the top-up tick)", { payment: m.payment_id, error: (err as Error).message });
    }
  }
}

/**
 * C.2 steps 1 to 3 for one payment. Returns the frozen row, or null when the
 * payment left the settlement (fully refunded, chargeback lost) or changed.
 */
async function freezePayment(
  admin: Admin,
  stripe: Stripe,
  rideId: string,
  payment: SettlementPaymentRow,
  membership: MembershipRow | undefined,
  allocation: AllocationRow | undefined,
  seatShareCents: number,
  feePct: number,
  terms: ChargeTerms,
): Promise<SettlementPaymentRow | null> {
  const chargeId = await chargeIdOf(stripe, payment);
  if (!chargeId) throw new Error(`payment ${payment.id} has no charge: cannot be settled`);
  // The balance transaction says when Stripe makes the charge available
  // (charge_available_on: reserved balance, rider and initiator dates).
  const charge = await stripe.charges.retrieve(chargeId, { expand: ["balance_transaction"] });
  const availableOn = availableOnOf(charge as { balance_transaction?: unknown });
  if (charge.refunded || charge.amount_refunded >= payment.amount_cents) {
    await markRefundedByHand(admin, payment, rideId);
    return null;
  }
  const dispute = await disputeState(stripe, charge);
  if (dispute === "lost") {
    await chargebackLost(admin, stripe, payment, rideId);
    return null;
  }

  const persons = allocation?.num_persons ?? membership?.num_persons;
  if (!persons) throw new Error(`payment ${payment.id}: number of persons unknown`);
  if (!allocation) console.warn("Payable payment missing in the resale allocation: k = 0", { ride: rideId, payment: payment.id });
  const v2 = terms.rulesVersion === 2;
  // Amendment 8: never more than the rider was told (amount notice) and
  // consented to (Checkout maximum). No notice: the link mail is the notice.
  let topupCapCents: number | null = null;
  if (v2) {
    const mandate = await readMandateMax(admin, payment.id);
    const caps = [payment.topup_notified_cents ?? null, mandate].filter((v): v is number => v != null);
    topupCapCents = caps.length > 0 ? Math.min(...caps) : null;
  }
  const fc = finalCharge({
    amountCents: payment.amount_cents,
    seatShareCents,
    persons,
    resoldPersons: allocation?.resold_persons ?? 0,
    feePct,
    priorRefundedCents: charge.amount_refunded,
    rulesVersion: terms.rulesVersion,
    ...(terms.seatCapCents != null ? { seatCapCents: terms.seatCapCents } : {}),
    topupMinCents: terms.topupMinCents,
    topupCapCents,
  });
  if (v2 && topupCapApplied(fc, terms.topupMinCents, topupCapCents)) {
    await sendMoneyAlert(admin, "topup_capped", {
      rideId, paymentId: payment.id,
      detail: `Nachbelastung auf ${topupCapCents} Cent begrenzt (angekündigt oder eingewilligt), ${fc.topup_waived_cents} Cent trägt die Plattform.`,
    }, { marker: `alert:topup_capped:${payment.id}` });
  }
  const refundStatus: SettlementRefundStatus = dispute === "open"
    ? "blocked_chargeback"
    : fc.settlement_refund_cents > 0 ? "pending" : "none";

  const { data: updated, error } = await admin
    .from("payments")
    .update({
      final_share_cents: fc.final_share_cents,
      final_fee_cents: fc.final_fee_cents,
      settlement_refund_cents: fc.settlement_refund_cents,
      prior_refunded_cents: charge.amount_refunded,
      platform_absorbed_cents: fc.platform_absorbed_cents,
      resold_persons: allocation?.resold_persons ?? 0,
      settlement_refund_status: refundStatus,
      ...(v2
        ? {
          topup_cents: fc.topup_cents ?? 0,
          topup_share_cents: fc.topup_share_cents ?? 0,
          topup_fee_cents: fc.topup_fee_cents ?? 0,
          topup_waived_cents: fc.topup_waived_cents ?? 0,
        }
        : {}),
      ...(payment.stripe_charge_id ? {} : { stripe_charge_id: chargeId }),
      ...(availableOn ? { charge_available_on: availableOn } : {}),
    })
    .eq("id", payment.id)
    .is("final_share_cents", null)
    .in("status", HELD_STATUSES)
    .select("*");
  if (error) throw new Error(`freeze failed (payment ${payment.id}): ${error.message}`);
  const row = ((updated ?? []) as SettlementPaymentRow[])[0];
  if (row) return row;
  // Frozen by a concurrent run, or moved on (refunded): use what is there now.
  const fresh = await readPaymentRow(admin, payment.id);
  return fresh && fresh.final_share_cents != null ? fresh : null;
}

/** payment_mandates.max_topup_cents of a booking, or null without a mandate. */
async function readMandateMax(admin: Admin, paymentId: string): Promise<number | null> {
  const { data, error } = await admin.from("payment_mandates").select("max_topup_cents").eq("payment_id", paymentId).maybeSingle();
  if (error) throw new Error(`payment_mandates read failed (${paymentId}): ${error.message}`);
  return (data as { max_topup_cents: number } | null)?.max_topup_cents ?? null;
}

/**
 * D2.D2 step 1: one settlement_topups row per frozen payment with a top-up
 * (status scheduled, attempt 1). Idempotent (ON CONFLICT on payment_id);
 * also heals a crash between the freeze and the insert.
 */
export async function ensureTopupRows(admin: Admin, rideId: string, payments: SettlementPaymentRow[]): Promise<number> {
  const due = payments.filter((p) => (p.topup_cents ?? 0) > 0 && p.status !== "refunded");
  if (due.length === 0) return 0;
  const { error } = await admin.from("settlement_topups").upsert(due.map((p) => ({
    payment_id: p.id,
    ride_group_id: rideId,
    user_id: p.user_id,
    amount_cents: p.topup_cents,
    share_cents: p.topup_share_cents ?? 0,
    fee_cents: p.topup_fee_cents ?? 0,
    status: "scheduled",
    offsession_attempts: 1,
  })), { onConflict: "payment_id", ignoreDuplicates: true });
  if (error) throw new Error(`settlement_topups insert failed (${rideId}): ${error.message}`);
  return due.length;
}

/**
 * Parameters of a settlement refund create. Amendment 4: attempt 1 sends
 * exactly the parameters of the code before the payout decoupling (Stripe
 * compares them under the same idempotency key); later attempts add
 * metadata.attempt under their own key.
 */
export function settlementRefundParams(
  chargeId: string,
  amount: number,
  paymentId: string,
  rideId: string,
  attempt: number,
): { charge: string; amount: number; reason: "requested_by_customer"; metadata: Record<string, string> } {
  return {
    charge: chargeId,
    amount,
    reason: "requested_by_customer",
    metadata: attempt <= 1
      ? { kind: "settlement", payment_id: paymentId, ride_group_id: rideId }
      : { kind: "settlement", payment_id: paymentId, ride_group_id: rideId, attempt: String(attempt) },
  };
}

/** pending_reason of a Refund as stored (null when not pending). */
export function refundPendingReason(refund: Pick<Stripe.Refund, "status"> & { pending_reason?: string | null }): string | null {
  if (refund.status !== "pending") return null;
  const r = refund.pending_reason;
  return r === "charge_pending" || r === "insufficient_funds" ? r : "processing";
}

/**
 * After a definite balance refusal: the next try uses attempt + 1 (a new
 * idempotency key; Stripe replays the cached refusal under the old one). CAS
 * on the attempt; not applied (another run bumped, refund recorded) is fine.
 */
async function bumpRefundAttempt(admin: Admin, paymentId: string, attempt: number): Promise<void> {
  const { error } = await admin.from("payments")
    .update({ settlement_refund_attempt: Math.min(attempt + 1, 1000) })
    .eq("id", paymentId)
    .eq("settlement_refund_attempt", attempt)
    .eq("settlement_refund_status", "pending")
    .is("stripe_settlement_refund_id", null);
  if (error) console.error("settlement refund attempt not bumped (the same key is retried)", { payment: paymentId, error: error.message });
}

/** C.2 steps 4 to 7 (and the blocked_chargeback re-check, the webhook's fallback). */
async function refundStep(
  admin: Admin,
  stripe: Stripe,
  rideId: string,
  payment: SettlementPaymentRow,
  results: SettlementRunResults,
  waits: Set<string> = new Set(),
): Promise<SettlementPaymentRow> {
  const status = payment.settlement_refund_status;
  const chargeId = payment.stripe_charge_id ?? await chargeIdOf(stripe, payment);
  if (!chargeId) throw new Error(`payment ${payment.id} has no charge`);
  const reread = async () => (await readPaymentRow(admin, payment.id)) ?? payment;

  if (status === "blocked_chargeback") {
    const charge = await stripe.charges.retrieve(chargeId);
    const state = await disputeState(stripe, charge);
    if (state === "lost") {
      await chargebackLost(admin, stripe, payment, rideId);
      return await reread();
    }
    if (state === "resolved" || state === "none") {
      await setRefundStatus(admin, payment.id, "pending");
      const fresh = await reread();
      if (fresh.settlement_refund_status !== "pending") return fresh;
      return await refundStep(admin, stripe, rideId, fresh, results, waits);
    }
    results.settlement_blocked_chargeback++;
    return payment;
  }

  if (status !== "pending" || payment.stripe_settlement_refund_id) return payment;

  const amount = payment.settlement_refund_cents ?? 0;
  if (amount <= 0) {
    // Only after a won chargeback on a booking without a refund: nothing to pay back.
    await setRefundStatus(admin, payment.id, "succeeded");
    return await reread();
  }

  // Step 4: look up first (lost response, earlier run, key expired).
  const found = await findSettlementRefunds(stripe, chargeId, payment.id);
  if (found.length > 1) {
    await sendMoneyAlert(admin, "second_settlement_refund", {
      rideId, paymentId: payment.id,
      detail: `${found.length} Abrechnungs-Erstattungen bei Stripe für eine Zahlung (${found.map((r) => r.id).join(", ")}).`,
    }, { marker: `alert:second_refund:${payment.id}` });
  }
  let refund: Stripe.Refund | null = found.find((r) => r.status !== "failed" && r.status !== "canceled") ?? found[0] ?? null;
  if (refund) {
    results.settlement_refunds_recovered++;
  } else {
    // Step 5: dispute re-check right before the create.
    const charge = await stripe.charges.retrieve(chargeId);
    if (charge.refunded || charge.amount_refunded >= payment.amount_cents) {
      await markRefundedByHand(admin, payment, rideId);
      return await reread();
    }
    const state = await disputeState(stripe, charge);
    if (state === "lost") {
      await chargebackLost(admin, stripe, payment, rideId);
      return await reread();
    }
    if (state === "open") {
      await setRefundStatus(admin, payment.id, "blocked_chargeback");
      results.settlement_blocked_chargeback++;
      await sendMoneyAlert(admin, "chargeback_blocks_refund", {
        rideId, paymentId: payment.id,
        detail: "Offene Rückbuchung: die Abrechnungs-Erstattung wartet, bis die Bank entschieden hat.",
      }, { marker: `alert:blocked_chargeback:${payment.id}` });
      return await reread();
    }
    // Step 6: create under the payment's key (attempt 1: the old key). No
    // balance pre-check: Stripe nets a refund of a pending charge against it
    // or holds it as pending; only a definite refusal waits (below).
    const attempt = Math.max(1, payment.settlement_refund_attempt ?? 1);
    try {
      refund = await stripe.refunds.create(
        settlementRefundParams(chargeId, amount, payment.id, rideId, attempt),
        { idempotencyKey: settlementRefundKey(payment.id, attempt) },
      );
    } catch (err) {
      if (isChargeDisputedError(err)) {
        await setRefundStatus(admin, payment.id, "blocked_chargeback");
        results.settlement_blocked_chargeback++;
        return await reread();
      }
      if (stripeErrorCode(err) === "charge_already_refunded") {
        await markRefundedByHand(admin, payment, rideId);
        return await reread();
      }
      if (isBalanceRefusal(err, "refund")) {
        // Only this booking waits; the next tick looks up first and retries
        // under the next attempt key. Counted as a wait, not as an error.
        const now = new Date();
        await bumpRefundAttempt(admin, payment.id, attempt);
        await noteMoneyWait(admin, {
          kind: "settlement_refund", itemId: payment.id, rideId, reason: "stripe_balance_refused",
          amountCents: amount, expectedAt: futureOrNull(payment.charge_available_on, now),
        });
        waits.add(`settlement_refund:${payment.id}`);
        await alertPlatformBalance(admin, rideId, { kind: "settlement_refund", amountCents: amount, reason: "stripe_balance_refused" }, now);
        results.settlement_refunds_waiting_balance++;
        return await reread();
      }
      throw err; // stays pending without id: the next run looks up first
    }
    results.settlement_refunds++;
  }

  // Step 7: record id, status and pending_reason from the Refund object.
  const reason = refundPendingReason(refund as Stripe.Refund & { pending_reason?: string | null });
  const { data: recorded, error } = await admin
    .from("payments")
    .update({
      stripe_settlement_refund_id: refund.id,
      settlement_refunded_at: new Date().toISOString(),
      settlement_refund_pending_reason: reason,
    })
    .eq("id", payment.id)
    .eq("settlement_refund_status", "pending")
    .is("stripe_settlement_refund_id", null)
    .select("id");
  if (error) throw new Error(`recording settlement refund ${refund.id} failed (payment ${payment.id}): ${error.message}`);
  if (!recorded || recorded.length === 0) {
    const fresh = await reread();
    if (fresh.stripe_settlement_refund_id && fresh.stripe_settlement_refund_id !== refund.id) {
      await sendMoneyAlert(admin, "second_settlement_refund", {
        rideId, paymentId: payment.id,
        detail: `Erstattung ${refund.id} gefunden, gespeichert ist ${fresh.stripe_settlement_refund_id}.`,
      }, { marker: `alert:second_refund:${payment.id}` });
    }
    return fresh;
  }
  const to = refundStatusFromStripe(refund.status);
  if (to !== "pending") {
    const outcome = await setRefundStatus(admin, payment.id, to);
    if (outcome === "applied" && (to === "failed" || to === "canceled")) {
      await alertRefundFailed(admin, rideId, payment.id, refund);
    }
  }
  // Amendment 1: the wait follows the row (Stripe holds the refund for lack of
  // balance: open; anything else: closed). One SQL function for cron and webhook.
  const key = `settlement_refund:${payment.id}`;
  if (reason === "insufficient_funds" || waits.has(key)) {
    const sync = await syncSettlementRefundWait(admin, payment.id, rideId, amount, new Date());
    if (sync.open) waits.add(key);
    else waits.delete(key);
  }
  return await reread();
}

export async function alertRefundFailed(admin: Admin, rideId: string, paymentId: string, refund: Pick<Stripe.Refund, "id" | "status" | "failure_reason" | "amount">): Promise<void> {
  await sendMoneyAlert(admin, "settlement_refund_failed", {
    rideId, paymentId,
    detail: `Erstattung ${refund.id} über ${refund.amount} Cent ist ${refund.status}` +
      `${refund.failure_reason ? ` (${refund.failure_reason})` : ""}. Das Geld liegt wieder auf dem Plattformkonto: ` +
      "bitte außerhalb von Stripe auszahlen und als manuell bezahlt eintragen.",
  }, { marker: `alert:refund_failed:${paymentId}` });
}

/**
 * How long completion waits for result and payout mails whose enqueue failed
 * (after transfers_done_at). Below STUCK_EXECUTING_HOURS (24 h).
 */
export const MAIL_RETRY_HOURS = 6;

/**
 * settlement_result_rider once per payment, as soon as that booking's refund
 * half is done for now (C.2 step 8; per booking since the payout decoupling):
 * refund created, nothing to refund, or the refund waits for the platform
 * balance (open money_waits row: the "waiting" variant with the date on which
 * the booking's charge becomes available). A pending refund without id and
 * without a wait (transient Stripe error) is not mailed yet.
 * False while a mail that can go out is still unsent (its enqueue failed and
 * the marker was released): the caller keeps the settlement executing.
 */
async function sendRiderResults(
  admin: Admin,
  rideId: string,
  s: ExecSettlement,
  payments: SettlementPaymentRow[],
  waits: Set<string> = new Set(),
): Promise<boolean> {
  const v2 = settlementVersion(s) === 2;
  // v2: a booking with a top-up gets its result once the top-up is charged
  // off-session ("nachgebucht"); a link payment gets topup_paid_rider instead.
  const offSessionPaid = new Map<string, boolean>();
  if (v2 && payments.some((p) => (p.topup_cents ?? 0) > 0)) {
    const { data, error } = await admin.from("settlement_topups").select("payment_id, status, paid_via").eq("ride_group_id", rideId);
    if (error) throw new Error(`settlement_topups read failed (${rideId}): ${error.message}`);
    for (const t of (data ?? []) as Array<{ payment_id: string; status: string; paid_via: string | null }>) {
      offSessionPaid.set(t.payment_id, t.status === "succeeded" && t.paid_via === "off_session");
    }
  }
  const mailable = payments.filter((p) => {
    if (p.status === "refunded" || p.final_share_cents == null) return false;
    if ((p.topup_cents ?? 0) !== 0 && offSessionPaid.get(p.id) !== true) return false;
    const st = p.settlement_refund_status ?? "";
    if (["none", "succeeded", "manual_paid"].includes(st)) return true;
    if (st !== "pending") return false;
    return !!p.stripe_settlement_refund_id || waits.has(`settlement_refund:${p.id}`);
  });
  if (mailable.length === 0) return true;
  const sent = await markersWithPrefix(admin, rideId, "settlement_result_rider:");
  const todo = mailable.filter((p) => !sent.has(`settlement_result_rider:${p.id}`));
  if (todo.length === 0) return true;
  const profiles = await loadProfiles(admin, [...new Set(todo.map((p) => p.user_id))]);
  const { group, emailCtx } = await loadGroup(admin, rideId);
  const feePct = Number((group as { fee_pct?: number | null }).fee_pct ?? 15);
  const counted = s.counted_amount_cents ?? Math.min(s.approved_amount_cents ?? 0, v2 ? s.r_max_cents ?? s.r_cap_cents : s.r_cap_cents);
  let unsent = 0;
  const now = new Date();
  for (const p of todo) {
    const to = profiles.get(p.user_id)?.email;
    if (!to) continue;
    const waiting = p.settlement_refund_status === "pending" && (!p.stripe_settlement_refund_id ||
      ["charge_pending", "insufficient_funds"].includes(p.settlement_refund_pending_reason ?? ""));
    const queued = await sendOnce(admin, rideId, `settlement_result_rider:${p.id}`, to, "settlement_result_rider", [emailCtx, rideId, {
      totalCents: s.approved_total_cents,
      sharedCents: s.approved_amount_cents ?? counted,
      countedCents: counted,
      rCapCents: s.r_cap_cents,
      shareCents: p.final_share_cents,
      feeCents: p.final_fee_cents,
      refundCents: p.settlement_refund_cents ?? 0,
      resold: (p.resold_persons ?? 0) > 0,
      basis: s.decision === "settle_no_receipt" ? "no_receipt" : "receipt",
      rulesVersion: v2 ? 2 : 1,
      topupCents: p.topup_cents ?? 0,
      topupShareCents: p.topup_share_cents ?? 0,
      topupFeeCents: p.topup_fee_cents ?? 0,
      upfrontCents: p.amount_cents,
      rMaxCents: s.r_max_cents ?? null,
      refundState: waiting ? "waiting" : "sent",
      refundExpectedOn: futureOrNull(p.charge_available_on, now),
      // AGB § 7 Abs. 7: labels of the share and fee lines
      sharePersons: sharePersonsOf(p.final_share_cents, s.final_seat_share_cents),
      feePct,
    }]);
    if (!queued) unsent++;
  }
  if (unsent === 0 || !hasTemplate("settlement_result_rider")) return true;
  // sendOnce is also false when another run holds the marker (sent there):
  // only a payment whose marker is missing still owes its mail.
  const marked = await markersWithPrefix(admin, rideId, "settlement_result_rider:");
  return todo.every((p) => !profiles.get(p.user_id)?.email || marked.has(`settlement_result_rider:${p.id}`));
}

/** Why transfers must not run right now, or null (payoutHold of cron-payout plus the receipt gates). */
async function transferHold(admin: Admin, rideId: string): Promise<string | null> {
  const ride = await readRide(admin, rideId);
  if (ride?.status !== "locked") return `ride is ${ride?.status ?? "gone"}`;
  if ((await countOpen(admin, "disputes", rideId)) > 0) return "dispute opened";
  if ((await countOpen(admin, "receipt_objections", rideId)) > 0) return "objection opened";
  return null;
}

/** C.2 step 9. True when every settled payment is transferred (or left the settlement). */
async function transferHalf(
  admin: Admin,
  stripe: Stripe,
  deps: SettlementDeps,
  ride: RideRow,
  s: ExecSettlement,
  settle: PaymentPlanEntry[],
  results: SettlementRunResults,
  waits: Set<string> = new Set(),
): Promise<boolean> {
  const open = settle.map((e) => e.payment).filter((p) => p.status !== "refunded" && p.status !== "transferred");
  if (open.length === 0) return true;
  // Not frozen yet, or the chargeback is still open: these wait.
  const ready = open.filter((p) => p.final_share_cents != null && p.settlement_refund_status !== "blocked_chargeback");
  let allDone = ready.length === open.length;
  if (ready.length === 0) return false;

  const profiles = await loadProfiles(admin, [ride.initiator_id]);
  const initiator = profiles.get(ride.initiator_id);
  if (!initiator || initiator.blocked_at) {
    console.warn("Settlement transfers wait: initiator missing or blocked", { ride: ride.id });
    return false;
  }
  const needsMoney = ready.some((p) => (p.final_share_cents ?? 0) > 0);
  let account = initiator.stripe_connect_account_id;
  if (needsMoney) {
    let connected = false;
    try {
      connected = !!account && await deps.connectReady(ride.initiator_id, account, initiator.stripe_connect_onboarding_complete);
    } catch (err) {
      console.error("Connect status check failed", { ride: ride.id, error: (err as Error).message });
      results.settlement_transfer_errors++;
      return false;
    }
    if (!connected) {
      console.error("Settlement transfers blocked: initiator Connect account missing or incomplete", { ride: ride.id });
      if (initiator.email && await claimMarker(admin, ride.id, "payout_blocked_notified")) {
        const owed = ready.reduce((sum, p) => sum + (p.final_share_cents ?? 0), 0);
        const { emailCtx } = await loadGroup(admin, ride.id);
        // Not queued: free the marker, the next run (transfers still blocked) retries.
        if (!(await enqueueTemplate(admin, initiator.email, "payout_blocked", [emailCtx, owed]))) {
          await releaseMarker(admin, ride.id, "payout_blocked_notified");
        }
      }
      return false;
    }
  }
  account ??= "none";

  for (const payment of ready) {
    const hold = await transferHold(admin, ride.id);
    if (hold) {
      console.warn("Settlement transfers stopped mid-run", { ride: ride.id, hold });
      return false;
    }
    const waitKey = `settlement_transfer:${payment.id}`;
    try {
      const outcome = await transferSettlementShare(admin, stripe, payment, account, ride.initiator_id);
      if (outcome === "created" || outcome === "zero") results.settlement_transfers++;
      if (outcome === "skipped") allDone = false;
      if (outcome === "waiting_balance") {
        // Platform-funded transfer: free balance too small (or lease busy). Only this payment waits.
        results.settlement_transfers_waiting_balance++;
        allDone = false;
      } else if (outcome !== "skipped" && waits.has(waitKey)) {
        await resolveMoneyWait(admin, "settlement_transfer", payment.id);
        waits.delete(waitKey);
      }
    } catch (err) {
      console.error("Settlement transfer failed", { ride: ride.id, payment: payment.id, error: (err as Error).message });
      // transfer_failed rotates the idempotency key (updated_at) for the retry.
      const { error: failError } = await admin
        .from("payments")
        .update({ status: "transfer_failed" })
        .eq("id", payment.id)
        .eq("status", payment.status);
      if (failError) console.error("Could not mark transfer_failed", { payment: payment.id, error: failError.message });
      allDone = false;
      if (isBalanceRefusal(err, "transfer")) {
        // Stripe needs available balance for this one (e.g. a source charge
        // that is already settled): only this payment waits, counted as a wait.
        const now = new Date();
        const amount = payment.final_share_cents != null ? baseShareCents(payment) : 0;
        results.settlement_transfers_waiting_balance++;
        await noteMoneyWait(admin, {
          kind: "settlement_transfer", itemId: payment.id, rideId: ride.id, reason: "stripe_balance_refused",
          amountCents: amount, expectedAt: futureOrNull(payment.charge_available_on, now),
        });
        waits.add(waitKey);
        await alertPlatformBalance(admin, ride.id, { kind: "settlement_transfer", amountCents: amount, reason: "stripe_balance_refused" }, now);
      } else {
        results.settlement_transfer_errors++;
      }
    }
  }
  return allDone;
}

/**
 * payout_sent for receipt rides (the transition winner sends it, once). False
 * while the mail is owed but could not be queued or its data not read: the
 * caller keeps the settlement executing, so the next run retries.
 */
async function sendPayoutSent(admin: Admin, ride: RideRow, s: ExecSettlement, f: number): Promise<boolean> {
  const done = await markersWithPrefix(admin, ride.id, "payout_sent_receipt");
  if (done.size > 0) return true;
  const { data: transfers, error } = await admin
    .from("transfers")
    .select("payment_id, amount_cents, status")
    .eq("ride_group_id", ride.id);
  if (error) {
    console.error("payout_sent skipped: transfers lookup failed", { ride: ride.id, error: error.message });
    return false;
  }
  const rows = ((transfers ?? []) as Array<{ payment_id: string; amount_cents: number; status: string }>)
    .filter((t) => t.status === "paid");
  const total = rows.reduce((sum, t) => sum + t.amount_cents, 0);
  if (total <= 0) return true;
  const paidIds = rows.map((t) => t.payment_id);
  const { data: paidRows, error: paidError } = await admin
    .from("payments")
    .select("id, final_share_cents, topup_share_cents, charge_available_on")
    .in("id", paidIds);
  if (paidError) {
    console.error("payout_sent skipped: payments lookup failed", { ride: ride.id, error: paidError.message });
    return false;
  }
  // final_share = f * (p - k): the seats this payout pays for.
  const paidSeats = f > 0
    ? ((paidRows ?? []) as Array<{ final_share_cents: number | null }>)
      .reduce((sum, p) => sum + Math.round((p.final_share_cents ?? 0) / f), 0)
    : 0;
  // The top-up part of final_share is not in these base transfers: it is
  // transferred with each top-up (own mail, topup_payout_initiator).
  const topupShare = ((paidRows ?? []) as Array<{ topup_share_cents: number | null }>)
    .reduce((sum, p) => sum + (p.topup_share_cents ?? 0), 0);
  const { data: rec } = await admin.from("receivable_recoveries").select("amount_cents").in("payment_id", paidIds);
  const netted = ((rec ?? []) as Array<{ amount_cents: number }>).reduce((sum, r) => sum + r.amount_cents, 0);
  const profiles = await loadProfiles(admin, [ride.initiator_id]);
  const to = profiles.get(ride.initiator_id)?.email;
  if (!to || !hasTemplate("payout_sent_receipt")) return true;
  const { emailCtx } = await loadGroup(admin, ride.id);
  const counted = s.counted_amount_cents ?? Math.min(s.approved_amount_cents ?? 0, s.r_cap_cents);
  // The day Stripe frees the money on the initiator's account: the latest
  // available_on of the paid bookings' charges, when it lies ahead.
  const amountById = new Map(rows.map((t) => [t.payment_id, t.amount_cents]));
  const availableOn = futureOrNull(((paidRows ?? []) as Array<{ id: string; charge_available_on?: string | null }>)
    .filter((p) => (amountById.get(p.id) ?? 0) > 0)
    .map((p) => p.charge_available_on ?? null)
    .filter((v): v is string => !!v)
    .sort()
    .at(-1) ?? null, new Date());
  if (await sendOnce(admin, ride.id, "payout_sent_receipt", to, "payout_sent_receipt", [emailCtx, total, {
    totalCents: s.decision === "settle_no_receipt" ? null : s.approved_total_cents,
    countedCents: counted,
    seatShareCents: f,
    paidSeats,
    nettedCents: netted,
    topupShareCents: topupShare,
    availableOn,
  }])) return true;
  // False from sendOnce: another run holds the marker (sent), or the enqueue
  // failed and the marker was released (owed).
  return (await markersWithPrefix(admin, ride.id, "payout_sent_receipt")).size > 0;
}
