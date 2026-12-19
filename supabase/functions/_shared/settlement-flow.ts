// Steps of the receipt settlement that several functions share: approving an
// amount (with the rider notices of E.5), the hold (B.3 #9), the no-receipt
// rule (N.3 backstop), dissolving a receipt ride (B.5 order) and the check
// inputs (G.2). Only for rides with settlement_model = 'receipt'.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import type { Stripe } from "./stripe.ts";
import { DISSOLVABLE, dissolveRide, type DissolveOptions, type DissolveResult } from "./money.ts";
import { enqueueEmail, settlementTemplates } from "./emails.ts";
import type { GroupContext } from "./rides.ts";
import { ApiError } from "./http.ts";
import { supportEmail } from "./config.ts";
import {
  type CheckInput,
  countedFare,
  finalSeatShare,
  noReceiptAmount,
  noReceiptDecision,
  routeSeedRange,
  type RoutePricing,
  type SettlementConfig,
  type SettlementStatus,
} from "./settlement.ts";
import {
  type ActorKind,
  adminAlert,
  deadlineLabel,
  emailsOf,
  HELD_PAYMENT_STATUSES,
  heldBookings,
  initiatorPersons,
  loadSettlement,
  loadSettlementConfig,
  markOnce,
  notifyRidersFigures,
  previewPlan,
  type ReceiptGroup,
  type SettlementRow,
  termsOf,
  transition,
  type TransitionResult,
  voidSettlementFirst,
} from "./settlement-io.ts";

// ---------------------------------------------------------------------------
// Initiator signals (initiator_signals RPC)
// ---------------------------------------------------------------------------

export interface InitiatorSignals {
  blocked: boolean;
  receipts_30d: number;
  no_receipt_180d: number;
  upheld_objections_180d: number;
  fraud_labels_180d: number;
  settled_receipt_rides: number;
  recent_fares: Array<{ amount_cents: number; median_cents: number }>;
}

/**
 * The initiator's history. `excludeRideId` is the ride being looked at: its own
 * earlier decision (reopen, refund_rider, objection) is never a previous case.
 */
export async function initiatorSignals(admin: SupabaseClient, userId: string, excludeRideId: string | null): Promise<InitiatorSignals> {
  const { data, error } = await admin.rpc("initiator_signals", { p_user: userId, p_exclude_ride: excludeRideId });
  if (error) throw new Error(`initiator_signals failed: ${error.message}`);
  return data as InitiatorSignals;
}

/** A.9 F_nr of this ride (80 % on the initiator's second case within 180 days). */
export function noReceiptCents(settlement: SettlementRow, signals: InitiatorSignals | null, config: SettlementConfig): number {
  return noReceiptAmount({
    richtpreisCents: settlement.richtpreis_cents,
    fareLowCents: settlement.fare_low_cents,
    repeatWithin180d: (signals?.no_receipt_180d ?? 0) > 0,
    repeatPct: config.no_receipt_repeat_pct,
  });
}

// ---------------------------------------------------------------------------
// Approve an amount (B.3 #10, also N.2 by rules and the backstop)
// ---------------------------------------------------------------------------

export type ApprovalDecision = "approve" | "adjust" | "approve_capped" | "approve_at_limit" | "settle_no_receipt";

export interface ApprovalInput {
  ctx: GroupContext;
  group: ReceiptGroup;
  settlement: SettlementRow;
  from: SettlementStatus[];
  decision: ApprovalDecision;
  /** printed total (null without receipt) */
  totalCents: number | null;
  tipCents: number;
  privateExtraCents: number;
  /** F: the shared fare that was approved (F_nr for settle_no_receipt) */
  sharedCents: number;
  /** A.9: a late receipt out of the hold counts at most R */
  lateFromHold: boolean;
  decidedByKind: "admin" | "rules" | "ai" | "backstop";
  decidedBy: string | null;
  reasonCode: string | null;
  note?: string | null;
  expectedVersion: number | null;
  actor: { kind: ActorKind; id?: string | null };
}

