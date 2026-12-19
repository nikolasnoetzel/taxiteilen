// Correction after settlement (spec B.6, G.6). `settled` stays terminal: within
// post_settlement_complaint_days after settled_at an admin refunds a rider's
// overcharge from the platform balance (metadata.kind = 'correction', so
// stripe-webhook opens no case) and books it as a receivable against the
// initiator, netted against their future transfers.
// While the settlement executes (an objection by e-mail, AGB § 6 Abs. 6, holds
// the transfers until the admin decides): the same correction, for a frozen
// payment only. Its receivable is netted against the transfer of the corrected
// payment itself when that is still held (pinCorrectionRecovery), so the
// initiator never receives the corrected part. admin-record-complaint lets an
// objection be upheld only once its correction is booked.
// Rides with a Nachbelastung (rules version 2, design C.6): the refund comes
// from the succeeded top-up charge first (metadata.kind = 'correction_topup',
// key correction-<id>-topup), the rest from the booking charge. While the
// top-up is still unpaid the correction is refused with topup_open: the admin
// reduces or waives the claim instead (admin-topup-action reduce_claim).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { type Stripe, stripeClient } from "../_shared/stripe.ts";
import { bookCorrectionReceivable, findCorrectionRefunds, pinCorrectionRecovery } from "../_shared/stripe-settlement.ts";
import { enqueueEmail, settlementTemplates } from "../_shared/emails.ts";
import {
  emailsOf,
  isReceiptRide,
  loadSettlement,
  loadSettlementConfig,
  logSettlementEvent,
  receiptGroup,
  requireAdmin,
  requireNoConflictOfInterest,
} from "../_shared/settlement-io.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = ["objection_upheld_late", "duplicate_found", "fraud", "other"];
/** Corrections that still count against the refundable rest. */
const LIVE_CORRECTIONS = ["pending", "succeeded", "manual_paid"];

interface CorrectionRow {
  id: string;
  amount_cents: number;
  status: string;
  stripe_refund_id: string | null;
  topup_refund_cents?: number | null;
  topup_refund_status?: string | null;
  stripe_topup_refund_id?: string | null;
}
interface TopupCharge {
  id: string;
  status: string;
  amount_cents: number;
  refunded_cents: number;
  stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null;
}
/** Top-up states in which the claim is not settled yet. */
const OPEN_TOPUP = ["scheduled", "processing", "action_required", "defaulted"];
const CORRECTION_COLUMNS = "id, amount_cents, status, stripe_refund_id, topup_refund_cents, topup_refund_status, stripe_topup_refund_id";

function refundStatus(refund: Stripe.Refund): "succeeded" | "failed" | "canceled" | "pending" {
  return refund.status === "succeeded" ? "succeeded" : refund.status === "failed" ? "failed"
    : refund.status === "canceled" ? "canceled" : "pending";
}

