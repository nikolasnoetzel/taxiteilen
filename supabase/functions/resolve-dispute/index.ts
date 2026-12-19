// Admin-only (profiles.is_admin): resolves a dispute.
// resolved_refund   → refund every refundable payment of the reporter
// resolved_payout   → nothing else; cron-payout resumes automatically
// resolved_dissolve → P7 / initiator no-show: cancel the group, refund
//                     EVERYONE, optionally strike the initiator
//                     (strike_initiator: true). Refunds that fail for a
//                     passing reason are finished by cron-payout's sweep.
// Before any refund, every payment the decision touches is looked up at
// Stripe (refund / dissolve come after the payout date only too often): a
// share that is with the initiator — a payout that went through after all
// (lost response, DB write never made) or one recorded as 'transferred' —
// stops the decision (transfer_exists_check_by_hand), no automatic refund.
// The case stays open, also on a retry or a double click: once an admin has
// fully reversed the transfer in the Stripe dashboard, the same decision
// refunds that share as well.
// Card chargebacks (automated disputes "Stripe chargeback (<dispute id>)"):
// Stripe refuses refunds of a disputed charge, so refund / dissolve are
// rejected (chargeback_decision_required). Allowed are
// resolved_payout          → the platform won, or carries the loss itself:
//                            the initiator is paid as usual
// resolved_chargeback_lost → the bank gave the rider the money back: the
//                            payment is marked 'refunded' WITHOUT a Stripe
//                            refund, so cron-payout never transfers its share
//                            (stored as dispute status resolved_refund)
// Afterwards the reporter and the initiator learn the decision by e-mail
// (queued; a mail problem never fails or undoes the resolution), with the
// staff member's reason (`note`, required for a report by a person), the rule
// of § 9 Abs. 3 on receipt rides and the objection of § 11 Abs. 8 (AGB § 9
// Abs. 3, § 11 Abs. 7).
// Receipt rides (spec E.2, B.5): resolved_dissolve voids the settlement
// first; refund amounts in mails are what is still refundable (amount minus
// earlier refunds); the withheld share is the final share once settled, else
// the upfront share; a lost chargeback marks the settlement refund
// not_needed_chargeback. Fixed rides: the same numbers as before.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { type Stripe, stripeClient } from "../_shared/stripe.ts";
import { recordWarning } from "../_shared/sanctions.ts";
import {
  DISSOLVABLE,
  dissolveRide,
  HELD_STATUSES,
  isChargeDisputedError,
  lookUpPayout,
  markChargebackLost,
  planPayout,
  refundPayment,
  stripeErrorCode,
  type PaymentRow,
} from "../_shared/money.ts";
import { isReceiptRide, requireNoConflictOfInterest, voidSettlementFirst } from "../_shared/settlement-io.ts";
import { loadGroup, loadProfile, loadProfiles } from "../_shared/rides.ts";
import { enqueueEmail, templates, type DisputePayoutState, type DisputeResolution, type DisputeRule } from "../_shared/emails.ts";

/**
 * Disputes that stripe-webhook opens on its own: a card chargeback
 * ("Stripe chargeback (…") or a partial refund made by hand in the Stripe
 * dashboard ("Stripe-Teilerstattung (…"). Nobody wrote a report, so there is
 * no reporter to answer (and a partial refund's amount would be wrong).
 */
