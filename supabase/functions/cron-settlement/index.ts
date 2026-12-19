// Every 10 minutes ('3-59/10 * * * *'): the timers of the receipt settlement
// (spec E.1, B.2, B.3 #2/#9/#11, N.3, E.5). Works only on ride_settlements
// rows, so with receipt_model_enabled = false (no receipt rides) every run is
// empty. Each step is safe to repeat: transitions are guarded in SQL, mails
// are sent once (ride_group_events markers), slots are claimed once.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, handler, json, requireCronSecret } from "../_shared/http.ts";
import { type GroupContext, loadGroup } from "../_shared/rides.ts";
import { enqueueEmail, settlementTemplates } from "../_shared/emails.ts";
import { isOptionalMail } from "../_shared/account.ts";
import { type Stripe, stripeClient } from "../_shared/stripe.ts";
import { type SettlementConfig } from "../_shared/settlement.ts";
import {
  adminAlert,
  adminAlertAddress,
  adminSettlementUrl,
  deadlineLabel,
  emailsOf,
  HELD_PAYMENT_STATUSES,
  heldBookings,
  loadSettlement,
  loadSettlementConfig,
  markOnce,
  receiptGroup,
  type SettlementRow,
  transition,
  unmark,
} from "../_shared/settlement-io.ts";
import { alertVoidOnLiveRide, initiatorSignals, noReceiptCents, runBackstop, startHold } from "../_shared/settlement-flow.ts";
import {
  digestSlot,
  nightlySlot,
  type OpenReviewItem,
  overdueReviewItems,
  planTick,
  REVIEW_ALERT_HOURS,
  type TickAction,
} from "../_shared/settlement-cron.ts";
import { runTopupTick } from "../_shared/settlement-topup-cron.ts";
import { reconcileRecentTopups } from "../_shared/reconcile-settlement.ts";

const BATCH = 2000;
const CHARGEBACK_ALERT_DAYS = 7;
const OPEN_FOR_DIGEST = ["in_review", "escalated", "no_receipt_hold", "resubmit_requested", "extracting"];

interface Counters {
  activated: number;
  nudged: number;
  witness_prompted: number;
  reminded_1: number;
  reminded_2: number;
  held: number;
  backstop_decided: number;
  resubmit_expired: number;
  alerts: number;
  extraction_dispatched: number;
  reconciliation_mismatches: number;
  errors: number;
  /** democratic settlement: open top-ups (reminders, defaults, late payments) */
  topups_checked: number;
  topup_reminders: number;
  topup_defaults: number;
  topup_transfers: number;
  topup_errors: number;
}

serve(handler(async (req) => {
  const admin = adminClient();
  await requireCronSecret(req, admin);
  const config = await loadSettlementConfig(admin, 0);
  const now = new Date();
  const counters: Counters = {
    activated: 0, nudged: 0, witness_prompted: 0, reminded_1: 0, reminded_2: 0, held: 0, backstop_decided: 0,
    resubmit_expired: 0, alerts: 0, extraction_dispatched: 0, reconciliation_mismatches: 0, errors: 0,
    topups_checked: 0, topup_reminders: 0, topup_defaults: 0, topup_transfers: 0, topup_errors: 0,
  };

  const { data, error } = await admin.from("ride_settlements").select("*")
    .not("status", "in", "(settled,void)").order("receipt_due_at", { ascending: true }).limit(BATCH);
  if (error) throw new Error(`ride_settlements read failed: ${error.message}`);
  let stripe: Stripe | null = null;
  const lazyStripe = async () => (stripe ??= await stripeClient());
  const waits = await openMoneyWaitsByRide(admin, ((data ?? []) as SettlementRow[])
    .filter((r) => r.status === "executing").map((r) => r.ride_group_id));

  for (const row of (data ?? []) as SettlementRow[]) {
    try {
      await tick(admin, lazyStripe, row, now, config, counters, waits.get(row.ride_group_id));
    } catch (err) {
      counters.errors++;
      console.error("cron-settlement: ride failed", { ride: row.ride_group_id, error: (err as Error).message });
    }
  }

  // D2.D2: reminders, defaults (+ advance) and late payments of top-ups.
  try {
    Object.assign(counters, await runTopupTick(admin, lazyStripe, now));
  } catch (err) {
    counters.errors++;
    console.error("cron-settlement: top-up tick failed", { error: (err as Error).message });
  }
  await reviewItemAlerts(admin, now, counters).catch((err) => console.error("cron-settlement: review item alerts failed", err));
  await refundAlerts(admin, counters).catch((err) => console.error("cron-settlement: refund alerts failed", err));
  await voidOnLiveRides(admin, now, counters).catch((err) => console.error("cron-settlement: void sweep failed", err));
  await digest(admin, now, config).catch((err) => console.error("cron-settlement: digest failed", err));
  await nightly(admin, now, counters, lazyStripe).catch((err) => console.error("cron-settlement: nightly failed", err));
  if (config.ai_extraction_enabled && config.ai_provider) {
    counters.extraction_dispatched = await dispatchExtraction(admin, req.headers.get("x-cron-secret") ?? "")
      .catch(() => 0);
  }
  return json(counters);
}));

