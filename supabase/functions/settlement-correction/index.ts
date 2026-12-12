// Correction after settlement (spec B.6, G.6). `settled` stays terminal: within
// post_settlement_complaint_days after settled_at an admin refunds a rider's
// overcharge from the platform balance (metadata.kind = 'correction', so
// stripe-webhook opens no case) and books it as a receivable against the
// initiator, netted against their future transfers.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { enqueueEmail, settlementTemplates } from "../_shared/emails.ts";
import {
  emailsOf,
  isReceiptRide,
  loadSettlement,
  loadSettlementConfig,
  logSettlementEvent,
  receiptGroup,
  requireAdmin,
} from "../_shared/settlement-io.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = ["objection_upheld_late", "duplicate_found", "fraud", "other"];
/** Corrections that still count against the refundable rest. */
const LIVE_CORRECTIONS = ["pending", "succeeded", "manual_paid"];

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
    .select("id, ride_group_id, user_id, amount_cents, status, stripe_payment_intent_id, settlement_refund_cents, settlement_refund_status, prior_refunded_cents")
    .eq("id", paymentId).maybeSingle();
  if (error) throw new Error(`payments read failed: ${error.message}`);
  if (!payment) throw new ApiError("group_not_found", 404);
  const ctx = await loadGroup(admin, payment.ride_group_id);
  const { group } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw new ApiError("group_not_found", 404);
  const settlement = await loadSettlement(admin, group.id);
  const config = await loadSettlementConfig(admin);
  if (!settlement || settlement.status !== "settled" || !settlement.settled_at ||
      Date.now() > new Date(settlement.settled_at).getTime() + config.post_settlement_complaint_days * 86_400_000) {
    throw new ApiError("correction_window_closed", 409, "Eine Korrektur geht nur bis 30 Tage nach der Abrechnung.");
  }
  if (!payment.stripe_payment_intent_id || ["refunded", "requires_payment", "failed"].includes(payment.status)) {
    throw new ApiError("amount_invalid", 400, "Dieser Betrag passt nicht.");
  }

  // Never more than what is still on the card charge.
  const { data: earlier } = await admin.from("settlement_corrections").select("amount_cents, status").eq("payment_id", payment.id);
  const corrected = ((earlier ?? []) as Array<{ amount_cents: number; status: string }>)
    .filter((c) => LIVE_CORRECTIONS.includes(c.status)).reduce((s, c) => s + c.amount_cents, 0);
  const settlementRefund = ["succeeded", "pending", "manual_paid"].includes(payment.settlement_refund_status ?? "")
    ? payment.settlement_refund_cents ?? 0
    : 0;
  const rest = payment.amount_cents - settlementRefund - (payment.prior_refunded_cents ?? 0) - corrected;
  if (amount > rest) throw new ApiError("amount_invalid", 400, `Höchstens ${(rest / 100).toFixed(2)} EUR sind noch erstattbar.`);

  const { data: correction, error: insertError } = await admin.from("settlement_corrections").insert({
    payment_id: payment.id, ride_group_id: group.id, amount_cents: amount, reason_code: body.reason_code,
    status: "pending", created_by: user.id,
  }).select("id").single();
  if (insertError || !correction) throw new Error(`settlement_corrections insert failed: ${insertError?.message}`);

  const stripe = await stripeClient();
  let refund;
  try {
    refund = await stripe.refunds.create({
      payment_intent: payment.stripe_payment_intent_id,
      amount,
      metadata: { kind: "correction", correction_id: correction.id, ride_group_id: group.id, payment_id: payment.id },
    }, { idempotencyKey: `correction-${correction.id}` });
  } catch (err) {
    await admin.from("settlement_corrections").update({ status: "failed" }).eq("id", correction.id);
    console.error("settlement-correction: refund failed", { correction: correction.id, error: (err as Error).message });
    throw new ApiError("correction_failed", 502, "Die Erstattung hat bei Stripe nicht geklappt. Bitte prüfe sie im Stripe-Dashboard.");
  }
  const status = refund.status === "succeeded" ? "succeeded" : refund.status === "failed" ? "failed"
    : refund.status === "canceled" ? "canceled" : "pending";
  await admin.from("settlement_corrections").update({ stripe_refund_id: refund.id, status }).eq("id", correction.id);

  const { error: receivableError } = await admin.from("initiator_receivables").insert({
    user_id: group.initiator_id, source_ride_group_id: group.id, correction_id: correction.id, amount_cents: amount,
  });
  if (receivableError) console.error("settlement-correction: receivable insert failed", { correction: correction.id, error: receivableError.message });

  if (typeof body.objection_id === "string" && UUID.test(body.objection_id)) {
    await admin.from("receipt_objections").update({ status: "upheld", resolved_by: user.id, resolved_at: new Date().toISOString() })
      .eq("id", body.objection_id.toLowerCase()).eq("ride_group_id", group.id).eq("status", "open");
  }
  await logSettlementEvent(admin, group.id, "correction", { kind: "admin", id: user.id },
    { correction_id: correction.id, payment_id: payment.id, amount_cents: amount, reason_code: body.reason_code, refund_status: status });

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
