// Payout cron (every 15 min): 48h after departure, transfer each rider's
// share to the initiator's Connect account — unless a dispute is open (P8).
// Transfers are idempotent (key = payment id) and retried on the next run
// if Stripe errors.
//
// Defence in depth: a payment is only transferred when policy gives its money
// to the initiator (see payoutBlocker). Money that policy says belongs back
// to the rider (seat cancelled ≥24h, reservation expired, own payment of a
// takeover initiator, …) is never paid out — such payments are skipped and
// logged ("refund pending", counted in skipped_refund_pending), and the group
// stays 'locked' until they are refunded — by stripe-webhook's backstop retry,
// or by an admin with a FULL refund in the Stripe dashboard (charge.refunded
// then marks the payment 'refunded') — so the next run completes it on its
// own. The other shares of the group are paid out regardless. Cancelled
// (dissolved) groups are never selected at all.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, handler, json, requireCronSecret } from "../_shared/http.ts";
import { stripeClient, syncConnectStatus } from "../_shared/stripe.ts";
import { transferShare, PaymentRow } from "../_shared/money.ts";
import { loadGroup, loadProfiles } from "../_shared/rides.ts";
import { enqueueEmail, templates } from "../_shared/emails.ts";

interface MembershipRow {
  id: string;
  status: string;
  role: string;
}

/**
 * Why this payment must NOT go to the initiator, or null when it may.
 *
 * - active / no_show (P3): the rider held the seat → initiator gets the share.
 * - cancelled_late (P2): only once cancel-membership has retained it. A
 *   'paid' payment next to cancelled_late was charged after the late cancel
 *   (stripe-webhook refunds exactly those), so it is not owed to anyone but
 *   the rider. transfer_failed counts as retained: it was cleared for payout
 *   by an earlier run.
 * - cancelled_free (P1, P4–P7), expired, pending_payment, missing row: the
 *   rider never held / no longer holds a paid seat → refund, not payout.
 * - The current initiator's own payment (P4 takeover): refunded by
 *   takeover-initiator, never paid out to themselves.
 */
function payoutBlocker(payment: PaymentRow, membership: MembershipRow | undefined, initiatorId: string): string | null {
  if (!membership) return "membership_missing";
  if (membership.role !== "rider" || payment.user_id === initiatorId) return "initiator_own_payment";
  switch (membership.status) {
    case "active":
    case "no_show":
      return null;
    case "cancelled_late":
      return payment.status === "paid" ? "paid_after_late_cancel" : null;
    default:
      return `membership_${membership.status}`;
  }
}

