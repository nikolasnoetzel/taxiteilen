// The initiator answers a rider's objection once, within 24 hours (spec E.1).
// The answer is stored on the objection and shown to the admin; it changes
// nothing on its own.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { logSettlementEvent } from "../_shared/settlement-io.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESPONSE_HOURS = 24;

const closedError = () =>
  new ApiError("objection_response_closed", 409, "Auf diese Meldung kannst du nicht mehr antworten.");

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));

  const id = body?.objection_id;
  const response = typeof body?.response === "string" ? body.response.trim().slice(0, 1000) : "";
  if (typeof id !== "string" || !UUID.test(id) || !response) throw new ApiError("missing_fields");

  const { data: objection, error } = await admin
    .from("receipt_objections")
    .select("id, ride_group_id, status, created_at, initiator_responded_at, ride_groups(initiator_id, settlement_model)")
    .eq("id", id.toLowerCase())
    .maybeSingle();
  if (error) throw new Error(`receipt_objections read failed: ${error.message}`);
  // Many-to-one embed: PostgREST returns one object; the untyped client infers an array.
  type RideEmbed = { initiator_id: string; settlement_model: string };
  const embed = (objection as unknown as { ride_groups?: RideEmbed | RideEmbed[] | null } | null)?.ride_groups;
  const ride = Array.isArray(embed) ? embed[0] : embed;
  if (!objection || !ride || ride.settlement_model !== "receipt") {
    throw new ApiError("objection_not_found", 404, "Diese Meldung gibt es nicht mehr.");
  }
  if (ride.initiator_id !== user.id) throw new ApiError("not_initiator", 403);
  if (objection.status !== "open" || objection.initiator_responded_at ||
      Date.now() > new Date(objection.created_at).getTime() + RESPONSE_HOURS * 3_600_000) {
    throw closedError();
  }

  // Once: only the first answer is stored.
  const { data: updated, error: updateError } = await admin
    .from("receipt_objections")
    .update({ initiator_response: response, initiator_responded_at: new Date().toISOString() })
    .eq("id", objection.id)
    .eq("status", "open")
    .is("initiator_responded_at", null)
    .select("id");
  if (updateError) throw new Error(`receipt_objections update failed: ${updateError.message}`);
  if (!updated || updated.length === 0) throw closedError();

  await logSettlementEvent(admin, objection.ride_group_id, "objection", { kind: "initiator", id: user.id },
    { objection_id: objection.id, initiator_responded: true });
  return json({ ok: true });
}));