/**
 * Open money_waits of executing rides (payout decoupling): the latest
 * expected date moves the stuck rule, the count goes into its alert. A failed
 * read only loses that context (logged).
 */
async function openMoneyWaitsByRide(
  admin: SupabaseClient,
  rideIds: string[],
): Promise<Map<string, { count: number; until: string | null }>> {
  const out = new Map<string, { count: number; until: string | null }>();
  if (rideIds.length === 0) return out;
  const { data, error } = await admin.from("money_waits").select("ride_group_id, expected_at")
    .in("ride_group_id", rideIds).is("resolved_at", null);
  if (error) {
    console.error("cron-settlement: money_waits read failed", { error: error.message });
    return out;
  }
  for (const w of (data ?? []) as Array<{ ride_group_id: string; expected_at: string | null }>) {
    const cur = out.get(w.ride_group_id) ?? { count: 0, until: null };
    cur.count++;
    if (w.expected_at && (!cur.until || w.expected_at > cur.until)) cur.until = w.expected_at;
    out.set(w.ride_group_id, cur);
  }
  return out;
}

async function tick(
  admin: SupabaseClient,
  getStripe: () => Promise<Stripe>,
  first: SettlementRow,
  now: Date,
  config: SettlementConfig,
  counters: Counters,
  moneyWaits?: { count: number; until: string | null },
): Promise<void> {
  const ctx = await loadGroup(admin, first.ride_group_id);
  const { group, durationMin } = receiptGroup(ctx);
  let flightEstimates: Array<string | null> = [];
  if (group.direction === "from_hub" && ["pending_ride", "awaiting_receipt"].includes(first.status)) {
    const { data } = await admin.from("memberships").select("flight_estimated_at")
      .eq("ride_group_id", group.id).eq("status", "active");
    flightEstimates = (data ?? []).map((m: { flight_estimated_at: string | null }) => m.flight_estimated_at);
  }
  const bookings = await heldBookings(admin, group.id);
  const held = bookings.filter((b) => HELD_PAYMENT_STATUSES.includes(b.payment_status));
  const actions = planTick({
    rideId: group.id,
    status: first.status,
    rideStatus: group.status,
    direction: group.direction,
    departureAt: group.departure_at,
    effectiveDepartureAt: first.effective_departure_at,
    durationMin,
    receiptDueAt: first.receipt_due_at,
    receiptsCount: first.receipts_count,
    escalationReasons: first.escalation_reasons,
    decision: first.decision,
    decidedAt: first.decided_at,
    submittedAt: first.submitted_at,
    riderNotifiedAt: first.rider_notified_at,
    holdBackstopAt: first.hold_backstop_at,
    settleDueAt: first.settle_due_at,
    executionStartedAt: first.execution_started_at,
    topupsOpenUntil: first.topups_open_until ?? null,
    moneyWaitUntil: moneyWaits?.until ?? null,
    flightEstimates,
    heldRiders: held.length,
  }, now, config);

  let settlement = first;
  const reload = async () => {
    settlement = (await loadSettlement(admin, group.id)) ?? settlement;
  };
  for (const action of actions) {
    await act(admin, getStripe, ctx, settlement, action, config, counters, held.filter((b) => b.kind === "active").map((b) => b.user_id),
      moneyWaits?.count ?? 0);
    if (["update_departure", "activate", "hold"].includes(action.kind)) await reload();
  }
}

