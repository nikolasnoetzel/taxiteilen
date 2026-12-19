// Payout cron (every 15 min): 48h after departure, transfer each rider's
// share to the initiator's Connect account — unless a dispute is open (P8).
// Transfers are idempotent: before creating one, transferShare looks for an
// existing transfer of the payment at Stripe (a lost response from an earlier
// run is recorded, never paid twice); failed transfers are retried next run.
//
// Defence in depth: a payment is only transferred when policy gives its money
// to the initiator (payoutBlocker / planPayout in _shared/money.ts — the same
// rule resolve-dispute uses for its e-mails). Money that policy says belongs
// back to the rider (seat cancelled ≥24h, reservation expired, own payment of
// a takeover initiator, …) is never paid out — such payments are skipped and
// logged ("refund pending", counted in skipped_refund_pending), and the group
// stays 'locked' until they are refunded — by stripe-webhook's backstop retry,
// by this cron (the current initiator's own payment, below; the sweep), or by
// an admin with a FULL refund in the Stripe dashboard (charge.refunded then
// marks the payment 'refunded') — so the next run completes it on its own.
// The other shares of the group are paid out regardless. Cancelled
// (dissolved) groups are never paid out.
//
// Refund sweep (after the payouts): held money that policy has already given
// back to the riders but that is still on the platform account is refunded —
//  - payments of cancelled rides: a dissolve cancels the ride first and
//    refunds after; a refund that failed there (Stripe error, crash) is
//    finished here;
//  - a takeover initiator's own payment (P4) whose refund failed in
//    takeover-initiator. If even the role switch failed there (membership
//    still 'rider'), the payout loop finds it instead: payoutBlocker reports
//    it as initiator_own_payment (payment.user_id = the ride's initiator) and
//    it is refunded right there.
// Rides with an open dispute are left to the admin's decision. The sweep looks
// every payment up at Stripe before refunding it (checkTransfers): a payout
// whose DB write was lost must not be refunded as well.
//
// Receipt settlement (spec C.2, _shared/stripe-settlement.ts): rides with
// settlement_model = 'receipt' never enter the payout loop above; they are
// settled from ride_settlements (approved and due -> executing -> settled) in
// two halves, the riders' buffer refunds and the initiator's transfers.
// Refunds and transfers with source_transaction never wait for the platform
// balance; platform-funded transfers wait per item (money_waits, see
// _shared/platform-funds.ts). Each run first stores when held bookings'
// charges become available (charge_available_on), and after the sweep it
// closes orphan waits, refreshes refunds Stripe still holds and records the
// platform balance for /admin (verfügbar, gebunden, frei).
// Fixed-price rides: the A.6 resale cap (a late-cancelled seat that was sold
// again is refunded in full instead of paid out) runs only while
// settlement_config.fixed_resale_cap_enabled = true; off, the loop is as before.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, handler, json, requireCronSecret } from "../_shared/http.ts";
import { type Stripe, stripeClient, syncConnectStatus } from "../_shared/stripe.ts";
import { HELD_STATUSES, planPayout, refundPayment, transferShare, type PaymentRow } from "../_shared/money.ts";
import {
  applyFixedResaleCap,
  emptySettlementResults,
  fixedResaleCapEnabled,
  runReceiptSettlements,
} from "../_shared/stripe-settlement.ts";
import { loadGroup, loadProfiles } from "../_shared/rides.ts";
import { enqueueEmail, templates } from "../_shared/emails.ts";
import { fillChargeAvailability, snapshotPlatformBalance } from "../_shared/platform-funds.ts";
import { refreshPendingSettlementRefunds } from "../_shared/stripe-settlement-webhook.ts";

/** Payments per sweep query and run (each costs Stripe calls). */
const SWEEP_BATCH = 25;

/**
 * Why the group must not be paid out right now, or null. Re-checked before
 * every single transfer: between reading the group and transferring, there
 * are Stripe calls (Connect check, earlier transfers) — a report (P8) or a
 * dissolve may have arrived meanwhile.
 */
async function payoutHold(admin: SupabaseClient, groupId: string): Promise<string | null> {
  const { data: row, error } = await admin.from("ride_groups").select("status").eq("id", groupId).maybeSingle();
  if (error) return `ride lookup failed: ${error.message}`;
  if (row?.status !== "locked") return `ride is ${row?.status ?? "gone"}`;
  const { count, error: disputeError } = await admin
    .from("disputes")
    .select("id", { count: "exact", head: true })
    .eq("ride_group_id", groupId)
    .eq("status", "open");
  if (disputeError) return `dispute lookup failed: ${disputeError.message}`;
  return count ? "dispute opened" : null;
}

