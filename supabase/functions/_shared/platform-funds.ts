// Payout decoupling (19.12.2026): money that comes from the platform balance.
//
// Refunds and transfers with source_transaction never wait for the platform
// balance: Stripe funds them from the booking's charge. Only movements funded
// from the available platform balance are checked before the Stripe call:
// base transfers without source (needsPlatformFunding), top-up advances and
// waivers, and the share of a top-up paid outside Stripe. They run under ONE
// global lease (platform_funds_state) and only when
//   free = available (Stripe) - reserved (SQL platform_funds_reserved_cents)
// covers the amount. Otherwise the item waits in money_waits (one open row per
// item) and the next tick retries it. Riders' and initiators' money that
// already sits in the available balance is "reserved" and never spent on
// platform items.
//
// Imported by the Vitest suite: only TYPES from ./stripe.ts, no Deno globals.
import type { Stripe } from "./stripe.ts";
import { HELD_STATUSES, stripeErrorCode } from "./money.ts";
import { berlinDate } from "./settlement.ts";
import {
  type Admin,
  adminAlertEmail,
  claimMarker,
  releaseMarker,
  sendMoneyAlert,
} from "./stripe-settlement-notify.ts";

export { reservedPlatformCentsOf, type ReservedInput } from "./settlement.ts";

export type MoneyWaitKind = "settlement_refund" | "settlement_transfer" | "topup_advance" | "topup_waive" | "topup_share";
export type MoneyWaitReason = "platform_balance" | "stripe_balance_refused" | "stripe_refund_pending";

/**
 * Lease of the platform-funds check (the SQL cap). Covers the two Stripe calls
 * inside it (balance.retrieve, then the transfer), each with
 * PLATFORM_FUNDS_STRIPE_OPTIONS: 2 x 30 s without network retries.
 */
export const PLATFORM_FUNDS_LEASE_SECONDS = 600;
/** Request options of the Stripe calls under the lease (a lost create is found by the lookup next tick). */
export const PLATFORM_FUNDS_STRIPE_OPTIONS = { timeout: 30_000, maxNetworkRetries: 0 } as const;

/** One payout rule, verbatim in the alert, /admin and the docs. */
export const PLATFORM_PAYOUT_RULE = "Nur auszahlen, wenn in /admin nichts wartet, und dann höchstens den freien Betrag.";

export const MONEY_WAIT_LABELS: Record<MoneyWaitKind, string> = {
  settlement_refund: "Erstattung an eine Mitfahrerin oder einen Mitfahrer",
  settlement_transfer: "Auszahlung an die Initiator:in",
  topup_advance: "Vorschuss",
  topup_waive: "Verzicht auf eine Nachzahlung",
  topup_share: "Anteil einer außerhalb von Stripe bezahlten Nachzahlung",
};

export const MONEY_WAIT_REASONS: Record<MoneyWaitReason, string> = {
  platform_balance: "Plattform-Guthaben reicht nicht",
  stripe_balance_refused: "Stripe hat wegen des Guthabens abgelehnt",
  stripe_refund_pending: "Stripe hält die Erstattung zurück, bis das Guthaben reicht",
};

/** EUR available on the platform balance (may be negative). */
export async function availableEurCents(stripe: Stripe, options?: Record<string, unknown>): Promise<number> {
  const balance = options ? await stripe.balance.retrieve({}, options) : await stripe.balance.retrieve();
  return (balance.available ?? [])
    .filter((b: { currency: string; amount: number }) => b.currency === "eur")
    .reduce((sum: number, b: { amount: number }) => sum + b.amount, 0);
}

/** Reserved third-party money (SQL platform_funds_reserved_cents). Throws on errors: unknown never reads as 0. */
export async function reservedPlatformCents(
  admin: Admin,
  opts: { excludePaymentId?: string | null; excludeTopupTransferId?: string | null } = {},
): Promise<number> {
  const { data, error } = await admin.rpc("platform_funds_reserved_cents", {
    p_exclude_payment: opts.excludePaymentId ?? null,
    p_exclude_topup_transfer: opts.excludeTopupTransferId ?? null,
  });
  if (error) throw new Error(`platform_funds_reserved_cents failed: ${error.message}`);
  const n = Number(data);
  if (!Number.isFinite(n)) throw new Error(`platform_funds_reserved_cents returned ${JSON.stringify(data)}`);
  return n;
}

