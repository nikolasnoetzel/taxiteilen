// Lifecycle cron (every 10 min, pg_cron → invoke_edge_function):
// 1. Dissolve initiator_needed groups whose takeover window lapsed (P4).
// 2. Lock open groups at T-24h that have paid riders; notify everyone once.
// 3. Send the P6 "no riders yet" choice email at T-24h.
// 4. Auto-cancel unfilled groups once departure passed (P6).
// 0. (first) Dissolve the future rides of a blocked initiator (AGB § 12 Abs. 5).
// Receipt rides (spec E.2, B.5): the settlement row is voided before a ride
// is dissolved or auto-cancelled, and the lock mails carry the receipt hint
// and the indicative payout ("voraussichtlich", at the Richtpreis). Fixed
// rides are unchanged.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, handler, json, requireCronSecret } from "../_shared/http.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { CANCEL_CUTOFF_HOURS } from "../_shared/policy.ts";
import { dissolveRide } from "../_shared/money.ts";
import { loadGroup, loadProfiles } from "../_shared/rides.ts";
import { enqueueEmail, settlementTemplates, templates } from "../_shared/emails.ts";
import { rideTopupLimits, voidSettlementFirst } from "../_shared/settlement-io.ts";
import { alertVoidOnLiveRide } from "../_shared/settlement-flow.ts";
import { dissolveBlockedInitiatorRides } from "../_shared/sanctions.ts";

async function markEventOnce(admin: ReturnType<typeof adminClient>, groupId: string, event: string): Promise<boolean> {
  const { error } = await admin.from("ride_group_events").insert({ ride_group_id: groupId, event });
  return !error; // duplicate key → already handled
}

/**
 * B.5: void a receipt ride's settlement first. The void is guarded on the
 * ride status this run read (under the ride lock): a ride taken over in the
 * meantime keeps its settlement. "skip" when the ride is left for the next
 * run (void failed, or the ride moved on); "voided" when this call voided it.
 */
async function voidReceiptSettlement(
  admin: ReturnType<typeof adminClient>,
  g: { id: string; settlement_model?: string | null },
  rideStatuses: string[],
): Promise<"fixed" | "voided" | "go" | "skip"> {
  if (g.settlement_model !== "receipt") return "fixed";
  try {
    const outcome = await voidSettlementFirst(admin, g.id, { kind: "cron" }, { rideStatuses });
    if (outcome === "ride_moved") return "skip";
    return outcome === "voided" ? "voided" : "go";
  } catch (err) {
    console.error("cron-lock-rides: settlement not voided, ride left for the next run", {
      ride: g.id, error: (err as Error).message,
    });
    return "skip";
  }
}