export interface ApprovalResult {
  result: TransitionResult;
  countedCents: number;
  seatShareCents: number;
  /** a new objection window started (amount raised or first figures) */
  newWindow: boolean;
  settleDueAt: string | null;
}

/**
 * Approve: freeze the decision on the settlement, then tell the riders. Only
 * figures riders have not seen (or a higher amount) go out as a notice that
 * (re)starts the objection window (B.2); a lower amount is an information
 * mail. The caller sends its own initiator mail.
 */
export async function applyApproval(admin: SupabaseClient, p: ApprovalInput): Promise<ApprovalResult> {
  const terms = termsOf(p.settlement, p.group);
  const counted = p.decision === "settle_no_receipt"
    ? Math.min(p.sharedCents, terms.richtpreisCents)
    : countedFare(p.sharedCents, terms, { lateFromHold: p.lateFromHold });
  const v2 = terms.rulesVersion === 2;
  const seatShare = finalSeatShare(counted, terms.seats, terms.rulesVersion);
  // D2.D3 / amendment 20: a fare above the cap (a Nachbelastung) is only ever
  // approved by an admin, whatever the review mode. The SQL guard agrees.
  if (v2 && p.decision !== "settle_no_receipt" && counted > terms.rCapCents && p.decidedByKind !== "admin") {
    return {
      result: { applied: false, reason: "topup_needs_admin" },
      countedCents: counted, seatShareCents: seatShare, newWindow: false, settleDueAt: null,
    };
  }
  if (v2 && p.decision === "approve_capped") {
    return {
      result: { applied: false, reason: "decision_not_allowed" },
      countedCents: counted, seatShareCents: seatShare, newWindow: false, settleDueAt: null,
    };
  }
  const patch: Record<string, unknown> = {
    approved_tip_cents: p.tipCents,
    approved_private_extra_cents: p.privateExtraCents,
    approved_amount_cents: p.sharedCents,
    counted_amount_cents: counted,
    final_seat_share_cents: seatShare,
    decision: p.decision,
    decided_by_kind: p.decidedByKind,
    decided_by: p.decidedBy,
    decision_reason_code: p.reasonCode,
    decided_at: new Date().toISOString(),
  };
  if (p.totalCents != null) patch.approved_total_cents = p.totalCents;
  if (p.note) patch.decision_note = p.note.slice(0, 1000);
  const result = await transition(admin, p.group.id, p.from, "approved", patch, p.actor, p.expectedVersion);
  if (!result.applied) return { result, countedCents: counted, seatShareCents: seatShare, newWindow: false, settleDueAt: null };

  let newWindow = false;
  try {
    const bookings = await heldBookings(admin, p.group.id);
    const held = bookings.filter((b) => HELD_PAYMENT_STATUSES.includes(b.payment_status));
    if (held.length > 0) {
      const persons = await initiatorPersons(admin, p.group.id, p.group.initiator_id);
      const plan = previewPlan(terms, persons, p.sharedCents, bookings, p.lateFromHold);
      const shown = p.settlement.shown_amount_cents;
      const raise = shown == null || counted > shown;
      if (raise || counted < shown!) {
        newWindow = raise;
        await notifyRidersFigures(admin, p.ctx.emailCtx, p.group.id, plan, {
          kind: p.settlement.rider_notified_at ? "amount" : "receipt",
          totalCents: p.totalCents,
          sharedCents: p.sharedCents,
          rCapCents: terms.rCapCents,
          bookings,
          objectionDeadline: raise ? null : p.settlement.objection_deadline,
          basis: p.decision === "settle_no_receipt" ? "no_receipt" : "receipt",
          asNotice: raise,
          generation: result.notice_generation ?? p.settlement.notice_generation ?? null,
          rulesVersion: terms.rulesVersion,
          bufferPct: terms.bufferPct,
          rMaxCents: terms.rMaxCents ?? null,
          chargeDateLabel: v2 && plan.topupTotalCents > 0 ? await chargeDateLabel(admin, p.group) : null,
          feePct: terms.feePct,
        });
      }
    }
  } catch (err) {
    // The decision stands; cron-settlement alerts when no notice went out.
    console.error("approval: rider notice failed", { ride: p.group.id, error: (err as Error).message });
  }
  const { data: due, error: dueError } = await admin.rpc("settlement_refresh_due", { p_ride: p.group.id });
  if (dueError) console.error("settlement_refresh_due failed", { ride: p.group.id, error: dueError.message });
  return {
    result,
    countedCents: counted,
    seatShareCents: seatShare,
    newWindow,
    settleDueAt: (due as { settle_due_at?: string | null } | null)?.settle_due_at ?? null,
  };
}