/** available_on of an expanded balance transaction as ISO; a plain id or missing BT: null. */
export function availableOnOf(charge: { balance_transaction?: unknown } | null | undefined): string | null {
  const bt = charge?.balance_transaction;
  if (!bt || typeof bt !== "object") return null;
  const on = (bt as { available_on?: unknown }).available_on;
  return typeof on === "number" && Number.isFinite(on) && on > 0 ? new Date(on * 1000).toISOString() : null;
}

/** The ISO time when it lies in the future, else null. */
export function futureOrNull(iso: string | null | undefined, now: Date): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t > now.getTime() ? iso : null;
}

/**
 * A definite Stripe refusal for lack of balance. Refund: balance_insufficient
 * or insufficient_funds. Transfer: balance_insufficient only
 * (insufficient_funds on a transfer means "the source charge has less left",
 * a logic error that stays an error). Only a definite 4xx answer counts
 * (not 409 or 429): a timeout or 5xx may have created the object.
 */
export function isBalanceRefusal(err: unknown, what: "refund" | "transfer"): boolean {
  const code = stripeErrorCode(err);
  const codes = what === "refund" ? ["balance_insufficient", "insufficient_funds"] : ["balance_insufficient"];
  if (!code || !codes.includes(code)) return false;
  const e = err as { statusCode?: number; type?: string; raw?: { statusCode?: number } };
  const status = e?.statusCode ?? e?.raw?.statusCode;
  if (typeof status === "number") return status >= 400 && status < 500 && status !== 409 && status !== 429;
  return e?.type === "StripeInvalidRequestError";
}

/** Idempotency key of a settlement refund: attempt 1 keeps the old key. */
export function settlementRefundKey(paymentId: string, attempt: number): string {
  return attempt <= 1 ? `settle-refund-${paymentId}` : `settle-refund-${paymentId}-a${attempt}`;
}

/** Open or refresh the wait of an item. True when a new row was opened. */
export async function noteMoneyWait(admin: Admin, w: {
  kind: MoneyWaitKind;
  itemId: string;
  rideId: string;
  reason: MoneyWaitReason;
  amountCents: number;
  expectedAt?: string | null;
  availableCents?: number | null;
  reservedCents?: number | null;
}): Promise<boolean> {
  const { data, error } = await admin.rpc("note_money_wait", {
    p_kind: w.kind,
    p_item: w.itemId,
    p_ride: w.rideId,
    p_reason: w.reason,
    p_amount: Math.max(0, Math.round(w.amountCents)),
    p_expected_at: w.expectedAt ?? null,
    p_available: w.availableCents ?? null,
    p_reserved: w.reservedCents ?? null,
  });
  if (error) {
    console.error("note_money_wait failed", { kind: w.kind, item: w.itemId, error: error.message });
    return false;
  }
  return !!(data as { created?: boolean } | null)?.created;
}

/** Close the open wait of an item (no-op when none is open). Never throws. */
export async function resolveMoneyWait(admin: Admin, kind: MoneyWaitKind, itemId: string): Promise<void> {
  const { error } = await admin.rpc("resolve_money_wait", { p_kind: kind, p_item: itemId });
  if (error) console.error("resolve_money_wait failed", { kind, item: itemId, error: error.message });
}

/** Open waits of a ride as keys `${kind}:${itemId}`. Throws on DB errors. */
export async function openMoneyWaits(admin: Admin, rideId: string): Promise<Set<string>> {
  const { data, error } = await admin.from("money_waits").select("item_kind, item_id")
    .eq("ride_group_id", rideId).is("resolved_at", null);
  if (error) throw new Error(`money_waits read failed (ride ${rideId}): ${error.message}`);
  return new Set(((data ?? []) as Array<{ item_kind: string; item_id: string }>).map((r) => `${r.item_kind}:${r.item_id}`));
}

/**
 * Amendment 1: the wait of a settlement refund follows the payment row (SQL
 * sync_settlement_refund_wait), never the event. Alerts only for a new wait.
 */
export async function syncSettlementRefundWait(
  admin: Admin,
  paymentId: string,
  rideId: string,
  amountCents: number,
  now: Date,
): Promise<{ open: boolean; created: boolean }> {
  const { data, error } = await admin.rpc("sync_settlement_refund_wait", { p_payment: paymentId });
  if (error) throw new Error(`sync_settlement_refund_wait failed (${paymentId}): ${error.message}`);
  const out = { open: !!(data as { open?: boolean } | null)?.open, created: !!(data as { created?: boolean } | null)?.created };
  if (out.created) {
    await alertPlatformBalance(admin, rideId, { kind: "settlement_refund", amountCents, reason: "stripe_refund_pending" }, now);
  }
  return out;
}