/** Refunds of this correction on the top-up charge (metadata.kind correction_topup). */
async function findTopupCorrectionRefunds(stripe: Stripe, topup: TopupCharge, correctionId: string): Promise<Stripe.Refund[]> {
  const found: Stripe.Refund[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 10; page++) {
    const params: Stripe.RefundListParams = topup.stripe_charge_id
      ? { charge: topup.stripe_charge_id, limit: 100 }
      : { payment_intent: topup.stripe_payment_intent_id!, limit: 100 };
    if (startingAfter) params.starting_after = startingAfter;
    const list: Stripe.ApiList<Stripe.Refund> = await stripe.refunds.list(params);
    found.push(...list.data.filter((r: Stripe.Refund) =>
      r.metadata?.kind === "correction_topup" && r.metadata?.correction_id === correctionId));
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return found.sort((a, b) => b.created - a.created);
}

/** Stripe refused a refund for good (4xx other than conflict and rate limit). */
function definitiveFailure(err: unknown): boolean {
  const httpStatus = (err as { statusCode?: unknown }).statusCode;
  return typeof httpStatus === "number" && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 409 && httpStatus !== 429;
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  await requireAdmin(admin, user.id);
  const body = await req.json().catch(() => ({}));

  const paymentId = typeof body?.payment_id === "string" ? body.payment_id.toLowerCase() : "";
  const amount = body?.amount_cents;
  if (!UUID.test(paymentId) || !REASONS.includes(body?.reason_code)) throw new ApiError("missing_fields");
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ApiError("amount_invalid", 400, "Dieser Betrag passt nicht.");
  }

  const { data: payment, error } = await admin.from("payments")
    .select("id, ride_group_id, user_id, amount_cents, status, stripe_payment_intent_id, stripe_charge_id, settlement_refund_cents, settlement_refund_status, prior_refunded_cents, final_share_cents")
    .eq("id", paymentId).maybeSingle();
  if (error) throw new Error(`payments read failed: ${error.message}`);
  if (!payment) throw new ApiError("group_not_found", 404);
  const ctx = await loadGroup(admin, payment.ride_group_id);
  const { group } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw new ApiError("group_not_found", 404);
  await requireNoConflictOfInterest(admin, user.id, group.id, group.initiator_id, "correction");
  const settlement = await loadSettlement(admin, group.id);
  const config = await loadSettlementConfig(admin);
  const executing = settlement?.status === "executing";
  const settledInWindow = settlement?.status === "settled" && !!settlement.settled_at &&
    Date.now() <= new Date(settlement.settled_at).getTime() + config.post_settlement_complaint_days * 86_400_000;
  if (!settlement || !(executing || settledInWindow)) {
    throw new ApiError("correction_window_closed", 409,
      `Eine Korrektur geht ab der Ausführung der Abrechnung bis ${config.post_settlement_complaint_days} Tage nach ihrem Abschluss.`);
  }
  if (executing && payment.final_share_cents == null) {
    throw new ApiError("correction_too_early", 409, "Diese Buchung ist in der Abrechnung noch nicht festgelegt. Bitte versuch es gleich noch einmal.");
  }
  if (!payment.stripe_payment_intent_id || ["refunded", "requires_payment", "failed"].includes(payment.status)) {
    throw new ApiError("amount_invalid", 400, "Dieser Betrag passt nicht.");
  }

  // C.6: the top-up of this booking (rules version 2). Table missing: none.
  const { data: topupData, error: topupError } = await admin.from("settlement_topups")
    .select("id, status, amount_cents, refunded_cents, stripe_payment_intent_id, stripe_charge_id")
    .eq("payment_id", payment.id).maybeSingle();
  if (topupError && topupError.code !== "42P01" && topupError.code !== "PGRST205") {
    throw new Error(`settlement_topups read failed: ${topupError.message}`);
  }
  const topup = (topupData ?? null) as TopupCharge | null;
  if (topup && OPEN_TOPUP.includes(topup.status)) {
    throw new ApiError("topup_open", 409,
      "Die Nachzahlung zu dieser Buchung ist noch offen. Reduziere oder erlasse sie in der Liste der Nachzahlungen statt einer Korrektur.",
      { topup_id: topup.id });
  }
  const topupCharge = topup && topup.status === "succeeded" && topup.stripe_payment_intent_id ? topup : null;

  // B.6: one correction at a time per payment. A correction whose Stripe
  // response was lost stays 'pending' and is finished by sending the same
  // correction again: look up first, then create under the same key.
  const { data: openRows, error: openError } = await admin.from("settlement_corrections")
    .select(CORRECTION_COLUMNS).eq("payment_id", payment.id).eq("status", "pending");
  if (openError) throw new Error(`settlement_corrections read failed: ${openError.message}`);
  const open = ((openRows ?? []) as CorrectionRow[])[0] ?? null;
  let correction: { id: string };
  let topupPart = 0;
  let resumed = false;
  if (open) {
    // A split correction whose top-up part already went out but whose booking
    // part is missing (lost response, 5xx) is resumed: the booking refund is
    // looked up and, if absent, created under the same key correction-<id>.
    const topupOnly = (open.topup_refund_cents ?? 0) >= open.amount_cents;
    if (open.stripe_refund_id || (open.stripe_topup_refund_id && topupOnly)) {
      throw new ApiError("correction_pending", 409, "Für diese Zahlung läuft schon eine Korrektur. Warte, bis Stripe sie abgeschlossen hat.");
    }
    if (open.amount_cents !== amount) {
      throw new ApiError("correction_pending", 409,
        `Eine Korrektur über ${(open.amount_cents / 100).toFixed(2)} EUR ist noch offen. Schick genau diese Korrektur noch einmal, dann prüfen wir sie bei Stripe.`);
    }
    correction = { id: open.id };
    topupPart = open.topup_refund_cents ?? 0;
    resumed = true;
  } else {
    const { data: earlierRows, error: earlierError } = await admin.from("settlement_corrections")
      .select(`${CORRECTION_COLUMNS}, created_at`).eq("payment_id", payment.id);
    if (earlierError) throw new Error(`settlement_corrections read failed: ${earlierError.message}`);
    const earlier = (earlierRows ?? []) as Array<CorrectionRow & { created_at: string }>;
    // A retry after a lost response whose refund the webhook has already
    // recorded: answer with that correction instead of refunding again. A
    // second correction over the same amount within a day needs repeat: true.
    const twin = earlier.find((c) => c.amount_cents === amount && LIVE_CORRECTIONS.includes(c.status) &&
      Date.now() - new Date(c.created_at).getTime() < 86_400_000);
    if (twin && body.repeat !== true) {
      return json({ correction_id: twin.id, status: twin.status, stripe_refund_id: twin.stripe_refund_id, receivable_cents: amount, already_done: true });
    }
    // Never more than what is still on the card charges (an open correction
    // counts): the booking charge gets the part not taken from the top-up.
    const live = earlier.filter((c) => LIVE_CORRECTIONS.includes(c.status));
    const corrected = live.reduce((s, c) => s + c.amount_cents - (c.topup_refund_cents ?? 0), 0);
    // Top-up refunds already booked are in refunded_cents; pending ones count here.
    const topupPending = live.filter((c) => c.topup_refund_status !== "succeeded")
      .reduce((s, c) => s + (c.topup_refund_cents ?? 0), 0);
    const topupRest = topupCharge ? Math.max(0, topupCharge.amount_cents - topupCharge.refunded_cents - topupPending) : 0;
    const settlementRefund = ["succeeded", "pending", "manual_paid"].includes(payment.settlement_refund_status ?? "")
      ? payment.settlement_refund_cents ?? 0
      : 0;
    const bookingRest = Math.max(0, payment.amount_cents - settlementRefund - (payment.prior_refunded_cents ?? 0) - corrected);
    const rest = bookingRest + topupRest;
    if (amount > rest) throw new ApiError("amount_invalid", 400, `Höchstens ${(rest / 100).toFixed(2)} EUR sind noch erstattbar.`);
    topupPart = Math.min(amount, topupRest);

    const { data: inserted, error: insertError } = await admin.from("settlement_corrections").insert({
      payment_id: payment.id, ride_group_id: group.id, amount_cents: amount, reason_code: body.reason_code,
      status: "pending", created_by: user.id,
      ...(topupPart > 0 ? { topup_refund_cents: topupPart, topup_refund_status: "pending" } : {}),
    }).select("id").single();
    if (insertError?.code === "23505") {
      // uq_corrections_one_pending: a parallel request was faster
      throw new ApiError("correction_pending", 409, "Für diese Zahlung läuft gerade schon eine Korrektur.");
    }
    if (insertError || !inserted) throw new Error(`settlement_corrections insert failed: ${insertError?.message}`);
    correction = inserted as { id: string };
  }

  const stripe = await stripeClient();
  const bookingPart = amount - topupPart;

  // 1. The top-up charge first (C.6)
  let topupRefund: Stripe.Refund | null = null;
  if (topupPart > 0) {
    if (!topupCharge) throw new ApiError("correction_pending", 409, "Die Nachzahlung dieser Buchung ist nicht mehr erstattbar. Bitte prüfe sie im Stripe-Dashboard.");
    const found = await findTopupCorrectionRefunds(stripe, topupCharge, correction.id);
    topupRefund = found.find((r) => r.status !== "failed" && r.status !== "canceled") ?? found[0] ?? null;
    if (!topupRefund) {
      try {
        topupRefund = await stripe.refunds.create({
          payment_intent: topupCharge.stripe_payment_intent_id!,
          amount: topupPart,
          metadata: {
            kind: "correction_topup", correction_id: correction.id, topup_id: topupCharge.id,
            ride_group_id: group.id, topup_payment_id: payment.id,
          },
        }, { idempotencyKey: `correction-${correction.id}-topup` });
      } catch (err) {
        const definitive = definitiveFailure(err);
        console.error("settlement-correction: top-up refund create failed", {
          correction: correction.id, definitive, error: (err as Error).message,
        });
        if (definitive) {
          await admin.from("settlement_corrections").update({ status: "failed", topup_refund_status: "failed" })
            .eq("id", correction.id).eq("status", "pending").is("stripe_topup_refund_id", null).is("stripe_refund_id", null);
          throw new ApiError("correction_failed", 400, "Stripe hat die Erstattung abgelehnt. Bitte prüfe Betrag und Zahlung im Stripe-Dashboard.");
        }
        throw new ApiError("correction_pending", 502,
          "Die Antwort von Stripe fehlt. Schick dieselbe Korrektur gleich noch einmal, dann prüfen wir bei Stripe nach.");
      }
    }
    // Only the id here: the refund webhook sets the final status and books the
    // amount in settlement_topups.refunded_cents by refund id (record_topup_refund).
    const { error: topupRecordError } = await admin.from("settlement_corrections")
      .update({ stripe_topup_refund_id: topupRefund.id })
      .eq("id", correction.id).is("stripe_topup_refund_id", null);
    if (topupRecordError) {
      console.error("settlement-correction: recording the top-up refund failed", { correction: correction.id, error: topupRecordError.message });
    }
  }

  // 2. The rest from the booking charge (existing key correction-<id>)
  let refund: Stripe.Refund | null = null;
  if (bookingPart > 0) {
    const ref = { chargeId: payment.stripe_charge_id, paymentIntentId: payment.stripe_payment_intent_id };
    const found = await findCorrectionRefunds(stripe, ref, correction.id);
    refund = found.find((r) => r.status !== "failed" && r.status !== "canceled") ?? found[0] ?? null;
    if (!refund) {
      try {
        refund = await stripe.refunds.create({
          payment_intent: payment.stripe_payment_intent_id,
          amount: bookingPart,
          metadata: { kind: "correction", correction_id: correction.id, ride_group_id: group.id, payment_id: payment.id },
        }, { idempotencyKey: `correction-${correction.id}` });
      } catch (err) {
        const definitive = definitiveFailure(err);
        console.error("settlement-correction: refund create failed", {
          correction: correction.id, definitive, error: (err as Error).message,
        });
        if (definitive && !topupRefund) {
          // Stripe refused it: no refund exists, nothing to book.
          await admin.from("settlement_corrections").update({ status: "failed" })
            .eq("id", correction.id).eq("status", "pending").is("stripe_refund_id", null);
          throw new ApiError("correction_failed", 400, "Stripe hat die Erstattung abgelehnt. Bitte prüfe Betrag und Zahlung im Stripe-Dashboard.");
        }
        // Unknown outcome (network, 5xx), or the top-up part already went
        // out: stays pending, counts against the rest, and the same request
        // finishes it (lookup first, same key).
        throw new ApiError("correction_pending", 502,
          "Die Antwort von Stripe fehlt. Schick dieselbe Korrektur gleich noch einmal, dann prüfen wir bei Stripe nach.");
      }
    }
  }
  // The correction's status follows the booking refund; a correction taken
  // completely from the top-up charge follows that refund.
  const leading = refund ?? topupRefund!;
  const status = refundStatus(leading);
  if (refund) {
    const { error: recordError } = await admin.from("settlement_corrections").update({ stripe_refund_id: refund.id, status })
      .eq("id", correction.id).eq("status", "pending").is("stripe_refund_id", null);
    if (recordError) console.error("settlement-correction: recording the refund failed", { correction: correction.id, error: recordError.message });
  } else if (status !== "pending") {
    const { error: recordError } = await admin.from("settlement_corrections").update({ status })
      .eq("id", correction.id).eq("status", "pending");
    if (recordError) console.error("settlement-correction: recording the status failed", { correction: correction.id, error: recordError.message });
  }

  let pinnedCents = 0;
  try {
    if (status === "pending" || status === "succeeded") {
      await bookCorrectionReceivable(admin, { id: correction.id, ride_group_id: group.id, amount_cents: amount }, group.initiator_id);
      if (executing) pinnedCents = await pinCorrectionRecovery(admin, correction.id, payment.id);
    }
  } catch (err) {
    // The webhook books it too (idempotent); reconciliation flags a gap.
    console.error("settlement-correction: receivable insert failed", { correction: correction.id, error: (err as Error).message });
  }

  if (typeof body.objection_id === "string" && UUID.test(body.objection_id)) {
    await admin.from("receipt_objections").update({ status: "upheld", resolved_by: user.id, resolved_at: new Date().toISOString() })
      .eq("id", body.objection_id.toLowerCase()).eq("ride_group_id", group.id).eq("status", "open");
  }
  await logSettlementEvent(admin, group.id, "correction", { kind: "admin", id: user.id },
    { correction_id: correction.id, payment_id: payment.id, amount_cents: amount, topup_refund_cents: topupPart, reason_code: body.reason_code, refund_status: status, resumed,
      settlement_status: settlement.status, netted_on_payment_cents: pinnedCents });

  try {
    const rider = (await emailsOf(admin, [payment.user_id])).get(payment.user_id);
    if (rider?.email && status !== "failed" && status !== "canceled") {
      await enqueueEmail(admin, rider.email, settlementTemplates.settlement_correction_rider(ctx.emailCtx, group.id, amount),
        "settlement_correction_rider");
    }
  } catch (err) {
    console.error("settlement-correction: mail failed", { correction: correction.id, error: (err as Error).message });
  }
  return json({
    correction_id: correction.id, status, stripe_refund_id: refund?.id ?? null,
    stripe_topup_refund_id: topupRefund?.id ?? null, topup_refund_cents: topupPart, receivable_cents: amount,
  });
}));
