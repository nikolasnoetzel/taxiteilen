// Democratic settlement (rules version 2): the Nachbelastung of one booking.
//
// One row of settlement_topups per booking whose final amount is above what
// the rider paid upfront. Money moves only here and in the cron/payout runs
// that call these functions under the per-top-up lease (amendment 4); the
// webhook only changes the status (set_topup_status, the one writer).
//
//   chargeTopupOffSession  off-session PaymentIntent on the saved method
//                          (idempotency key per attempt, lookup before create)
//   markTopupActionRequired the one "action required" writer: due_at, cancel
//                          the PI, link mail (marker), admin digest alert
//   transferTopupPart      share / advance / waive transfer to the initiator,
//                          reserved in the DB BEFORE the Stripe call
//   refundDuplicateTopup   a second payment of the same top-up goes back
//
// Imported by the Vitest suite: only TYPES from ./stripe.ts, no Deno globals.
import type { Stripe } from "./stripe.ts";
import { stripeErrorCode } from "./money.ts";
import {
  type TopupActorKind,
  type TopupStatus,
  TOPUP_PAYMENT_DAYS,
} from "./settlement.ts";
import { departureLabel } from "./emails.ts";
import { loadGroup, loadProfiles } from "./rides.ts";
import { type Admin, sendMoneyAlert, sendOnce } from "./stripe-settlement-notify.ts";
import {
  alertPlatformBalance,
  isBalanceRefusal,
  type MoneyWaitKind,
  noteMoneyWait,
  PLATFORM_FUNDS_STRIPE_OPTIONS,
  resolveMoneyWait,
  withPlatformFunds,
} from "./platform-funds.ts";

export const TOPUP_LEASE_SECONDS = 300;
/** Off-session attempts per top-up (admin retries included). */
export const TOPUP_MAX_OFFSESSION_ATTEMPTS = 3;
/** Runs with an unexpected error before the admin alert topup_error. */
export const TOPUP_ERROR_ALERT_RUNS = 3;
/**
 * Statement descriptor suffix of every card top-up charge (off-session and
 * the payment link). Stripe shows "<prefix>* <suffix>" and cuts the end of a
 * descriptor longer than 22 characters instead of refusing it; with a prefix
 * of 10 characters (TAXI TEILEN shortened) the statement reads
 * "TAXI TEILE* NACHZAHLUN".
 */
export const TOPUP_DESCRIPTOR_SUFFIX = "NACHZAHLUNG";

export interface TopupRow {
  id: string;
  payment_id: string;
  ride_group_id: string;
  user_id: string;
  amount_cents: number;
  share_cents: number;
  fee_cents: number;
  status: TopupStatus;
  paid_via: "off_session" | "checkout" | "out_of_band" | null;
  failure_code: string | null;
  decline_code: string | null;
  offsession_attempts: number;
  charge_runs: number;
  checkout_sessions: number;
  stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null;
  stripe_checkout_session_id: string | null;
  action_required_at: string | null;
  due_at: string | null;
  reminders_sent: number;
  link_sent_at?: string | null;
  succeeded_at: string | null;
  defaulted_at: string | null;
  waived_at?: string | null;
  waive_reason?: string | null;
  dispute_status: "none" | "open" | "won" | "lost";
  refunded_cents: number;
  /** what stayed open after the advance for lack of budget (null = not evaluated) */
  advance_shortfall_cents?: number | null;
  last_event_at?: string | null;
  version: number;
  created_at: string;
}

export interface MandateRow {
  payment_id: string;
  user_id: string;
  stripe_customer_id: string;
  stripe_payment_method_id: string | null;
  pm_type: string | null;
  pm_saved_before?: boolean | null;
  consent_version: string;
  max_topup_cents: number;
  ended_at?: string | null;
  detached_at?: string | null;
}

