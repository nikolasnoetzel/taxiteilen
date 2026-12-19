// P3: the initiator marks a rider as no-show (departure passed, within the
// 48h dispute window). The rider's payment is retained; they can contest via
// open-dispute.
//
// Both steps are compare-and-swaps on the status they expect, in this order:
//   1. membership active → no_show
//   2. payment    paid   → retained
// A retry (network error, double click) picks up where an earlier attempt
// stopped: a seat that is already no_show only gets its payment step
// finished. A partial run is harmless in between: a 'paid' payment next to a
// no_show seat is paid out like a retained one (cron-payout) and kept by the
// webhook backstop (stripe-webhook SEAT_KEEPS_PAYMENT). Money another flow
// settled meanwhile (refund by a dissolve or dispute decision) is never turned
// into 'retained'.
// The rider is told exactly once per membership (marker in ride_group_events),
// and only while the ride still stands: a dissolve racing with this call
// refunds retained money too (Auflösungs-Regel), so "kept" would be wrong.
//
// Receipt rides (spec B.3 #8b, E.2): refused once the settlement is running
// or done (settlement_locked). A no-show marked after the receipt was
// submitted, or after that rider's objection, adds the hard check
// no_show_after_receipt (approved goes back to escalated, so a human looks
// again). The memberships trigger writes the settlement_events row. The mail
// says "share after the receipt plus fee; the buffer comes back" (F.9).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup, loadProfile } from "../_shared/rides.ts";
import { enqueueEmail, settlementTemplates, templates } from "../_shared/emails.ts";
import { isReceiptRide, loadSettlement, rideTopupLimits, transition } from "../_shared/settlement-io.ts";

/**
 * The rider's seat or payment changed while we were marking (the rider
 * cancelled, the ride was dissolved). Not 'membership_changed': that code's
 * text speaks of the caller's OWN booking ("Deine Buchung …").
 */