async function act(
  admin: SupabaseClient,
  getStripe: () => Promise<Stripe>,
  ctx: GroupContext,
  settlement: SettlementRow,
  action: TickAction,
  config: SettlementConfig,
  counters: Counters,
  activeRiders: string[],
  waitingItems = 0,
): Promise<void> {
  const rideId = ctx.group.id;
  const initiatorId = ctx.group.initiator_id;
  switch (action.kind) {
    case "update_departure": {
      await transition(admin, rideId, [settlement.status], settlement.status, {
        effective_departure_at: action.effectiveDepartureAt, receipt_due_at: action.receiptDueAt,
      }, { kind: "cron" });
      return;
    }
    case "activate": {
      const result = await transition(admin, rideId, ["pending_ride"], "awaiting_receipt", {}, { kind: "cron" });
      if (result.applied) counters.activated++;
      return;
    }
    case "nudge": {
      if (await sendOnce(admin, rideId, "receipt_nudge", [initiatorId],
        () => settlementTemplates.receipt_nudge(ctx.emailCtx, rideId), "receipt_nudge")) counters.nudged++;
      return;
    }
    case "witness_prompt": {
      if (activeRiders.length === 0) return;
      if (await sendOnce(admin, rideId, "witness_prompt", activeRiders,
        () => settlementTemplates.witness_prompt(ctx.emailCtx, rideId), "witness_prompt")) counters.witness_prompted++;
      return;
    }
    case "reminder": {
      const signals = await initiatorSignals(admin, initiatorId, rideId).catch(() => null);
      const fnr = noReceiptCents(settlement, signals, config);
      const sent = await sendOnce(admin, rideId, `receipt_reminder_${action.n}`, [initiatorId],
        () => settlementTemplates.receipt_reminder(ctx.emailCtx, rideId, action.n, fnr, deadlineLabel(settlement.receipt_due_at) ?? ""),
        `receipt_reminder_${action.n}`);
      if (sent) {
        if (action.n === 1) counters.reminded_1++;
        else counters.reminded_2++;
      }
      return;
    }
    case "hold": {
      if (await startHold(admin, ctx, settlement, action.from, config)) {
        if (action.from === "resubmit_requested") counters.resubmit_expired++;
        else counters.held++;
      }
      return;
    }
    case "backstop": {
      const { group } = receiptGroup(ctx);
      const outcome = await runBackstop(admin, await getStripe(), ctx, group, settlement, config);
      if (outcome !== "skipped") counters.backstop_decided++;
      return;
    }
    case "urgent": {
      if (await markOnce(admin, rideId, `settlement_urgent:${action.deadline}`)) {
        await adminAlert(admin, "deadline_soon", [
          `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: noch nicht entschieden (${settlement.status}).`,
          `Frist: ${deadlineLabel(action.deadline)}.`,
        ], rideId);
        counters.alerts++;
      }
      return;
    }
    case "settle_due_missing": {
      if (await markOnce(admin, rideId, `settlement_due_missing:${settlement.decided_at}`)) {
        await adminAlert(admin, "notice_not_sent", [
          `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: freigegeben, aber ohne Abrechnungstermin.`,
          "Die Mitfahrer haben den freigegebenen Betrag nicht bestätigt bekommen. Mail-Warteschlange prüfen oder sie anders informieren und „anders informiert“ setzen.",
        ], rideId);
        counters.alerts++;
      }
      return;
    }
    case "notice_missing": {
      if (await markOnce(admin, rideId, `settlement_notice_missing:${settlement.submitted_at ?? settlement.decided_at}`)) {
        await adminAlert(admin, "notice_not_sent", [
          `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: die Mail an die Mitfahrer ist seit 6 Stunden nicht verschickt.`,
          "Ohne Mitteilung startet keine Frist und es wird nicht abgerechnet. Mail-Warteschlange prüfen oder die Mitfahrer anders informieren.",
        ], rideId);
        counters.alerts++;
      }
      return;
    }
    case "review_overdue": {
      // AGB § 6 Abs. 4: every receipt is reviewed by a person; 48 hours
      // without a decision alerts once per submission.
      if (await markOnce(admin, rideId, `settlement_review_overdue:${action.since}`)) {
        await adminAlert(admin, "review_overdue", [
          `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: Beleg seit ${REVIEW_ALERT_HOURS} Stunden ohne Entscheidung (${settlement.status}).`,
          `Eingereicht: ${deadlineLabel(action.since)}. Bitte jetzt prüfen.`,
        ], rideId);
        counters.alerts++;
      }
      return;
    }
    case "settlement_deadline": {
      // AGB § 5 Abs. 7, § 7 Abs. 3: refunds and the payout at the latest 14
      // days after departure. A receipt still in review moves to escalated.
      if (action.escalate) {
        await transition(admin, rideId, ["in_review", "extracting"], "escalated", {
          add_escalation_reasons: ["settlement_deadline"],
        }, { kind: "cron" });
      }
      if (await markOnce(admin, rideId, "settlement_deadline_14d")) {
        await adminAlert(admin, "settlement_deadline", [
          `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: noch nicht abgerechnet (${settlement.status}).`,
          `Erstattungen und Auszahlung müssen spätestens am ${deadlineLabel(action.deadline)} veranlasst sein (AGB § 5 Abs. 7, § 7 Abs. 3). Bitte heute entscheiden.`,
        ], rideId);
        counters.alerts++;
      }
      return;
    }
    case "stuck_executing": {
      if (await markOnce(admin, rideId, `settlement_stuck:${settlement.execution_started_at}`)) {
        await adminAlert(admin, "stuck_executing", [
          `Fahrt ${ctx.routeName}, ${ctx.emailCtx.departureLabel}: die Abrechnung läuft seit über 24 Stunden.` +
            (waitingItems > 0 ? ` ${waitingItems} Posten warten auf Plattform-Guthaben (siehe /admin, Belege).` : ""),
        ], rideId);
        counters.alerts++;
      }
      return;
    }
  }
}

