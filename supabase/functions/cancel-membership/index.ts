// A co-rider cancels their seat. P1 (≥24h: full refund) / P2 (<24h: retained).
// Only money that was actually charged (payment status 'paid') is refunded or
// retained — and only then does the rider get a refund/retention e-mail. A
// seat whose checkout never completed cost nothing; if that checkout still
// completes after this cancel, stripe-webhook refunds it in full (backstop).
// Receipt rides (spec E.2, F.9): same logic, only the late-cancel mail text
// differs (share after the receipt plus fee; buffer and unused money back).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { isFreeCancellation } from "../_shared/policy.ts";
import { expireCheckout, refundPayment, PaymentRow } from "../_shared/money.ts";
import { loadGroup, loadProfile, firstName } from "../_shared/rides.ts";
import { enqueueEmail, settlementTemplates, templates } from "../_shared/emails.ts";
import { isReceiptRide, rideTopupLimits } from "../_shared/settlement-io.ts";

/** The seat or its payment changed while we were cancelling (webhook, dissolve, second tab). */
function changedMeanwhile(): ApiError {
  return new ApiError(
    "membership_changed",
    409,
    "Deine Buchung hat sich gerade geändert. Bitte lade die Seite neu und prüfe den aktuellen Stand.",
  );
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const { ride_group_id } = await req.json();
  if (!ride_group_id) throw new ApiError("missing_fields");

  const { data: membership, error: membershipError } = await admin
    .from("memberships")
    .select("*")
    .eq("ride_group_id", ride_group_id)
    .eq("user_id", user.id)
    .in("status", ["pending_payment", "active"])
    .maybeSingle();
  if (membershipError) throw new Error(`memberships read failed: ${membershipError.message}`);
  if (!membership) throw new ApiError("not_a_member", 404);
  if (membership.role === "initiator") {
    throw new ApiError("use_cancel_ride", 400, "Initiatoren sagen die ganze Fahrt über 'Fahrt absagen' ab.");
  }

  const { group, emailCtx } = await loadGroup(admin, ride_group_id);
  if (!["open", "locked", "initiator_needed"].includes(group.status)) {
    throw new ApiError("group_not_cancellable", 409);
  }

  // A failed read must never look like "no payment": the unpaid path below
  // would cancel a PAID seat without refund or retention ('paid' left next
  // to a cancelled seat) and tell the rider nothing was charged.
  const { data: payment, error: paymentError } = await admin
    .from("payments")
    .select("*")
    .eq("membership_id", membership.id)
    .maybeSingle();
  if (paymentError) throw new Error(`payments read failed: ${paymentError.message}`);

  const free = isFreeCancellation(group.departure_at);
  const newStatus = free ? "cancelled_free" : "cancelled_late";
  // Decided on the payment STATUS, never on its amount: requires_payment /
  // failed rows carry an amount_cents too, but nothing was charged.
  const wasPaid = payment?.status === "paid";
  const unpaid = !payment || ["requires_payment", "failed"].includes(payment.status);
  // A live seat next to a 'retained' payment is a P2 cancel whose retain step
  // already ran but whose seat cancel did not (DB error, or a concurrent
  // request of the same rider won the seat compare-and-swap and failed). Only
  // cancel-membership retains a live seat's payment (mark-no-show sets the
  // seat to no_show first), and the attempt that retained it sent no mail —
  // whichever request cancels the seat now tells the rider. Time only moves
  // forward, so this cancel is late as well.
  const finishesLateCancel = !free && payment?.status === "retained";

  // AGB § 8: a paid seat can be cancelled until the departure time. From
  // then on the seat is settled like a seat that rode along (or as a no-show);
  // a problem with the ride goes through a report (§ 9, "Problem melden").
  if (wasPaid && Date.now() >= new Date(group.departure_at).getTime()) {
    throw new ApiError(
      "ride_departed",
      409,
      "Die Abfahrt ist vorbei, stornieren geht nicht mehr. Gab es ein Problem mit der Fahrt? Dann melde es über „Problem melden“.",
    );
  }

  /**
   * Cancel the seat. `from` is the compare-and-swap guard: a webhook that
   * activates the seat or a dissolve that cancels it in between must not be
   * overwritten blindly (that left a 'paid' payment next to a cancelled seat
   * that nobody refunded).
   */
  const cancelSeat = async (from: string[]) => {
    const { data: cancelled, error } = await admin
      .from("memberships")
      .update({ status: newStatus, cancelled_at: new Date().toISOString() })
      .eq("id", membership.id)
      .in("status", from)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(`memberships update failed: ${error.message}`);
    if (!cancelled) throw changedMeanwhile();
  };

  if (wasPaid && free) {
    // P1. Refund first: if Stripe fails, the seat stays live and the rider
    // can simply try again (refund idempotency key = payment id).
    await refundPayment(admin, await stripeClient(), payment as PaymentRow);
    // The money is settled already, so any live state may be cancelled
    // (a webhook redelivery may just have activated the paid seat).
    await cancelSeat(["pending_payment", "active"]);
  } else if (wasPaid) {
    // P2. Retain first, guarded on 'paid': a refund that won the race (e.g.
    // a dissolve) is never turned back into 'retained'. Retaining before the
    // seat is cancelled also keeps stripe-webhook's rule sound: a 'paid'
    // payment next to a cancelled_late seat always means the checkout
    // completed after the late cancel and gets refunded.
    const { data: retained, error: retainError } = await admin
      .from("payments")
      .update({ status: "retained" })
      .eq("id", payment.id)
      .eq("status", "paid")
      .select("id")
      .maybeSingle();
    if (retainError) throw new Error(`payments update failed: ${retainError.message}`);
    if (!retained) throw changedMeanwhile();
    await cancelSeat(["pending_payment", "active"]);
  } else {
    if (payment?.status === "requires_payment") {
      // Kill the in-flight checkout so it can't complete after the cancel
      await expireCheckout(await stripeClient(), payment as PaymentRow);
    }
    // Nothing was charged when we looked. Guard on exactly the status we
    // read: if the checkout completed and the webhook activated the seat in
    // the meantime, this is a paid booking now — the rider reloads and
    // cancels it under the normal P1/P2 rules. If we win instead, the
    // webhook cannot activate the seat any more and refunds the payment.
    await cancelSeat([membership.status]);
  }

  // Notify the rider and the (current) initiator. The cancel is done at this
  // point: a notification problem (e.g. a missing profile) must not answer it
  // with an error — the rider would retry and get not_a_member for a seat
  // that is already cancelled.
  // Receipt rides name the Puffergrenze and the Höchstbetrag der Nachzahlung
  // of this booking (AGB § 8 Abs. 1); rideTopupLimits never throws.
  const lateMail = isReceiptRide(group as { settlement_model?: string | null })
    ? (ctx: typeof emailCtx, amountCents: number) =>
      settlementTemplates.cancelled_late_receipt(ctx, amountCents, rideTopupLimits(group, membership.num_persons))
    : templates.cancelled_late;
  try {
    const riderProfile = await loadProfile(admin, user.id);
    if (riderProfile.email) {
      if (wasPaid) {
        await enqueueEmail(
          admin,
          riderProfile.email,
          free ? templates.cancelled_free(emailCtx, payment.amount_cents) : lateMail(emailCtx, payment.amount_cents),
          free ? "cancelled_free" : "cancelled_late"
        );
      } else if (finishesLateCancel) {
        await enqueueEmail(admin, riderProfile.email, lateMail(emailCtx, payment.amount_cents), "cancelled_late");
      } else if (unpaid) {
        // Checkout never completed: confirm the cancel without any money talk.
        // (A payment that was already refunded or retained elsewhere gets no
        // mail here — whatever settled it has informed the rider.)
        await enqueueEmail(admin, riderProfile.email, templates.booking_cancelled_unpaid(emailCtx), "booking_cancelled_unpaid");
      }
    }
    // seat_freed goes to the ride's CURRENT initiator only (re-read: a
    // takeover or a dissolve may have finished while we cancelled). During
    // the takeover window (P4, 'initiator_needed') initiator_id still names
    // the initiator who cancelled the ride — they have left and are not told;
    // a cancelled ride has nobody to tell either.
    const { data: current, error: groupError } = await admin
      .from("ride_groups")
      .select("status, initiator_id")
      .eq("id", ride_group_id)
      .maybeSingle();
    if (groupError) throw new Error(`ride_groups read failed: ${groupError.message}`);
    if (current && ["open", "locked"].includes(current.status) && current.initiator_id !== user.id) {
      const initiatorProfile = await loadProfile(admin, current.initiator_id);
      if (initiatorProfile.email) {
        await enqueueEmail(admin, initiatorProfile.email, templates.seat_freed(emailCtx, firstName(riderProfile)), "seat_freed");
      }
    }
  } catch (err) {
    console.error("cancel-membership: notification failed (seat already cancelled)", {
      membership: membership.id, error: (err as Error).message,
    });
  }

  return json({ status: newStatus, refunded: free && wasPaid });
}));
