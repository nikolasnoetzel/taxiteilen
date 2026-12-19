// Democratic settlement (rules version 2): what happens to a top-up after the
// off-session attempt (D2.D2 steps 3 to 6). Shared by cron-payout (executing
// rides, runTopupsForRide) and cron-settlement (every 10 min, runTopupTick:
// reminders, defaults, late payments on settled rides).
//
//   planTopupTick  pure: the next actions of one top-up (unit-tested)
//   topupStep      runs them under the per-top-up lease (amendment 4)
//
// Imported by the Vitest suite: only TYPES from ./stripe.ts, no Deno globals.
import type { Stripe } from "./stripe.ts";
import {
  type TopupStatus,
  type TopupTransferRow,
  topupResolvedForInitiator,
  topupTransferredCents,
} from "./settlement.ts";
import { departureLabel } from "./emails.ts";
import { loadGroup, loadProfiles } from "./rides.ts";
import { type Admin, claimMarker, markersWithPrefix, releaseMarker, sendMoneyAlert, sendOnce } from "./stripe-settlement-notify.ts";
import { recordWarning } from "./sanctions.ts";
import {
  bumpTopupsOpenUntil,
  chargeTopupOffSession,
  type ChargeContext,
  DEFAULT_TOPUP_CONFIG,
  endMandate,
  loadTopupConfig,
  readTopup,
  recordTopupIntent,
  sendTopupMail,
  setTopupStatus,
  topupChargeBlocker,
  type TopupConfig,
  topupDueAt,
  type TopupRow,
  transferTopupPart,
  withTopupLease,
} from "./stripe-topup.ts";

/** Top-ups per cron-settlement run. */
export const TOPUP_TICK_BATCH = 50;
/** Mandates ended per cron-settlement run (amendment 15 sweep). */
export const MANDATE_SWEEP_BATCH = 50;

const DAY = 86_400_000;

export type TopupTickAction =
  | "reminder_1"
  | "reminder_2"
  | "default"
  | "advance"
  | "transfer_share"
  | "transfer_waive"
  | "restart_deadline";

export interface TopupTickInput {
  status: TopupStatus;
  action_required_at: string | null;
  due_at: string | null;
  reminders_sent: number;
  dispute_status: "none" | "open" | "won" | "lost";
  share_cents: number;
  /** expires_at of an open Checkout session of this top-up (amendment 10) */
  checkoutOpenUntil?: string | null;
  /** advance budget used up, shortfall recorded: no further advance attempts */
  advance_shortfall_cents?: number | null;
  /**
   * AGB § 5 Abs. 10: what holds the payment deadline now (topupChargeBlocker:
   * an open objection, report or chargeback on the ride), else null.
   */
  blocker?: string | null;
  /** AGB § 5 Abs. 10: something held the deadline since action_required_at and is decided now: it starts anew. */
  deadlineHeld?: boolean;
}

function ms(v: string | null | undefined): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * D2.D2 planTopupTick. action_required: nothing while an objection, report or
 * chargeback on the ride is open (AGB § 5 Abs. 10, the same blockers as the
 * charge: no reminder, no default, no warning), a new deadline once it is
 * decided, else the default at max(due_at, open session expiry), else the
 * highest reminder that is due and not sent.
 * defaulted (or a lost dispute): the advance while share is owed and none was
 * made. succeeded: the share (minus an advance already paid). waived: the
 * platform pays the rest.
 */
export function planTopupTick(
  row: TopupTickInput,
  transfers: readonly TopupTransferRow[],
  now: Date,
  config: Pick<TopupConfig, "reminderDays" | "advanceEnabled"> = DEFAULT_TOPUP_CONFIG,
): TopupTickAction[] {
  const t = now.getTime();
  const owed = Math.max(0, row.share_cents - topupTransferredCents(transfers));
  const advanceMade = transfers.some((x) => x.kind === "advance" && (x.status === "paid" || x.status === "pending"));
  switch (row.status) {
    case "action_required": {
      if (row.blocker) return [];
      if (row.deadlineHeld) return ["restart_deadline"];
      const due = ms(row.due_at);
      const session = ms(row.checkoutOpenUntil ?? null);
      if (due != null && t >= Math.max(due, session ?? 0)) return ["default"];
      const start = ms(row.action_required_at);
      if (start == null) return [];
      const days = config.reminderDays;
      for (let n = Math.min(days.length, 2); n >= 1; n--) {
        if (row.reminders_sent < n && t >= start + days[n - 1] * DAY) return [n === 2 ? "reminder_2" : "reminder_1"];
      }
      return [];
    }
    case "defaulted":
      return owed > 0 && config.advanceEnabled && !advanceMade && row.advance_shortfall_cents == null ? ["advance"] : [];
    case "succeeded":
      if (row.dispute_status === "open" || owed <= 0) return [];
      if (row.dispute_status === "lost") {
        return config.advanceEnabled && !advanceMade && row.advance_shortfall_cents == null ? ["advance"] : [];
      }
      return ["transfer_share"];
    case "waived":
      return owed > 0 ? ["transfer_waive"] : [];
    default:
      return [];
  }
}