const AUTOMATED_REASON = /^(Stripe chargeback \(|Stripe-Teilerstattung \()/;

/**
 * Opened by stripe-webhook, not by a person. The reason prefix is what
 * stripe-webhook always writes and works before the dispute_integrity
 * migration (no source column yet); afterwards disputes.source says the same:
 * the migration's backfill and insert trigger classify by these prefixes, and
 * open-dispute never lets a rider's text start with them.
 */
function isAutomated(dispute: DisputeRow): boolean {
  return (dispute.source != null && dispute.source !== "user") || AUTOMATED_REASON.test(dispute.reason ?? "");
}

/** Chargeback disputes opened by stripe-webhook; group 1 = the Stripe dispute id. */
const CHARGEBACK_REASON = /^Stripe chargeback \(([^)\s]+)\)/;

const DECISIONS = ["resolved_refund", "resolved_payout", "resolved_dissolve", "resolved_chargeback_lost"] as const;
type Decision = (typeof DECISIONS)[number];

interface DisputeRow {
  id: string;
  ride_group_id: string;
  raised_by: string;
  reason: string | null;
  /** 'user' | 'stripe_chargeback' | 'stripe_partial_refund'; absent before the dispute_integrity migration. */
  source?: string | null;
}

/** The ride as it was before the decision. */
interface GroupBefore {
  id: string;
  status: string;
  initiator_id: string;
  departure_at: string;
  payout_due_at: string;
  settlement_model?: string | null;
}

/** § 9 Abs. 3: the decision goes to reporter and initiator with its reasons. */
const NOTE_MIN_CHARS = 5;
const noteRequired = () =>
  new ApiError("resolution_note_required", 400, "Bitte gib eine Begründung an (mindestens 5 Zeichen). Sie geht an den Meldenden und den Initiator.");

/** The rule of § 9 Abs. 3 a decision applies (receipt rides, reports by a person). */
function disputeRule(resolution: DisputeResolution): DisputeRule {
  return resolution === "resolved_dissolve" ? "a" : resolution === "resolved_refund" ? "b" : "c";
}

/**
 * The ride's status before this decision (for the mail rules). A dissolve
 * decision that is repeated — the first attempt cancelled the ride, then
 * failed — finds the ride cancelled by itself (cancel_reason
 * platform_dissolved). It was in a takeover window (P4) if that window is
 * still recorded (a dissolve never clears takeover_deadline, a claimed
 * takeover does); otherwise it was the initiator's open/locked ride.
 */
function statusBefore(
  group: { status: string; cancel_reason: string | null; takeover_deadline: string | null },
  decision: Decision,
): string {
  if (decision === "resolved_dissolve" && group.status === "cancelled" && group.cancel_reason === "platform_dissolved") {
    return group.takeover_deadline ? "initiator_needed" : "locked";
  }
  return group.status;
}

/** What the decision did, for the e-mails. */
interface Outcome {
  /** amount_cents refunded to the reporter. */
  reporterRefundCents: number;
  /** share_cents of the reporter's refunded payments (no longer paid out). */
  withheldCents: number;
  /** A no-show warning was recorded for the initiator (its own mail: warning_issued). */
  strike: boolean;
}

const chargebackDecisionRequired = () =>
  new ApiError(
    "chargeback_decision_required",
    409,
    "Bei einer Kartenrückbuchung können wir nicht selbst erstatten, das Geld läuft über die Bank. " +
      "Entscheide mit „Auszahlung freigeben“ (gewonnen oder Verlust übernommen) oder „Rückbuchung verloren“.",
  );

const chargebackOpen = () =>
  new ApiError(
    "chargeback_open",
    409,
    "Für diese Zahlung läuft eine Kartenrückbuchung, Stripe lässt keine Erstattung zu. " +
      "Entscheide zuerst die Rückbuchung und dann diesen Fall.",
  );

const transferFound = (count: number) =>
  new ApiError(
    "transfer_exists_check_by_hand",
    409,
    `Für ${count === 1 ? "eine Zahlung" : `${count} Zahlungen`} ist die Auszahlung an den Initiator schon erfolgt. ` +
      "Deshalb wurde nichts erstattet, und der Fall bleibt offen. Buche den Transfer im Stripe-Dashboard " +
      "vollständig zurück und wähle dann dieselbe Entscheidung noch einmal, oder schließe den Fall mit " +
      "„Auszahlung freigeben“.",
  );

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const caller = await loadProfile(admin, user.id);
  if (!caller.is_admin) throw new ApiError("forbidden", 403);

  const { dispute_id, resolution, note, strike_initiator } = await req.json();
  if (!dispute_id || !(DECISIONS as readonly string[]).includes(resolution)) {
    throw new ApiError("missing_fields");
  }
  // Checked before any money moves (a bad note would otherwise fail the
  // final update after the refunds, on every retry)
  if (note != null && typeof note !== "string") throw new ApiError("invalid_request");
  const decision = resolution as Decision;

  const { data: dispute, error: disputeError } = await admin
    .from("disputes")
    .select("*")
    .eq("id", dispute_id)
    .eq("status", "open")
    .maybeSingle();
  if (disputeError) throw new Error(`dispute lookup failed: ${disputeError.message}`);
  if (!dispute) throw new ApiError("dispute_not_found", 404);

  const { data: group, error: groupError } = await admin
    .from("ride_groups")
    .select("id, status, initiator_id, departure_at, payout_due_at, takeover_deadline, cancel_reason, settlement_model")
    .eq("id", dispute.ride_group_id)
    .maybeSingle();
  if (groupError) throw new Error(`ride group lookup failed: ${groupError.message}`);
  if (!group) throw new ApiError("group_not_found", 404);

  // Conflict of interest (docs/settlement.md, Befangenheit): on a receipt ride
  // a dispute decision voids the reviewed settlement and moves money, so an
  // admin who is the initiator or a rider of the ride may not take it, the
  // same rule as review-receipt and settlement-correction. Checked before any
  // money step; refused with 403 conflict_of_interest and an access_refused
  // event. Fixed rides keep today's behaviour (owner decision, see
  // docs/settlement.md section 5).
  if (isReceiptRide(group)) {
    await requireNoConflictOfInterest(admin, user.id, group.id, group.initiator_id, "resolve_dispute");
  }
  // § 9 Abs. 3, § 11 Abs. 7: a report by a person is answered with reasons.
  // Checked before any money moves.
  const noteText = typeof note === "string" ? note.replace(/\s+/g, " ").trim() : "";
  if (!isAutomated(dispute as DisputeRow) && noteText.length < NOTE_MIN_CHARS) throw noteRequired();

  const chargebackId = CHARGEBACK_REASON.exec(dispute.reason ?? "")?.[1] ?? null;
  if (chargebackId && (decision === "resolved_refund" || decision === "resolved_dissolve")) {
    throw chargebackDecisionRequired();
  }
  if (!chargebackId && decision === "resolved_chargeback_lost") {
    throw new ApiError("not_a_chargeback", 409, "„Rückbuchung verloren“ gibt es nur für Kartenrückbuchungen.");
  }
  // The disputes CHECK constraint knows four states; a lost chargeback is
  // stored as a refund decision (the rider got the money back).
  const storedStatus: DisputeResolution = decision === "resolved_chargeback_lost" ? "resolved_refund" : decision;

  // After the payout the shares are with the initiator (e.g. a chargeback that
  // arrives later): a refund would find nothing to refund, a dissolve would
  // mark a paid-out ride as cancelled, and both would tell everyone the
  // opposite of what happened. Such money is handled by hand (transfer
  // reversal / bank dispute); the case itself is closed with resolved_payout.
  if (group.status === "completed" && decision !== "resolved_payout") {
    throw new ApiError("payout_already_done", 409);
  }
  const before: GroupBefore = { ...group, status: statusBefore(group, decision) };

  let refunds = 0;
  let refundsPending = 0;
  let chargebackPending = 0;
  const outcome: Outcome = { reporterRefundCents: 0, withheldCents: 0, strike: false };

  // Money first, closing the dispute last: while it is open, cron-payout
  // leaves the whole group alone (P8), so no share can be transferred while
  // it is being refunded. Every step below is safe to repeat: a retry after
  // an error finishes what is left (refunds are keyed per payment, a
  // cancelled ride is not cancelled twice).
  if (decision === "resolved_refund") {
    await assertNoOpenChargeback(admin, dispute as DisputeRow, { reporterOnly: true });
    const stripe = await stripeClient();
    // All payments of the reporter that may still be refunded (rejoin can
    // create several rows) — and those recorded as paid out: their share is
    // with the initiator, which this decision must not silently skip.
    const { data: payments, error: paymentsError } = await admin
      .from("payments")
      .select("*")
      .eq("ride_group_id", dispute.ride_group_id)
      .eq("user_id", dispute.raised_by)
      .in("status", [...HELD_STATUSES, "transferred"]);
    if (paymentsError) throw new Error(`payments lookup failed: ${paymentsError.message}`);
    const rows = (payments ?? []) as PaymentRow[];

    // Before anything is refunded: is any of these shares with the initiator?
    // Then nothing is refunded (all or nothing for the reporter).
    const paidOut = await countPaidOut(admin, stripe, rows);
    if (paidOut > 0) throw transferFound(paidOut);

    for (const payment of rows) {
      let result;
      try {
        result = await refundPayment(admin, stripe, payment, { checkTransfers: true });
      } catch (err) {
        if (isChargeDisputedError(err)) throw chargebackOpen();
        throw err;
      }
      if (result.outcome === "refunded") {
        refunds++;
        outcome.reporterRefundCents += remainingCents(payment);
        outcome.withheldCents += withheldShareCents(payment);
      } else if (result.outcome === "already_transferred") {
        throw transferFound(1); // refundPayment recorded and logged it
      }
    }
  }

  if (decision === "resolved_dissolve") {
    const stripe = await stripeClient();
    // Before the ride is cancelled: a share that is with the initiator (paid
    // out by an earlier run, or a payout that went through after all) stops
    // the dissolve — it would tell everyone "all contributions are refunded".
    // The admin decides (reverse the transfer, then dissolve again).
    const { data: ridePayments, error: ridePaymentsError } = await admin
      .from("payments")
      .select("*")
      .eq("ride_group_id", dispute.ride_group_id)
      .in("status", [...HELD_STATUSES, "transferred"]);
    if (ridePaymentsError) throw new Error(`payments lookup failed: ${ridePaymentsError.message}`);
    const paidOut = await countPaidOut(admin, stripe, (ridePayments ?? []) as PaymentRow[]);
    if (paidOut > 0) throw transferFound(paidOut);

    // The reporter and the initiator get the decision mail below — not the
    // generic ride_dissolved mail as well.
    const mail = decisionMail(dispute as DisputeRow, before, Boolean(strike_initiator));
    const skipMailTo = [
      ...(mail.tellInitiator ? [group.initiator_id] : []),
      ...(mail.tellReporter ? [dispute.raised_by] : []),
    ];
    if (isReceiptRide(group)) {
      const voided = await voidSettlementFirst(admin, dispute.ride_group_id, { kind: "admin", id: user.id },
        { rideStatuses: DISSOLVABLE });
      if (voided === "ride_moved") {
        throw new ApiError("group_not_dissolvable", 409, "Die Fahrt kann in ihrem jetzigen Status nicht aufgelöst werden.");
      }
    }
    const result = await dissolveRide(admin, stripe, dispute.ride_group_id, "platform_dissolved", {
      skipMailTo,
      checkTransfers: true,
    });
    if (result.blockedBy === "completed") throw new ApiError("payout_already_done", 409);
    if (result.blockedBy) {
      throw new ApiError("group_not_dissolvable", 409, `Die Fahrt kann im Status „${result.blockedBy}“ nicht aufgelöst werden.`);
    }
    // A share that turned up as paid out between the check above and the
    // refunds: the admin decides. The case stays open (the sweep leaves the
    // ride alone meanwhile); a retry stops at the check above until the
    // transfer is fully reversed, then finishes the dissolve without mails.
    if (result.alreadyTransferred.length > 0) throw transferFound(result.alreadyTransferred.length);
    // Refunds that failed for a passing reason do not keep the case open: the
    // ride is cancelled, and cron-payout's sweep refunds held money on
    // cancelled rides once no dispute is open on them — an open case would
    // hold that money back until someone retried. Card disputes are settled
    // by the bank or by the chargeback decision.
    const pending = result.failed.filter((f) => !f.chargeDisputed).map((f) => f.payment);
    if (pending.length > 0) {
      console.error("resolve-dispute: dissolve done, some refunds failed — cron-payout's sweep retries them", {
        dispute_id, payments: pending.map((p) => p.id),
      });
    }
    refundsPending = pending.length;
    chargebackPending = result.failed.length - pending.length;
    refunds = result.refunded.length;
    outcome.reporterRefundCents = [...result.refunded, ...pending]
      .filter((p) => p.user_id === dispute.raised_by)
      .reduce((sum, p) => sum + remainingCents(p), 0);
  }

  if (decision === "resolved_chargeback_lost") {
    const lost = await settleLostChargeback(admin, await stripeClient(), group.id, chargebackId!);
    outcome.withheldCents = lost.withheldCents;
    if (isReceiptRide(group)) {
      const { data: marked, error: markError } = await admin.rpc("set_settlement_refund_status", {
        p_payment: lost.paymentId, p_to: "not_needed_chargeback",
      });
      if (markError || !["applied", "unchanged"].includes(String(marked))) {
        console.info("resolve-dispute: settlement refund status not changed after the lost chargeback", {
          payment: lost.paymentId, outcome: marked ?? null, error: markError?.message ?? null,
        });
      }
    }
  }

  const { data: closed, error: updateError } = await admin
    .from("disputes")
    .update({
      status: storedStatus,
      resolution_note: note?.slice(0, 2000) ?? null,
      resolved_by: user.id,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", dispute_id)
    .eq("status", "open")
    .select("id");
  if (updateError) {
    console.error("resolve-dispute: dispute update failed", { dispute_id, error: updateError });
    throw new ApiError("update_failed", 500);
  }

  if (!closed || closed.length === 0) {
    // Another request (second tab, second admin) closed the dispute in the
    // meantime. That request strikes and sends the mails, not this one.
    const { data: current } = await admin.from("disputes").select("status").eq("id", dispute_id).maybeSingle();
    if (current?.status !== storedStatus) {
      console.error("resolve-dispute: dispute was closed concurrently with another decision — check by hand", {
        dispute_id, requested: decision, stored: current?.status ?? null, refunds,
      });
      throw new ApiError("dispute_not_found", 409);
    }
    return json({ status: storedStatus, decision, refunds });
  }

  // Only the request that closed the dispute strikes: a retry after a failed
  // update or a concurrent click must not strike the same no-show twice.
  if (decision === "resolved_dissolve" && strike_initiator) {
    Object.assign(outcome, await strikeInitiator(admin, before, dispute_id));
  }

  try {
    await notifyParties(admin, dispute as DisputeRow, before, storedStatus, outcome, noteText || null);
  } catch (err) {
    console.error("resolve-dispute: notification failed", { dispute_id, error: (err as Error).message });
  }

  return json({
    status: storedStatus,
    decision,
    refunds,
    ...(refundsPending > 0 ? { refunds_pending: refundsPending } : {}),
    ...(chargebackPending > 0 ? { chargeback_pending: chargebackPending } : {}),
  });
}));