/** Admin detail of the balance_low alert (German, no dashes). */
export function platformBalanceDetail(info: {
  kind: MoneyWaitKind;
  amountCents: number;
  reason: MoneyWaitReason;
  availableCents?: number | null;
  reservedCents?: number | null;
}): string {
  const parts = [`${MONEY_WAIT_LABELS[info.kind]} über ${info.amountCents} Cent wartet (${MONEY_WAIT_REASONS[info.reason]}).`];
  if (info.availableCents != null && info.reservedCents != null) {
    parts.push(`Verfügbar ${info.availableCents} Cent, gebunden für laufende Fahrten ${info.reservedCents} Cent, ` +
      `frei ${info.availableCents - info.reservedCents} Cent.`);
  }
  return parts.join(" ");
}

/** Lines after the balance_low detail. The payout rule is its own line, so no template cuts it off. */
export const PLATFORM_BALANCE_NOTES: readonly string[] = [
  "Erstattungen und Auszahlungen aus den Zahlungen der Mitfahrer laufen weiter. " +
    "Es warten nur Beträge, die Plattform-Guthaben brauchen.",
  PLATFORM_PAYOUT_RULE,
];

/**
 * balance_low at most once per Europe/Berlin day, over all rides. The marker
 * is claimed even without ADMIN_ALERT_EMAIL, so the log line does not repeat
 * every tick; it is released only when a configured mail could not be queued.
 */
export async function alertPlatformBalance(
  admin: Admin,
  rideId: string,
  info: { kind: MoneyWaitKind; amountCents: number; reason: MoneyWaitReason; availableCents?: number | null; reservedCents?: number | null },
  now: Date,
): Promise<void> {
  try {
    const marker = `alert:balance_low:${berlinDate(now)}`;
    const { data, error } = await admin.from("ride_group_events").select("ride_group_id").eq("event", marker).limit(1);
    if (error) {
      console.error("balance_low marker lookup failed", { error: error.message });
      return;
    }
    if ((data ?? []).length > 0) return;
    if (!(await claimMarker(admin, rideId, marker))) return;
    const queued = await sendMoneyAlert(admin, "balance_low", {
      rideId,
      detail: platformBalanceDetail(info),
      notes: [...PLATFORM_BALANCE_NOTES],
    });
    if (!queued && adminAlertEmail()) await releaseMarker(admin, rideId, marker);
  } catch (err) {
    console.error("balance_low alert failed", { error: (err as Error).message });
  }
}

/** One balance read per cron tick for /admin: reserved first, then Stripe. Never throws. */
export async function snapshotPlatformBalance(admin: Admin, stripe: Stripe): Promise<{ available: number; reserved: number } | null> {
  try {
    const reserved = await reservedPlatformCents(admin);
    const available = await availableEurCents(stripe);
    const { error } = await admin.rpc("record_platform_balance", { p_available: available, p_reserved: reserved });
    if (error) console.error("record_platform_balance failed", { error: error.message });
    return { available, reserved };
  } catch (err) {
    console.error("platform balance snapshot failed", { error: (err as Error).message });
    return null;
  }
}

const SIX_HOURS = 6 * 3600_000;

/**
 * Store when each held booking's charge becomes available at Stripe (one
 * charge read per payment in its life). Amendment 8: rows never checked come
 * first, then the oldest check; a failed row is retried at most every 6 h and
 * logged at most once a day. A row that never resolves stays "available"
 * (fully reserved) until it leaves the held statuses. Returns rows filled.
 */