export async function readTopupTransfers(admin: Admin, topupIds: string[]): Promise<Map<string, TopupTransferRow[]>> {
  const out = new Map<string, TopupTransferRow[]>();
  if (topupIds.length === 0) return out;
  const { data, error } = await admin.from("settlement_topup_transfers").select("topup_id, kind, amount_cents, status")
    .in("topup_id", topupIds);
  if (error) throw new Error(`settlement_topup_transfers read failed: ${error.message}`);
  for (const r of (data ?? []) as Array<TopupTransferRow & { topup_id: string }>) {
    const list = out.get(r.topup_id) ?? [];
    list.push(r);
    out.set(r.topup_id, list);
  }
  return out;
}

/**
 * The initiator's Connect account when money may go to them now, else null:
 * not blocked, onboarding complete (mirrored), no open P8 dispute on the ride.
 * cron-payout checked the live Connect status for the base transfers already.
 */
export async function topupDestination(admin: Admin, rideId: string): Promise<string | null> {
  const { data: ride } = await admin.from("ride_groups").select("initiator_id").eq("id", rideId).maybeSingle();
  const initiatorId = (ride as { initiator_id: string } | null)?.initiator_id;
  if (!initiatorId) return null;
  const profiles = await loadProfiles(admin, [initiatorId]);
  const p = profiles.get(initiatorId);
  if (!p || p.blocked_at || !p.stripe_connect_account_id || !p.stripe_connect_onboarding_complete) return null;
  const { count } = await admin.from("disputes").select("id", { count: "exact", head: true })
    .eq("ride_group_id", rideId).eq("status", "open");
  if ((count ?? 0) > 0) return null;
  return p.stripe_connect_account_id;
}

/** Marker while an open objection, report or chargeback holds the payment deadline of this top-up (AGB § 5 Abs. 10). */
export function topupHeldMarker(topupId: string): string {
  return `topup_held:${topupId}`;
}

/**
 * AGB § 5 Abs. 10: while an objection, a report or a chargeback on the ride is
 * open, the payment deadline of an action_required top-up does not run (the
 * same blockers as the charge, topupChargeBlocker); it starts anew once that
 * is decided. blocker: what holds it now (a marker remembers it). held:
 * nothing holds it any more, but something did since action_required_at (the
 * marker, or a report or objection resolved since then, also one opened and
 * decided between two ticks).
 */
export async function topupDeadlineHold(
  admin: Admin,
  topup: Pick<TopupRow, "id" | "payment_id" | "ride_group_id" | "dispute_status" | "action_required_at">,
): Promise<{ blocker: string | null; held: boolean }> {
  const blocker = await topupChargeBlocker(admin, topup);
  const marker = topupHeldMarker(topup.id);
  if (blocker) {
    await claimMarker(admin, topup.ride_group_id, marker);
    return { blocker, held: false };
  }
  if ((await markersWithPrefix(admin, topup.ride_group_id, marker)).has(marker)) return { blocker: null, held: true };
  const since = topup.action_required_at;
  if (!since) return { blocker: null, held: false };
  for (const table of ["disputes", "receipt_objections"]) {
    const { count, error } = await admin.from(table).select("id", { count: "exact", head: true })
      .eq("ride_group_id", topup.ride_group_id).gt("resolved_at", since);
    if (error) throw new Error(`${table} read failed (${topup.ride_group_id}): ${error.message}`);
    if ((count ?? 0) > 0) return { blocker: null, held: true };
  }
  return { blocker: null, held: false };
}