/**
 * A refund decision must not run into a charge with an open card dispute:
 * Stripe refuses that refund and the decision would end half-done. For a
 * refund only the reporter's own chargebacks matter; a dissolve copes with
 * them (see above).
 */
async function assertNoOpenChargeback(
  admin: SupabaseClient,
  dispute: DisputeRow,
  opts: { reporterOnly: boolean },
): Promise<void> {
  const { data: open, error } = await admin
    .from("disputes")
    .select("id, raised_by, reason")
    .eq("ride_group_id", dispute.ride_group_id)
    .eq("status", "open");
  if (error) throw new Error(`open disputes lookup failed: ${error.message}`);
  const blocking = ((open ?? []) as DisputeRow[]).filter((d) =>
    d.id !== dispute.id &&
    CHARGEBACK_REASON.test(d.reason ?? "") &&
    (!opts.reporterOnly || d.raised_by === dispute.raised_by)
  );
  if (blocking.length > 0) throw chargebackOpen();
}

/**
 * How many of these payments have their share with the initiator, per Stripe
 * (lookUpPayout): a transfer found for a held payment is recorded
 * ('transferred'), a fully reversed one does not count. The caller then
 * refunds nothing and tells the admin.
 */
async function countPaidOut(admin: SupabaseClient, stripe: Stripe, payments: PaymentRow[]): Promise<number> {
  let found = 0;
  for (const payment of payments) {
    const payout = await lookUpPayout(admin, stripe, payment);
    if (!payout.paidOut) continue;
    console.error("resolve-dispute: share already with the initiator — nothing refunded, the admin decides", {
      payment: payment.id, status: payment.status, transfer: payout.transferId,
    });
    found++;
  }
  return found;
}