serve(handler(async (req) => {
  const admin = adminClient();
  await requireCronSecret(req, admin);
  const stripe = await stripeClient();
  const nowIso = new Date().toISOString();
  const results = { completed: 0, paused_by_dispute: 0, transfer_errors: 0, skipped_refund_pending: 0 };

  // Newest due first: groups parked for a long time (payout_blocked, refund
  // pending) stay 'locked' and would otherwise fill the batch in arbitrary
  // order and starve fresh payouts once 50 of them have piled up.
  const { data: due } = await admin
    .from("ride_groups")
    .select("id, initiator_id")
    .eq("status", "locked")
    .lte("payout_due_at", nowIso)
    .order("payout_due_at", { ascending: false })
    .limit(50);

  for (const g of due ?? []) {
    const { count: openDisputes, error: disputeError } = await admin
      .from("disputes")
      .select("id", { count: "exact", head: true })
      .eq("ride_group_id", g.id)
      .eq("status", "open");
    // A failed lookup must not read as "no dispute" — that would bypass P8.
    if (disputeError) {
      console.error("Dispute lookup failed — group skipped this run", { group: g.id, error: disputeError.message });
      results.transfer_errors++;
      continue;
    }
    if (openDisputes) {
      results.paused_by_dispute++;
      continue;
    }

    const profiles = await loadProfiles(admin, [g.initiator_id]);
    const initiator = profiles.get(g.initiator_id);

    const { data: payments, error: paymentsError } = await admin
      .from("payments")
      .select("*")
      .eq("ride_group_id", g.id)
      .in("status", ["paid", "retained", "transfer_failed"]);
    // A failed lookup must not read as "nothing to pay out" (the group would
    // be completed and the shares never transferred).
    if (paymentsError) {
      console.error("Payments lookup failed — group skipped this run", { group: g.id, error: paymentsError.message });
      results.transfer_errors++;
      continue;
    }

    const membershipIds = [...new Set((payments ?? []).map((p) => p.membership_id as string))];
    const memberships = new Map<string, MembershipRow>();
    if (membershipIds.length > 0) {
      const { data: rows, error: membershipsError } = await admin
        .from("memberships")
        .select("id, status, role")
        .in("id", membershipIds);
      if (membershipsError) {
        console.error("Memberships lookup failed — group skipped this run", { group: g.id, error: membershipsError.message });
        results.transfer_errors++;
        continue;
      }
      for (const m of (rows ?? []) as MembershipRow[]) memberships.set(m.id, m);
    }

    const payable: PaymentRow[] = [];
    let refundPending = 0;
    for (const payment of (payments ?? []) as PaymentRow[]) {
      const membership = memberships.get(payment.membership_id);
      const blocker = payoutBlocker(payment, membership, g.initiator_id);
      if (blocker) {
        // Logged every run until the payment is refunded: this money belongs
        // back to the rider (webhook backstop or admin refund).
        console.error("Payout skipped: payment must be refunded, not paid out", {
          group: g.id, payment: payment.id, paymentStatus: payment.status,
          membershipStatus: membership?.status ?? null, reason: blocker,
        });
        refundPending++;
        continue;
      }
      payable.push(payment);
    }
    results.skipped_refund_pending += refundPending;

    let allOk = true;
    // Nothing to transfer this run (no payments, or only refund-pending ones):
    // no Connect check — a broken account must neither block completing a
    // group that owes nothing nor send a payout_blocked mail over 0 €.
    if (payable.length > 0) {
      // Escalate instead of looping forever: onboarding incomplete or account
      // gone → notify the initiator once, skip until it's fixed.
      // Live check (the mirrored flag can be stale, e.g. a sandbox acct_ id after
      // the switch to live keys): never loop into transfer_failed on a dead account.
      let connect: { ready: boolean } = { ready: false };
      if (initiator) {
        try {
          connect = await syncConnectStatus(
            admin, stripe, g.initiator_id,
            initiator.stripe_connect_account_id, initiator.stripe_connect_onboarding_complete,
          );
        } catch (err) {
          // Stripe unreachable/5xx: neither block nor transfer — retry next run.
          console.error("Connect status check failed", { group: g.id, error: (err as Error).message });
          results.transfer_errors++;
          continue;
        }
      }
      if (!initiator?.stripe_connect_account_id || !connect.ready) {
        console.error("Payout blocked: initiator Connect account missing/incomplete", { group: g.id });
        const { error: alreadyNotified } = await admin
          .from("ride_group_events")
          .insert({ ride_group_id: g.id, event: "payout_blocked_notified" });
        if (!alreadyNotified && initiator?.email) {
          const owed = payable.reduce((sum, p) => sum + p.share_cents, 0);
          const { emailCtx } = await loadGroup(admin, g.id);
          await enqueueEmail(admin, initiator.email, templates.payout_blocked(emailCtx, owed), "payout_blocked");
        }
        continue;
      }

      for (const payment of payable) {
        try {
          await transferShare(admin, stripe, payment, initiator.stripe_connect_account_id);
        } catch (err) {
          console.error("Transfer failed", { payment: payment.id, error: (err as Error).message });
          // Guarded on the status we read: a refund that landed meanwhile
          // (charge.refunded → 'refunded') must not be turned into
          // transfer_failed — the next run would pay that money out.
          await admin
            .from("payments")
            .update({ status: "transfer_failed" })
            .eq("id", payment.id)
            .eq("status", payment.status);
          allOk = false;
          results.transfer_errors++;
        }
      }
    }

    // Complete only when nothing is left: failed transfers are retried and
    // refund-pending payments re-checked on the next run.
    if (allOk && refundPending === 0) {
      // Guarded on 'locked' so a concurrent run cannot complete (and mail) twice
      const { data: completed } = await admin
        .from("ride_groups")
        .update({ status: "completed" })
        .eq("id", g.id)
        .eq("status", "locked")
        .select("id")
        .maybeSingle();
      if (completed) {
        // Everything this ride paid out, also across earlier runs (retried
        // transfers, payouts held back by a refund-pending payment).
        const { data: transferred } = await admin
          .from("payments")
          .select("share_cents")
          .eq("ride_group_id", g.id)
          .eq("status", "transferred");
        const totalTransferred = (transferred ?? []).reduce(
          (sum: number, p: { share_cents: number }) => sum + p.share_cents, 0);
        if (initiator?.email && totalTransferred > 0) {
          const { emailCtx } = await loadGroup(admin, g.id);
          await enqueueEmail(admin, initiator.email, templates.payout_sent(emailCtx, totalTransferred), "payout_sent");
        }
        results.completed++;
      }
    }
  }

  return json(results);
}));
