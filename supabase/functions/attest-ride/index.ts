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
  isReceiptRide,
  loadSettlement,
  openIfDeparted,
  receiptGroup,
  statStorageObject,
  witnessFlags,
} from "../_shared/settlement-io.ts";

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
  return json({ recorded: true, settlement_status: result.status ?? settlement.status, witness: flags.witness });
}));