/**
 * AGB § 5 Abs. 10: the decision is made, the deadline starts anew from now
 * (payment days, reminders after 2 and 6 days again) and the rider gets the
 * new date. The held marker goes once the new deadline is written.
 */
async function restartTopupDeadline(admin: Admin, topup: TopupRow, ctx: TopupStepContext): Promise<boolean> {
  const due = topupDueAt(ctx.now, ctx.config.paymentDays);
  const res = await setTopupStatus(admin, topup.id, "action_required", {
    action_required_at: ctx.now.toISOString(), due_at: due, reminders_sent: 0,
  }, { kind: "cron" });
  if (!res.applied) return false;
  await releaseMarker(admin, topup.ride_group_id, topupHeldMarker(topup.id));
  await bumpTopupsOpenUntil(admin, topup.ride_group_id, due);
  await sendTopupMail(admin, topup, `topup_deadline_restarted:${topup.id}:${Date.parse(due)}`, "topup_deadline_restarted",
    (c) => [c, topup.id, topup.amount_cents, departureLabel(due)]);
  return true;
}

export interface TopupStepContext {
  config: TopupConfig;
  now: Date;
  /** initiator account, or null while transfers wait */
  destination: string | null;
  /** the ride is settled already: a transfer now is a late payout (mail) */
  late?: boolean;
}

export interface TopupStepResult {
  actions: TopupTickAction[];
  transferredCents: number;
}

/** Open Checkout session first (amendment 10): complete -> record, open -> expire. False when it must wait. */
async function settleOpenCheckout(admin: Admin, stripe: Stripe, topup: TopupRow): Promise<"clear" | "paid" | "wait"> {
  if (!topup.stripe_checkout_session_id) return "clear";
  const session = await stripe.checkout.sessions.retrieve(topup.stripe_checkout_session_id, { expand: ["payment_intent"] });
  if (session.status === "complete") {
    const pi = session.payment_intent as Stripe.PaymentIntent | string | null;
    const intent = typeof pi === "string" ? await stripe.paymentIntents.retrieve(pi) : pi;
    if (intent) await recordTopupIntent(admin, topup, intent);
    return "paid";
  }
  if (session.status === "open") {
    const expired = await stripe.checkout.sessions.expire(session.id);
    if (expired.status !== "expired") return "wait";
  }
  await setTopupStatus(admin, topup.id, topup.status, { stripe_checkout_session_id: null }, { kind: "cron" });
  return "clear";
}

async function defaultTopup(admin: Admin, stripe: Stripe, topup: TopupRow, ctx: TopupStepContext): Promise<boolean> {
  const open = await settleOpenCheckout(admin, stripe, topup);
  if (open !== "clear") return false;
  const res = await setTopupStatus(admin, topup.id, "defaulted", { defaulted_at: ctx.now.toISOString() }, { kind: "cron" });
  if (!res.applied) return false;
  // No strike when the rider never got the amount notice before the charge
  // (failure_code not_notified): the link mail was the first notice.
  // The warning (AGB § 12 Abs. 1 Buchstabe c, once per ride) comes with its
  // own mail; a ban it starts dissolves the rider's future rides as initiator.
  const strike = ctx.config.strike && topup.failure_code !== "not_notified";
  if (strike) {
    await recordWarning(admin, { userId: topup.user_id, rideGroupId: topup.ride_group_id, reason: "topup_unpaid", automated: true, stripe });
  }
  await sendTopupMail(admin, topup, `topup_defaulted:${topup.id}`, "topup_defaulted_rider",
    (c) => [c, topup.id, topup.amount_cents, strike]);
  await sendMoneyAlert(admin, "topup_defaulted", {
    rideId: topup.ride_group_id, paymentId: topup.payment_id,
    detail: `Nachbelastung ${topup.amount_cents} Cent nach Fristablauf nicht bezahlt. ` +
      (ctx.config.advanceEnabled ? "Vorschuss an die Initiator:in im Rahmen des Budgets." : "Vorschuss ausgeschaltet.") +
      (topup.failure_code === "not_notified" ? " Ohne vorherige Betragsmitteilung: keine Verwarnung, bitte von Hand entscheiden." : ""),
  }, { marker: `alert:topup_defaulted:${topup.id}` });
  return true;
}