/**
 * resolved_chargeback_lost: the Stripe dispute must be lost (or accepted);
 * then the charged-back payment is marked so it is never paid out. Returns
 * the share that is withheld from the initiator and the payment id.
 */
async function settleLostChargeback(
  admin: SupabaseClient,
  stripe: Stripe,
  groupId: string,
  stripeDisputeId: string,
): Promise<{ withheldCents: number; paymentId: string }> {
  let stripeDispute: Stripe.Dispute;
  try {
    stripeDispute = await stripe.disputes.retrieve(stripeDisputeId);
  } catch (err) {
    if (stripeErrorCode(err) === "resource_missing") {
      throw new ApiError("chargeback_not_found", 404,
        "Diese Rückbuchung finden wir bei Stripe nicht. Prüfe sie im Stripe-Dashboard.");
    }
    throw err;
  }
  if (stripeDispute.status !== "lost") {
    throw new ApiError("chargeback_not_lost", 409,
      `Stripe führt die Rückbuchung noch als „${stripeDispute.status}“. „Rückbuchung verloren“ geht erst, wenn sie ` +
        "verloren oder akzeptiert ist. Trägt die Plattform den Verlust, gib stattdessen die Auszahlung frei.");
  }
  const chargeId = typeof stripeDispute.charge === "string" ? stripeDispute.charge : stripeDispute.charge.id;

  const { data: payment, error } = await admin
    .from("payments")
    .select("*")
    .eq("ride_group_id", groupId)
    .eq("stripe_charge_id", chargeId)
    .maybeSingle();
  if (error) throw new Error(`payments lookup failed: ${error.message}`);
  if (!payment) {
    throw new ApiError("chargeback_payment_not_found", 404, "Zu dieser Rückbuchung gibt es in der Fahrt keine Zahlung.");
  }

  const marked = await markChargebackLost(admin, stripe, payment as PaymentRow);
  if (marked === "already_transferred") {
    console.error("resolve-dispute: chargeback lost on a share that is already paid out — reverse the transfer by hand if wanted", {
      payment: payment.id, stripe_dispute: stripeDisputeId,
    });
    throw new ApiError("payout_already_done", 409,
      "Der Anteil dieser Zahlung ist schon an den Initiator ausgezahlt. Schließe den Fall mit " +
        "„Auszahlung freigeben“, oder buche den Transfer im Stripe-Dashboard vollständig zurück und wähle dann " +
        "noch einmal „Rückbuchung verloren“.");
  }
  console.info("resolve-dispute: chargeback lost — payment marked refunded, never paid out", {
    payment: payment.id, stripe_dispute: stripeDisputeId, result: marked,
  });
  return { withheldCents: withheldShareCents(payment as SettlementPaymentFields), paymentId: payment.id };
}