serve(handler(async (req) => {
  const admin = adminClient();
  await requireCronSecret(req, admin);
  const nowIso = new Date().toISOString();
  const cutoffIso = new Date(Date.now() + CANCEL_CUTOFF_HOURS * 3_600_000).toISOString();
  const results = { dissolved: 0, locked: 0, unfilled_notified: 0, auto_cancelled: 0, blocked_initiator_dissolved: 0 };

  // 0. Rides of a blocked initiator that have not taken place yet → dissolve
  //    with full refunds (AGB § 12 Abs. 5, § 8 Abs. 7). recordWarning does it
  //    at once when a warning bans; this sweep catches bans the warning
  //    trigger started (sanction_events 'ban_started') whose dissolve did not
  //    run or failed, before anything is locked. A ban set by hand or from
  //    before the 12-month rule is left to an admin (Moderation, "Fahrten
  //    auflösen"), who first checks that its basis still holds (§ 12 Abs. 3).
  try {
    const swept = await dissolveBlockedInitiatorRides(admin, await stripeClient(), { actor: { kind: "cron" } });
    results.blocked_initiator_dissolved = swept.dissolved.length;
  } catch (err) {
    console.error("cron-lock-rides: blocked initiators not swept, next run retries", { error: (err as Error).message });
  }

  // 1. Takeover windows that lapsed → dissolve with full refunds
  const { data: lapsed } = await admin
    .from("ride_groups")
    .select("id, settlement_model")
    .eq("status", "initiator_needed")
    .lt("takeover_deadline", nowIso);
  for (const g of lapsed ?? []) {
    // Only a ride still waiting for a taker: one that was taken over in the
    // last moment is left alone (compare-and-swap inside dissolveRide).
    const voided = await voidReceiptSettlement(admin, g, ["initiator_needed"]);
    if (voided === "skip") continue;
    const r = await dissolveRide(admin, await stripeClient(), g.id, "takeover_expired", {
      fromStatuses: ["initiator_needed"],
    });
    if (r.cancelledNow) results.dissolved++;
    // Receipt rides only: a takeover landed between the void and the dissolve.
    // takeover-initiator gives such a ride back; if it did not, an admin decides.
    if (voided === "voided" && r.blockedBy) await alertVoidOnLiveRide(admin, g.id, r.blockedBy);
  }

  // 2+3. Groups reaching T-24h
  const { data: reaching } = await admin
    .from("ride_groups")
    .select("id, initiator_id, seat_price_cents, settlement_model, richtpreis_cents")
    .eq("status", "open")
    .lte("departure_at", cutoffIso)
    .gt("departure_at", nowIso);

  for (const g of reaching ?? []) {
    const { data: activeRiders } = await admin
      .from("memberships")
      .select("user_id, num_persons, payments(status, share_cents)")
      .eq("ride_group_id", g.id)
      .eq("role", "rider")
      .eq("status", "active");
    const paid = (activeRiders ?? []).filter((m) =>
      ["paid", "retained"].includes((m.payments as { status?: string })?.status ?? "")
    );

    if (paid.length > 0) {
      await admin.from("ride_groups")
        .update({ status: "locked", locked_at: nowIso })
        .eq("id", g.id);
      if (await markEventOnce(admin, g.id, "locked_notified")) {
        const { group, emailCtx } = await loadGroup(admin, g.id);
        const receipt = g.settlement_model === "receipt";
        const profiles = await loadProfiles(admin, [g.initiator_id, ...paid.map((m) => m.user_id)]);
        for (const m of paid) {
          const email = profiles.get(m.user_id)?.email;
          if (email) {
            await enqueueEmail(admin, email, receipt
              ? settlementTemplates.ride_locked_rider_receipt(emailCtx, group.meeting_point, rideTopupLimits(group, m.num_persons))
              : templates.ride_locked_rider(emailCtx, group.meeting_point), "ride_locked_rider");
          }
        }
        const initiatorEmail = profiles.get(g.initiator_id)?.email;
        if (initiatorEmail) {
          const expectedPayout = paid.reduce(
            (sum, m) => sum + ((m.payments as { share_cents?: number })?.share_cents ?? 0), 0);
          await enqueueEmail(admin, initiatorEmail, receipt
            ? settlementTemplates.ride_locked_initiator_receipt(emailCtx, g.id, paid.length, expectedPayout, g.richtpreis_cents ?? 0)
            : templates.ride_locked_initiator(emailCtx, paid.length, expectedPayout), "ride_locked_initiator");
        }
      }
      results.locked++;
    } else if (await markEventOnce(admin, g.id, "unfilled_notified")) {
      const { emailCtx } = await loadGroup(admin, g.id);
      const profiles = await loadProfiles(admin, [g.initiator_id]);
      const email = profiles.get(g.initiator_id)?.email;
      if (email) {
        await enqueueEmail(admin, email, templates.unfilled_choice(emailCtx), "unfilled_choice", { userId: g.initiator_id });
      }
      results.unfilled_notified++;
    }
  }

  // 4. Departure passed without any paid rider → auto-cancel (no money exists)
  const { data: departed } = await admin
    .from("ride_groups")
    .select("id, settlement_model")
    .eq("status", "open")
    .lt("departure_at", nowIso);
  for (const g of departed ?? []) {
    const { count } = await admin
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("ride_group_id", g.id)
      .in("status", ["paid", "retained"]);
    if (!count) {
      if ((await voidReceiptSettlement(admin, g, ["open"])) === "skip") continue;
      await admin.from("ride_groups")
        .update({ status: "cancelled", cancel_reason: "unfilled_auto" })
        .eq("id", g.id);
      results.auto_cancelled++;
    } else {
      // Paid riders but never locked (edge case): lock now so payout picks it up
      await admin.from("ride_groups").update({ status: "locked", locked_at: nowIso }).eq("id", g.id);
      results.locked++;
    }
  }

  return json(results);
}));