/**
 * D2.D3 the earliest charge date of a top-up, for the rider notice:
 * max(now + objection window, payout_due_at), as a Berlin date.
 */
async function chargeDateLabel(admin: SupabaseClient, group: ReceiptGroup): Promise<string> {
  const config = await loadSettlementConfig(admin);
  const windowEnd = Date.now() + config.objection_window_hours * 3_600_000;
  const payoutDue = Date.parse((group as { payout_due_at?: string | null }).payout_due_at ?? "") || 0;
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" })
    .format(new Date(Math.max(windowEnd, payoutDue)));
}

// ---------------------------------------------------------------------------
// Dissolve (B.5 order: settlement void first, then the ride)
// ---------------------------------------------------------------------------

export async function dissolveReceiptRide(
  admin: SupabaseClient,
  stripe: Stripe,
  rideId: string,
  cancelReason: string,
  actor: { kind: ActorKind; id?: string | null },
  opts: DissolveOptions = {},
  /** admin dissolve: the settlement version the admin decided on (B.5 version_conflict) */
  expectedVersion: number | null = null,
): Promise<DissolveResult> {
  // The void is guarded on the ride statuses dissolveRide accepts: a ride that
  // left them in between keeps its settlement (nothing is changed).
  const rideStatuses = opts.fromStatuses ?? (cancelReason === "takeover_expired" ? ["initiator_needed"] : DISSOLVABLE);
  const voided = await voidSettlementFirst(admin, rideId, actor, { rideStatuses, expectedVersion });
  if (voided === "ride_moved") {
    const { data: ride } = await admin.from("ride_groups").select("status").eq("id", rideId).maybeSingle();
    return { cancelledNow: false, blockedBy: (ride as { status?: string } | null)?.status ?? "unknown", refunded: [], alreadyTransferred: [], failed: [] };
  }
  const result = await dissolveRide(admin, stripe, rideId, cancelReason, opts);
  if (voided === "voided" && result.blockedBy) await alertVoidOnLiveRide(admin, rideId, result.blockedBy);
  return result;
}

/** B.5 safety net: the settlement was voided but the ride stayed alive. Money is held until an admin acts. */
export async function alertVoidOnLiveRide(admin: SupabaseClient, rideId: string, rideStatus: string): Promise<boolean> {
  if (!(await markOnce(admin, rideId, "settlement_void_live_ride"))) return false;
  await adminAlert(admin, "other", [
    `Die Abrechnung der Fahrt ${rideId.slice(0, 8)} ist aufgelöst, die Fahrt selbst aber nicht (Status ${rideStatus}).`,
    "Das Geld der Mitfahrer bleibt gehalten. Fahrt auflösen (alle erstatten) oder den Fall von Hand klären.",
  ], rideId);
  return true;
}

// ---------------------------------------------------------------------------
// Hold (B.3 #9) and the attestation question
// ---------------------------------------------------------------------------

/** settlement_delayed_rider to every rider with a held payment. */
export async function askRidersForAttestation(
  admin: SupabaseClient,
  ctx: GroupContext,
  backstopAt: string | null,
): Promise<number> {
  const bookings = await heldBookings(admin, ctx.group.id);
  const held = bookings.filter((b) => HELD_PAYMENT_STATUSES.includes(b.payment_status));
  const people = await emailsOf(admin, held.map((b) => b.user_id));
  const label = deadlineLabel(backstopAt) ?? "Ende der Prüffrist";
  let sent = 0;
  for (const b of held) {
    const to = people.get(b.user_id)?.email;
    if (!to) continue;
    await enqueueEmail(admin, to, settlementTemplates.settlement_delayed_rider(ctx.emailCtx, ctx.group.id, label), "settlement_delayed_rider");
    sent++;
  }
  return sent;
}