serve(handler(async (req) => {
  const admin = adminClient();
  await requireCronSecret(req, admin);
  const stripe = await stripeClient();
  const nowIso = new Date().toISOString();
  const results = {
    completed: 0, paused_by_dispute: 0, transfer_errors: 0, transfers_recovered: 0, skipped_refund_pending: 0,
    swept_refunds: 0, sweep_errors: 0, sweep_needs_admin: 0,
    resale_refunds: 0,
    ...emptySettlementResults(),
  };
  // A.6 for fixed rides, dark until switched on (missing row = off).
  const fixedResaleCap = await fixedResaleCapEnabled(admin);

  // Newest due first: groups parked for a long time (payout_blocked, refund
  // pending) stay 'locked' and would otherwise fill the batch in arbitrary
  // order and starve fresh payouts once 50 of them have piled up.
  const { data: due, error: dueError } = await admin
    .from("ride_groups")
    .select("id, initiator_id")
    .eq("status", "locked")
    .eq("settlement_model", "fixed") // receipt rides settle below (runReceiptSettlements)
    .lte("payout_due_at", nowIso)
    .order("payout_due_at", { ascending: false })
    .limit(50);
  if (dueError) console.error("Due rides lookup failed — no payouts this run", { error: dueError.message });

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

    // A failed lookup must not read as "nothing to pay out" (the group would
    // be completed and the shares never transferred) — planPayout throws.
    let plan;
    try {
      plan = await planPayout(admin, g.id, g.initiator_id);
    } catch (err) {
      console.error("Payout lookup failed — group skipped this run", { group: g.id, error: (err as Error).message });
      results.transfer_errors++;
      continue;
    }

    let refundPending = 0;
    for (const { payment, membershipStatus, reason } of plan.blocked) {
      // P4: the initiator's own payment belongs to them — refund it here. The
      // sweep below only finds it by role 'initiator'; a takeover whose role
      // switch failed left 'rider' behind, and nothing else would refund it.
      if (reason === "initiator_own_payment") {
        try {
          const outcome = await refundPayment(admin, stripe, payment);
          if (outcome.outcome === "refunded") {
            results.swept_refunds++;
            console.warn("Payout run refunded the initiator's own payment (P4)", { group: g.id, payment: payment.id });
            continue;
          }
          // Anything else stays pending: re-checked next run (a group with
          // held money left must not be completed).
        } catch (err) {
          results.sweep_errors++;
          console.error("Refund of the initiator's own payment failed — retried next run", {
            group: g.id, payment: payment.id, error: (err as Error).message,
          });
        }
      }
      // Logged every run until the payment is refunded: this money belongs
      // back to the rider (webhook backstop, sweep or admin refund).
      console.error("Payout skipped: payment must be refunded, not paid out", {
        group: g.id, payment: payment.id, paymentStatus: payment.status, membershipStatus, reason,
      });
      refundPending++;
    }
    let payable = plan.payable;
    if (fixedResaleCap) {
      try {
        const cap = await applyFixedResaleCap(admin, stripe, g.id, payable);
        results.resale_refunds += cap.refunded;
        results.sweep_errors += cap.errors;
        refundPending += cap.pending;
        payable = cap.payable;
        if (cap.capacityViolation) {
          results.skipped_refund_pending += refundPending;
          results.transfer_errors++;
          continue; // more seats held than offered: no payout until an admin decides
        }
      } catch (err) {
        console.error("Resale check failed — group skipped this run", { group: g.id, error: (err as Error).message });
        results.transfer_errors++;
        continue;
      }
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
        const hold = await payoutHold(admin, g.id);
        if (hold) {
          console.warn("Payout stopped mid-run — the ride changed since it was read", { group: g.id, hold });
          allOk = false;
          break;
        }
        try {
          const outcome = await transferShare(admin, stripe, payment, initiator.stripe_connect_account_id);
          if (outcome === "recovered") results.transfers_recovered++;
          // Changed since it was read: decided again next run, so the group
          // must not be completed now.
          if (outcome === "skipped") allOk = false;
        } catch (err) {
          console.error("Transfer failed", { payment: payment.id, error: (err as Error).message });
          // Guarded on the status we read: a refund that landed meanwhile
          // (charge.refunded → 'refunded') must not be turned into
          // transfer_failed — the next run would pay that money out. Also
          // gives the next attempt a fresh idempotency key (updated_at).
          const { error: failError } = await admin
            .from("payments")
            .update({ status: "transfer_failed" })
            .eq("id", payment.id)
            .eq("status", payment.status);
          if (failError) {
            console.error("Could not mark transfer_failed — retried next run as it is", { payment: payment.id, error: failError.message });
          }
          allOk = false;
          results.transfer_errors++;
        }
      }
    }

    // Complete only when nothing is left: failed transfers are retried and
    // refund-pending payments re-checked on the next run.
    if (allOk && refundPending === 0) {
      // Guarded on 'locked' so a concurrent run cannot complete (and mail) twice
      const { data: completed, error: completeError } = await admin
        .from("ride_groups")
        .update({ status: "completed" })
        .eq("id", g.id)
        .eq("status", "locked")
        .select("id")
        .maybeSingle();
      if (completeError) {
        console.error("Completing the ride failed — retried next run", { group: g.id, error: completeError.message });
        continue;
      }
      if (completed) {
        // Everything this ride paid out, also across earlier runs (retried
        // transfers, payouts held back by a refund-pending payment).
        const { data: transferred, error: totalError } = await admin
          .from("payments")
          .select("share_cents")
          .eq("ride_group_id", g.id)
          .eq("status", "transferred");
        if (totalError) {
          console.error("payout_sent mail skipped: total lookup failed", { group: g.id, error: totalError.message });
        } else {
          const totalTransferred = (transferred ?? []).reduce(
            (sum: number, p: { share_cents: number }) => sum + p.share_cents, 0);
          if (initiator?.email && totalTransferred > 0) {
            const { emailCtx } = await loadGroup(admin, g.id);
            await enqueueEmail(admin, initiator.email, templates.payout_sent(emailCtx, totalTransferred), "payout_sent");
          }
        }
        results.completed++;
      }
    }
  }

  // When held bookings' charges become available at Stripe (reserved balance,
  // rider and initiator dates). One charge read per payment in its life.
  await fillChargeAvailability(admin, stripe, 20)
    .catch((err) => console.error("Charge availability not filled: next run", { error: (err as Error).message }));

  // Receipt rides: executing settlements first, then approved ones that are due.
  try {
    await runReceiptSettlements(admin, stripe, {
      connectReady: async (userId, accountId, mirrored) =>
        (await syncConnectStatus(admin, stripe, userId, accountId, mirrored)).ready,
    }, results);
  } catch (err) {
    console.error("Receipt settlements failed — retried next run", { error: (err as Error).message });
    results.settlement_errors++;
  }

  try {
    await sweepRefunds(admin, stripe, results);
  } catch (err) {
    console.error("Refund sweep failed — retried next run", { error: (err as Error).message });
    results.sweep_errors++;
  }

  // Payout decoupling, amendment 2: close waits whose item needs no money any
  // more, ask Stripe again about refunds it still holds (dropped webhooks),
  // then record the platform balance (one balance read per run).
  const { error: reconcileError } = await admin.rpc("reconcile_money_waits");
  if (reconcileError) console.error("reconcile_money_waits failed: next run", { error: reconcileError.message });
  await refreshPendingSettlementRefunds(admin, stripe, new Date(), 10);
  await snapshotPlatformBalance(admin, stripe);

  return json(results);
}));

