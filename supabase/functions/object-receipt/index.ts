// "Stimmt etwas nicht?" on a receipt ride (spec E.1, F.5, B.3 #8, B.6).
// Before execution: a pre_settlement objection moves the settlement to
// escalated (objection_open) and blocks execution until an admin resolves it.
// Within 30 days after settlement: a post_settlement complaint for the
// correction path (B.6), no state change. Witness, linked and phase are set
// here and in settlement_add_objection, never taken from the request.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { supportEmail } from "../_shared/config.ts";
import { enqueueEmail, settlementTemplates } from "../_shared/emails.ts";
import { isWitnessPath } from "../_shared/receipt-image.ts";
import {
  adminAlert,
  deadlineLabel,
  emailsOf,
  isReceiptRide,
  loadSettlement,
  receiptGroup,
  statStorageObject,
  witnessFlags,
} from "../_shared/settlement-io.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = ["amount_wrong", "date_wrong", "not_our_taxi", "detour", "other_taxi", "other"];
/** The initiator may answer an objection within this time (E.1 respond-objection). */
const RESPONSE_HOURS = 24;

const noReceipt = () => new ApiError("no_receipt_yet", 409, "Für diese Fahrt gibt es noch keinen Beleg.");

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));

  const rawRide = body?.ride_group_id;
  if (typeof rawRide !== "string" || !UUID.test(rawRide) || !REASONS.includes(body?.reason_code)) {
    throw new ApiError("missing_fields");
  }
  const rideId = rawRide.toLowerCase();
  const seen = body.seen_amount_cents ?? null;
  if (seen !== null && !(typeof seen === "number" && Number.isSafeInteger(seen) && seen > 0 && seen <= 200_000)) {
    throw new ApiError("receipt_amount_invalid", 400, "Bitte gib den Betrag so ein, wie er auf dem Beleg steht.");
  }
  const inCab = typeof body.in_cab_until_end === "boolean" ? body.in_cab_until_end : null;
  const photo = body.meter_photo_path ?? null;
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : null;

  const { data: profile } = await admin.from("profile_settlement_private").select("objections_suspended_until").eq("user_id", user.id).maybeSingle();
  const suspendedUntil = (profile as { objections_suspended_until?: string | null } | null)?.objections_suspended_until;
  if (suspendedUntil && new Date(suspendedUntil).getTime() > Date.now()) {
    // AGB § 6 Abs. 7: only objections in the app are locked; by e-mail they stay possible.
    throw new ApiError("objections_suspended", 409,
      `Einsprüche über die App sind für dich gerade gesperrt. Du kannst aber per E-Mail an ${supportEmail()} Einspruch erheben. ` +
        "Wenn die Fahrt nicht stattgefunden hat, melde ein Problem mit der Fahrt.");
  }

  const ctx = await loadGroup(admin, rideId);
  const { group } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw noReceipt();
  if (group.initiator_id === user.id) throw new ApiError("not_a_member", 404);
  const settlement = await loadSettlement(admin, rideId);
  if (!settlement) throw noReceipt();

  const flags = await witnessFlags(admin, group, user.id);
  const member = !!flags.membershipStatus && ["active", "no_show", "cancelled_late"].includes(flags.membershipStatus);
  // Before execution the objector must still hold money on the ride (B.3 #8);
  // after settlement every rider who paid may complain (B.6).
  if (!member || (settlement.status !== "settled" && !flags.hasHeldPayment)) throw new ApiError("not_a_member", 404);
  if (photo !== null) {
    if (!flags.witness || !isWitnessPath(photo, rideId) || !(await statStorageObject(admin, "receipts", photo, user.id))) {
      throw new ApiError("receipt_file_missing", 400, "Das Foto ist nicht angekommen. Bitte lade es noch einmal hoch.");
    }
  }

  const { data, error } = await admin.rpc("settlement_add_objection", {
    p_ride: rideId,
    p_user: user.id,
    p_reason: body.reason_code,
    p_witness: flags.witness,
    p_linked: flags.linked,
    p_seen_amount_cents: seen,
    p_in_cab_until_end: inCab,
    p_meter_photo_path: photo,
    p_note: note,
  });
  if (error) throw new Error(`settlement_add_objection failed: ${error.message}`);
  const result = data as { applied: boolean; reason?: string; objection_id?: string; phase?: string; status?: string };
  if (!result.applied) {
    if (result.reason === "already_open") {
      throw new ApiError("objection_already_open", 409, "Du hast schon etwas gemeldet. Wir melden uns bei dir.");
    }
    if (result.reason === "window_closed") {
      throw new ApiError("objection_window_closed", 409, "Die Frist für Meldungen zu dieser Fahrt ist vorbei. Schreib uns, wenn etwas nicht stimmt.");
    }
    throw noReceipt();
  }

  try {
    const people = await emailsOf(admin, [user.id, group.initiator_id]);
    const objector = people.get(user.id);
    if (objector?.email) {
      await enqueueEmail(admin, objector.email, settlementTemplates.objection_received(ctx.emailCtx, rideId), "objection_received");
    }
    const initiator = people.get(group.initiator_id);
    if (initiator?.email && result.phase === "pre_settlement") {
      const until = deadlineLabel(new Date(Date.now() + RESPONSE_HOURS * 3_600_000)) ?? "";
      await enqueueEmail(admin, initiator.email, settlementTemplates.objection_initiator(ctx.emailCtx, rideId, until), "objection_initiator");
    }
    const post = result.phase === "post_settlement";
    await adminAlert(admin, post ? "post_settlement_complaint" : "objection", [
      `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: neue Meldung (${body.reason_code})${
        flags.witness ? ", Mitfahrer saß im Taxi" : ""}${flags.linked ? ", mit dem Initiator verbunden" : ""}.`,
      post ? "Die Fahrt ist schon abgerechnet: Korrektur prüfen (B.6)." : "Die Abrechnung wartet, bis die Meldung entschieden ist.",
    ], rideId);
  } catch (err) {
    console.error("object-receipt: notifications failed", { ride: rideId, error: (err as Error).message });
  }

  return json({ objection_id: result.objection_id, phase: result.phase, settlement_status: result.status });
}));