/** Deadline passed without receipt (or resubmit expired): -> no_receipt_hold, mails, admin alert. */
export async function startHold(
  admin: SupabaseClient,
  ctx: GroupContext,
  settlement: SettlementRow,
  from: "awaiting_receipt" | "resubmit_requested",
  config: SettlementConfig,
): Promise<boolean> {
  const result = await transition(admin, settlement.ride_group_id, [from], "no_receipt_hold", {}, { kind: "cron" });
  if (!result.applied) return false;
  const fresh = (await loadSettlement(admin, settlement.ride_group_id)) ?? settlement;
  try {
    const signals = await initiatorSignals(admin, ctx.group.initiator_id, ctx.group.id).catch(() => null);
    const fnr = noReceiptCents(fresh, signals, config);
    const initiator = (await emailsOf(admin, [ctx.group.initiator_id])).get(ctx.group.initiator_id);
    if (initiator?.email) {
      await enqueueEmail(admin, initiator.email,
        settlementTemplates.receipt_hold_initiator(ctx.emailCtx, ctx.group.id, deadlineLabel(fresh.hold_backstop_at) ?? "", fnr),
        "receipt_hold_initiator");
    }
    await askRidersForAttestation(admin, ctx, fresh.hold_backstop_at);
    await adminAlert(admin, "hold_started", [
      `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: kein Beleg bis zur Frist.`,
      `Die Regel entscheidet am ${deadlineLabel(fresh.hold_backstop_at)} automatisch (ohne Beleg ${(fnr / 100).toFixed(2)} EUR, nur mit Bestätigung eines Mitfahrers).`,
    ], ctx.group.id);
  } catch (err) {
    console.error("hold: notifications failed", { ride: ctx.group.id, error: (err as Error).message });
  }
  return true;
}

// ---------------------------------------------------------------------------
// N.3 backstop: the rule decides a ride without receipt
// ---------------------------------------------------------------------------

export async function runBackstop(
  admin: SupabaseClient,
  stripe: Stripe,
  ctx: GroupContext,
  group: ReceiptGroup,
  settlement: SettlementRow,
  config: SettlementConfig,
): Promise<"settled_no_receipt" | "dissolved" | "skipped"> {
  const { data: rows, error } = await admin
    .from("rider_attestations")
    .select("witness, ride_happened")
    .eq("ride_group_id", group.id);
  if (error) throw new Error(`rider_attestations read failed: ${error.message}`);
  const signals = await initiatorSignals(admin, group.initiator_id, group.id);
  const decision = noReceiptDecision({
    richtpreisCents: settlement.richtpreis_cents,
    fareLowCents: settlement.fare_low_cents,
    repeatWithin180d: signals.no_receipt_180d > 0,
    repeatPct: config.no_receipt_repeat_pct,
    attestations: (rows ?? []).map((r: { witness: boolean; ride_happened: "yes" | "no" | "not_there" | null }) =>
      ({ witness: r.witness, rideHappened: r.ride_happened })),
  });
  const from: SettlementStatus[] = ["no_receipt_hold", "escalated"];
  // The review row records a decision that took effect: written after it
  // applied, so a refused backstop (open objection, concurrent admin action)
  // does not add a row on every 10-minute tick.
  const recordReview = async () => {
    const { error: reviewError } = await admin.from("receipt_reviews").insert({
      ride_group_id: group.id,
      kind: "backstop",
      decision: decision.decision,
      recommendation: decision.decision,
      recommended_amount_cents: decision.decision === "settle_no_receipt" ? decision.amountCents : null,
      reason_code: decision.decision === "settle_no_receipt" ? "no_receipt" : "ride_not_happened",
      decided_by: "backstop",
      rule_set_version: config.rule_set_version,
      input_snapshot: { attestations: rows ?? [], no_receipt_180d: signals.no_receipt_180d },
    });
    if (reviewError) console.error("backstop: review row not written", { ride: group.id, error: reviewError.message });
  };
  const alertRefused = async (reason: string) => {
    if (!(await markOnce(admin, group.id, `settlement_backstop_refused:${settlement.version}:${reason}`))) return;
    await adminAlert(admin, "other", [
      `Die Regel nach 5 Tagen ohne Beleg konnte ${decision.decision === "settle_no_receipt" ? "nicht abrechnen" : "die Fahrt nicht auflösen"} (Grund: ${reason}).`,
      reason === "open_objection"
        ? "Eine Meldung eines Mitfahrers ist offen. Bitte die Meldung zusammen mit einer Entscheidung erledigen."
        : "Bitte den Fall in der Prüfliste entscheiden.",
    ], group.id);
  };
  if (decision.decision === "settle_no_receipt") {
    const approval = await applyApproval(admin, {
      ctx, group, settlement, from,
      decision: "settle_no_receipt",
      totalCents: null, tipCents: 0, privateExtraCents: 0,
      sharedCents: decision.amountCents,
      lateFromHold: true,
      decidedByKind: "backstop", decidedBy: null,
      reasonCode: "no_receipt",
      expectedVersion: settlement.version,
      actor: { kind: "backstop" },
    });
    if (!approval.result.applied) {
      await alertRefused(approval.result.reason ?? "unknown");
      return "skipped";
    }
    await recordReview();
    return "settled_no_receipt";
  }
  const result = await dissolveReceiptRide(admin, stripe, group.id, "no_receipt", { kind: "backstop" }, {}, settlement.version);
  if (result.blockedBy) {
    await alertRefused(`ride_${result.blockedBy}`);
    return "skipped";
  }
  await recordReview();
  return "dissolved";
}