/** Receipt columns of payments (NULL / 0 on fixed rides). */
type SettlementPaymentFields = PaymentRow & {
  prior_refunded_cents?: number | null;
  final_share_cents?: number | null;
  settlement_refund_cents?: number | null;
  settlement_refund_status?: string | null;
};

/** What a full refund gives back now: the amount minus earlier refunds (resale, settlement). */
function remainingCents(payment: PaymentRow): number {
  const p = payment as SettlementPaymentFields;
  const settled = ["pending", "succeeded", "manual_paid"].includes(p.settlement_refund_status ?? "")
    ? (p.settlement_refund_cents ?? 0)
    : 0;
  return Math.max(0, p.amount_cents - (p.prior_refunded_cents ?? 0) - settled);
}

/** The share no longer paid out: the final share once settled, else the upfront share. */
function withheldShareCents(payment: PaymentRow): number {
  const p = payment as SettlementPaymentFields;
  return p.final_share_cents ?? p.share_cents;
}

/**
 * Who gets a decision mail (one rule for the dissolve's mail skip list and
 * for notifyParties). The decision concerns the initiator while the ride
 * (and its payout) is still theirs: not after the payout, not for a
 * cancelled ride, and not during a takeover window (P4) — there initiator_id
 * is still the person who cancelled. A strike is always told. Nobody to
 * answer for automated disputes; an initiator who reported the problem gets
 * the initiator mail only, not two.
 */
