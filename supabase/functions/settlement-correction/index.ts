// Correction after settlement (spec B.6, G.6). `settled` stays terminal: within
// post_settlement_complaint_days after settled_at an admin refunds a rider's
// overcharge from the platform balance (metadata.kind = 'correction', so
// stripe-webhook opens no case) and books it as a receivable against the
// initiator, netted against their future transfers.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { type Stripe, stripeClient } from "../_shared/stripe.ts";
import { bookCorrectionReceivable, findCorrectionRefunds } from "../_shared/stripe-settlement.ts";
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

interface CorrectionRow { id: string; amount_cents: number; status: string; stripe_refund_id: string | null }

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
    .select("id, ride_group_id, user_id, amount_cents, status, stripe_payment_intent_id, stripe_charge_id, settlement_refund_cents, settlement_refund_status, prior_refunded_cents")
    .eq("id", paymentId).maybeSingle();
  if (error) throw new Error(`payments read failed: ${error.message}`);
  if (!payment) throw new ApiError("group_not_found", 404);
  const ctx = await loadGroup(admin, payment.ride_group_id);
  const { group } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw new ApiError("group_not_found", 404);
  await requireNoConflictOfInterest(admin, user.id, group.id, group.initiator_id, "correction");
  const settlement = await loadSettlement(admin, group.id);
  const config = await loadSettlementConfig(admin);
  if (!settlement || settlement.status !== "settled" || !settlement.settled_at ||
      Date.now() > new Date(settlement.settled_at).getTime() + config.post_settlement_complaint_days * 86_400_000) {
    throw new ApiError("correction_window_closed", 409, "Eine Korrektur geht nur bis 30 Tage nach der Abrechnung.");
  }
  if (!payment.stripe_payment_intent_id || ["refunded", "requires_payment", "failed"].includes(payment.status)) {
    throw new ApiError("amount_invalid", 400, "Dieser Betrag passt nicht.");
  }

  // B.6: one correction at a time per payment. A correction whose Stripe
  // response was lost stays 'pending' and is finished by sending the same
  // correction again: look up first, then create under the same key.
  const { data: openRows, error: openError } = await admin.from("settlement_corrections")
    .select("id, amount_cents, status, stripe_refund_id").eq("payment_id", payment.id).eq("status", "pending");
  if (openError) throw new Error(`settlement_corrections read failed: ${openError.message}`);
  const open = ((openRows ?? []) as CorrectionRow[])[0] ?? null;
  let correction: { id: string };
  let resumed = false;
  if (open) {
    if (open.stripe_refund_id) {
      throw new ApiError("correction_pending", 409, "Für diese Zahlung läuft schon eine Korrektur. Warte, bis Stripe sie abgeschlossen hat.");
    }
    if (open.amount_cents !== amount) {
      throw new ApiError("correction_pending", 409,
        `Eine Korrektur über ${(open.amount_cents / 100).toFixed(2)} EUR ist noch offen. Schick genau diese Korrektur noch einmal, dann prüfen wir sie bei Stripe.`);
    }
    correction = { id: open.id };
    resumed = true;
  } else {
    const { data: earlierRows, error: earlierError } = await admin.from("settlement_corrections")
      .select("id, amount_cents, status, stripe_refund_id, created_at").eq("payment_id", payment.id);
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
    // Never more than what is still on the card charge (an open correction counts).
    const corrected = earlier.filter((c) => LIVE_CORRECTIONS.includes(c.status)).reduce((s, c) => s + c.amount_cents, 0);
    const settlementRefund = ["succeeded", "pending", "manual_paid"].includes(payment.settlement_refund_status ?? "")
      ? payment.settlement_refund_cents ?? 0
      : 0;
    const rest = payment.amount_cents - settlementRefund - (payment.prior_refunded_cents ?? 0) - corrected;
    if (amount > rest) throw new ApiError("amount_invalid", 400, `Höchstens ${(rest / 100).toFixed(2)} EUR sind noch erstattbar.`);

    const { data: inserted, error: insertError } = await admin.from("settlement_corrections").insert({
      payment_id: payment.id, ride_group_id: group.id, amount_cents: amount, reason_code: body.reason_code,
      status: "pending", created_by: user.id,
    }).select("id").single();
    if (insertError?.code === "23505") {
      // uq_corrections_one_pending: a parallel request was faster
      throw new ApiError("correction_pending", 409, "Für diese Zahlung läuft gerade schon eine Korrektur.");
    }
    if (insertError || !inserted) throw new Error(`settlement_corrections insert failed: ${insertError?.message}`);
    correction = inserted as { id: string };
  }

  const stripe = await stripeClient();
  const ref = { chargeId: payment.stripe_charge_id, paymentIntentId: payment.stripe_payment_intent_id };
  const found = await findCorrectionRefunds(stripe, ref, correction.id);
  let refund: Stripe.Refund | null = found.find((r) => r.status !== "failed" && r.status !== "canceled") ?? found[0] ?? null;
  if (!refund) {
    try {
      refund = await stripe.refunds.create({
        payment_intent: payment.stripe_payment_intent_id,
        amount,
        metadata: { kind: "correction", correction_id: correction.id, ride_group_id: group.id, payment_id: payment.id },
      }, { idempotencyKey: `correction-${correction.id}` });
    } catch (err) {
      const httpStatus = (err as { statusCode?: unknown }).statusCode;
      const definitive = typeof httpStatus === "number" && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 409 && httpStatus !== 429;
      console.error("settlement-correction: refund create failed", {
        correction: correction.id, definitive, error: (err as Error).message,
      });
      if (definitive) {
        // Stripe refused it: no refund exists, nothing to book.
        await admin.from("settlement_corrections").update({ status: "failed" })
          .eq("id", correction.id).eq("status", "pending").is("stripe_refund_id", null);
        throw new ApiError("correction_failed", 400, "Stripe hat die Erstattung abgelehnt. Bitte prüfe Betrag und Zahlung im Stripe-Dashboard.");
      }
      // Unknown outcome (network, 5xx): stays pending, counts against the rest,
      // and the same request finishes it (lookup first, same key).
      throw new ApiError("correction_pending", 502,
        "Die Antwort von Stripe fehlt. Schick dieselbe Korrektur gleich noch einmal, dann prüfen wir bei Stripe nach.");
    }
  }
  const status = refund.status === "succeeded" ? "succeeded" : refund.status === "failed" ? "failed"
    : refund.status === "canceled" ? "canceled" : "pending";
  const { error: recordError } = await admin.from("settlement_corrections").update({ stripe_refund_id: refund.id, status })
    .eq("id", correction.id).eq("status", "pending").is("stripe_refund_id", null);
  if (recordError) console.error("settlement-correction: recording the refund failed", { correction: correction.id, error: recordError.message });

  try {
    if (status === "pending" || status === "succeeded") {
      await bookCorrectionReceivable(admin, { id: correction.id, ride_group_id: group.id, amount_cents: amount }, group.initiator_id);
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
    { correction_id: correction.id, payment_id: payment.id, amount_cents: amount, reason_code: body.reason_code, refund_status: status, resumed });

  try {
    const rider = (await emailsOf(admin, [payment.user_id])).get(payment.user_id);
    if (rider?.email && status !== "failed" && status !== "canceled") {
      await enqueueEmail(admin, rider.email, settlementTemplates.settlement_correction_rider(ctx.emailCtx, group.id, amount),
        "settlement_correction_rider");
    }
  } catch (err) {
    console.error("settlement-correction: mail failed", { correction: correction.id, error: (err as Error).message });
  }
  return json({ correction_id: correction.id, status, stripe_refund_id: refund.id, receivable_cents: amount });
}));