export async function fillChargeAvailability(admin: Admin, stripe: Stripe, limit = 20, now = new Date()): Promise<number> {
  const retryBefore = new Date(now.getTime() - SIX_HOURS).toISOString();
  const { data, error } = await admin.from("payments")
    .select("id, stripe_charge_id, charge_available_checked_at")
    .in("status", HELD_STATUSES)
    .not("stripe_charge_id", "is", null)
    .is("charge_available_on", null)
    .or(`charge_available_checked_at.is.null,charge_available_checked_at.lt.${retryBefore}`)
    .order("charge_available_checked_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`charge availability lookup failed: ${error.message}`);
  let filled = 0;
  for (const row of (data ?? []) as Array<{ id: string; stripe_charge_id: string; charge_available_checked_at: string | null }>) {
    const checkedAt = now.toISOString();
    let on: string | null = null;
    let failure: string | null = null;
    try {
      const charge = await stripe.charges.retrieve(row.stripe_charge_id, { expand: ["balance_transaction"] });
      on = availableOnOf(charge as { balance_transaction?: unknown });
      if (!on) failure = "no balance transaction";
    } catch (err) {
      failure = (err as Error).message;
    }
    const patch: Record<string, unknown> = { charge_available_checked_at: checkedAt };
    if (on) patch.charge_available_on = on;
    const { error: upError } = await admin.from("payments").update(patch).eq("id", row.id).is("charge_available_on", null);
    if (upError) {
      console.error("charge availability write failed", { payment: row.id, error: upError.message });
      continue;
    }
    if (on) {
      filled++;
    } else {
      const last = row.charge_available_checked_at;
      if (!last || berlinDate(last) !== berlinDate(now)) {
        console.warn("charge availability unknown (counts as available)", { payment: row.id, error: failure });
      }
    }
  }
  return filled;
}

export type GateOutcome<T> =
  | { status: "done"; value: T }
  | { status: "waiting"; reason: "platform_balance" | "lease_busy"; availableCents?: number; reservedCents?: number };

/**
 * Run `fn` (one Stripe movement from the platform balance) under the global
 * platform-funds lease and only when free = available - reserved covers the
 * amount. Reserved is read BEFORE the Stripe balance: a refund or sourced
 * transfer landing between the two reads can only make free smaller. `fn` may
 * throw; the caller classifies the error. Lease busy: no wait row, no alert.
 * The item's wait is closed only when `isDone(value)` says the money moved or
 * nothing is owed any more; a value that means "not moved" (Stripe refused,
 * row changed meanwhile) keeps the wait open, so /admin, the stuck rule and
 * the payout rule still see the item (review 19.12.2026).
 */
export async function withPlatformFunds<T>(
  admin: Admin,
  stripe: Stripe,
  item: {
    kind: MoneyWaitKind;
    itemId: string;
    rideId: string;
    amountCents: number;
    excludePaymentId?: string | null;
    excludeTopupTransferId?: string | null;
  },
  fn: () => Promise<T>,
  now: Date,
  isDone: (value: T) => boolean,
): Promise<GateOutcome<T>> {
  const token = crypto.randomUUID();
  const { data: claimed, error: claimError } = await admin.rpc("claim_platform_funds_lease", {
    p_token: token, p_seconds: PLATFORM_FUNDS_LEASE_SECONDS,
  });
  if (claimError) throw new Error(`claim_platform_funds_lease failed: ${claimError.message}`);
  if (claimed !== true) {
    console.info("platform funds lease busy: item waits for the next tick", { kind: item.kind, item: item.itemId });
    return { status: "waiting", reason: "lease_busy" };
  }
  try {
    const reserved = await reservedPlatformCents(admin, {
      excludePaymentId: item.excludePaymentId, excludeTopupTransferId: item.excludeTopupTransferId,
    });
    const available = await availableEurCents(stripe, { ...PLATFORM_FUNDS_STRIPE_OPTIONS });
    const { error: recError } = await admin.rpc("record_platform_balance", { p_available: available, p_reserved: reserved });
    if (recError) console.error("record_platform_balance failed", { error: recError.message });
    if (available - reserved < item.amountCents) {
      await noteMoneyWait(admin, {
        kind: item.kind, itemId: item.itemId, rideId: item.rideId, reason: "platform_balance",
        amountCents: item.amountCents, expectedAt: null, availableCents: available, reservedCents: reserved,
      });
      await alertPlatformBalance(admin, item.rideId, {
        kind: item.kind, amountCents: item.amountCents, reason: "platform_balance", availableCents: available, reservedCents: reserved,
      }, now);
      return { status: "waiting", reason: "platform_balance", availableCents: available, reservedCents: reserved };
    }
    const value = await fn();
    if (isDone(value)) await resolveMoneyWait(admin, item.kind, item.itemId);
    return { status: "done", value };
  } finally {
    try {
      const { error } = await admin.rpc("release_platform_funds_lease", { p_token: token });
      if (error) console.error("release_platform_funds_lease failed (the lease expires)", { error: error.message });
    } catch (err) {
      console.error("release_platform_funds_lease failed (the lease expires)", { error: (err as Error).message });
    }
  }
}