/**
 * One mail per marker; the marker is removed again when nothing could be
 * queued because the queue refused it (enqueue_email failed), so the next run
 * retries. enqueueEmail returns false (it does not throw) for a queue error
 * and for an optional label the recipient switched off; only the first counts
 * as a failure. A witness_prompt nobody wants keeps its marker.
 */
async function sendOnce(
  admin: SupabaseClient,
  rideId: string,
  marker: string,
  userIds: string[],
  render: () => ReturnType<typeof settlementTemplates.receipt_nudge>,
  label: string,
): Promise<boolean> {
  if (!(await markOnce(admin, rideId, marker))) return false;
  let queued = 0;
  let failed = 0;
  try {
    const people = await emailsOf(admin, userIds);
    for (const id of userIds) {
      const to = people.get(id)?.email;
      if (!to) continue;
      // userId: an optional label (witness_prompt) honours the recipient's opt-out
      if (await enqueueEmail(admin, to, render(), label, { userId: id })) queued++;
      else if (!isOptionalMail(label)) failed++;
    }
  } catch (err) {
    await unmark(admin, rideId, marker);
    throw err;
  }
  if (queued === 0 && failed > 0) {
    console.warn("settlement mail not queued, marker released for the next run", { ride: rideId, label });
    await unmark(admin, rideId, marker);
  }
  return queued > 0;
}

/**
 * AGB § 6 Abs. 6, § 9 Abs. 2: open objections (also after the settlement) and
 * reports of a person (not a bank's chargeback) without a decision for 48
 * hours: one admin alert per item. Both hold the settlement until decided.
 */
