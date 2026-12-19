// Creates a ride group. The caller becomes the initiator; their own share is
// never charged (they pay the driver in the cab and receive co-rider shares).
//
// Receipt settlement (spec E.2, B.1): only while
// settlement_config.receipt_model_enabled = true, a new ride is created by
// create_ride_with_settlement (settlement_model 'receipt', frozen terms,
// settlement row) after a server-side terms check and the receipt duty
// checkbox. With the flag off the fixed-price path below runs as before.
// Both paths require rides_along: true (AGB § 2 Abs. 5, "Ich fahre selbst mit.").
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { seatPriceCents } from "../_shared/pricing.ts";
import { MIN_LEAD_TIME_MINUTES, payoutDueAt } from "../_shared/policy.ts";
import { loadProfile } from "../_shared/rides.ts";
import { stripeClient, syncConnectStatus } from "../_shared/stripe.ts";
import { loadSettlementConfig, requireReceiptTerms } from "../_shared/settlement-io.ts";
import { requireNoOpenTopup } from "../_shared/topup-blocks.ts";

const MAX_ADVANCE_DAYS = 90;

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const body = await req.json();
  const { route_id, direction, departure_at, meeting_point, seats_total, num_persons } = body;
  if (!route_id || !direction || !departure_at) throw new ApiError("missing_fields");
  if (!["to_hub", "from_hub"].includes(direction)) throw new ApiError("invalid_direction");
  // AGB § 2 Abs. 5: only someone who rides along may create a ride (checkbox
  // "Ich fahre selbst mit.", both settlement models).
  if (body.rides_along !== true) {
    throw new ApiError("rides_along_required", 400, "Bitte bestätige, dass du selbst mitfährst.");
  }

  const seats = Math.min(Math.max(Number(seats_total) || 4, 2), 8);
  const persons = Math.min(Math.max(Number(num_persons) || 1, 1), seats - 1);

  const departure = new Date(departure_at);
  if (isNaN(departure.getTime())) throw new ApiError("invalid_departure");
  const now = Date.now();
  if (departure.getTime() < now + MIN_LEAD_TIME_MINUTES * 60_000) {
    throw new ApiError("departure_too_soon", 400, "Abfahrt muss mindestens 1 Stunde in der Zukunft liegen.");
  }
  if (departure.getTime() > now + MAX_ADVANCE_DAYS * 86_400_000) {
    throw new ApiError("departure_too_far", 400, `Fahrten können maximal ${MAX_ADVANCE_DAYS} Tage im Voraus angelegt werden.`);
  }

  const profile = await loadProfile(admin, user.id);
  if (profile.blocked_at) throw new ApiError("account_blocked", 403);
  // D2.D5: an open Nachzahlung (link sent or deadline passed) blocks new rides.
  await requireNoOpenTopup(admin, user.id);
  // Ask Stripe, not the cached flag: the initiator is the payee of every share.
  const { ready } = await syncConnectStatus(
    admin, await stripeClient(), user.id,
    profile.stripe_connect_account_id, profile.stripe_connect_onboarding_complete,
  );
  if (!ready) {
    throw new ApiError("connect_onboarding_required", 403,
      "Um eine Fahrt anzubieten, richte zuerst den Zahlungsempfang ein.");
  }

  const { data: route, error: routeError } = await admin
    .from("routes")
    .select("id, fixed_price_cents, active")
    .eq("id", route_id)
    .single();
  if (routeError || !route || !route.active) throw new ApiError("route_not_found", 404);

  const settlementConfig = await loadSettlementConfig(admin);
  if (settlementConfig.receipt_model_enabled) {
    await requireReceiptTerms(admin, user.id, settlementConfig, body, "create_ride");
    const { data: rideId, error: rpcError } = await admin.rpc("create_ride_with_settlement", {
      p_route: route_id,
      p_direction: direction,
      p_departure_at: departure.toISOString(),
      p_meeting_point: typeof meeting_point === "string" ? meeting_point.slice(0, 200) : null,
      p_seats_total: seats,
      p_initiator: user.id,
      p_persons: persons,
      p_payout_due_at: payoutDueAt(departure.toISOString()).toISOString(),
    });
    if (rpcError || !rideId) {
      const code = rpcError?.message.match(/route_not_found|invalid_direction/)?.[0];
      if (code === "route_not_found") throw new ApiError("route_not_found", 404);
      if (code === "invalid_direction") throw new ApiError("invalid_direction");
      console.error("create-ride: create_ride_with_settlement failed", { user: user.id, error: rpcError });
      throw new ApiError("create_failed", 500);
    }
    return json({ ride_group_id: rideId, settlement_model: "receipt" });
  }

  const seatPrice = seatPriceCents(route.fixed_price_cents, seats);

  const { data: group, error: groupError } = await admin
    .from("ride_groups")
    .insert({
      route_id,
      direction,
      departure_at: departure.toISOString(),
      meeting_point: meeting_point?.slice(0, 200) || null,
      seats_total: seats,
      seat_price_cents: seatPrice,
      initiator_id: user.id,
      status: "open",
      payout_due_at: payoutDueAt(departure.toISOString()).toISOString(),
    })
    .select("id")
    .single();
  // DB details stay in the logs; the client only gets the code
  if (groupError || !group) {
    console.error("create-ride: ride group insert failed", { user: user.id, error: groupError });
    throw new ApiError("create_failed", 500);
  }

  const { error: memberError } = await admin.from("memberships").insert({
    ride_group_id: group.id,
    user_id: user.id,
    role: "initiator",
    num_persons: persons,
    status: "active",
  });
  if (memberError) {
    console.error("create-ride: initiator membership insert failed", { group: group.id, error: memberError });
    await admin.from("ride_groups").delete().eq("id", group.id);
    throw new ApiError("create_failed", 500);
  }

  return json({ ride_group_id: group.id });
}));