/**
 * One tick of one top-up under its lease: reminders, default (+ strike, mail,
 * alert), advance, share or waiver transfer, paid mail. Never charges (that
 * is chargeTopupOffSession, only from cron-payout or an admin retry).
 */
export async function topupStep(admin: Admin, stripe: Stripe, topupId: string, ctx: TopupStepContext): Promise<TopupStepResult | null> {
  return await withTopupLease(admin, topupId, async () => {
    const result: TopupStepResult = { actions: [], transferredCents: 0 };
    let topup = await readTopup(admin, topupId);
    if (!topup) return result;
    let session: string | null = null;
    if (topup.status === "action_required" && topup.stripe_checkout_session_id) {
      try {
        const s = await stripe.checkout.sessions.retrieve(topup.stripe_checkout_session_id);
        if (s.status === "open" && s.expires_at) session = new Date(s.expires_at * 1000).toISOString();
      } catch (err) {
        console.warn("Top-up Checkout session not readable: default waits", { topup: topupId, error: (err as Error).message });
        return result;
      }
    }
    for (let round = 0; round < 3; round++) {
      const transfers = (await readTopupTransfers(admin, [topup.id])).get(topup.id) ?? [];
      const hold = topup.status === "action_required" ? await topupDeadlineHold(admin, topup) : { blocker: null, held: false };
      const actions = planTopupTick(
        { ...topup, checkoutOpenUntil: session, blocker: hold.blocker, deadlineHeld: hold.held }, transfers, ctx.now, ctx.config,
      );
      if (actions.length === 0) break;
      const action = actions[0];
      result.actions.push(action);
      if (action === "restart_deadline") {
        await restartTopupDeadline(admin, topup, ctx);
        break;
      }
      if (action === "reminder_1" || action === "reminder_2") {
        const n = action === "reminder_2" ? 2 : 1;
        const current = topup;
        await sendTopupMail(admin, current, `topup_reminder_${n}:${current.id}`, "topup_reminder",
          (c) => [c, current.id, n, current.amount_cents, departureLabel(current.due_at as string)]);
        await setTopupStatus(admin, current.id, current.status, { reminders_sent: n }, { kind: "cron" });
        break;
      }
      if (action === "default") {
        if (!(await defaultTopup(admin, stripe, topup, ctx))) break;
      } else {
        if (!ctx.destination) break;
        const kind = action === "advance" ? "advance" : action === "transfer_waive" ? "waive" : "share";
        const out = await transferTopupPart(admin, stripe, topup, kind, ctx.destination);
        if (out.outcome === "created" || out.outcome === "recovered") result.transferredCents += out.amountCents;
        // Payout decoupling, amendment 5: an advance that waits for the
        // platform balance is no "budget used up"; a reservation without
        // budget ('nothing', 0 Cent) still alerts.
        if (kind === "advance" && out.outcome === "failed") {
          // Review fix: a refused advance is retried (finish_topup_transfer
          // reset advance_shortfall_cents), the ride stays open; one alert
          // per top-up so the operator sees it.
          const f = out.failure;
          const cents = f?.amountCents ?? 0;
          const detail = f && !f.definite
            ? `Vorschuss über ${cents} Cent an die Initiator:in: Antwort von Stripe fehlt, die Reservierung bleibt offen. Bitte in Stripe prüfen, ob die Überweisung existiert.`
            : `Vorschuss über ${cents} Cent an die Initiator:in: Stripe hat die Überweisung abgelehnt (${f?.code ?? "ohne Code"}). Der nächste Lauf versucht es mit neuem Schlüssel erneut, die Fahrt bleibt bis dahin offen.`;
          await sendMoneyAlert(admin, "topup_error", {
            rideId: topup.ride_group_id, paymentId: topup.payment_id, detail,
          }, { marker: `alert:topup_advance_failed:${topup.id}` });
        }
        if (kind === "advance" && out.outcome !== "waiting" && out.outcome !== "failed") {
          const owed = topup.share_cents - topupTransferredCents(transfers);
          if (out.amountCents < owed) {
            await sendMoneyAlert(admin, "topup_advance_short", {
              rideId: topup.ride_group_id, paymentId: topup.payment_id,
              detail: `Vorschuss ${out.amountCents} von ${owed} Cent (Budget der Fahrt erschöpft). Rest trägt vorerst die Initiator:in.`,
            }, { marker: `alert:topup_advance_short:${topup.id}` });
          }
        }
        if (out.outcome === "failed" || out.outcome === "waiting" || out.outcome === "nothing") break;
      }
      topup = (await readTopup(admin, topupId)) ?? topup;
      session = null;
    }
    // Paid through the link or by hand: thank-you mail (once).
    if (topup.status === "succeeded" && (topup.paid_via === "checkout" || topup.paid_via === "out_of_band")) {
      const t = topup;
      await sendTopupMail(admin, t, `topup_paid:${t.id}`, "topup_paid_rider", (c) => [c, t.ride_group_id, t.amount_cents]);
    }
    if (ctx.late && result.transferredCents > 0) {
      await sendInitiatorTopupPayout(admin, topup.ride_group_id, result.transferredCents, `topup_payout_late:${topup.id}`);
    }
    // Amendment 15: the saved method was only for this top-up; once it is paid,
    // waived or canceled the consent "für diese Fahrt" is used up.
    if (topup.status === "succeeded" || topup.status === "waived" || topup.status === "canceled") {
      try {
        await endMandate(admin, stripe, topup.payment_id);
      } catch (err) {
        console.warn("Mandate not ended (the mandate sweep retries)", { topup: topup.id, error: (err as Error).message });
      }
    }
    return result;
  });
}