async function reviewItemAlerts(admin: SupabaseClient, now: Date, counters: Counters): Promise<void> {
  const before = new Date(now.getTime() - REVIEW_ALERT_HOURS * 3_600_000).toISOString();
  const [objections, reports] = await Promise.all([
    admin.from("receipt_objections").select("id, ride_group_id, created_at, phase")
      .eq("status", "open").lte("created_at", before).order("created_at").limit(200),
    admin.from("disputes").select("id, ride_group_id, created_at")
      .eq("status", "open").eq("source", "user").lte("created_at", before).order("created_at").limit(200),
  ]);
  if (objections.error) throw new Error(`receipt_objections read failed: ${objections.error.message}`);
  if (reports.error) throw new Error(`disputes read failed: ${reports.error.message}`);
  const items: OpenReviewItem[] = [
    ...((objections.data ?? []) as Array<{ id: string; ride_group_id: string; created_at: string }>)
      .map((o) => ({ kind: "objection" as const, id: o.id, rideId: o.ride_group_id, createdAt: o.created_at })),
    ...((reports.data ?? []) as Array<{ id: string; ride_group_id: string; created_at: string }>)
      .map((d) => ({ kind: "report" as const, id: d.id, rideId: d.ride_group_id, createdAt: d.created_at })),
  ];
  for (const item of overdueReviewItems(items, now)) {
    if (!(await markOnce(admin, item.rideId, `review_overdue:${item.kind}:${item.id}`))) continue;
    const what = item.kind === "objection" ? "Ein Einspruch zum Beleg" : "Eine Meldung zur Fahrt";
    await adminAlert(admin, "review_overdue", [
      `${what} ist seit ${REVIEW_ALERT_HOURS} Stunden offen (seit ${deadlineLabel(item.createdAt)}).`,
      "Die Abrechnung und die Auszahlung der Fahrt warten, bis entschieden ist. In der Regel entscheiden wir innerhalb von 5 Werktagen.",
    ], item.rideId);
    counters.alerts++;
  }
}

/** Refunds failed/canceled, and chargebacks blocking a refund for more than 7 days (B.2, C.4). */
async function refundAlerts(admin: SupabaseClient, counters: Counters): Promise<void> {
  const { data } = await admin.from("payments")
    .select("id, ride_group_id, settlement_refund_status, settlement_refund_cents, last_refund_event_at, updated_at")
    .in("settlement_refund_status", ["failed", "canceled", "blocked_chargeback"]).limit(500);
  const cutoff = Date.now() - CHARGEBACK_ALERT_DAYS * 86_400_000;
  for (const p of (data ?? []) as Array<{
    id: string; ride_group_id: string; settlement_refund_status: string; settlement_refund_cents: number | null;
    last_refund_event_at: string | null; updated_at: string | null;
  }>) {
    const blocked = p.settlement_refund_status === "blocked_chargeback";
    if (blocked && Date.parse(p.last_refund_event_at ?? p.updated_at ?? new Date().toISOString()) > cutoff) continue;
    if (!(await markOnce(admin, p.ride_group_id, `settlement_refund_alert:${p.id}:${p.settlement_refund_status}`))) continue;
    await adminAlert(admin, blocked ? "blocked_chargeback" : "refund_failed", [
      blocked
        ? `Eine Erstattung (${((p.settlement_refund_cents ?? 0) / 100).toFixed(2)} EUR) wartet seit über 7 Tagen auf eine Kartenrückbuchung.`
        : `Eine Erstattung (${((p.settlement_refund_cents ?? 0) / 100).toFixed(2)} EUR) ist ${p.settlement_refund_status === "failed" ? "fehlgeschlagen" : "abgebrochen"}. Bitte von Hand erstatten und als manuell bezahlt markieren.`,
      `Zahlung ${p.id}.`,
    ], p.ride_group_id);
    counters.alerts++;
  }
}

/**
 * B.5 safety net: a settlement voided more than an hour ago whose ride is
 * neither cancelled nor completed holds the riders' money with no process to
 * release it (a dissolve refused after the void). One alert per ride.
 */
async function voidOnLiveRides(admin: SupabaseClient, now: Date, counters: Counters): Promise<void> {
  const { data, error } = await admin.from("ride_settlements").select("ride_group_id, updated_at")
    .eq("status", "void")
    .gte("updated_at", new Date(now.getTime() - 14 * 86_400_000).toISOString())
    .lte("updated_at", new Date(now.getTime() - 3_600_000).toISOString())
    .limit(500);
  if (error) throw new Error(`void settlements read failed: ${error.message}`);
  const ids = ((data ?? []) as Array<{ ride_group_id: string }>).map((r) => r.ride_group_id);
  if (ids.length === 0) return;
  const { data: rides, error: ridesError } = await admin.from("ride_groups").select("id, status")
    .in("id", ids).not("status", "in", "(cancelled,completed)");
  if (ridesError) throw new Error(`ride_groups read failed: ${ridesError.message}`);
  for (const r of (rides ?? []) as Array<{ id: string; status: string }>) {
    if (await alertVoidOnLiveRide(admin, r.id, r.status)) counters.alerts++;
  }
}