/**
 * Refund held money that policy already gives back to the riders (see the
 * header): payments of cancelled rides, and takeover initiators' own payments.
 * Idempotent with any flow doing the same at the same time (refund key per
 * payment, guarded status writes).
 */
async function sweepRefunds(
  admin: SupabaseClient,
  stripe: Stripe,
  results: { swept_refunds: number; sweep_errors: number; sweep_needs_admin: number },
): Promise<void> {
  const { data: onCancelled, error: cancelledError } = await admin
    .from("payments")
    .select("*, ride_groups!inner(status)")
    .eq("ride_groups.status", "cancelled")
    .in("status", HELD_STATUSES)
    // Newest first: payments that keep failing (e.g. a card dispute without an
    // internal dispute yet) must not starve fresh ones once a batch is full.
    .order("created_at", { ascending: false })
    .limit(SWEEP_BATCH);
  if (cancelledError) throw new Error(`cancelled-ride payments lookup failed: ${cancelledError.message}`);

  // role 'initiator' + held money = a takeover initiator's own payment (ride
  // creators never pay); refunded by takeover-initiator unless that failed.
  const { data: ownPayments, error: ownError } = await admin
    .from("payments")
    .select("*, memberships!inner(role)")
    .eq("memberships.role", "initiator")
    .in("status", ["paid", "retained"])
    .order("created_at", { ascending: false })
    .limit(SWEEP_BATCH);
  if (ownError) throw new Error(`initiator payments lookup failed: ${ownError.message}`);

  const candidates = new Map<string, PaymentRow>();
  for (const p of [...(onCancelled ?? []), ...(ownPayments ?? [])] as PaymentRow[]) candidates.set(p.id, p);
  if (candidates.size === 0) return;

  const groupIds = [...new Set([...candidates.values()].map((p) => p.ride_group_id))];
  const { data: disputed, error: disputeError } = await admin
    .from("disputes")
    .select("ride_group_id")
    .in("ride_group_id", groupIds)
    .eq("status", "open");
  if (disputeError) throw new Error(`disputes lookup failed: ${disputeError.message}`);
  const paused = new Set((disputed ?? []).map((d: { ride_group_id: string }) => d.ride_group_id));

  for (const payment of candidates.values()) {
    if (paused.has(payment.ride_group_id)) continue; // the admin decides
    try {
      const outcome = await refundPayment(admin, stripe, payment, { checkTransfers: true });
      if (outcome.outcome === "refunded") {
        results.swept_refunds++;
        console.warn("Sweep refunded held money that policy gives back to the rider", {
          payment: payment.id, ride: payment.ride_group_id, previousStatus: payment.status,
        });
      } else if (outcome.outcome === "already_transferred") {
        results.sweep_needs_admin++; // refundPayment logged the details
      }
    } catch (err) {
      results.sweep_errors++;
      console.error("Sweep refund failed — retried next run", {
        payment: payment.id, ride: payment.ride_group_id, error: (err as Error).message,
      });
    }
  }
}