/** topup_payout_initiator once per marker. */
export async function sendInitiatorTopupPayout(admin: Admin, rideId: string, amountCents: number, marker: string): Promise<boolean> {
  if (amountCents <= 0) return true;
  const { group, emailCtx } = await loadGroup(admin, rideId);
  const initiatorId = (group as { initiator_id: string }).initiator_id;
  const to = (await loadProfiles(admin, [initiatorId])).get(initiatorId)?.email;
  if (!to) return true;
  return await sendOnce(admin, rideId, marker, to, "topup_payout_initiator", [emailCtx, rideId, amountCents]);
}

export interface RideTopupsOutcome {
  /** every top-up of the ride is resolved for the initiator (D2.D1) */
  resolved: boolean;
  charged: number;
  actionRequired: number;
  topups: TopupRow[];
}

/**
 * cron-payout, executing v2 ride: the top-up half (off-session charges of
 * 'scheduled' rows, unless the booking's charge has an open chargeback) and
 * the tick of every top-up. Paused by the caller on P8 disputes and open
 * objections.
 */
export async function runTopupsForRide(
  admin: Admin,
  stripe: Stripe,
  rideId: string,
  opts: { now: Date; blockedPayments?: Set<string>; charge: Omit<ChargeContext, "config" | "now">; config?: TopupConfig },
): Promise<RideTopupsOutcome> {
  const config = opts.config ?? (await loadTopupConfig(admin));
  const out: RideTopupsOutcome = { resolved: true, charged: 0, actionRequired: 0, topups: [] };
  const { data, error } = await admin.from("settlement_topups").select("*").eq("ride_group_id", rideId);
  if (error) throw new Error(`settlement_topups read failed (${rideId}): ${error.message}`);
  const rows = (data ?? []) as TopupRow[];
  if (rows.length === 0) return out;
  for (const row of rows) {
    if (row.status !== "scheduled" || opts.blockedPayments?.has(row.payment_id)) continue;
    const outcome = await withTopupLease(admin, row.id, () =>
      chargeTopupOffSession(admin, stripe, row, { ...opts.charge, config, now: opts.now })
    );
    if (outcome === "succeeded" || outcome === "processing") out.charged++;
    if (outcome === "action_required") out.actionRequired++;
  }
  const destination = await topupDestination(admin, rideId);
  for (const row of rows) {
    try {
      await topupStep(admin, stripe, row.id, { config, now: opts.now, destination });
    } catch (err) {
      console.error("Top-up step failed: retried next run", { topup: row.id, error: (err as Error).message });
    }
  }
  const { data: fresh } = await admin.from("settlement_topups").select("*").eq("ride_group_id", rideId);
  out.topups = (fresh ?? rows) as TopupRow[];
  const transfers = await readTopupTransfers(admin, out.topups.map((t) => t.id));
  out.resolved = out.topups.every((t) =>
    topupResolvedForInitiator(t, transfers.get(t.id) ?? [], { advanceEnabled: config.advanceEnabled })
  );
  return out;
}