function changedMeanwhile(): ApiError {
  return new ApiError(
    "rider_booking_changed",
    409,
    "Die Buchung dieses Mitfahrers hat sich gerade geändert, zum Beispiel durch eine Stornierung. Bitte lade die Seite neu und prüfe den aktuellen Stand.",
  );
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const { ride_group_id, rider_user_id } = await req.json();
  if (typeof ride_group_id !== "string" || !ride_group_id || typeof rider_user_id !== "string" || !rider_user_id) {
    throw new ApiError("missing_fields");
  }

  const { group, emailCtx } = await loadGroup(admin, ride_group_id);
  if (group.initiator_id !== user.id) throw new ApiError("not_initiator", 403);
  // Never the caller's own seat: after a takeover (P4) whose role switch has
  // not gone through yet, the new initiator's paid seat still says 'rider' —
  // marking it would retain their own payment for themselves.
  if (rider_user_id === user.id) throw new ApiError("not_a_member", 404);
  // A dissolved ride refunded everyone; a completed one has paid out.
  if (group.status === "completed") throw new ApiError("payout_already_done", 409);
  if (!["open", "locked"].includes(group.status)) throw new ApiError("ride_closed", 409);

  const departure = new Date(group.departure_at).getTime();
  const now = Date.now();
  if (now < departure) throw new ApiError("ride_not_departed", 409);
  if (now > new Date(group.payout_due_at).getTime()) throw new ApiError("window_closed", 409);

  const receipt = isReceiptRide(group as { settlement_model?: string | null });
  const settlement = receipt ? await loadSettlement(admin, ride_group_id) : null;
  if (settlement && ["executing", "settled", "void"].includes(settlement.status)) {
    throw new ApiError("settlement_locked", 409, "Die Abrechnung läuft schon und kann nicht mehr geändert werden.");
  }

  // 'no_show' too: a retry after an attempt that marked the seat but failed
  // before the payment step must finish that step, not answer not_a_member.
  const { data: rows, error: membershipError } = await admin
    .from("memberships")
    .select("id, status, num_persons")
    .eq("ride_group_id", ride_group_id)
    .eq("user_id", rider_user_id)
    .eq("role", "rider")
    .in("status", ["active", "no_show"]);
  if (membershipError) throw new Error(`memberships read failed: ${membershipError.message}`);
  const membership = rows?.find((m) => m.status === "active") ?? rows?.find((m) => m.status === "no_show");
  if (!membership) throw new ApiError("not_a_member", 404);

  // 1. Seat: active → no_show
  if (membership.status === "active") {
    const { data: marked, error: markError } = await admin
      .from("memberships")
      .update({ status: "no_show" })
      .eq("id", membership.id)
      .eq("status", "active")
      .select("id")
      .maybeSingle();
    if (markError) throw new Error(`memberships update failed: ${markError.message}`);
    if (!marked) {
      // Lost a race: fine if a concurrent request marked it too, otherwise
      // the rider cancelled or the ride was dissolved in the meantime.
      const { data: current, error: rereadError } = await admin
        .from("memberships")
        .select("status")
        .eq("id", membership.id)
        .maybeSingle();
      if (rereadError) throw new Error(`memberships read failed: ${rereadError.message}`);
      if (current?.status !== "no_show") throw changedMeanwhile();
    }
  }

  // 2. Money: paid → retained (one payment per membership)
  const { data: payment, error: paymentError } = await admin
    .from("payments")
    .select("id, status, amount_cents")
    .eq("membership_id", membership.id)
    .maybeSingle();
  if (paymentError) throw new Error(`payments read failed: ${paymentError.message}`);

  let retained = payment?.status === "retained";
  if (payment?.status === "paid") {
    const { data: updated, error: retainError } = await admin
      .from("payments")
      .update({ status: "retained" })
      .eq("id", payment.id)
      .eq("status", "paid")
      .select("id")
      .maybeSingle();
    if (retainError) throw new Error(`payments update failed: ${retainError.message}`);
    if (updated) {
      retained = true;
    } else {
      // A concurrent request retained it (fine), or a refund settled it.
      const { data: current, error: rereadError } = await admin
        .from("payments")
        .select("status")
        .eq("id", payment.id)
        .maybeSingle();
      if (rereadError) throw new Error(`payments read failed: ${rereadError.message}`);
      retained = current?.status === "retained";
    }
  }

  // 2b. Receipt rides: check 8b (best effort, the no-show itself stands).
  if (settlement) {
    try {
      await flagNoShowAfterReceipt(admin, ride_group_id, rider_user_id, user.id);
    } catch (err) {
      console.error("mark-no-show: 8b check failed, admin must look at the settlement", {
        ride_group_id, error: (err as Error).message,
      });
    }
  }

  // 3. Tell the rider — only about money that is actually kept, and once per
  // membership. The seat and the money are settled at this point: a mail
  // problem is logged, never answered with an error.
  if (retained && payment) {
    try {
      // Re-read after the awaits above: a dissolve that cancelled the ride in
      // the meantime refunds the retained payment as well.
      const { data: rideNow, error: rideError } = await admin
        .from("ride_groups")
        .select("status")
        .eq("id", ride_group_id)
        .maybeSingle();
      if (rideError) throw new Error(`ride_groups read failed: ${rideError.message}`);
      const rideStands = ["open", "locked"].includes(rideNow?.status ?? "");
      if (!rideStands) {
        console.warn("mark-no-show: ride no longer stands — no no_show_marked mail", {
          membership: membership.id, rideStatus: rideNow?.status ?? null,
        });
      }
      const riderProfile = rideStands ? await loadProfile(admin, rider_user_id) : null;
      if (riderProfile?.email) {
        const { error: markerError } = await admin
          .from("ride_group_events")
          .insert({ ride_group_id, event: `no_show_marked:${membership.id}` });
        if (!markerError) {
          await enqueueEmail(
            admin,
            riderProfile.email,
            receipt
              ? settlementTemplates.no_show_marked_receipt(emailCtx, ride_group_id, payment.amount_cents,
                rideTopupLimits(group, membership.num_persons))
              : templates.no_show_marked(emailCtx, payment.amount_cents),
            "no_show_marked",
          );
        } else if (markerError.code !== "23505") {
          // 23505 = already told by an earlier attempt
          console.error("mark-no-show: mail marker failed — rider not notified", {
            membership: membership.id, error: markerError.message,
          });
        }
      }
    } catch (err) {
      console.error("mark-no-show: notification failed (no-show already recorded)", {
        membership: membership.id, error: (err as Error).message,
      });
    }
  }

  return json({ status: "no_show", retained });
}));

/** B.3 #8b: no-show after the receipt or after the rider's objection. */
async function flagNoShowAfterReceipt(
  admin: ReturnType<typeof adminClient>,
  rideId: string,
  riderId: string,
  initiatorId: string,
): Promise<void> {
  const current = await loadSettlement(admin, rideId);
  if (!current || !["in_review", "escalated", "approved"].includes(current.status)) return;
  const { count, error } = await admin
    .from("receipt_objections")
    .select("id", { count: "exact", head: true })
    .eq("ride_group_id", rideId)
    .eq("user_id", riderId);
  if (error) throw new Error(`receipt_objections read failed: ${error.message}`);
  if (!current.submitted_at && !count) return;
  const to = current.status === "approved" ? "escalated" : current.status;
  const result = await transition(admin, rideId, [current.status], to, {
    add_escalation_reasons: ["no_show_after_receipt"],
  }, { kind: "initiator", id: initiatorId });
  if (!result.applied && result.reason !== "unchanged") {
    console.error("mark-no-show: 8b transition not applied", { rideId, reason: result.reason });
  }
}
