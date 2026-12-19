// P4: an active rider takes over a ride whose initiator cancelled.
// Their own payment is refunded (they now pay the driver in the cab);
// remaining payments will be paid out to THEM after the ride.
//
// Order: claim the ride atomically FIRST (exactly one concurrent taker wins;
// the loser gets neither a refund nor the role), then switch the role, then
// refund. The taker's own payment is never paid out to them (cron-payout's
// payoutBlocker: initiator_own_payment). If a later step fails, the state
// left behind is finished either by
//  - a retry of this endpoint by the same user (the "resume" path below:
//    they already hold the ride → role + refund are completed, idempotently), or
//  - cron-payout's refund sweep, which refunds held money on memberships with
//    role 'initiator' (only a takeover initiator can have such a payment).
//
// Receipt rides (spec E.2): the taker becomes responsible for the receipt, so
// they must accept the current terms and tick "Taxameter-Quittung verlangen"
// (receipt_duty_accepted) like a ride creator. Every taker confirms that they
// ride along (rides_along, AGB § 2 Abs. 5).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { stripeClient, syncConnectStatus } from "../_shared/stripe.ts";
import { CANCEL_CUTOFF_HOURS, hoursToDeparture } from "../_shared/policy.ts";
import { refundPayment, type PaymentRow } from "../_shared/money.ts";
import { loadGroup, loadProfile } from "../_shared/rides.ts";
import { isReceiptRide, loadSettlement, loadSettlementConfig, requireReceiptTerms } from "../_shared/settlement-io.ts";
import { requireNoOpenTopup } from "../_shared/topup-blocks.ts";

/** Where the taker's own payment stands after the takeover. */
type OwnRefund = "refunded" | "pending" | "none";

interface MembershipRow {
  id: string;
  role: string;
  status: string;
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const body = await req.json();
  const { ride_group_id } = body;
  if (!ride_group_id) throw new ApiError("missing_fields");

  const { group } = await loadGroup(admin, ride_group_id);

  // Resume: this user already holds the ride from an earlier takeover request
  // (double tap, or a retry after the role switch / refund failed).
  if (group.status !== "initiator_needed") {
    if (group.initiator_id === user.id && ["open", "locked"].includes(group.status) &&
        isReceiptRide(group as { settlement_model?: string | null })) {
      await giveBackIfVoid(admin, group, user.id, group.status);
    }
    const resumed = await resumeTakeover(admin, group.id, group.initiator_id, group.status, user.id);
    if (resumed) return json(resumed);
    throw new ApiError("no_takeover_open", 409);
  }
  // AGB § 2 Abs. 5: only someone who rides along may take a ride over
  // (checkbox "Ich fahre selbst mit."). A resume above finishes a takeover
  // that passed this check already.
  if (body.rides_along !== true) {
    throw new ApiError("rides_along_required", 400, "Bitte bestätige, dass du selbst mitfährst.");
  }
  if (group.takeover_deadline && new Date(group.takeover_deadline) < new Date()) {
    throw new ApiError("takeover_expired", 409);
  }

  const profile = await loadProfile(admin, user.id);
  if (profile.blocked_at) throw new ApiError("account_blocked", 403);
  // D2.D5: an open Nachzahlung (link sent or deadline passed) blocks new rides.
  await requireNoOpenTopup(admin, user.id);
  const receipt = isReceiptRide(group as { settlement_model?: string | null });
  if (receipt) {
    await requireReceiptTerms(admin, user.id, await loadSettlementConfig(admin), body, "takeover");
    // B.5: cron-lock-rides voids the settlement of a lapsed window before it
    // dissolves the ride; such a ride can no longer be taken over.
    if ((await loadSettlement(admin, ride_group_id))?.status === "void") throw new ApiError("takeover_expired", 409);
  }
  // Ask Stripe, not the cached flag: the new initiator becomes the payee.
  const { ready } = await syncConnectStatus(
    admin, await stripeClient(), user.id,
    profile.stripe_connect_account_id, profile.stripe_connect_onboarding_complete,
  );
  if (!ready) {
    throw new ApiError("connect_onboarding_required", 403,
      "Um die Fahrt zu übernehmen, richte zuerst den Zahlungsempfang ein.");
  }

  const { data: membership, error: membershipError } = await admin
    .from("memberships")
    .select("id, role, status")
    .eq("ride_group_id", ride_group_id)
    .eq("user_id", user.id)
    .eq("role", "rider")
    .eq("status", "active")
    .maybeSingle();
  if (membershipError) throw new Error(`membership lookup failed: ${membershipError.message}`);
  if (!membership) throw new ApiError("not_a_member", 403);

  // Atomically claim the group FIRST — the status guard makes sure exactly
  // one concurrent taker wins; the loser must not get a refund or the role.
  // The deadline is part of the guard: cron-lock-rides dissolves rides whose
  // window has lapsed, and a claim must never land on one of those.
  const nowIso = new Date().toISOString();
  const backToLocked = hoursToDeparture(group.departure_at) < CANCEL_CUTOFF_HOURS;
  let claim = admin.from("ride_groups")
    .update({
      initiator_id: user.id,
      status: backToLocked ? "locked" : "open",
      takeover_deadline: null,
      ...(backToLocked ? { locked_at: nowIso } : {}),
    })
    .eq("id", ride_group_id)
    .eq("status", "initiator_needed");
  if (group.takeover_deadline) claim = claim.gt("takeover_deadline", nowIso);
  const { data: claimed, error: claimError } = await claim.select("id").maybeSingle();
  if (claimError) throw new Error(`takeover claim failed: ${claimError.message}`);
  if (!claimed) {
    // Lost the race — unless the winner was this very user (double tap).
    const { group: now } = await loadGroup(admin, ride_group_id);
    const resumed = await resumeTakeover(admin, now.id, now.initiator_id, now.status, user.id);
    if (resumed) return json(resumed);
    if (now.status === "initiator_needed") throw new ApiError("takeover_expired", 409);
    throw new ApiError("no_takeover_open", 409);
  }