/** B.2 admin digest at 08:00, 13:00, 19:00 Europe/Berlin, once per slot, only if something is open. */
async function digest(admin: SupabaseClient, now: Date, config: SettlementConfig): Promise<void> {
  const slot = digestSlot(now, config.admin_digest_hours);
  if (!slot || !adminAlertAddress()) return;
  const { data: claimed, error } = await admin.rpc("settlement_claim_slot", { p_key: "settlement_admin_digest", p_slot: slot });
  if (error || !claimed) return;
  const { data } = await admin.from("ride_settlements")
    .select("ride_group_id, status, settle_due_at, hold_backstop_at, receipt_due_at, submitted_at")
    .in("status", OPEN_FOR_DIGEST).limit(1000);
  const rows = (data ?? []) as Array<{
    ride_group_id: string; status: string; settle_due_at: string | null; hold_backstop_at: string | null;
    receipt_due_at: string; submitted_at: string | null;
  }>;
  if (rows.length === 0) return;
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const due = (r: typeof rows[number]) => r.settle_due_at ?? r.hold_backstop_at ?? r.submitted_at ?? r.receipt_due_at;
  const oldest = rows.sort((a, b) => Date.parse(due(a)) - Date.parse(due(b))).slice(0, 10).map((r) => ({
    label: `Fahrt ${r.ride_group_id.slice(0, 8)}`, status: r.status, due: deadlineLabel(r.settle_due_at ?? r.hold_backstop_at),
  }));
  await enqueueEmail(admin, adminAlertAddress()!, settlementTemplates.admin_settlement_digest(counts, oldest, adminSettlementUrl()),
    "admin_settlement_digest");
}

/** 03:xx Europe/Berlin: route statistics and a reconciliation sample (D.6). */
async function nightly(admin: SupabaseClient, now: Date, counters: Counters, getStripe: () => Promise<Stripe>): Promise<void> {
  const slot = nightlySlot(now);
  if (!slot) return;
  const { data: claimed, error } = await admin.rpc("settlement_claim_slot", { p_key: "settlement_nightly", p_slot: slot });
  if (error || !claimed) return;
  const { error: statsError } = await admin.rpc("refresh_route_fare_stats");
  if (statsError) console.error("cron-settlement: refresh_route_fare_stats failed", { error: statsError.message });

  const since = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  const { data } = await admin.from("settlement_reconciliation")
    .select("payment_id, ride_group_id, identity_ok, final_share_cents, transferred_cents, payment_status")
    .eq("settlement_status", "settled").gte("settled_at", since).limit(500);
  for (const r of (data ?? []) as Array<{
    payment_id: string; ride_group_id: string; identity_ok: boolean | null; final_share_cents: number;
    transferred_cents: number; payment_status: string;
  }>) {
    if (r.identity_ok === true) continue;
    counters.reconciliation_mismatches++;
    if (await markOnce(admin, r.ride_group_id, `settlement_reconciliation:${r.payment_id}`)) {
      await adminAlert(admin, "other", [
        `Abrechnung passt nicht auf: Zahlung ${r.payment_id} (Anteil + Gebühr + Erstattung ergibt nicht den gezahlten Betrag).`,
      ], r.ride_group_id);
      counters.alerts++;
    }
  }

  // D.9: top-ups touched in the last 7 days against Stripe (PI, refunds) and
  // their transfers; the report alerts on drift itself.
  try {
    const { count } = await admin.from("settlement_topups").select("id", { count: "exact", head: true });
    if ((count ?? 0) > 0) {
      const report = await reconcileRecentTopups(admin, await getStripe(), { now });
      counters.reconciliation_mismatches += report.mismatches.length;
    }
  } catch (err) {
    console.error("cron-settlement: top-up reconciliation failed", { error: (err as Error).message });
  }
}

/** Phase 3: hand rides in 'extracting' to extract-receipt (off at launch). */
async function dispatchExtraction(admin: SupabaseClient, cronSecret: string): Promise<number> {
  const { data } = await admin.from("ride_settlements").select("ride_group_id").eq("status", "extracting").limit(20);
  let n = 0;
  for (const row of (data ?? []) as Array<{ ride_group_id: string }>) {
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/extract-receipt`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-cron-secret": cronSecret },
      body: JSON.stringify({ ride_group_id: row.ride_group_id }),
    }).catch(() => null);
    if (res?.ok) n++;
    await res?.body?.cancel();
  }
  return n;
}