function decisionMail(dispute: DisputeRow, group: GroupBefore, strike: boolean) {
  const tellInitiator = ["open", "locked"].includes(group.status) || strike;
  const tellReporter =
    !isAutomated(dispute) && !(dispute.raised_by === group.initiator_id && tellInitiator);
  return { tellInitiator, tellReporter };
}

/**
 * P7 warning (no_show_initiator, AGB § 12 Abs. 1 Buchstabe b): at most one per
 * ride, a second report on the same ride resolved with a warning again does
 * not count the no-show twice. recordWarning sends the warning mail and, when
 * the warning bans, dissolves the initiator's future rides (§ 12 Abs. 5).
 */
async function strikeInitiator(
  admin: SupabaseClient,
  group: GroupBefore,
  disputeId: string,
): Promise<Pick<Outcome, "strike">> {
  const none = { strike: false };
  const { count: existing, error: existingError } = await admin
    .from("strikes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", group.initiator_id)
    .eq("ride_group_id", group.id)
    .eq("reason", "no_show_initiator");
  if (existingError) {
    console.error("resolve-dispute: warning lookup failed, no warning recorded, add it by hand", {
      dispute_id: disputeId, user: group.initiator_id, error: existingError,
    });
    return none;
  }
  if ((existing ?? 0) > 0) {
    console.warn("resolve-dispute: initiator already has a no-show warning for this ride", { dispute_id: disputeId });
    return none;
  }
  // 23505 (idx_strikes_one_no_show_per_ride): a concurrent decision on another
  // report of this ride recorded it already; recordWarning reports a duplicate.
  const result = await recordWarning(admin, {
    userId: group.initiator_id,
    rideGroupId: group.id,
    reason: "no_show_initiator",
    automated: false,
    stripe: await stripeClient(),
  });
  if (result.duplicate) {
    console.warn("resolve-dispute: no-show warning for this ride was recorded concurrently", { dispute_id: disputeId });
  }
  return { strike: result.recorded };
}

