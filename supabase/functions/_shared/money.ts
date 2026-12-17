// Money state transitions shared by cancel/dissolve/payout/dispute flows.
//
// Money only ever leaves the platform account through two functions here:
// refundPayment (back to the rider) and transferShare (the share to the
// initiator). Both are idempotent at Stripe and guard their DB writes on the
// statuses they acted on. Before either of them touches a 'transfer_failed'
// payment — and before any refund that may come after the payout started
// (RefundOptions.checkTransfers) — the ride's Stripe transfer list is
// checked: a transfer whose response or DB write was lost still moved the
// share — it is recorded instead of paying it a second time (transfer) or
// paying the rider as well (refund). A transfer an admin fully reversed does
// not count: that share is back on the platform.
//
// This module is also imported by the vitest simulation (src/test), so it
// may only import TYPES from ./stripe.ts (that file pulls Stripe from esm.sh).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import type { Stripe } from "./stripe.ts";
import { enqueueEmail, templates } from "./emails.ts";
import { loadGroup, loadProfiles } from "./rides.ts";

export interface PaymentRow {
  id: string;
  membership_id: string;
  ride_group_id: string;
  user_id: string;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null;
  share_cents: number;
  fee_cents: number;
  amount_cents: number;
  status: string;
  /** Bumped by a trigger on every update; makes transfer retry keys attempt-unique. */
  updated_at?: string;
}

/**
 * Payment statuses whose money is still on the platform account: the only
 * ones cron-payout may transfer and refundPayment may refund.
 */
export const HELD_STATUSES = ["paid", "retained", "transfer_failed"];

/** The code of a Stripe API error ("charge_disputed", "resource_missing", …), or null. */
export function stripeErrorCode(err: unknown): string | null {
  const e = err as { code?: unknown; raw?: { code?: unknown } } | null | undefined;
  const code = e?.code ?? e?.raw?.code;
  return typeof code === "string" ? code : null;
}

/** Stripe refuses refunds of a charge with an open (or lost) card dispute. */
export function isChargeDisputedError(err: unknown): boolean {
  return stripeErrorCode(err) === "charge_disputed";
}

async function readPayment(admin: SupabaseClient, paymentId: string): Promise<PaymentRow | null> {
  const { data, error } = await admin.from("payments").select("*").eq("id", paymentId).maybeSingle();
  if (error) throw new Error(`payments read failed (${paymentId}): ${error.message}`);
  return data as PaymentRow | null;
}

// ---------------------------------------------------------------------------
// Transfers (payout of a share to the initiator)
// ---------------------------------------------------------------------------

/**
 * The Stripe transfer already made for this payment, or null. Every transfer
 * we create carries transfer_group = ride id and metadata.payment_id, so the
 * ride's transfer list at Stripe is the source of truth — also when our DB
 * never learned about a transfer (response lost, DB write failed). Throws when
 * Stripe cannot be asked: "unknown" must never read as "no transfer".
 */
