// The initiator cancels the whole ride.
// P4 (≥24h): riders get a takeover window; if it lapses, cron-lock-rides dissolves.
// P5 (<24h): immediate dissolve, full refunds, initiator gets a warning
//   (AGB § 12 Abs. 1 Buchstabe a) with its own mail when riders had paid.
// P6: no money involved at all → simple cancel, no strike.
// Receipt rides (spec B.5): the settlement is voided BEFORE the dissolve, so a
// dissolve can never race a settlement run. Fixed rides are unchanged.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { isFreeCancellation, takeoverDeadline } from "../_shared/policy.ts";
import { dissolveRide } from "../_shared/money.ts";
import { loadGroup, loadProfiles } from "../_shared/rides.ts";
import { enqueueEmail, templates, departureLabel } from "../_shared/emails.ts";
import { isReceiptRide, voidSettlementFirst } from "../_shared/settlement-io.ts";
import { recordWarning } from "../_shared/sanctions.ts";

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const stripe = await stripeClient();

  const { ride_group_id } = await req.json();
  if (!ride_group_id) throw new ApiError("missing_fields");

  const { group, emailCtx } = await loadGroup(admin, ride_group_id);
  if (group.initiator_id !== user.id) throw new ApiError("not_initiator", 403);
  if (!["open", "locked"].includes(group.status)) throw new ApiError("group_not_cancellable", 409);
  // After departure a "cancellation" would refund riders although the ride
  // happened — the post-departure tools are mark-no-show and open-dispute.
  if (new Date(group.departure_at).getTime() <= Date.now()) {
    throw new ApiError("group_not_cancellable", 409);
  }

  // "Money exists" must consider retained payments of late cancellers /
  // no-shows too — an initiator who cancels does not get to keep them.
  const { data: moneyPayments, error: moneyError } = await admin
    .from("payments")
    .select("id, status, user_id")
    .eq("ride_group_id", ride_group_id)
    .in("status", ["paid", "retained", "requires_payment"]);
  if (moneyError) throw new ApiError("internal", 500, moneyError.message);
  const hasMoney = (moneyPayments ?? []).some((p) => ["paid", "retained"].includes(p.status));

  const { data: activeRiders, error: ridersError } = await admin
    .from("memberships")
    .select("id, user_id, payments(status)")
    .eq("ride_group_id", ride_group_id)
    .eq("role", "rider")
    .eq("status", "active");
  if (ridersError) throw new ApiError("internal", 500, ridersError.message);
  const activePaidRiders = (activeRiders ?? []).filter(
    (m) => (m.payments as { status?: string } | null)?.status === "paid"
  );

  // P6 — no money anywhere: cancel outright (in-flight checkouts get expired by dissolve too,
  // but without refunds there is nothing to dissolve — do it inline).
  const receipt = isReceiptRide(group as { settlement_model?: string | null });
  // Guarded on the ride statuses dissolveRide accepts below (B.5): a ride
  // that moved on (double click across the P4 boundary) keeps its settlement.
  const voidFirst = async () => {
    if (!receipt) return;
    const voided = await voidSettlementFirst(admin, ride_group_id, { kind: "initiator", id: user.id }, { rideStatuses: ["open", "locked"] });
    if (voided === "ride_moved") throw new ApiError("group_not_cancellable", 409);
  };

  if (!hasMoney) {
    await voidFirst();
    const r = await dissolveRide(admin, stripe, ride_group_id, "initiator_cancelled_unfilled", {
      fromStatuses: ["open", "locked"],
    });
    if (r.blockedBy) throw new ApiError("group_not_cancellable", 409);
    return json({ status: "cancelled", refunds: 0, strike: false });
  }

  if (isFreeCancellation(group.departure_at) && activePaidRiders.length > 0) {
    // P4 — open a takeover window instead of dissolving immediately.
    const deadline = takeoverDeadline(group.departure_at);
    if (deadline.getTime() > Date.now() + 10 * 60_000) {
      // Compare-and-swap on the status read above: a double-click, a
      // concurrent dissolve or the T-24h lock must not be overwritten.
      const { data: switched, error: switchError } = await admin.from("ride_groups")
        .update({ status: "initiator_needed", takeover_deadline: deadline.toISOString() })
        .eq("id", ride_group_id)
        .eq("status", group.status)
        .select("id");
      if (switchError) throw new ApiError("internal", 500, switchError.message);
      if (!switched?.length) throw new ApiError("group_not_cancellable", 409);
      const { error: seatError } = await admin.from("memberships")
        .update({ status: "cancelled_free", cancelled_at: new Date().toISOString() })
        .eq("ride_group_id", ride_group_id)
        .eq("user_id", user.id)
        .eq("status", "active");
      // The ride is already waiting for a taker at this point; takeover
      // switches roles by itself, so log and carry on with the offers.
      if (seatError) console.error("cancel-ride: initiator seat not cancelled", { ride_group_id, error: seatError.message });
      const deadlineLabel = departureLabel(deadline.toISOString());
      const profiles = await loadProfiles(admin, activePaidRiders.map((m) => m.user_id));
      for (const rider of activePaidRiders) {
        const email = profiles.get(rider.user_id)?.email;
        if (email) await enqueueEmail(admin, email, templates.takeover_offer(emailCtx, deadlineLabel), "takeover_offer");
      }
      return json({ status: "initiator_needed", takeover_deadline: deadline.toISOString(), strike: false });
    }
    // Window would be uselessly short → fall through to dissolve (still no strike, it's ≥24h).
  }

  // P5 (or P4 with no usable window / only retained money) — dissolve: refund everyone.
  await voidFirst();
  const r = await dissolveRide(admin, stripe, ride_group_id, "initiator_cancelled", {
    fromStatuses: ["open", "locked"],
  });
  if (r.blockedBy) throw new ApiError("group_not_cancellable", 409);

  // Strike only when the initiator actually let committed riders down
  // last-minute — and only from the call that really cancelled the ride, so a
  // double-click or a retry never records a second strike.
  // The warning comes with its own mail (§ 12 Abs. 2); a ban it starts
  // dissolves the initiator's other future rides (§ 12 Abs. 5).
  const strike = r.cancelledNow && !isFreeCancellation(group.departure_at) && activePaidRiders.length > 0;
  if (strike) {
    await recordWarning(admin, { userId: user.id, rideGroupId: ride_group_id, reason: "late_cancel_initiator", automated: true, stripe });
  }

  return json({ status: "cancelled", refunds: r.refunded.length, strike });
}));