// ---------------------------------------------------------------------------
// G.2 inputs that come from the database
// ---------------------------------------------------------------------------

/** Night tariff 22:00 to 06:00 Europe/Berlin (route_fare_stats.tariff_period). */
export function tariffPeriod(at: string | Date): "day" | "night" {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" })
    .format(new Date(at)));
  return hour >= 22 || hour < 6 ? "night" : "day";
}

export interface RideCheckContext {
  stats: CheckInput["stats"];
  seed: CheckInput["seed"];
  witnesses: NonNullable<CheckInput["witnesses"]>;
  objectionsOpen: number;
  initiator: NonNullable<CheckInput["initiator"]>;
}

/** Statistics, seed range, witnesses, objections and initiator signals of a ride. */
export async function rideCheckContext(
  admin: SupabaseClient,
  group: ReceiptGroup,
  settlement: SettlementRow,
  sharedFareCents: number,
): Promise<RideCheckContext> {
  const [statsRes, routeRes, attRes, objRes, signals, bookings] = await Promise.all([
    admin.from("route_fare_stats").select("n, median_cents, mad_cents")
      .eq("route_id", group.route_id).eq("direction", group.direction)
      .eq("vehicle_class", group.vehicle_class).eq("tariff_period", tariffPeriod(settlement.effective_departure_at))
      .maybeSingle(),
    admin.from("routes").select(
      "fixed_price_cents, richtpreis_to_hub_cents, richtpreis_from_hub_cents, large_vehicle_surcharge_cents, " +
        "fare_low_to_hub_cents, fare_low_from_hub_cents, fare_high_to_hub_cents, fare_high_from_hub_cents",
    ).eq("id", group.route_id).maybeSingle(),
    admin.from("rider_attestations").select("witness, linked_to_initiator, ride_happened, receipt_answer, confirmed_amount_cents")
      .eq("ride_group_id", group.id),
    admin.from("receipt_objections").select("id", { count: "exact", head: true })
      .eq("ride_group_id", group.id).eq("status", "open"),
    initiatorSignals(admin, group.initiator_id, group.id),
    heldBookings(admin, group.id),
  ]);
  const stats = statsRes.data
    ? { n: statsRes.data.n as number, medianCents: statsRes.data.median_cents as number | null, madCents: statsRes.data.mad_cents as number | null }
    : { n: 0, medianCents: null, madCents: null };
  const seed = routeRes.data ? routeSeedRange(routeRes.data as unknown as RoutePricing, group.direction, group.vehicle_class) : null;
  const atts = (attRes.data ?? []) as Array<{
    witness: boolean; linked_to_initiator: boolean; ride_happened: string | null; receipt_answer: string | null;
    confirmed_amount_cents: number | null;
  }>;
  return {
    stats,
    seed,
    witnesses: {
      present: bookings.filter((b) => b.kind === "active" && HELD_PAYMENT_STATUSES.includes(b.payment_status)).length,
      denied: atts.some((a) => a.witness && (a.receipt_answer === "deny" || a.ride_happened === "no")),
      confirmedUnlinked: atts.some((a) => a.witness && !a.linked_to_initiator && a.receipt_answer === "confirm" &&
        a.confirmed_amount_cents === sharedFareCents),
    },
    objectionsOpen: objRes.count ?? 0,
    initiator: {
      blocked: signals.blocked,
      noReceipt180d: signals.no_receipt_180d,
      upheldObjections180d: signals.upheld_objections_180d,
      fraudLabels180d: signals.fraud_labels_180d,
      receipts30d: signals.receipts_30d,
      recentFares: (signals.recent_fares ?? []).map((f) => ({ amountCents: f.amount_cents, medianCents: f.median_cents })),
    },
  };
}