export interface TopupStatusResult {
  applied: boolean;
  reason?: string;
  from?: TopupStatus;
  to?: TopupStatus;
  version?: number;
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

export type TopupErrorKind = "action_required" | "no_saved_method" | "transient" | "unknown";

export interface TopupErrorClass {
  kind: TopupErrorKind;
  failureCode: string | null;
  declineCode: string | null;
  /** the PaymentIntent Stripe attached to the error (to cancel it) */
  paymentIntentId: string | null;
}

const CODE_RE = /^[a-z_]{1,64}$/;
const safeCode = (v: unknown): string | null => (typeof v === "string" && CODE_RE.test(v) ? v : null);

/** C.2 outcome table: map a Stripe error of the off-session create to the next step. */
export function classifyTopupError(err: unknown): TopupErrorClass {
  const e = err as {
    type?: string; code?: string; decline_code?: string; statusCode?: number;
    raw?: { type?: string; code?: string; decline_code?: string; payment_intent?: { id?: string } };
    payment_intent?: { id?: string };
  } | null | undefined;
  const type = e?.type ?? e?.raw?.type ?? "";
  const code = stripeErrorCode(err);
  const decline = safeCode(e?.decline_code ?? e?.raw?.decline_code);
  const pi = e?.payment_intent?.id ?? e?.raw?.payment_intent?.id ?? null;
  const base = { failureCode: safeCode(code), declineCode: decline, paymentIntentId: typeof pi === "string" ? pi : null };
  if (type === "StripeConnectionError" || type === "StripeAPIError" || type === "StripeRateLimitError"
      || code === "rate_limit" || code === "lock_timeout" || (e?.statusCode ?? 0) >= 500) {
    return { kind: "transient", ...base };
  }
  if (code === "resource_missing" || code === "payment_method_unexpected_state" || code === "payment_method_not_available"
      || code === "customer_deleted") {
    return { kind: "no_saved_method", ...base, failureCode: "no_saved_method" };
  }
  if (type === "StripeCardError" || code === "authentication_required" || code === "card_declined" || code === "expired_card"
      || code === "incorrect_cvc" || code === "processing_error" || code === "insufficient_funds") {
    return { kind: "action_required", ...base, failureCode: base.failureCode ?? "card_declined" };
  }
  return { kind: "unknown", ...base };
}

/** The top-up status a PaymentIntent of ours stands for (null: nothing to record yet). */
export function topupStatusOfIntent(pi: { status?: string | null }): TopupStatus | null {
  switch (pi.status) {
    case "succeeded":
      return "succeeded";
    case "processing":
      return "processing";
    case "requires_action":
    case "requires_payment_method":
    case "requires_confirmation":
      return "action_required";
    default:
      return null;
  }
}

/**
 * Amendment 12, fixed after the E2E run (the suffix was never sent, because
 * no caller knew the account prefix): the suffix of a top-up charge. Dynamic
 * suffixes exist for card payments only; Stripe validates the suffix on its
 * own (at most 22 characters) and truncates a complete descriptor that gets
 * too long, so the prefix does not decide whether it is sent.
 */
export function descriptorSuffix(paymentMethodType: string | null | undefined = "card"): string | null {
  return (paymentMethodType ?? "card") === "card" ? TOPUP_DESCRIPTOR_SUFFIX : null;
}

/** Idempotency key of off-session attempt n (amendment 5). */
export function offSessionKey(topupId: string, attempt: number): string {
  return `topup-${topupId}-offsession-${Math.max(1, attempt)}`;
}

/**
 * Idempotency key of a top-up transfer. One key per reservation attempt: a
 * reservation that failed for good is reserved again with attempt + 1 (the
 * amount can differ, e.g. a smaller advance budget), so Stripe never sees one
 * key with two amounts. Attempt 1 keeps the plain key.
 */
export function topupTransferKey(kind: "share" | "advance" | "waive", topupId: string, attempt = 1): string {
  return attempt > 1 ? `topup-${kind}-${topupId}-a${attempt}` : `topup-${kind}-${topupId}`;
}

/**
 * True only when Stripe definitely did not create the transfer (a 4xx answer
 * such as balance_insufficient or an invalid destination). Timeouts, network
 * errors, 5xx and idempotency conflicts are unknown outcomes: the reservation
 * stays pending and the next run looks the transfer up first.
 */
export function transferDefinitelyFailed(err: unknown): boolean {
  const e = err as { type?: string; statusCode?: number; code?: string; raw?: { type?: string; code?: string } } | null;
  const type = e?.type ?? e?.raw?.type ?? "";
  const status = e?.statusCode ?? 0;
  const code = stripeErrorCode(err);
  if (type === "StripeConnectionError" || type === "StripeAPIError" || type === "StripeRateLimitError") return false;
  if (type === "StripeIdempotencyError" || code === "idempotency_key_in_use" || code === "rate_limit" || code === "lock_timeout") {
    return false;
  }
  if (status >= 400 && status < 500 && status !== 409 && status !== 429) return true;
  return type === "StripeInvalidRequestError" || type === "StripePermissionError";
}

/** due_at of the payment link: now + topup_payment_days. */
export function topupDueAt(now: Date, paymentDays: number = TOPUP_PAYMENT_DAYS): string {
  return new Date(now.getTime() + Math.max(1, paymentDays) * 86_400_000).toISOString();
}

export interface TopupConfig {
  paymentDays: number;
  reminderDays: number[];
  advanceEnabled: boolean;
  strike: boolean;
}

export const DEFAULT_TOPUP_CONFIG: TopupConfig = { paymentDays: 7, reminderDays: [2, 6], advanceEnabled: true, strike: true };

/** settlement_config values of the top-up path (defaults when missing). */
export async function loadTopupConfig(admin: Admin): Promise<TopupConfig> {
  const { data, error } = await admin.from("settlement_config").select("key, value")
    .in("key", ["topup_payment_days", "topup_reminder_days", "topup_default_advance_enabled", "topup_default_strike"]);
  if (error) throw new Error(`settlement_config read failed: ${error.message}`);
  const map = new Map(((data ?? []) as Array<{ key: string; value: unknown }>).map((r) => [r.key, r.value]));
  const int = (k: string, d: number) => {
    const v = Number(map.get(k));
    return Number.isInteger(v) && v > 0 ? v : d;
  };
  const days = map.get("topup_reminder_days");
  return {
    paymentDays: int("topup_payment_days", DEFAULT_TOPUP_CONFIG.paymentDays),
    reminderDays: Array.isArray(days) && days.every((d) => Number.isInteger(d) && d > 0)
      ? (days as number[]).slice(0, 5) : DEFAULT_TOPUP_CONFIG.reminderDays,
    advanceEnabled: map.has("topup_default_advance_enabled") ? map.get("topup_default_advance_enabled") === true : true,
    strike: map.has("topup_default_strike") ? map.get("topup_default_strike") === true : true,
  };
}

// ---------------------------------------------------------------------------
// DB access
// ---------------------------------------------------------------------------

export async function readTopup(admin: Admin, topupId: string): Promise<TopupRow | null> {
  const { data, error } = await admin.from("settlement_topups").select("*").eq("id", topupId).maybeSingle();
  if (error) throw new Error(`settlement_topups read failed (${topupId}): ${error.message}`);
  return (data as TopupRow | null) ?? null;
}

/**
 * Clears the Checkout session id only while it is still this session
 * (status-independent, so a concurrent status change cannot block it).
 */
export async function clearTopupCheckoutSession(admin: Admin, topupId: string, sessionId: string): Promise<boolean> {
  const { data, error } = await admin.from("settlement_topups").update({ stripe_checkout_session_id: null })
    .eq("id", topupId).eq("stripe_checkout_session_id", sessionId).select("id");
  if (error) throw new Error(`settlement_topups update failed (${topupId}): ${error.message}`);
  return ((data ?? []) as unknown[]).length > 0;
}

export async function readMandate(admin: Admin, paymentId: string): Promise<MandateRow | null> {
  const { data, error } = await admin.from("payment_mandates").select("*").eq("payment_id", paymentId).maybeSingle();
  if (error) throw new Error(`payment_mandates read failed (${paymentId}): ${error.message}`);
  return (data as MandateRow | null) ?? null;
}

/** set_topup_status (the one writer). Webhook calls pass actor 'system' and the event time. */
export async function setTopupStatus(
  admin: Admin,
  topupId: string,
  to: TopupStatus,
  patch: Record<string, unknown> = {},
  actor: { kind: TopupActorKind; id?: string | null } = { kind: "system" },
  eventCreatedAt: string | null = null,
): Promise<TopupStatusResult> {
  const kind = actor.kind === "webhook" ? "system" : actor.kind;
  const { data, error } = await admin.rpc("set_topup_status", {
    p_topup: topupId, p_to: to, p_patch: patch, p_actor_kind: kind, p_actor_id: actor.id ?? null,
    p_event_created: eventCreatedAt,
  });
  if (error) throw new Error(`set_topup_status failed (${topupId} -> ${to}): ${error.message}`);
  return (data ?? { applied: false, reason: "no_result" }) as TopupStatusResult;
}

/** Claim the lease with a fresh token; the token is needed to release it. */
export async function claimTopupLease(admin: Admin, topupId: string, token: string): Promise<boolean> {
  const { data, error } = await admin.rpc("claim_topup_lease", { p_topup: topupId, p_seconds: TOPUP_LEASE_SECONDS, p_token: token });
  if (error) throw new Error(`claim_topup_lease failed (${topupId}): ${error.message}`);
  return data === true;
}

/** Release only our own lease (a lease that expired and went to another worker stays theirs). */
export async function releaseTopupLease(admin: Admin, topupId: string, token: string): Promise<void> {
  const { error } = await admin.rpc("release_topup_lease", { p_topup: topupId, p_token: token });
  if (error) console.error("release_topup_lease failed", { topup: topupId, error: error.message });
}

/** Run fn under the top-up's lease; null when another worker holds it. */
export async function withTopupLease<T>(admin: Admin, topupId: string, fn: () => Promise<T>): Promise<T | null> {
  const token = crypto.randomUUID();
  if (!(await claimTopupLease(admin, topupId, token))) return null;
  try {
    return await fn();
  } finally {
    await releaseTopupLease(admin, topupId, token);
  }
}

/**
 * Why a merchant-initiated charge of this top-up must not happen now, or
 * null: the top-up itself is disputed, the booking's own charge has an open
 * chargeback, the ride has an open dispute (P8 or a Stripe chargeback) or an
 * open receipt objection. Used by the off-session charge and the admin retry.
 */
export async function topupChargeBlocker(admin: Admin, topup: Pick<TopupRow, "payment_id" | "ride_group_id" | "dispute_status">): Promise<string | null> {
  if (topup.dispute_status === "open") return "topup_disputed";
  const { data: pay, error } = await admin.from("payments").select("settlement_refund_status").eq("id", topup.payment_id).maybeSingle();
  if (error) throw new Error(`payments read failed (${topup.payment_id}): ${error.message}`);
  if ((pay as { settlement_refund_status?: string | null } | null)?.settlement_refund_status === "blocked_chargeback") {
    return "booking_chargeback";
  }
  const { count: disputes, error: dError } = await admin.from("disputes").select("id", { count: "exact", head: true })
    .eq("ride_group_id", topup.ride_group_id).eq("status", "open");
  if (dError) throw new Error(`disputes read failed (${topup.ride_group_id}): ${dError.message}`);
  if ((disputes ?? 0) > 0) return "ride_disputed";
  const { count: objections, error: oError } = await admin.from("receipt_objections").select("id", { count: "exact", head: true })
    .eq("ride_group_id", topup.ride_group_id).eq("status", "open");
  if (oError) throw new Error(`receipt_objections read failed (${topup.ride_group_id}): ${oError.message}`);
  if ((objections ?? 0) > 0) return "objection_open";
  return null;
}

async function riderEmail(admin: Admin, userId: string): Promise<string | null> {
  const profiles = await loadProfiles(admin, [userId]);
  return profiles.get(userId)?.email ?? null;
}

/** Send a top-up mail once per marker (ride-level marker table). */
export async function sendTopupMail(admin: Admin, topup: TopupRow, marker: string, key: string, args: (ctx: unknown) => unknown[]): Promise<boolean> {
  const to = await riderEmail(admin, topup.user_id);
  if (!to) return true;
  const { emailCtx } = await loadGroup(admin, topup.ride_group_id);
  return await sendOnce(admin, topup.ride_group_id, marker, to, key, args(emailCtx));
}

// ---------------------------------------------------------------------------
// The one "action required" writer (amendment 6)
// ---------------------------------------------------------------------------

export async function markTopupActionRequired(
  admin: Admin,
  stripe: Stripe | null,
  topup: TopupRow,
  codes: { failureCode: string | null; declineCode?: string | null; paymentIntentId?: string | null },
  opts: { now?: Date; eventCreatedAt?: string | null; config?: TopupConfig } = {},
): Promise<TopupStatusResult> {
  const now = opts.now ?? new Date();
  const config = opts.config ?? (await loadTopupConfig(admin));
  const dueAt = topup.due_at ?? topupDueAt(now, config.paymentDays);
  const res = await setTopupStatus(admin, topup.id, "action_required", {
    failure_code: safeCode(codes.failureCode) ?? "card_declined",
    decline_code: safeCode(codes.declineCode ?? null),
    due_at: dueAt,
    action_required_at: now.toISOString(),
    ...(codes.paymentIntentId ? { stripe_payment_intent_id: codes.paymentIntentId } : {}),
  }, { kind: "system" }, opts.eventCreatedAt ?? null);
  // A PI that waits for authentication must never be confirmed later on its own.
  if (stripe && codes.paymentIntentId) {
    try {
      const pi = await stripe.paymentIntents.retrieve(codes.paymentIntentId);
      if (["requires_action", "requires_payment_method", "requires_confirmation"].includes(pi.status)) {
        await stripe.paymentIntents.cancel(codes.paymentIntentId);
      }
    } catch (err) {
      console.warn("Top-up PaymentIntent not canceled (retried with the next action)", { topup: topup.id, error: (err as Error).message });
    }
  }
  const fresh = (await readTopup(admin, topup.id)) ?? topup;
  if (fresh.status === "action_required" && fresh.due_at) {
    await bumpTopupsOpenUntil(admin, topup.ride_group_id, fresh.due_at);
    // Not notified: no charge was tried; this mail is the amount notice (receipt link, objection path).
    const variant = fresh.failure_code === "not_notified" ? "not_notified" : "failed";
    await sendTopupMail(admin, fresh, `topup_link:${fresh.id}`, "topup_payment_required",
      (ctx) => [ctx, fresh.id, fresh.amount_cents, departureLabel(fresh.due_at as string), variant, fresh.ride_group_id]);
    await sendMoneyAlert(admin, "topup_failed", {
      rideId: topup.ride_group_id, paymentId: topup.payment_id,
      detail: `Nachbelastung ${fresh.amount_cents} Cent nicht abgebucht (${fresh.failure_code ?? "?"}). Zahlungslink verschickt, Frist ${fresh.due_at}.`,
    }, { marker: `alert:topup_failed:${topup.id}` });
  }
  return res;
}

/** ride_settlements.topups_open_until = greatest(old, due) (alerts, stuck rule). */
export async function bumpTopupsOpenUntil(admin: Admin, rideId: string, dueAt: string): Promise<void> {
  const { data } = await admin.from("ride_settlements").select("status, topups_open_until").eq("ride_group_id", rideId).maybeSingle();
  const row = data as { status: string; topups_open_until: string | null } | null;
  if (!row || row.status !== "executing") return;
  if (row.topups_open_until && Date.parse(row.topups_open_until) >= Date.parse(dueAt)) return;
  const { error } = await admin.rpc("settlement_transition", {
    p_ride: rideId, p_from: ["executing"], p_to: "executing", p_patch: { topups_open_until: dueAt },
    p_actor_kind: "system", p_actor_id: null, p_expected_version: null, p_ride_statuses: null,
  });
  if (error) console.warn("topups_open_until not set", { ride: rideId, error: error.message });
}

// ---------------------------------------------------------------------------
// C.2 Off-session charge
// ---------------------------------------------------------------------------

export type TopupChargeOutcome = "succeeded" | "processing" | "action_required" | "retry" | "skipped";

/** Lookup before create: our PaymentIntent for this top-up and attempt, if any. */
export async function findTopupIntent(stripe: Stripe, customer: string, topup: TopupRow): Promise<Stripe.PaymentIntent | null> {
  const created = Math.floor(Date.parse(topup.created_at) / 1000) - 60;
  const list = await stripe.paymentIntents.list({ customer, created: { gte: created }, limit: 100 });
  const ours = list.data.filter((pi: Stripe.PaymentIntent) =>
    pi.metadata?.kind === "settlement_topup" && pi.metadata?.topup_id === topup.id
  );
  return ours.find((pi: Stripe.PaymentIntent) => pi.status === "succeeded")
    ?? ours.find((pi: Stripe.PaymentIntent) => pi.status === "processing")
    ?? null;
}

function chargeIdOfIntent(pi: { latest_charge?: unknown }): string | null {
  const c = pi.latest_charge;
  if (typeof c === "string") return c;
  if (c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string") return (c as { id: string }).id;
  return null;
}

/** Record a succeeded/processing PI of ours on the top-up (no event time: money arrived). */
export async function recordTopupIntent(admin: Admin, topup: TopupRow, pi: Stripe.PaymentIntent, eventCreatedAt: string | null = null): Promise<TopupStatusResult> {
  const status = topupStatusOfIntent(pi);
  if (status === "succeeded") {
    return await setTopupStatus(admin, topup.id, "succeeded", {
      paid_via: pi.metadata?.via === "checkout" ? "checkout" : "off_session",
      stripe_payment_intent_id: pi.id,
      stripe_charge_id: chargeIdOfIntent(pi),
    }, { kind: "system" }, eventCreatedAt);
  }
  if (status === "processing") {
    return await setTopupStatus(admin, topup.id, "processing", { stripe_payment_intent_id: pi.id }, { kind: "system" }, eventCreatedAt);
  }
  return { applied: false, reason: "not_final" };
}

export interface ChargeContext {
  descriptionLabel: string;
  config?: TopupConfig;
  now?: Date;
}

/**
 * C.2 with amendments 5, 8 and 12. Only from 'scheduled'. Never above the
 * consented maximum. No notified top-up (or no saved method): straight to
 * the payment link.
 */
export async function chargeTopupOffSession(
  admin: Admin,
  stripe: Stripe,
  topupIn: TopupRow,
  ctx: ChargeContext,
): Promise<TopupChargeOutcome> {
  const topup = (await readTopup(admin, topupIn.id)) ?? topupIn;
  if (topup.status !== "scheduled") return "skipped";
  const now = ctx.now ?? new Date();
  // Never a merchant-initiated charge against a disputing rider or while the receipt is contested.
  const blocker = await topupChargeBlocker(admin, topup);
  if (blocker) {
    console.warn("Off-session top-up waits", { topup: topup.id, reason: blocker });
    return "skipped";
  }
  const mandate = await readMandate(admin, topup.payment_id);
  const { data: pay } = await admin.from("payments").select("topup_notified_cents").eq("id", topup.payment_id).maybeSingle();
  const notified = (pay as { topup_notified_cents: number | null } | null)?.topup_notified_cents ?? null;
  const usable = mandate && mandate.stripe_payment_method_id && !mandate.ended_at && !mandate.detached_at
    && topup.amount_cents <= mandate.max_topup_cents && notified != null && !topup.stripe_checkout_session_id;
  if (!usable) {
    await markTopupActionRequired(admin, stripe, topup, {
      failureCode: notified == null ? "not_notified" : "no_saved_method",
    }, { now, config: ctx.config });
    return "action_required";
  }
  const attempt = Math.max(1, topup.offsession_attempts || 1);
  // amendment 5: runs are counted apart from attempts (topup_error alert)
  await setTopupStatus(admin, topup.id, "scheduled", {
    offsession_attempts: attempt, charge_runs: (topup.charge_runs ?? 0) + 1,
  }, { kind: "cron" });

  const found = await findTopupIntent(stripe, mandate.stripe_customer_id, topup);
  if (found) {
    await recordTopupIntent(admin, topup, found);
    return topupStatusOfIntent(found) === "succeeded" ? "succeeded" : "processing";
  }
  const pmType = mandate.pm_type && /^[a-z_]{1,32}$/.test(mandate.pm_type) ? mandate.pm_type : "card";
  const suffix = descriptorSuffix(pmType);
  try {
    const pi = await stripe.paymentIntents.create({
      amount: topup.amount_cents,
      currency: "eur",
      customer: mandate.stripe_customer_id,
      payment_method: mandate.stripe_payment_method_id as string,
      off_session: true,
      confirm: true,
      payment_method_types: [pmType],
      description: `TaxiTeilen: Nachzahlung ${ctx.descriptionLabel}`,
      ...(suffix ? { statement_descriptor_suffix: suffix } : {}),
      transfer_group: topup.ride_group_id,
      metadata: {
        kind: "settlement_topup",
        topup_id: topup.id,
        topup_payment_id: topup.payment_id,
        ride_group_id: topup.ride_group_id,
        attempt: String(attempt),
        via: "off_session",
      },
    }, { idempotencyKey: offSessionKey(topup.id, attempt) });
    const st = topupStatusOfIntent(pi);
    if (st === "succeeded" || st === "processing") {
      await recordTopupIntent(admin, topup, pi);
      return st;
    }
    await markTopupActionRequired(admin, stripe, topup, { failureCode: "authentication_required", paymentIntentId: pi.id },
      { now, config: ctx.config });
    return "action_required";
  } catch (err) {
    const c = classifyTopupError(err);
    if (c.kind === "action_required" || c.kind === "no_saved_method") {
      if (c.kind === "no_saved_method") {
        await admin.from("payment_mandates").update({ detached_at: now.toISOString() }).eq("payment_id", topup.payment_id)
          .is("detached_at", null);
      }
      await markTopupActionRequired(admin, stripe, topup, c, { now, config: ctx.config });
      return "action_required";
    }
    console.error("Off-session top-up failed: retried next run with the same key", {
      topup: topup.id, kind: c.kind, code: c.failureCode,
    });
    if ((topup.charge_runs ?? 0) + 1 >= TOPUP_ERROR_ALERT_RUNS) {
      await sendMoneyAlert(admin, "topup_error", {
        rideId: topup.ride_group_id, paymentId: topup.payment_id,
        detail: `Nachbelastung ${topup.amount_cents} Cent: ${(topup.charge_runs ?? 0) + 1} Läufe ohne Ergebnis (${c.failureCode ?? c.kind}).`,
      }, { marker: `alert:topup_error:${topup.id}` });
    }
    return "retry";
  }
}

// ---------------------------------------------------------------------------
// C.5 Transfers to the initiator (reserve first, amendment 3)
// ---------------------------------------------------------------------------

export type TopupTransferOutcome = "created" | "recovered" | "nothing" | "waiting" | "failed";

/** Result of one top-up transfer step; `failure` only with outcome 'failed'. */
export interface TopupTransferResult {
  outcome: TopupTransferOutcome;
  amountCents: number;
  failure?: {
    /** the reserved amount that did not move */
    amountCents: number;
    /** Stripe error code, if any */
    code: string | null;
    /** true: Stripe refused (row 'failed', retried under attempt + 1); false: outcome unknown (row stays 'pending') */
    definite: boolean;
  };
}

/** The top-up part moved or nothing is owed any more: its money_waits row may close. */
export function topupTransferSettled(out: Pick<TopupTransferResult, "outcome">): boolean {
  return out.outcome === "created" || out.outcome === "recovered" || out.outcome === "nothing";
}

interface Reservation {
  reserved: boolean;
  created?: boolean;
  id?: string;
  amount_cents?: number;
  status?: string;
  stripe_transfer_id?: string | null;
  reason?: string;
  /** reservation attempt (idempotency key per attempt) */
  attempt?: number;
}

/** Every Stripe transfer of this top-up (any kind, any attempt), from the ride's transfer group. */
export async function listTopupTransfers(stripe: Stripe, topup: TopupRow): Promise<Stripe.Transfer[]> {
  const out: Stripe.Transfer[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 20; page++) {
    const params: Stripe.TransferListParams = { transfer_group: topup.ride_group_id, limit: 100 };
    if (startingAfter) params.starting_after = startingAfter;
    const list: Stripe.ApiList<Stripe.Transfer> = await stripe.transfers.list(params);
    out.push(...list.data.filter((t: Stripe.Transfer) => t.metadata?.topup_id === topup.id));
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return out;
}

/** Our existing Stripe transfer of this kind (and attempt) for this top-up (lookup before create). */
export async function findTopupTransfer(
  stripe: Stripe,
  topup: TopupRow,
  kind: "share" | "advance" | "waive",
  attempt = 1,
): Promise<Stripe.Transfer | null> {
  const all = await listTopupTransfers(stripe, topup);
  return all.find((t: Stripe.Transfer) =>
    t.metadata?.kind === `settlement_topup_${kind}` && (t.metadata?.attempt ?? "1") === String(attempt)
  ) ?? null;
}

/**
 * share (after payment, source_transaction = top-up charge unless paid out of
 * band), advance (after the deadline, platform balance, within the budget) or
 * waive (admin waiver, platform balance). Amount computed by the reservation.
 *
 * Lost responses: a reservation is marked 'failed' only when Stripe
 * definitely refused the transfer (transferDefinitelyFailed); any other error
 * leaves it 'pending', so it keeps counting against the share and the next
 * run adopts the transfer Stripe may have made. Before creating anything,
 * the transfers of EVERY kind of this top-up are looked up: one that exists
 * at Stripe but is not recorded as paid is adopted (with Stripe's amount)
 * and this run stops, so the next reservation sees it.
 */
export async function transferTopupPart(
  admin: Admin,
  stripe: Stripe,
  topup: TopupRow,
  kind: "share" | "advance" | "waive",
  destinationAccount: string,
): Promise<TopupTransferResult> {
  const adopted = await adoptUnrecordedTopupTransfers(admin, stripe, topup);
  if (adopted.some((a) => a.kind !== kind)) return { outcome: "waiting", amountCents: 0 };
  const fresh = (await readTopup(admin, topup.id)) ?? topup;
  const waitKind = `topup_${kind}` as MoneyWaitKind;
  // Payout decoupling (D4): advance, waive and the share of a top-up paid
  // outside Stripe come from the platform balance. They are checked BEFORE
  // the reservation (no pending row, no attempt used while they wait) under
  // the platform-funds lease. A sourced share transfer is never checked.
  const platformFunded = kind !== "share" || fresh.paid_via === "out_of_band";
  if (!platformFunded || !topupKindDue(fresh, kind)) {
    const out = await reserveAndTransferTopupPart(admin, stripe, fresh, kind, destinationAccount);
    if (out.outcome === "created" || out.outcome === "recovered") await resolveMoneyWait(admin, waitKind, topup.id);
    return out;
  }
  const rows = await readOwnTopupTransfers(admin, topup.id);
  const own = rows.find((r) => r.kind === kind);
  if (own?.status === "paid") {
    const out = await reserveAndTransferTopupPart(admin, stripe, fresh, kind, destinationAccount);
    await resolveMoneyWait(admin, waitKind, topup.id);
    return out;
  }
  const amount = own?.status === "pending" ? own.amount_cents : await previewTopupTransferCents(admin, fresh, rows, kind);
  // Nothing to move (nothing owed, no advance budget): the reservation records it as today.
  if (amount <= 0) return await reserveAndTransferTopupPart(admin, stripe, fresh, kind, destinationAccount);
  const gate = await withPlatformFunds<TopupTransferResult>(admin, stripe, {
    kind: waitKind, itemId: topup.id, rideId: topup.ride_group_id, amountCents: amount,
    excludeTopupTransferId: own?.status === "pending" ? own.id : null,
  }, () => reserveAndTransferTopupPart(admin, stripe, fresh, kind, destinationAccount), new Date(), topupTransferSettled);
  return gate.status === "waiting" ? { outcome: "waiting", amountCents: 0 } : gate.value;
}

/** Whether the top-up is in the state in which this kind of transfer is due (as reserve_topup_transfer checks). */
function topupKindDue(t: Pick<TopupRow, "status" | "dispute_status">, kind: "share" | "advance" | "waive"): boolean {
  const dispute = t.dispute_status ?? "none";
  if (kind === "share") return t.status === "succeeded" && dispute !== "open" && dispute !== "lost";
  if (kind === "advance") return t.status === "defaulted" || (t.status === "succeeded" && dispute === "lost");
  return t.status === "waived";
}

interface OwnTopupTransfer {
  id: string;
  kind: string;
  amount_cents: number;
  status: string;
}

async function readOwnTopupTransfers(admin: Admin, topupId: string): Promise<OwnTopupTransfer[]> {
  const { data, error } = await admin.from("settlement_topup_transfers")
    .select("id, kind, amount_cents, status").eq("topup_id", topupId);
  if (error) throw new Error(`settlement_topup_transfers read failed (${topupId}): ${error.message}`);
  return (data ?? []) as OwnTopupTransfer[];
}

/**
 * What reserve_topup_transfer would reserve now (same formula): owed = share
 * minus the other kinds' pending or paid transfers; an advance is limited by
 * topup_advance_budget. The reservation inside the lease can only be smaller.
 */
export async function previewTopupTransferCents(
  admin: Admin,
  topup: Pick<TopupRow, "id" | "ride_group_id" | "share_cents">,
  rows: ReadonlyArray<Pick<OwnTopupTransfer, "kind" | "amount_cents" | "status">>,
  kind: "share" | "advance" | "waive",
): Promise<number> {
  const other = rows.filter((r) => r.kind !== kind && (r.status === "pending" || r.status === "paid"))
    .reduce((sum, r) => sum + r.amount_cents, 0);
  const owed = Math.max(0, topup.share_cents - other);
  if (kind !== "advance" || owed <= 0) return owed;
  const { data, error } = await admin.rpc("topup_advance_budget", { p_ride: topup.ride_group_id });
  if (error) throw new Error(`topup_advance_budget failed (${topup.ride_group_id}): ${error.message}`);
  return Math.max(0, Math.min(owed, Number(data ?? 0)));
}

/** The reservation and Stripe transfer of one top-up part (unchanged order: reserve, look up, create). */
async function reserveAndTransferTopupPart(
  admin: Admin,
  stripe: Stripe,
  topup: TopupRow,
  kind: "share" | "advance" | "waive",
  destinationAccount: string,
): Promise<TopupTransferResult> {
  const { data, error } = await admin.rpc("reserve_topup_transfer", { p_topup: topup.id, p_kind: kind });
  if (error) throw new Error(`reserve_topup_transfer failed (${topup.id}, ${kind}): ${error.message}`);
  const r = (data ?? { reserved: false }) as Reservation;
  if (!r.reserved || !r.id || !r.amount_cents) {
    return { outcome: r.reason === "not_collected" ? "waiting" : "nothing", amountCents: 0 };
  }
  if (r.status === "paid") return { outcome: "recovered", amountCents: r.amount_cents };
  const attempt = r.attempt ?? 1;
  const existing = await findTopupTransfer(stripe, topup, kind, attempt);
  if (existing) {
    await finishTopupTransfer(admin, topup, r.id, existing.reversed ? "reversed" : "paid", existing.id, existing.amount);
    return { outcome: "recovered", amountCents: existing.amount };
  }
  const fresh = (await readTopup(admin, topup.id)) ?? topup;
  const source = kind === "share" && fresh.paid_via !== "out_of_band" ? fresh.stripe_charge_id : null;
  try {
    const transfer = await stripe.transfers.create({
      amount: r.amount_cents,
      currency: "eur",
      destination: destinationAccount,
      transfer_group: topup.ride_group_id,
      ...(source ? { source_transaction: source } : {}),
      metadata: {
        kind: `settlement_topup_${kind}`,
        topup_id: topup.id,
        topup_payment_id: topup.payment_id,
        ride_group_id: topup.ride_group_id,
        attempt: String(attempt),
      },
    }, { idempotencyKey: topupTransferKey(kind, topup.id, attempt), ...(source ? {} : PLATFORM_FUNDS_STRIPE_OPTIONS) });
    await finishTopupTransfer(admin, topup, r.id, "paid", transfer.id, transfer.amount);
    return { outcome: "created", amountCents: transfer.amount };
  } catch (err) {
    if (transferDefinitelyFailed(err)) {
      console.error("Top-up transfer refused by Stripe: reserved again next run (new key)", {
        topup: topup.id, kind, code: stripeErrorCode(err),
      });
      // 'failed' makes the next reservation use attempt + 1 (new key). For an
      // advance, finish_topup_transfer also clears advance_shortfall_cents,
      // so the advance is undecided again and the next tick retries it
      // (before 20261219100000 a refused advance counted as done).
      await finishTopupTransfer(admin, topup, r.id, "failed", null, null);
      if (isBalanceRefusal(err, "transfer")) {
        // Stripe and our numbers disagree (or a sourced share needs available
        // balance): the item waits until a retry moves it.
        const now = new Date();
        await noteMoneyWait(admin, {
          kind: `topup_${kind}` as MoneyWaitKind, itemId: topup.id, rideId: topup.ride_group_id,
          reason: "stripe_balance_refused", amountCents: r.amount_cents, expectedAt: null,
        });
        await alertPlatformBalance(admin, topup.ride_group_id, {
          kind: `topup_${kind}` as MoneyWaitKind, amountCents: r.amount_cents, reason: "stripe_balance_refused",
        }, now);
      }
      return { outcome: "failed", amountCents: 0, failure: { amountCents: r.amount_cents, code: stripeErrorCode(err) ?? null, definite: true } };
    }
    console.error("Top-up transfer outcome unknown: reservation stays pending", {
      topup: topup.id, kind, error: (err as Error).message,
    });
    return { outcome: "failed", amountCents: 0, failure: { amountCents: r.amount_cents, code: stripeErrorCode(err) ?? null, definite: false } };
  }
}

async function finishTopupTransfer(
  admin: Admin,
  topup: TopupRow,
  reservationId: string,
  status: "paid" | "failed" | "reversed",
  transferId: string | null,
  amountCents: number | null,
): Promise<void> {
  const { error } = await admin.rpc("finish_topup_transfer", {
    p_transfer: reservationId, p_status: status, p_stripe_transfer_id: transferId, p_amount: amountCents,
  });
  if (error) {
    // e.g. topup_transfers_exceed_share: Stripe paid more than the share allows
    await sendMoneyAlert(admin, "topup_error", {
      rideId: topup.ride_group_id, paymentId: topup.payment_id,
      detail: `Überweisung ${transferId ?? "?"} zur Nachbelastung nicht verbucht (${error.message}). Bitte von Hand prüfen.`,
    }, { marker: `alert:topup_transfer_record:${reservationId}:${transferId ?? "none"}` });
    throw new Error(`finish_topup_transfer failed (${reservationId}): ${error.message}`);
  }
}

/**
 * Transfers of this top-up that exist at Stripe but whose reservation is not
 * 'paid' (lost response, row marked failed by an older run): record them
 * with Stripe's amount. Returns what was adopted.
 */
async function adoptUnrecordedTopupTransfers(
  admin: Admin,
  stripe: Stripe,
  topup: TopupRow,
): Promise<Array<{ kind: string; amount: number }>> {
  const { data, error } = await admin.from("settlement_topup_transfers")
    .select("id, kind, status, stripe_transfer_id").eq("topup_id", topup.id);
  if (error) throw new Error(`settlement_topup_transfers read failed (${topup.id}): ${error.message}`);
  const rows = (data ?? []) as Array<{ id: string; kind: string; status: string; stripe_transfer_id: string | null }>;
  const open = rows.filter((r) => r.status === "failed" || r.status === "pending");
  if (open.length === 0) return [];
  const all = await listTopupTransfers(stripe, topup);
  const recorded = new Set(rows.map((r) => r.stripe_transfer_id).filter(Boolean));
  const out: Array<{ kind: string; amount: number }> = [];
  for (const row of open) {
    const hit = all.find((t: Stripe.Transfer) =>
      t.metadata?.kind === `settlement_topup_${row.kind}` && !recorded.has(t.id)
    );
    if (!hit) continue;
    await finishTopupTransfer(admin, topup, row.id, hit.reversed ? "reversed" : "paid", hit.id, hit.amount);
    recorded.add(hit.id);
    if (row.status === "failed") out.push({ kind: row.kind, amount: hit.amount });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Duplicate payment (C.4)
// ---------------------------------------------------------------------------

/** Refund a second payment of one top-up (or a payment of a waived/canceled one) in full. */
export async function refundDuplicateTopup(admin: Admin, stripe: Stripe, topup: TopupRow, pi: Stripe.PaymentIntent): Promise<void> {
  const charge = chargeIdOfIntent(pi);
  if (!charge) return;
  await stripe.refunds.create({
    charge,
    metadata: { kind: "topup_duplicate", topup_id: topup.id, topup_payment_id: topup.payment_id, ride_group_id: topup.ride_group_id },
  }, { idempotencyKey: `topup-dup-${pi.id}` });
  await sendMoneyAlert(admin, "topup_duplicate_refunded", {
    rideId: topup.ride_group_id, paymentId: topup.payment_id,
    detail: `Zweite Zahlung der Nachbelastung (${pi.amount} Cent) voll erstattet.`,
  }, { marker: `alert:topup_dup:${pi.id}` });
}

// ---------------------------------------------------------------------------
// Mandate end (amendment 15)
// ---------------------------------------------------------------------------

/**
 * The consent "für diese Fahrt" is used up: end it and detach the method
 * unless it is needed elsewhere. ended_at and detached_at are the time of
 * the write, never the start of the cron run: the mandate ends after the
 * top-up it was used for succeeded (audit order, E2E fix).
 */
export async function endMandate(admin: Admin, stripe: Stripe | null, paymentId: string): Promise<void> {
  const mandate = await readMandate(admin, paymentId);
  if (!mandate || mandate.ended_at) return;
  await admin.from("payment_mandates").update({ ended_at: new Date().toISOString() }).eq("payment_id", paymentId).is("ended_at", null);
  const pm = mandate.stripe_payment_method_id;
  if (!stripe || !pm || mandate.pm_saved_before || mandate.detached_at) return;
  const { data: others } = await admin.from("payment_mandates").select("payment_id")
    .eq("stripe_payment_method_id", pm).is("ended_at", null).neq("payment_id", paymentId).limit(1);
  if ((others ?? []).length > 0) return;
  try {
    await stripe.paymentMethods.detach(pm);
    await admin.from("payment_mandates").update({ detached_at: new Date().toISOString() }).eq("payment_id", paymentId);
  } catch (err) {
    console.warn("Payment method not detached (kept, retried never)", { payment: paymentId, error: (err as Error).message });
  }
}
