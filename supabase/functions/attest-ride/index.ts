// A rider answers about the ride and the receipt (spec E.1, G.4, B.3 #8):
// "Hat die Fahrt stattgefunden?" (hold, N.3) and "Passt der Beleg?" (after
// the receipt mail). Witness and linked flags are computed here, never taken
// from the request. A witness who denies the receipt or says the ride did not
// happen moves a settlement with a receipt to escalated; in the hold the
// answer feeds the no-receipt rule (A.9).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { isWitnessPath } from "../_shared/receipt-image.ts";
import {
  adminAlert,
  deadlineLabel,
  emailsOf,
  heldBookings,
  initiatorPersons,
  isReceiptRide,
  loadSettlement,
  loadSettlementConfig,
  previewPlan,
  openIfDeparted,
  type ReceiptGroup,
  receiptGroup,
  statStorageObject,
  termsOf,
  witnessFlags,
} from "../_shared/settlement-io.ts";
import { applyApproval } from "../_shared/settlement-flow.ts";
import { enqueueEmail, settlementTemplates } from "../_shared/emails.ts";
import { recheck } from "../_shared/settlement-card.ts";
import { effectiveReviewMode, routeReceipt } from "../_shared/settlement.ts";
import type { GroupContext } from "../_shared/rides.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HAPPENED = ["yes", "no", "not_there"];
const ANSWERS = ["confirm", "deny", "did_not_see"];

const closed = () => new ApiError("attestation_closed", 409, "Für diese Fahrt kannst du gerade nichts mehr angeben.");
const notMember = () => new ApiError("not_a_member", 404);

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));

  const rawRide = body?.ride_group_id;
  if (typeof rawRide !== "string" || !UUID.test(rawRide)) throw new ApiError("missing_fields");
  const rideId = rawRide.toLowerCase();
  const rideHappened = body.ride_happened ?? null;
  const receiptAnswer = body.receipt_answer ?? null;
  if (rideHappened !== null && !HAPPENED.includes(rideHappened)) throw new ApiError("missing_fields");
  if (receiptAnswer !== null && !ANSWERS.includes(receiptAnswer)) throw new ApiError("missing_fields");
  const seen = body.seen_amount_cents ?? null;
  if (seen !== null && !(typeof seen === "number" && Number.isSafeInteger(seen) && seen > 0 && seen <= 200_000)) {
    throw new ApiError("receipt_amount_invalid", 400, "Bitte gib den Betrag so ein, wie er auf dem Beleg steht.");
  }
  const inCab = typeof body.in_cab_until_end === "boolean" ? body.in_cab_until_end : null;
  const photo = body.meter_photo_path ?? null;
  if (rideHappened === null && receiptAnswer === null && seen === null && inCab === null && photo === null) {
    throw new ApiError("missing_fields");
  }

  const ctx = await loadGroup(admin, rideId);
  const { group } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw closed();
  if (group.initiator_id === user.id) throw notMember();
  const flags = await witnessFlags(admin, group, user.id);
  if (!flags.membershipStatus || !["active", "no_show", "cancelled_late"].includes(flags.membershipStatus) || !flags.hasHeldPayment) {
    throw notMember();
  }
  if (photo !== null) {
    // Only riders who were in the cab upload a meter photo (storage policy, re-checked here).
    if (!flags.witness || !isWitnessPath(photo, rideId) || !(await statStorageObject(admin, "receipts", photo, user.id))) {
      throw new ApiError("receipt_file_missing", 400, "Das Foto ist nicht angekommen. Bitte lade es noch einmal hoch.");
    }
  }

  let settlement = await loadSettlement(admin, rideId);
  if (!settlement || Date.now() < new Date(group.departure_at).getTime()) throw closed();
  settlement = await openIfDeparted(admin, settlement);
  if (receiptAnswer !== null && settlement.receipts_count === 0) {
    throw new ApiError("no_receipt_yet", 409, "Für diese Fahrt gibt es noch keinen Beleg.");
  }

  // "Ja, passt" confirms the shared amount the rider was shown (G.4).
  const shared = settlement.declared_total_cents == null ? null
    : settlement.declared_total_cents - (settlement.declared_tip_cents ?? 0) - (settlement.declared_private_extra_cents ?? 0);
  const confirmed = receiptAnswer === "confirm" && settlement.shown_amount_cents != null ? shared : null;
  let escalate: string | null = null;
  if (flags.witness && rideHappened === "no") escalate = "ride_not_happened";
  else if (flags.witness && receiptAnswer === "deny") escalate = "witness_denied";

  const { data, error } = await admin.rpc("settlement_record_attestation", {
    p_ride: rideId,
    p_user: user.id,
    p_membership_status: flags.membershipStatus,
    p_witness: flags.witness,
    p_linked: flags.linked,
    p_ride_happened: rideHappened,
    p_receipt_answer: receiptAnswer,
    p_confirmed_amount_cents: confirmed,
    p_seen_amount_cents: seen,
    p_in_cab_until_end: inCab,
    p_meter_photo_path: photo,
    p_escalate_reason: escalate,
  });
  if (error) throw new Error(`settlement_record_attestation failed: ${error.message}`);
  const result = data as { applied: boolean; reason?: string; status?: string };
  if (!result.applied) throw closed();

  if (escalate && settlement.status !== "no_receipt_hold") {
    await adminAlert(admin, "objection", [
      `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: ein Mitfahrer, der im Taxi saß, ${
        escalate === "ride_not_happened" ? "sagt, die Fahrt habe nicht stattgefunden" : "sagt, der Beleg passe nicht"}.`,
    ], rideId);
  }
  // G.3: in rules mode an unlinked witness confirming the shown amount is the
  // independent verification an in_review receipt waits for, and it can only
  // arrive after the receipt: route the receipt again (B.4).
  let status = result.status ?? settlement.status;
  if (confirmed !== null && flags.witness && !flags.linked && status === "in_review") {
    status = (await routeAfterWitnessConfirm(admin, ctx, group, rideId)) ?? status;
  }
  return json({ recorded: true, settlement_status: status, witness: flags.witness });
}));