  if (receipt) await giveBackIfVoid(admin, group, user.id, backToLocked ? "locked" : "open");

  // The ride is theirs from here on.
  const ownRefund = await finishTakeover(admin, membership as MembershipRow);
  return json({ status: backToLocked ? "locked" : "open", initiator_id: user.id, own_refund: ownRefund });
}));

/**
 * Receipt rides (B.5): cron-lock-rides voids the settlement of a lapsed window
 * before it dissolves the ride. A claim that landed after that void gives the
 * ride back (status initiator_needed, deadline passed) so the next run
 * dissolves it, instead of running a ride without a settlement. Throws
 * takeover_expired then; returns when the settlement is alive.
 */
async function giveBackIfVoid(
  admin: SupabaseClient,
  group: { id: string; initiator_id: string; takeover_deadline?: string | null; locked_at?: string | null },
  userId: string,
  claimedStatus: string,
): Promise<void> {
  if ((await loadSettlement(admin, group.id))?.status !== "void") return;
  const previousInitiator = group.initiator_id === userId
    ? (await previousInitiatorOf(admin, group.id, userId)) ?? userId
    : group.initiator_id;
  const { error } = await admin.from("ride_groups")
    .update({
      initiator_id: previousInitiator,
      status: "initiator_needed",
      // a lapsed deadline: the next cron-lock-rides run dissolves the ride
      takeover_deadline: group.takeover_deadline ?? new Date(Date.now() - 1000).toISOString(),
      ...(claimedStatus === "locked" ? { locked_at: group.locked_at ?? null } : {}),
    })
    .eq("id", group.id)
    .eq("initiator_id", userId)
    .eq("status", claimedStatus);
  if (error) console.error("takeover: claim on a void settlement not given back", { ride: group.id, error: error.message });
  throw new ApiError("takeover_expired", 409);
}

/** The initiator before a takeover: the cancelled initiator membership of the ride. */
async function previousInitiatorOf(admin: SupabaseClient, groupId: string, takerId: string): Promise<string | null> {
  const { data } = await admin.from("memberships").select("user_id, role, status")
    .eq("ride_group_id", groupId).eq("role", "initiator").neq("user_id", takerId).limit(1);
  return ((data ?? []) as Array<{ user_id: string }>)[0]?.user_id ?? null;
}

/**
 * When `userId` already holds the ride through a takeover (their paying
 * membership), finish role + own refund and answer like a successful takeover.
 * null when they don't (then the caller answers no_takeover_open).
 */
async function resumeTakeover(
  admin: SupabaseClient,
  groupId: string,
  initiatorId: string,
  status: string,
  userId: string,
): Promise<{ status: string; initiator_id: string; own_refund: OwnRefund } | null> {
  if (initiatorId !== userId || !["open", "locked"].includes(status)) return null;
  const { data: memberships, error } = await admin
    .from("memberships")
    .select("id, role, status, payments(id)")
    .eq("ride_group_id", groupId)
    .eq("user_id", userId)
    .eq("status", "active");
  if (error) throw new Error(`membership lookup failed: ${error.message}`);
  // Only a membership that was paid for as a rider: a ride creator has none.
  const taken = ((memberships ?? []) as Array<MembershipRow & { payments: unknown }>).find((m) =>
    Array.isArray(m.payments) ? m.payments.length > 0 : Boolean(m.payments)
  );
  if (!taken) return null;
  const ownRefund = await finishTakeover(admin, taken);
  return { status, initiator_id: userId, own_refund: ownRefund };
}

/**
 * Role switch + refund of the taker's own payment — initiators don't pay a
 * share. Idempotent. A failed role switch throws (the user retries → resume);
 * a failed refund does not: the takeover itself is done, the refund is
 * finished by a retry or by cron-payout's sweep (role 'initiator' + held money).
 */
async function finishTakeover(admin: SupabaseClient, membership: MembershipRow): Promise<OwnRefund> {
  if (membership.role !== "initiator") {
    const { error: roleError } = await admin
      .from("memberships")
      .update({ role: "initiator" })
      .eq("id", membership.id)
      .eq("role", "rider");
    if (roleError) throw new Error(`role switch failed: ${roleError.message}`);
  }

  const { data: payment, error: paymentError } = await admin
    .from("payments")
    .select("*")
    .eq("membership_id", membership.id)
    .maybeSingle();
  if (paymentError) {
    console.error("Takeover: own payment lookup failed — cron-payout's sweep refunds it", {
      membership: membership.id, error: paymentError.message,
    });
    return "pending";
  }
  if (!payment) return "none";
  if (payment.status === "refunded") return "refunded";
  if (!["paid", "retained"].includes(payment.status)) return "none";

  try {
    const result = await refundPayment(admin, await stripeClient(), payment as PaymentRow);
    if (result.outcome === "refunded") return "refunded";
    console.error("Takeover: own payment not refunded", { payment: payment.id, result });
    return "pending";
  } catch (err) {
    console.error("Takeover: own refund failed — retried by cron-payout's sweep (never paid out to the taker)", {
      payment: payment.id, error: (err as Error).message,
    });
    return "pending";
  }
}
