// Admin-only (profiles.is_admin): resolves a dispute.
// resolved_refund   → refund every refundable payment of the reporter
// resolved_payout   → nothing else; cron-payout resumes automatically
// resolved_dissolve → P7 / initiator no-show: refund EVERYONE, cancel the
//                     group, optionally strike the initiator (strike_initiator: true)
// Afterwards the reporter and the initiator learn the decision by e-mail
// (queued; a mail problem never fails or undoes the resolution).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { dissolveGroup, refundPayment, PaymentRow } from "../_shared/money.ts";
import { loadGroup, loadProfile, loadProfiles } from "../_shared/rides.ts";
import { enqueueEmail, templates, type DisputePayoutState, type DisputeResolution } from "../_shared/emails.ts";

/**
 * Disputes that stripe-webhook opens on its own: a card chargeback
 * ("Stripe chargeback (…") or a partial refund made by hand in the Stripe
 * dashboard ("Stripe-Teilerstattung (…"). Nobody wrote a report, so there is
 * no reporter to answer (and a partial refund's amount would be wrong).
 */
const AUTOMATED_REASON = /^(Stripe chargeback \(|Stripe-Teilerstattung \()/;

interface DisputeRow {
  id: string;
  ride_group_id: string;
  raised_by: string;
  reason: string | null;
}

/** The ride as it was before the decision. */
interface GroupBefore {
  id: string;
  status: string;
  initiator_id: string;
  departure_at: string;
  payout_due_at: string;
}

/** What the decision did, for the e-mails. */
interface Outcome {
  /** amount_cents refunded to the reporter. */
  reporterRefundCents: number;
  /** share_cents of the reporter's refunded payments (no longer paid out). */
  withheldCents: number;
  strike: boolean;
  /** The initiator's strikes including the new one; null when unknown. */
  strikeCount: number | null;
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const caller = await loadProfile(admin, user.id);
  if (!caller.is_admin) throw new ApiError("forbidden", 403);

  const { dispute_id, resolution, note, strike_initiator } = await req.json();
  if (!dispute_id || !["resolved_refund", "resolved_payout", "resolved_dissolve"].includes(resolution)) {
    throw new ApiError("missing_fields");
  }
  // Checked before any money moves (a bad note would otherwise fail the
  // final update after the refunds, on every retry)
  if (note != null && typeof note !== "string") throw new ApiError("invalid_request");

  const { data: dispute } = await admin
    .from("disputes")
    .select("*")
    .eq("id", dispute_id)
    .eq("status", "open")
    .maybeSingle();
  if (!dispute) throw new ApiError("dispute_not_found", 404);

  const { data: group, error: groupError } = await admin
    .from("ride_groups")
    .select("id, status, initiator_id, departure_at, payout_due_at")
    .eq("id", dispute.ride_group_id)
    .maybeSingle();
  if (groupError) throw new Error(`ride group lookup failed: ${groupError.message}`);
  if (!group) throw new ApiError("group_not_found", 404);

  // After the payout the shares are with the initiator (e.g. a chargeback that
  // arrives later): a refund would find nothing to refund, a dissolve would
  // mark a paid-out ride as cancelled, and both would tell everyone the
  // opposite of what happened. Such money is handled by hand (transfer
  // reversal / bank dispute); the case itself is closed with resolved_payout.
  if (group.status === "completed" && resolution !== "resolved_payout") {
    throw new ApiError("payout_already_done", 409);
  }

  let refunds = 0;
  const outcome: Outcome = { reporterRefundCents: 0, withheldCents: 0, strike: false, strikeCount: null };

  // Money first, closing the dispute last: while it is open, cron-payout
  // leaves the whole group alone (P8), so no share can be transferred while
  // it is being refunded.
  if (resolution === "resolved_refund") {
    // All refundable payments of the reporter (rejoin can create several rows)
    const { data: payments } = await admin
      .from("payments")
      .select("*")
      .eq("ride_group_id", dispute.ride_group_id)
      .eq("user_id", dispute.raised_by)
      .in("status", ["paid", "retained"]);
    for (const payment of (payments ?? []) as PaymentRow[]) {
      await refundPayment(admin, await stripeClient(), payment);
      refunds++;
      // refundPayment skips rows without a PaymentIntent
      if (payment.stripe_payment_intent_id) {
        outcome.reporterRefundCents += payment.amount_cents;
        outcome.withheldCents += payment.share_cents;
      }
    }
  }

  if (resolution === "resolved_dissolve") {
    const refunded = await dissolveGroup(admin, await stripeClient(), dispute.ride_group_id, "platform_dissolved");
    refunds = refunded.length;
    outcome.reporterRefundCents = refunded
      .filter((p) => p.user_id === dispute.raised_by)
      .reduce((sum, p) => sum + p.amount_cents, 0);
  }

  const { data: closed, error: updateError } = await admin
    .from("disputes")
    .update({
      status: resolution,
      resolution_note: note?.slice(0, 2000) ?? null,
      resolved_by: user.id,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", dispute_id)
    .eq("status", "open")
    .select("id");
  if (updateError) {
    console.error("resolve-dispute: dispute update failed", { dispute_id, error: updateError });
    throw new ApiError("update_failed", 500);
  }

  if (!closed || closed.length === 0) {
    // Another request (second tab, second admin) closed the dispute in the
    // meantime. That request strikes and sends the mails, not this one.
    const { data: current } = await admin.from("disputes").select("status").eq("id", dispute_id).maybeSingle();
    if (current?.status !== resolution) {
      console.error("resolve-dispute: dispute was closed concurrently with another decision — check by hand", {
        dispute_id, requested: resolution, stored: current?.status ?? null, refunds,
      });
      throw new ApiError("dispute_not_found", 409);
    }
    return json({ status: resolution, refunds });
  }

  // Only the request that closed the dispute strikes: a retry after a failed
  // update or a concurrent click must not strike the same no-show twice.
  if (resolution === "resolved_dissolve" && strike_initiator) {
    Object.assign(outcome, await strikeInitiator(admin, group as GroupBefore, dispute_id));
  }

  try {
    await notifyParties(admin, dispute as DisputeRow, group as GroupBefore, resolution as DisputeResolution, outcome);
  } catch (err) {
    console.error("resolve-dispute: notification failed", { dispute_id, error: (err as Error).message });
  }

  return json({ status: resolution, refunds });
}));

/**
 * P7 strike (no_show_initiator) — at most one per ride: a second report on
 * the same ride resolved with a strike again does not count the no-show twice.
 */
async function strikeInitiator(
  admin: SupabaseClient,
  group: GroupBefore,
  disputeId: string,
): Promise<Pick<Outcome, "strike" | "strikeCount">> {
  const none = { strike: false, strikeCount: null };
  const { count: existing, error: existingError } = await admin
    .from("strikes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", group.initiator_id)
    .eq("ride_group_id", group.id)
    .eq("reason", "no_show_initiator");
  if (existingError) {
    console.error("resolve-dispute: strike lookup failed — no strike recorded, add it by hand", {
      dispute_id: disputeId, user: group.initiator_id, error: existingError,
    });
    return none;
  }
  if ((existing ?? 0) > 0) {
    console.warn("resolve-dispute: initiator already has a no-show strike for this ride", { dispute_id: disputeId });
    return none;
  }

  const { error: strikeError } = await admin.from("strikes").insert({
    user_id: group.initiator_id,
    ride_group_id: group.id,
    reason: "no_show_initiator",
  });
  if (strikeError) {
    console.error("resolve-dispute: strike insert failed — add it by hand", {
      dispute_id: disputeId, user: group.initiator_id, error: strikeError,
    });
    return none;
  }
  const { count, error: countError } = await admin
    .from("strikes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", group.initiator_id);
  return { strike: true, strikeCount: countError ? null : count };
}

async function notifyParties(
  admin: SupabaseClient,
  dispute: DisputeRow,
  group: GroupBefore,
  resolution: DisputeResolution,
  outcome: Outcome,
): Promise<void> {
  const { emailCtx } = await loadGroup(admin, group.id);
  const initiatorId = group.initiator_id;
  // The decision concerns the initiator while the ride (and its payout) is
  // still theirs: not after the payout, not for a cancelled ride, and not
  // during a takeover window (P4) — there initiator_id is still the person
  // who cancelled. A strike is always told.
  const tellInitiator = ["open", "locked"].includes(group.status) || outcome.strike;
  // Nobody to answer for automated disputes. An initiator who reported the
  // problem gets the initiator mail only, not two.
  const tellReporter =
    !AUTOMATED_REASON.test(dispute.reason ?? "") && !(dispute.raised_by === initiatorId && tellInitiator);

  const profiles = await loadProfiles(admin, [...new Set([initiatorId, dispute.raised_by])]);

  const reporterEmail = profiles.get(dispute.raised_by)?.email;
  if (tellReporter && reporterEmail) {
    await enqueueEmail(
      admin,
      reporterEmail,
      templates.dispute_resolved_reporter(emailCtx, resolution, outcome.reporterRefundCents),
      "dispute_resolved_reporter",
    );
  }

  const initiatorEmail = profiles.get(initiatorId)?.email;
  if (!tellInitiator || !initiatorEmail) return;

  let payout: DisputePayoutState = "none";
  if (resolution !== "resolved_dissolve") {
    const { count: openLeft, error: openError } = await admin
      .from("disputes")
      .select("id", { count: "exact", head: true })
      .eq("ride_group_id", group.id)
      .eq("status", "open");
    if (openError) throw new Error(`open disputes lookup failed: ${openError.message}`);

    if ((openLeft ?? 0) > 0) {
      payout = "paused";
    } else if (new Date(group.departure_at).getTime() > Date.now()) {
      // Riders can still join or cancel: nothing final to say yet
      payout = "before_departure";
    } else {
      // Any share cron-payout could still transfer (a superset of what it
      // will transfer, so "none" is never said while money is owed)
      const { count: owed, error: owedError } = await admin
        .from("payments")
        .select("id", { count: "exact", head: true })
        .eq("ride_group_id", group.id)
        .in("status", ["paid", "retained", "transfer_failed"]);
      if (owedError) throw new Error(`payout lookup failed: ${owedError.message}`);
      payout = (owed ?? 0) === 0
        ? "none"
        : new Date(group.payout_due_at).getTime() <= Date.now() ? "due" : "scheduled";
    }
  }

  await enqueueEmail(
    admin,
    initiatorEmail,
    templates.dispute_resolved_initiator(emailCtx, resolution, {
      withheldCents: outcome.withheldCents,
      payout,
      strike: outcome.strike,
      strikeCount: outcome.strikeCount,
    }),
    "dispute_resolved_initiator",
  );
}