/** Sum of paid top-up transfers (share, advance, waive) of a ride: the topup_payout_initiator amount. */
export async function paidTopupTransfersCents(admin: Admin, rideId: string): Promise<number> {
  const { data, error } = await admin.from("settlement_topup_transfers").select("amount_cents, status").eq("ride_group_id", rideId);
  if (error) throw new Error(`settlement_topup_transfers read failed (${rideId}): ${error.message}`);
  return ((data ?? []) as Array<{ amount_cents: number; status: string }>)
    .filter((r) => r.status === "paid").reduce((s, r) => s + r.amount_cents, 0);
}

export interface TopupTickResults {
  topups_checked: number;
  topup_reminders: number;
  topup_defaults: number;
  topup_transfers: number;
  topup_errors: number;
}

/**
 * cron-settlement (every 10 min): open top-ups (reminders, defaults,
 * advances) and late payments on rides that are settled already. Top-ups of
 * rides still executing are also handled by cron-payout; the lease keeps the
 * two apart.
 */
export async function runTopupTick(
  admin: Admin,
  stripeOrGetter: Stripe | (() => Promise<Stripe>),
  now: Date = new Date(),
): Promise<TopupTickResults> {
  const results: TopupTickResults = { topups_checked: 0, topup_reminders: 0, topup_defaults: 0, topup_transfers: 0, topup_errors: 0 };
  const config = await loadTopupConfig(admin);
  // Only rows with work left, most urgent first (late share and waiver
  // transfers, transfers in flight, open links, advances), filtered in SQL.
  const { data: candidates, error } = await admin.rpc("topup_tick_candidates", {
    p_limit: TOPUP_TICK_BATCH * 2, p_advance: config.advanceEnabled,
  });
  if (error) {
    // Migration not applied yet: nothing to do
    const code = (error as { code?: string }).code;
    if (code === "42P01" || code === "PGRST205" || code === "PGRST202" || code === "42883") return results;
    throw new Error(`top-up tick candidates lookup failed: ${error.message}`);
  }
  const rows = (candidates ?? []) as Array<{ id: string; ride_group_id: string; reason: string }>;
  const { data: mandates, error: mandateError } = await admin.rpc("mandates_to_end", { p_limit: MANDATE_SWEEP_BATCH });
  if (mandateError) console.error("mandates_to_end failed", { error: mandateError.message });
  const mandateRows = (mandates ?? []) as Array<{ payment_id: string }>;
  if (rows.length === 0 && mandateRows.length === 0) return results;
  // The Stripe client only when there is work (the cron runs every few minutes)
  const stripe = typeof stripeOrGetter === "function" ? await stripeOrGetter() : stripeOrGetter;
  for (const m of mandateRows) {
    try {
      await endMandate(admin, stripe, m.payment_id);
    } catch (err) {
      console.error("Mandate sweep: not ended, retried next run", { payment: m.payment_id, error: (err as Error).message });
    }
  }
  const destinations = new Map<string, string | null>();
  const settledRides = new Map<string, boolean>();
  for (const row of rows) {
    results.topups_checked++;
    try {
      if (!destinations.has(row.ride_group_id)) destinations.set(row.ride_group_id, await topupDestination(admin, row.ride_group_id));
      if (!settledRides.has(row.ride_group_id)) {
        const { data: s } = await admin.from("ride_settlements").select("status").eq("ride_group_id", row.ride_group_id).maybeSingle();
        settledRides.set(row.ride_group_id, (s as { status: string } | null)?.status === "settled");
      }
      const step = await topupStep(admin, stripe, row.id, {
        config, now, destination: destinations.get(row.ride_group_id) ?? null, late: settledRides.get(row.ride_group_id),
      });
      if (!step) continue;
      for (const a of step.actions) {
        if (a === "reminder_1" || a === "reminder_2") results.topup_reminders++;
        if (a === "default") results.topup_defaults++;
      }
      if (step.transferredCents > 0) results.topup_transfers++;
    } catch (err) {
      results.topup_errors++;
      console.error("Top-up tick failed: retried next run", { topup: row.id, error: (err as Error).message });
    }
  }
  return results;
}
