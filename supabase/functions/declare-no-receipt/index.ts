// "Ich habe keinen Beleg" (spec E.1, B.3 #4b, A.9). The initiator of a
// receipt ride says there is no receipt: the settlement goes to escalated
// with reason no_receipt_declared and the hold rules apply at once. Riders
// get the attestation question now instead of after the 72 h deadline; the
// rule (N.3) decides after hold_backstop_hours unless an admin decides first.
// A receipt that turns up later (app_receipt_pending) is a late receipt.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { enqueueEmail, settlementTemplates } from "../_shared/emails.ts";
import { RECEIPT_TOTAL_MAX_CENTS, RECEIPT_TOTAL_MIN_CENTS } from "../_shared/settlement.ts";
import {
  adminAlert,
  deadlineLabel,
  emailsOf,
  hasAcceptedRideTerms,
  isReceiptRide,
  loadSettlement,
  loadSettlementConfig,
  openIfDeparted,
  receiptGroup,
  transition,
} from "../_shared/settlement-io.ts";
import { askRidersForAttestation, initiatorSignals, noReceiptCents } from "../_shared/settlement-flow.ts";

const REASONS = ["forgot", "driver_no_receipt", "app_receipt_pending", "other"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));

  const rawRide = body?.ride_group_id;
  const reason = body?.reason;
  if (typeof rawRide !== "string" || !UUID.test(rawRide) || !REASONS.includes(reason)) throw new ApiError("missing_fields");
  const rideId = rawRide.toLowerCase();
  let total: number | null = null;
  if (body.total_cents != null) {
    total = typeof body.total_cents === "number" && Number.isSafeInteger(body.total_cents) ? body.total_cents : NaN;
    if (!(total! >= RECEIPT_TOTAL_MIN_CENTS && total! <= RECEIPT_TOTAL_MAX_CENTS)) {
      throw new ApiError("receipt_amount_invalid", 400, "Bitte gib den Betrag so ein, wie er auf dem Beleg steht.");
    }
  }

  const ctx = await loadGroup(admin, rideId);
  const { group } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");
  if (group.initiator_id !== user.id) {
    throw new ApiError("not_initiator", 403, "Nur wer die Fahrt organisiert, kann den Beleg hochladen.");
  }
  const config = await loadSettlementConfig(admin);
  // AGB § 15 Abs. 2, 3: the terms of the ride, not the current ones (P7)
  if (!(await hasAcceptedRideTerms(admin, user.id, group, config.terms_version_receipt))) {
    throw new ApiError("terms_update_required", 409, "Unsere AGB haben sich geändert. Bitte lies und bestätige sie, dann geht es weiter.");
  }
  let settlement = await loadSettlement(admin, rideId);
  if (!settlement || group.status !== "locked" || Date.now() < new Date(group.departure_at).getTime()) {
    throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");
  }
  settlement = await openIfDeparted(admin, settlement);

  // Repeat (double click): already declared, nothing to do.
  if (settlement.status === "escalated" && settlement.escalation_reasons.includes("no_receipt_declared")) {
    return json({ settlement_status: settlement.status, hold_backstop_at: settlement.hold_backstop_at, repeated: true });
  }
  if (["executing", "settled", "void"].includes(settlement.status)) {
    throw new ApiError("receipt_upload_closed", 409, "Für diese Fahrt ist die Abrechnung schon abgeschlossen.");
  }
  if (!["awaiting_receipt", "resubmit_requested"].includes(settlement.status)) {
    throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");
  }

  // B.2: the hold starts now; the rule decides hold_backstop_hours later.
  const now = new Date();
  const backstop = new Date(now.getTime() + config.hold_backstop_hours * 3_600_000);
  const patch: Record<string, unknown> = {
    no_receipt_declared_reason: reason,
    hold_started_at: now.toISOString(),
    hold_backstop_at: backstop.toISOString(),
    add_escalation_reasons: ["no_receipt_declared"],
  };
  // The amount the initiator remembers is shown to the admin only (never decides).
  if (total != null) patch.declared_total_cents = total;
  const result = await transition(admin, rideId, [settlement.status], "escalated", patch,
    { kind: "initiator", id: user.id }, settlement.version);
  if (!result.applied) throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");

  let fnr = settlement.fare_low_cents ?? settlement.richtpreis_cents;
  try {
    const signals = await initiatorSignals(admin, user.id, rideId).catch(() => null);
    fnr = noReceiptCents(settlement, signals, config);
    const initiator = (await emailsOf(admin, [user.id])).get(user.id);
    if (initiator?.email) {
      await enqueueEmail(admin, initiator.email,
        settlementTemplates.receipt_hold_initiator(ctx.emailCtx, rideId, deadlineLabel(backstop) ?? "", fnr),
        "receipt_hold_initiator");
    }
    await askRidersForAttestation(admin, ctx, backstop.toISOString());
    await adminAlert(admin, "hold_started", [
      `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: Initiator meldet keinen Beleg (${reason}).`,
      `Die Regel entscheidet am ${deadlineLabel(backstop)} automatisch, wenn vorher niemand entscheidet.`,
    ], rideId);
  } catch (err) {
    console.error("declare-no-receipt: notifications failed", { ride: rideId, error: (err as Error).message });
  }

  return json({
    settlement_status: "escalated",
    hold_backstop_at: backstop.toISOString(),
    no_receipt_cents: fnr,
  });
}));