// ---------------------------------------------------------------------------
// Payout account fingerprint (spec E.2, G.6): stripe-connect-onboarding/status
// ---------------------------------------------------------------------------

/**
 * Only while receipt_model_enabled: reads the fingerprint of the Connect
 * account's bank account (a Stripe read, no write), stores it in
 * profile_settlement_private (service role only, never readable by other
 * users) and refuses with payout_account_blocked when a blocked profile uses
 * the same bank account. With the flag off this does nothing, so the Connect
 * flows behave exactly as before.
 */
export async function checkPayoutAccount(
  admin: SupabaseClient,
  stripe: Stripe,
  userId: string,
  accountId: string,
  config: SettlementConfig,
): Promise<void> {
  if (!config.receipt_model_enabled) return;
  let fingerprint: string | null = null;
  try {
    const list = await stripe.accounts.listExternalAccounts(accountId, { object: "bank_account", limit: 10 });
    const banks = (list.data ?? []) as Array<{ fingerprint?: string | null; default_for_currency?: boolean | null }>;
    fingerprint = (banks.find((b) => b.default_for_currency) ?? banks[0])?.fingerprint ?? null;
  } catch (err) {
    console.error("payout account fingerprint read failed", { user: userId, error: (err as Error).message });
    return;
  }
  if (!fingerprint) return;
  const { error: updateError } = await admin.from("profile_settlement_private")
    .upsert({ user_id: userId, payout_bank_fingerprint: fingerprint, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (updateError) console.error("payout_bank_fingerprint update failed", { user: userId, error: updateError.message });
  const { data: same, error } = await admin.from("profile_settlement_private")
    .select("user_id")
    .eq("payout_bank_fingerprint", fingerprint)
    .neq("user_id", userId)
    .limit(100);
  if (error) {
    console.error("blocked fingerprint lookup failed", { user: userId, error: error.message });
    return;
  }
  const others = ((same ?? []) as Array<{ user_id: string }>).map((r) => r.user_id);
  let count = 0;
  if (others.length > 0) {
    const { count: blocked, error: blockedError } = await admin.from("profiles")
      .select("user_id", { count: "exact", head: true })
      .in("user_id", others)
      .not("blocked_at", "is", null);
    if (blockedError) {
      console.error("blocked fingerprint lookup failed", { user: userId, error: blockedError.message });
      return;
    }
    count = blocked ?? 0;
  }
  if (count) {
    throw new ApiError("payout_account_blocked", 403,
      `Dieses Auszahlungskonto können wir nicht verwenden. Schreib uns an ${supportEmail()}.`);
  }
}