async function notifyParties(
  admin: SupabaseClient,
  dispute: DisputeRow,
  group: GroupBefore,
  resolution: DisputeResolution,
  outcome: Outcome,
  note: string | null,
): Promise<void> {
  const { emailCtx } = await loadGroup(admin, group.id);
  const initiatorId = group.initiator_id;
  const { tellInitiator, tellReporter } = decisionMail(dispute, group, outcome.strike);
  const receipt = isReceiptRide(group);
  // § 9 Abs. 3 names the rule for reports by a person on rides under these
  // AGB; a card chargeback is no report (§ 7 Abs. 5).
  const decisionInfo = { note, rule: receipt && !isAutomated(dispute) ? disputeRule(resolution) : null };

  const profiles = await loadProfiles(admin, [...new Set([initiatorId, dispute.raised_by])]);

  const reporterEmail = profiles.get(dispute.raised_by)?.email;
  if (tellReporter && reporterEmail) {
    await enqueueEmail(
      admin,
      reporterEmail,
      templates.dispute_resolved_reporter(emailCtx, resolution, outcome.reporterRefundCents, decisionInfo),
      "dispute_resolved_reporter",
    );
  }

  const initiatorEmail = profiles.get(initiatorId)?.email;
  if (!tellInitiator || !initiatorEmail) return;

  let payout: DisputePayoutState = "none";
  if (resolution !== "resolved_dissolve") {
    const { count: openLeft, error: openError } = await admin
      .from("disputes")
      .select("id", { count: "exact", head: true })
      .eq("ride_group_id", group.id)
      .eq("status", "open");
    if (openError) throw new Error(`open disputes lookup failed: ${openError.message}`);

    if ((openLeft ?? 0) > 0) {
      payout = "paused";
    } else if (receipt) {
      // Receipt rides: cron-payout's 48-hour loop skips them; the payout
      // comes with the settlement (§ 6 Abs. 10, § 7 Abs. 3).
      payout = "receipt";
    } else if (new Date(group.departure_at).getTime() > Date.now()) {
      // Riders can still join or cancel: nothing final to say yet
      payout = "before_departure";
    } else {
      // Exactly the shares cron-payout will transfer (same rule: planPayout)
      const { payable } = await planPayout(admin, group.id, initiatorId);
      payout = payable.length === 0
        ? "none"
        : new Date(group.payout_due_at).getTime() <= Date.now() ? "due" : "scheduled";
    }
  }

  await enqueueEmail(
    admin,
    initiatorEmail,
    templates.dispute_resolved_initiator(emailCtx, resolution, {
      withheldCents: outcome.withheldCents,
      payout,
      strike: outcome.strike,
      ...decisionInfo,
    }),
    "dispute_resolved_initiator",
  );
}
