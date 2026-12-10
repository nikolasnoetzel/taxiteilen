// A member of an airport → city ride stores (or clears) their flight number.
// cron-flight-status then watches it and warns the group about delays.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { normalizeFlightNumber } from "../_shared/flights.ts";

serve(handler(async (req) => {
  const user = await requireUser(req);
  const body = await req.json().catch(() => ({}));
  const groupId = typeof body.ride_group_id === "string" ? body.ride_group_id : "";
  const clear = body.flight_number === null || body.flight_number === "";
  const flightNumber = clear ? null : normalizeFlightNumber(body.flight_number);
  if (!groupId) throw new ApiError("invalid_request");
  if (!clear && !flightNumber) throw new ApiError("invalid_flight_number");

  const admin = adminClient();
  const { data: group } = await admin
    .from("ride_groups")
    .select("id, direction, departure_at, status")
    .eq("id", groupId)
    .maybeSingle();
  if (!group) throw new ApiError("group_not_found", 404);
  if (group.direction !== "from_hub") throw new ApiError("not_an_airport_pickup");
  if (["completed", "cancelled"].includes(group.status) || new Date(group.departure_at) < new Date()) {
    throw new ApiError("ride_closed");
  }

  const { data: updated, error } = await admin
    .from("memberships")
    .update({
      flight_number: flightNumber,
      flight_scheduled_at: null,
      flight_estimated_at: null,
      flight_status: null,
      flight_checked_at: null,
    })
    .eq("ride_group_id", groupId)
    .eq("user_id", user.id)
    .in("status", ["active", "pending_payment"])
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!updated) throw new ApiError("not_a_member", 403);
  return json({ ok: true, flight_number: flightNumber });
}));