/** B.4 routing with the witness confirmation; approves (rules) when G.3 allows it. */
async function routeAfterWitnessConfirm(
  admin: SupabaseClient,
  ctx: GroupContext,
  group: ReceiptGroup,
  rideId: string,
): Promise<string | null> {
  const config = await loadSettlementConfig(admin);
  const mode = effectiveReviewMode(config.review_mode, config.legal_gate_version, config.required_legal_gate);
  if (mode.mode === "manual") return null;
  const s = await loadSettlement(admin, rideId);
  if (!s || s.status !== "in_review" || s.declared_total_cents == null) return null;
  const rechecked = await recheck(admin, group, s, config, { read: null });
  if (!rechecked) return null;
  const tip = s.declared_tip_cents ?? 0;
  const extra = s.declared_private_extra_cents ?? 0;
  const shared = s.declared_total_cents - tip - extra;
  const routing = routeReceipt({
    mode: mode.mode, checks: rechecked.checks, sharedFareCents: shared, terms: termsOf(s, group), rideId,
    sampledPct: config.rules_sample_pct, legalGateMet: !mode.downgraded, readSource: null,
  });
  if (routing.status !== "approved" || !routing.decision) return null;
  const approval = await applyApproval(admin, {
    ctx, group, settlement: s, from: ["in_review"], decision: routing.decision,
    totalCents: s.declared_total_cents, tipCents: tip, privateExtraCents: extra, sharedCents: shared, lateFromHold: false,
    decidedByKind: routing.decidedByKind ?? "rules", decidedBy: null,
    reasonCode: routing.decision === "approve_capped" ? "above_cap" : "as_read",
    expectedVersion: s.version, actor: { kind: "rules" },
  });
  if (!approval.result.applied) return null;
  const { error } = await admin.from("receipt_reviews").insert({
    ride_group_id: rideId, kind: "rules", checks: rechecked.checks, decision: routing.decision,
    reason_code: routing.decision === "approve_capped" ? "above_cap" : "as_read", decided_by: "rules",
    rule_set_version: config.rule_set_version, note: "witness_confirmed",
  });
  if (error) console.error("attest-ride: rules review row failed", { ride: rideId, error: error.message });
  // The initiator hears about the decision as after an admin approval.
  try {
    const terms = termsOf(s, group);
    const initiator = (await emailsOf(admin, [group.initiator_id])).get(group.initiator_id);
    if (initiator?.email && routing.decision === "approve_capped") {
      await enqueueEmail(admin, initiator.email, settlementTemplates.settlement_capped_initiator(ctx.emailCtx, group.id, terms.rCapCents),
        "settlement_capped_initiator");
    } else if (initiator?.email) {
      const bookings = await heldBookings(admin, group.id);
      const persons = await initiatorPersons(admin, group.id, group.initiator_id);
      const plan = previewPlan(terms, persons, shared, bookings, false);
      await enqueueEmail(admin, initiator.email, settlementTemplates.receipt_submitted_initiator(ctx.emailCtx, group.id, {
        totalCents: s.declared_total_cents, countedCents: approval.countedCents, payoutCents: plan.transferTotalCents,
        settleDateLabel: deadlineLabel(approval.settleDueAt),
      }), "receipt_submitted_initiator");
    }
  } catch (err) {
    console.error("attest-ride: initiator mail failed", { ride: rideId, error: (err as Error).message });
  }
  return "approved";
}