export async function findTransferForPayment(stripe: Stripe, payment: PaymentRow): Promise<Stripe.Transfer | null> {
  const matches: Stripe.Transfer[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; ; page++) {
    if (page >= 20) throw new Error(`transfer lookup: too many transfers in ride ${payment.ride_group_id}`);
    const params: Stripe.TransferListParams = { transfer_group: payment.ride_group_id, limit: 100 };
    if (startingAfter) params.starting_after = startingAfter;
    const list: Stripe.ApiList<Stripe.Transfer> = await stripe.transfers.list(params);
    // Top-up transfers (share, advance, waive) never carry payment_id; the kind
    // check is the second guard (amendment 1): they are not the base transfer.
    matches.push(...list.data.filter((t: Stripe.Transfer) =>
      t.metadata?.payment_id === payment.id && !String(t.metadata?.kind ?? "").startsWith("settlement_topup")
    ));
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  if (matches.length > 1) {
    console.error("Several Stripe transfers for ONE payment — reverse the extra ones by hand", {
      payment: payment.id, transfers: matches.map((t) => t.id),
    });
  }
  // A transfer that still stands wins over a fully reversed one.
  return matches.find((t) => !t.reversed) ?? matches[0] ?? null;
}

/**
 * Is this payment's share with the initiator — per Stripe, not per our DB?
 *
 * - A standing transfer found for a held payment is recorded ('transferred').
 * - A fully reversed transfer is mirrored as 'reversed' and does NOT count:
 *   an admin pulled the share back, the money is on the platform again.
 * - A payment recorded as 'transferred' without any transfer at Stripe counts
 *   as paid out: nothing proves the money came back.
 *
 * Throws when Stripe cannot be asked ("unknown" is never "not paid out").
 */
export async function lookUpPayout(
  admin: SupabaseClient,
  stripe: Stripe,
  payment: PaymentRow,
): Promise<{ paidOut: true; transferId: string | null } | { paidOut: false }> {
  const existing = await findTransferForPayment(stripe, payment);
  if (existing && (existing.reversed || payment.status !== "transferred")) {
    await recordTransfer(admin, payment, existing);
  }
  if (existing && !existing.reversed) return { paidOut: true, transferId: existing.id };
  if (!existing && payment.status === "transferred") return { paidOut: true, transferId: null };
  if (existing?.reversed) {
    console.warn("Transfer of this payment was fully reversed — the share is back on the platform", {
      payment: payment.id, transfer: existing.id,
    });
  }
  return { paidOut: false };
}

/**
 * Mirror a Stripe transfer into `transfers` and mark the payment 'transferred'.
 * A fully reversed transfer is recorded as 'reversed' and leaves the payment as
 * it is: the money is back on the platform, what happens with it is decided by
 * hand. Throws on DB errors (the caller retries; the lookup finds the transfer).
 */
export async function recordTransfer(
  admin: SupabaseClient,
  payment: PaymentRow,
  transfer: Stripe.Transfer,
): Promise<void> {
  const destination = typeof transfer.destination === "string"
    ? transfer.destination
    : transfer.destination?.id ?? "unknown";
  const { error: upsertError } = await admin.from("transfers").upsert(
    {
      payment_id: payment.id,
      ride_group_id: payment.ride_group_id,
      stripe_transfer_id: transfer.id,
      destination_account: destination,
      amount_cents: transfer.amount,
      status: transfer.reversed ? "reversed" : "paid",
    },
    { onConflict: "payment_id" },
  );
  if (upsertError) {
    throw new Error(`transfers upsert failed (payment ${payment.id}, transfer ${transfer.id}): ${upsertError.message}`);
  }
  if (transfer.reversed) return;

  const { data: marked, error: markError } = await admin
    .from("payments")
    .update({ status: "transferred" })
    .eq("id", payment.id)
    .in("status", HELD_STATUSES)
    .select("id");
  if (markError) {
    throw new Error(`payments update to transferred failed (payment ${payment.id}, transfer ${transfer.id}): ${markError.message}`);
  }
  if (!marked || marked.length === 0) {
    const current = await readPayment(admin, payment.id);
    if (current?.status !== "transferred") {
      console.error("Share transferred, but the payment moved on meanwhile — check by hand (transfer reversal?)", {
        payment: payment.id, status: current?.status ?? null, transfer: transfer.id,
      });
    }
  }
}

/**
 * Idempotency key for creating the transfer of this payment: the same row
 * state always gives the same key (a concurrent or repeated attempt is
 * deduplicated by Stripe), while every recorded failure changes it —
 * cron-payout's transfer_failed write bumps updated_at — so a cached 4xx
 * (e.g. balance_insufficient) is not replayed for 24 h. Only safe together
 * with findTransferForPayment: a lost response of an earlier key is found
 * there instead of being created again under the new key.
 */
export function transferIdempotencyKey(payment: PaymentRow): string {
  if (payment.status !== "transfer_failed") return `transfer-${payment.id}`;
  const stamp = payment.updated_at ? Date.parse(payment.updated_at) : NaN;
  // Fallback (row read without updated_at): hourly — still covered by the lookup.
  const attempt = Number.isFinite(stamp) ? stamp : Math.floor(Date.now() / 3_600_000);
  return `transfer-${payment.id}-r${attempt}`;
}

/**
 * - created:   a new transfer was made and recorded
 * - recovered: an earlier transfer (lost response / failed DB write) was found
 *              at Stripe and recorded — nothing was paid twice
 * - skipped:   the payment changed since the caller read it; nothing moved,
 *              the caller re-checks it on its next run
 */
export type TransferOutcome = "created" | "recovered" | "skipped";

/**
 * Transfer the initiator's share for one payment (separate charges & transfers).
 * source_transaction ties the transfer to the charge's settlement, so we never
 * move money the platform hasn't actually received yet. The caller decides
 * WHETHER the share is owed (planPayout); this function makes sure it is paid
 * at most once.
 */
export async function transferShare(
  admin: SupabaseClient,
  stripe: Stripe,
  payment: PaymentRow,
  destinationAccount: string,
): Promise<TransferOutcome> {
  // Re-read: the caller decided on a row read before its own Stripe calls. A
  // refund (charge.refunded), a dispute decision or another run may have moved
  // the money on since — and the payout rule itself depends on the status.
  const current = await readPayment(admin, payment.id);
  if (!current || current.status !== payment.status || !HELD_STATUSES.includes(current.status)) {
    console.warn("Transfer skipped: payment changed since it was read — re-checked next run", {
      payment: payment.id, read: payment.status, now: current?.status ?? null,
    });
    return "skipped";
  }

  const existing = await findTransferForPayment(stripe, current);
  if (existing) {
    await recordTransfer(admin, current, existing);
    if (existing.reversed) {
      throw new Error(`transfer ${existing.id} for payment ${current.id} exists but was reversed — decide by hand`);
    }
    console.warn("Transfer already existed at Stripe — recorded instead of creating a second one", {
      payment: current.id, transfer: existing.id,
    });
    return "recovered";
  }

  // Re-read after the Stripe call: a refund that landed during the lookup
  // (charge.refunded, a dispute decision) must not be paid out as well.
  const beforeCreate = await readPayment(admin, payment.id);
  if (beforeCreate?.status !== current.status) {
    console.warn("Transfer skipped: payment changed during the transfer lookup — re-checked next run", {
      payment: payment.id, read: current.status, now: beforeCreate?.status ?? null,
    });
    return "skipped";
  }

  const transfer = await stripe.transfers.create(
    {
      amount: current.share_cents,
      currency: "eur",
      destination: destinationAccount,
      transfer_group: current.ride_group_id,
      ...(current.stripe_charge_id ? { source_transaction: current.stripe_charge_id } : {}),
      metadata: { payment_id: current.id, ride_group_id: current.ride_group_id },
    },
    { idempotencyKey: transferIdempotencyKey(current) },
  );
  await recordTransfer(admin, current, transfer);
  return "created";
}

// ---------------------------------------------------------------------------
// Payout rule (one rule for cron-payout and the dispute e-mails)
// ---------------------------------------------------------------------------

export interface PayoutMembership {
  id: string;
  status: string;
  role: string;
}

/**
 * Why this payment must NOT go to the initiator, or null when it may.
 *
 * - active / no_show (P3): the rider held the seat → initiator gets the share.
 * - cancelled_late (P2): only once cancel-membership has retained it. A
 *   'paid' payment next to cancelled_late was charged after the late cancel
 *   (stripe-webhook refunds exactly those), so it is not owed to anyone but
 *   the rider. transfer_failed counts as retained: it was cleared for payout
 *   by an earlier run.
 * - cancelled_free (P1, P4–P7), expired, pending_payment, missing row: the
 *   rider never held / no longer holds a paid seat → refund, not payout.
 * - The current initiator's own payment (P4 takeover): refunded by
 *   takeover-initiator (or cron-payout's sweep), never paid out to themselves.
 */
export function payoutBlocker(
  payment: PaymentRow,
  membership: PayoutMembership | undefined,
  initiatorId: string,
): string | null {
  if (!membership) return "membership_missing";
  if (membership.role !== "rider" || payment.user_id === initiatorId) return "initiator_own_payment";
  switch (membership.status) {
    case "active":
    case "no_show":
      return null;
    case "cancelled_late":
      return payment.status === "paid" ? "paid_after_late_cancel" : null;
    default:
      return `membership_${membership.status}`;
  }
}

export interface PayoutPlan {
  /** Held payments whose share cron-payout transfers to the initiator. */
  payable: PaymentRow[];
  /** Held payments policy gives back to the rider (refund pending). */
  blocked: Array<{ payment: PaymentRow; membershipStatus: string | null; reason: string }>;
}

/**
 * The ride's held payments split by payoutBlocker. Throws on DB errors: a
 * failed read must never look like "nothing owed".
 */
export async function planPayout(admin: SupabaseClient, groupId: string, initiatorId: string): Promise<PayoutPlan> {
  const { data: payments, error } = await admin
    .from("payments")
    .select("*")
    .eq("ride_group_id", groupId)
    .in("status", HELD_STATUSES);
  if (error) throw new Error(`payments lookup failed: ${error.message}`);
  const rows = (payments ?? []) as PaymentRow[];

  const memberships = new Map<string, PayoutMembership>();
  const membershipIds = [...new Set(rows.map((p) => p.membership_id))];
  if (membershipIds.length > 0) {
    const { data, error: membershipsError } = await admin
      .from("memberships")
      .select("id, status, role")
      .in("id", membershipIds);
    if (membershipsError) throw new Error(`memberships lookup failed: ${membershipsError.message}`);
    for (const m of (data ?? []) as PayoutMembership[]) memberships.set(m.id, m);
  }

  const plan: PayoutPlan = { payable: [], blocked: [] };
  for (const payment of rows) {
    const membership = memberships.get(payment.membership_id);
    const reason = payoutBlocker(payment, membership, initiatorId);
    if (reason) plan.blocked.push({ payment, membershipStatus: membership?.status ?? null, reason });
    else plan.payable.push(payment);
  }
  return plan;
}

// ---------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------

/**
 * - refunded:            the rider gets the full amount back
 * - already_transferred: a transfer for this payment stands at Stripe (or the
 *                        payment is recorded as paid out) — the share is with
 *                        the initiator. A transfer found now was recorded; NO
 *                        refund was made. An admin decides (reverse the
 *                        transfer in the Stripe dashboard, then refund again).
 * - skipped:             nothing to refund (not held / no PaymentIntent /
 *                        changed meanwhile)
 */
export type RefundOutcome =
  | { outcome: "refunded"; refundId: string | null }
  | { outcome: "already_transferred"; transferId: string | null }
  | { outcome: "skipped"; reason: "not_refundable" | "no_payment_intent" | "status_changed" };

export interface RefundOptions {
  /**
   * For refunds that may come after the payout started (resolve-dispute
   * decisions, cron-payout's sweep): ask Stripe for a transfer whatever the
   * held status — a transfer whose DB write never happened (crash, DB error
   * after transfers.create) leaves the payment 'paid'/'retained' — and also
   * refund a 'transferred' payment whose transfer an admin has fully
   * reversed (the share is back on the platform account). Without it only
   * 'transfer_failed' payments are looked up (pre-payout refunds such as P1
   * cancels need no Stripe round trip: no transfer can exist yet).
   */
  checkTransfers?: boolean;
}

/**
 * Full refund (share + fee) of a held payment (P1, P4, P5, P7, P8, backstops).
 * Throws on Stripe errors (e.g. charge_disputed — see isChargeDisputedError)
 * and on a failed DB write after the refund (the retry reuses the idempotency
 * key and gets the same refund back).
 */
export async function refundPayment(
  admin: SupabaseClient,
  stripe: Stripe,
  payment: PaymentRow,
  opts: RefundOptions = {},
): Promise<RefundOutcome> {
  // 'transferred' only with checkTransfers, and only refunded below once
  // Stripe shows its transfer fully reversed.
  const refundable = opts.checkTransfers ? [...HELD_STATUSES, "transferred"] : HELD_STATUSES;
  if (!refundable.includes(payment.status)) return { outcome: "skipped", reason: "not_refundable" };
  if (!payment.stripe_payment_intent_id) return { outcome: "skipped", reason: "no_payment_intent" };

  // Re-read: callers hand in rows read before their own awaits (Stripe calls,
  // other refunds). Money that moved on meanwhile (transferred, refunded) is
  // never refunded from a stale row.
  const current = await readPayment(admin, payment.id);
  if (!current || !refundable.includes(current.status)) return { outcome: "skipped", reason: "status_changed" };
  const paymentIntent = current.stripe_payment_intent_id ?? payment.stripe_payment_intent_id;

  if (current.status === "transfer_failed" || opts.checkTransfers) {
    // A transfer whose response was lost still moved the share to the
    // initiator: refunding as well would pay this money out twice.
    const payout = await lookUpPayout(admin, stripe, current);
    if (payout.paidOut) {
      console.error("Refund NOT made: the share is with the initiator — decide by hand (reverse the transfer in the Stripe dashboard, then refund again)", {
        payment: payment.id, ride: payment.ride_group_id, status: current.status, transfer: payout.transferId,
      });
      return { outcome: "already_transferred", transferId: payout.transferId };
    }
    // Re-read after the Stripe call: only refund what is still exactly as checked.
    const after = await readPayment(admin, payment.id);
    if (after?.status !== current.status) return { outcome: "skipped", reason: "status_changed" };
  }

  let refundId: string | null = null;
  try {
    const refund = await stripe.refunds.create(
      { payment_intent: paymentIntent },
      { idempotencyKey: `refund-${payment.id}` },
    );
    refundId = refund.id;
  } catch (err) {
    // Fully refunded already (a refund by hand, or a retry more than 24 h after
    // a refund whose DB write failed — the idempotency key has expired): the
    // money is back with the rider, so record it.
    if (stripeErrorCode(err) !== "charge_already_refunded") throw err;
    console.warn("Charge was already fully refunded at Stripe — recording the payment as refunded", { payment: payment.id });
  }

  // Guarded on the held statuses (plus 'refunded': charge.refunded may have
  // been faster — then only the refund id is added). The status may have moved
  // between them (paid → retained) while the money went back; it must never
  // overwrite 'transferred' — except the one this call checked: its transfer
  // was fully reversed at Stripe.
  const { data: marked, error } = await admin
    .from("payments")
    .update({
      status: "refunded",
      refunded_at: new Date().toISOString(),
      ...(refundId ? { stripe_refund_id: refundId } : {}),
    })
    .eq("id", payment.id)
    .in("status", [...HELD_STATUSES, "refunded", ...(current.status === "transferred" ? ["transferred"] : [])])
    .select("id");
  if (error) {
    throw new Error(`payments update after refund failed (payment ${payment.id}, refund ${refundId}): ${error.message}`);
  }
  if (!marked || marked.length === 0) {
    const current = await readPayment(admin, payment.id);
    console.error("Refunded at Stripe, but the payment is in another state — check by hand (paid out twice?)", {
      payment: payment.id, status: current?.status ?? null, refund: refundId,
    });
  }
  return { outcome: "refunded", refundId };
}

/** Expire a still-open Checkout session so an in-flight payment can't complete. */
export async function expireCheckout(stripe: Stripe, payment: PaymentRow): Promise<void> {
  if (payment.status !== "requires_payment" || !payment.stripe_checkout_session_id) return;
  try {
    await stripe.checkout.sessions.expire(payment.stripe_checkout_session_id);
  } catch (_err) {
    // already completed or expired — the webhook backstop handles the rest
  }
}

export interface GroupRefundResult {
  /** Payments refunded by this call. */
  refunded: PaymentRow[];
  /** Payments whose share is with the initiator (a transfer stands at Stripe) — NOT refunded, needs an admin. */
  alreadyTransferred: PaymentRow[];
  /** Refunds that failed. chargeDisputed: the bank decides (open card dispute), Stripe refuses refunds. */
  failed: Array<{ payment: PaymentRow; error: string; chargeDisputed: boolean }>;
}

/**
 * Refund every held payment of a ride and expire in-flight checkouts. Tries
 * all of them: one failing refund never leaves the others undone. Throws only
 * when the payments cannot be read. With checkTransfers, 'transferred'
 * payments are included too: refunded when their transfer was fully reversed,
 * otherwise reported in alreadyTransferred (see RefundOptions).
 */
export async function refundGroupPayments(
  admin: SupabaseClient,
  stripe: Stripe,
  groupId: string,
  opts: RefundOptions = {},
): Promise<GroupRefundResult> {
  const { data: payments, error } = await admin
    .from("payments")
    .select("*")
    .eq("ride_group_id", groupId)
    .in("status", [...HELD_STATUSES, "requires_payment", ...(opts.checkTransfers ? ["transferred"] : [])]);
  if (error) throw new Error(`payments lookup failed (ride ${groupId}): ${error.message}`);

  const result: GroupRefundResult = { refunded: [], alreadyTransferred: [], failed: [] };
  for (const payment of (payments ?? []) as PaymentRow[]) {
    if (payment.status === "requires_payment") {
      await expireCheckout(stripe, payment);
      continue;
    }
    try {
      const outcome = await refundPayment(admin, stripe, payment, opts);
      if (outcome.outcome === "refunded") result.refunded.push(payment);
      else if (outcome.outcome === "already_transferred") result.alreadyTransferred.push(payment);
    } catch (err) {
      const chargeDisputed = isChargeDisputedError(err);
      console.error(
        chargeDisputed
          ? "Refund refused: open card dispute on this charge — the bank decides; resolve the chargeback dispute"
          : "Refund failed — cron-payout's sweep retries it",
        { payment: payment.id, ride: groupId, error: (err as Error).message },
      );
      result.failed.push({ payment, error: (err as Error).message, chargeDisputed });
    }
  }
  return result;
}

/** All refundable payments of a group; throws (after trying all) when a refund failed. */
export async function refundAllGroupPayments(
  admin: SupabaseClient,
  stripe: Stripe,
  groupId: string,
): Promise<PaymentRow[]> {
  const result = await refundGroupPayments(admin, stripe, groupId);
  if (result.failed.length > 0) {
    throw new Error(`${result.failed.length} refund(s) failed for ride ${groupId}`);
  }
  return result.refunded;
}

/**
 * A lost card chargeback (resolve-dispute): the bank has already given the
 * rider's money back, so the share must never be transferred. The payment is
 * marked 'refunded' — the closest status the CHECK constraint allows — WITHOUT
 * a Stripe refund call: Stripe refuses refunds of disputed charges, and a
 * refund would pay the rider twice.
 *
 * - marked:              held payment is now 'refunded' (never paid out)
 * - already_closed:      it was 'refunded' already (retry, or refunded earlier)
 * - already_transferred: the share is with the initiator (also when a lost
 *                        or unrecorded transfer turned up at Stripe) — nothing
 *                        changed. Once an admin has fully reversed that
 *                        transfer, the same call marks the payment.
 *
 * Every status is looked up at Stripe: this runs after the payout date, when
 * a transfer whose DB write was lost may stand behind a 'paid' row.
 */
export async function markChargebackLost(
  admin: SupabaseClient,
  stripe: Stripe,
  payment: PaymentRow,
): Promise<"marked" | "already_closed" | "already_transferred"> {
  const fresh = await readPayment(admin, payment.id);
  if (fresh?.status === "refunded") return "already_closed";
  if (!fresh || ![...HELD_STATUSES, "transferred"].includes(fresh.status)) {
    throw new Error(`chargeback: payment ${payment.id} is '${fresh?.status ?? "missing"}', not a held payment`);
  }
  const payout = await lookUpPayout(admin, stripe, fresh);
  if (payout.paidOut) return "already_transferred";

  // Re-read after the Stripe call: only mark what is still exactly as checked.
  const current = await readPayment(admin, payment.id);
  if (current?.status === "refunded") return "already_closed";
  if (!current || current.status !== fresh.status) {
    throw new Error(`chargeback: payment ${payment.id} changed concurrently (now '${current?.status ?? "missing"}') — retry`);
  }

  const { data: marked, error } = await admin
    .from("payments")
    .update({ status: "refunded", refunded_at: new Date().toISOString() })
    .eq("id", current.id)
    .eq("status", current.status)
    .select("id");
  if (error) throw new Error(`payments update (chargeback lost) failed: ${error.message}`);
  if (marked && marked.length > 0) return "marked";

  const after = await readPayment(admin, payment.id);
  if (after?.status === "refunded") return "already_closed";
  if (after?.status === "transferred") return "already_transferred";
  throw new Error(`chargeback: payment ${payment.id} changed concurrently (now '${after?.status ?? "missing"}') — retry`);
}

// ---------------------------------------------------------------------------
// Dissolving a ride (P4 expiry, P5, P6, P7)
// ---------------------------------------------------------------------------

/** Ride states a dissolve may cancel. 'completed' (paid out) never is. */
export const DISSOLVABLE = ["open", "locked", "initiator_needed"];

export interface DissolveOptions {
  /**
   * Users who get their own decision mail instead of ride_dissolved
   * (resolve-dispute: reporter / initiator), or "all" for no ride_dissolved
   * mail at all.
   */
  skipMailTo?: string[] | "all";
  /**
   * Only dissolve a ride in one of these states (default: open, locked,
   * initiator_needed; for cancel reason 'takeover_expired' only
   * initiator_needed).
   */
  fromStatuses?: string[];
  /**
   * Decisions after the payout date (resolve-dispute): look every payment up
   * at Stripe before refunding it, and refund shares whose transfer an admin
   * has fully reversed (see RefundOptions.checkTransfers).
   */
  checkTransfers?: boolean;
}

export interface DissolveResult extends GroupRefundResult {
  /**
   * This call cancelled the ride (and sent the ride_dissolved mails). false:
   * it was already cancelled — this call only finished what was left.
   */
  cancelledNow: boolean;
  /** The ride's status when it may not be dissolved (e.g. 'completed'): nothing was changed. */
  blockedBy: string | null;
}

/**
 * Dissolve a ride: cancel it, free every live seat, refund every paid AND
 * retained payment (money kept back from late cancellers is not owed to an
 * initiator whose ride does not happen), expire in-flight checkouts and
 * notify everyone.
 *
 * Order matters: the ride is cancelled FIRST (compare-and-swap on the status
 * read), then the money moves. A checkout that completes at any point after
 * the cancel is refunded by stripe-webhook, which refunds held money it sees
 * on a cancelled ride; one that completed before is in the payments this call
 * refunds. And the guard decides before any money moves whether this call may
 * dissolve at all (a takeover or a payout that won the race is left alone).
 *
 * Calling it again on a cancelled ride is safe and finishes open refunds (no
 * second round of mails). Refunds that fail are reported in the result, never
 * thrown: the ride is cancelled at that point, and cron-payout's sweep retries
 * held money on cancelled rides.
 */
export async function dissolveRide(
  admin: SupabaseClient,
  stripe: Stripe,
  groupId: string,
  cancelReason: string,
  opts: DissolveOptions = {},
): Promise<DissolveResult> {
  // A lapsed takeover window (cron-lock-rides) may only dissolve a ride that
  // is still waiting for a taker: a rider who claimed it at the last moment
  // has made it 'open'/'locked' again, and that ride takes place.
  const fromStatuses = opts.fromStatuses ?? (cancelReason === "takeover_expired" ? ["initiator_needed"] : DISSOLVABLE);

  // 1. Cancel the ride, guarded on exactly the status read.
  let cancelledNow = false;
  for (let attempt = 0; ; attempt++) {
    const { data: row, error: readError } = await admin
      .from("ride_groups")
      .select("status")
      .eq("id", groupId)
      .maybeSingle();
    if (readError) throw new Error(`ride_groups read failed (ride ${groupId}): ${readError.message}`);
    if (!row) throw new Error(`ride ${groupId} not found`);
    if (row.status === "cancelled") break; // dissolved before: finish what is left
    if (!fromStatuses.includes(row.status)) {
      console.error("Dissolve refused: the ride is not in a dissolvable state — nothing changed", {
        ride: groupId, status: row.status, reason: cancelReason,
      });
      return { cancelledNow: false, blockedBy: row.status, refunded: [], alreadyTransferred: [], failed: [] };
    }
    const { data: updated, error: cancelError } = await admin
      .from("ride_groups")
      .update({ status: "cancelled", cancel_reason: cancelReason })
      .eq("id", groupId)
      .eq("status", row.status)
      .select("id");
    if (cancelError) throw new Error(`ride_groups cancel failed (ride ${groupId}): ${cancelError.message}`);
    if (updated && updated.length > 0) {
      cancelledNow = true;
      break;
    }
    if (attempt >= 2) throw new Error(`ride ${groupId} keeps changing its status — dissolve not done, retry`);
  }

  // 2. Free every live seat (the rows tell who held one: they are notified).
  const { data: freed, error: freeError } = await admin
    .from("memberships")
    .update({ status: "cancelled_free", cancelled_at: new Date().toISOString() })
    .eq("ride_group_id", groupId)
    .in("status", ["active", "pending_payment"])
    .select("user_id");
  if (freeError) throw new Error(`memberships cancel failed (ride ${groupId}): ${freeError.message}`);

  // 3. Money. A failed payments read is rethrown after the mails: the ride is
  // cancelled already, so its riders hear about it now (without amounts); the
  // retry or cron-payout's sweep refunds.
  let money: GroupRefundResult = { refunded: [], alreadyTransferred: [], failed: [] };
  let moneyError: unknown = null;
  try {
    money = await refundGroupPayments(admin, stripe, groupId, { checkTransfers: opts.checkTransfers });
  } catch (err) {
    moneyError = err;
  }
  if (money.failed.length > 0 || money.alreadyTransferred.length > 0) {
    console.error("Dissolve: not all money could be refunded yet", {
      ride: groupId,
      failed: money.failed.map((f) => ({ payment: f.payment.id, chargeDisputed: f.chargeDisputed, error: f.error })),
      alreadyTransferred: money.alreadyTransferred.map((p) => p.id),
    });
  }

  // 4. Mails — by the call that cancelled the ride only (exactly once). A
  // mail problem never fails a dissolve whose money already moved.
  if (cancelledNow && opts.skipMailTo !== "all") {
    try {
      await notifyDissolved(admin, groupId, (freed ?? []) as { user_id: string }[], money, new Set(opts.skipMailTo ?? []));
    } catch (err) {
      console.error("Dissolve: ride_dissolved mails failed", { ride: groupId, error: (err as Error).message });
    }
  } else if (!cancelledNow) {
    console.info("Dissolve resumed on an already cancelled ride — open refunds finished, no ride_dissolved mails", {
      ride: groupId, refunded: money.refunded.length,
    });
  }
  if (moneyError) throw moneyError;

  return { cancelledNow, blockedBy: null, ...money };
}

async function notifyDissolved(
  admin: SupabaseClient,
  groupId: string,
  freed: { user_id: string }[],
  money: GroupRefundResult,
  skip: Set<string>,
): Promise<void> {
  // What each rider gets back: refunded now, or (failed for a transient
  // reason) refunded by the sweep. Disputed charges are settled by the bank.
  const refundCents = new Map<string, number>();
  const owed = [...money.refunded, ...money.failed.filter((f) => !f.chargeDisputed).map((f) => f.payment)];
  for (const p of owed) refundCents.set(p.user_id, (refundCents.get(p.user_id) ?? 0) + p.amount_cents);

  // Live seat holders plus anyone who gets a (retained) payment back.
  const recipients = [...new Set([...freed.map((m) => m.user_id), ...refundCents.keys()])].filter((u) => !skip.has(u));
  if (recipients.length === 0) return;

  const { emailCtx } = await loadGroup(admin, groupId);
  const profiles = await loadProfiles(admin, recipients);
  for (const userId of recipients) {
    const email = profiles.get(userId)?.email;
    if (email) {
      await enqueueEmail(admin, email, templates.ride_dissolved(emailCtx, refundCents.get(userId) ?? null), "ride_dissolved");
    }
  }
}

/**
 * Dissolve a ride and return the payments refunded by this call (see
 * dissolveRide; callers that need the details use that).
 */
export async function dissolveGroup(
  admin: SupabaseClient,
  stripe: Stripe,
  groupId: string,
  cancelReason: string,
  opts: DissolveOptions = {},
): Promise<PaymentRow[]> {
  const result = await dissolveRide(admin, stripe, groupId, cancelReason, opts);
  return result.refunded;
}
