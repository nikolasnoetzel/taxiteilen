// Mails of the receipt-settlement money path (cron-payout, stripe-webhook).
//
// Templates live in ./emails.ts (owned by the lifecycle stage: `templates`
// and `settlementTemplates`). This module looks them up BY KEY at runtime, so
// the money path does not break when a template is renamed or not deployed
// yet: a missing template is skipped with a log line and WITHOUT consuming its
// exactly-once marker, so the mail still goes out on a later run.
//
// Exactly-once markers are rows in ride_group_events (PRIMARY KEY
// (ride_group_id, event)), the mechanism cron-payout already uses for
// payout_blocked_notified.
//
// Admin alerts use admin_settlement_urgent(kind, lines, url) when present and
// a plain internal mail rendered here otherwise, so an alert is never lost.
//
// Imported by the Vitest suite: only TYPES from ./stripe.ts and ./money.ts,
// no Deno globals at module level.
import * as emails from "./emails.ts";
import { enqueueEmail, type Rendered } from "./emails.ts";
import { button, para, renderMail, t } from "./email-layout.ts";
import { cfg } from "./config.ts";
import type { refundPayment } from "./money.ts";

/** The service-role Supabase client (typed like money.ts). */
export type Admin = Parameters<typeof refundPayment>[0];

type TemplateFn = (...args: unknown[]) => Rendered;

function templateFn(key: string): TemplateFn | null {
  const mod = emails as unknown as Record<string, Record<string, unknown> | undefined>;
  for (const group of [mod.settlementTemplates, mod.templates]) {
    const fn = group?.[key];
    if (typeof fn === "function") return fn as TemplateFn;
  }
  return null;
}

/** Whether emails.ts has a template with this key. */
export function hasTemplate(key: string): boolean {
  return templateFn(key) !== null;
}

/**
 * Render the template `key` with `args` and enqueue it (label = key). False
 * when the template does not exist, cannot be rendered or the enqueue_email
 * RPC failed (nothing is queued): a mail must never break a money step, and
 * the caller releases its marker so a later run retries.
 */
export async function enqueueTemplate(admin: Admin, to: string, key: string, args: unknown[]): Promise<boolean> {
  const fn = templateFn(key);
  if (!fn) {
    console.warn(`settlement mail '${key}' skipped: template not available`);
    return false;
  }
  let rendered: Rendered;
  try {
    rendered = fn(...args);
  } catch (err) {
    console.error(`settlement mail '${key}' could not be rendered`, { error: (err as Error).message });
    return false;
  }
  // Every key sent here is transactional (mail-labels.test.ts), so false
  // means the queue refused it, never an opt-out.
  return await enqueueEmail(admin, to, rendered, key);
}

/**
 * Claim an exactly-once marker. True only for the caller that inserted it; a
 * duplicate (already sent) or a DB error (unknown: better no mail than two)
 * answers false.
 */
export async function claimMarker(admin: Admin, rideId: string, event: string): Promise<boolean> {
  const { error } = await admin.from("ride_group_events").insert({ ride_group_id: rideId, event });
  if (!error) return true;
  if ((error as { code?: string }).code !== "23505") {
    console.error("ride_group_events marker insert failed", { ride: rideId, event, error: error.message });
  }
  return false;
}

/** Release a marker after the mail could not be queued, so a later run retries. */
export async function releaseMarker(admin: Admin, rideId: string, event: string): Promise<void> {
  const { error } = await admin.from("ride_group_events").delete().eq("ride_group_id", rideId).eq("event", event);
  if (error) console.error("ride_group_events marker delete failed", { ride: rideId, event, error: error.message });
}

/** Markers of a ride that start with the prefix (one read instead of one insert attempt per row). Throws on DB errors. */
export async function markersWithPrefix(admin: Admin, rideId: string, prefix: string): Promise<Set<string>> {
  const { data, error } = await admin.from("ride_group_events").select("event").eq("ride_group_id", rideId);
  if (error) throw new Error(`ride_group_events read failed (ride ${rideId}): ${error.message}`);
  return new Set(
    ((data ?? []) as Array<{ event: string }>).map((r) => r.event).filter((e) => e.startsWith(prefix)),
  );
}

/** Send `key` once per (ride, marker). Missing template: no marker, false. */
export async function sendOnce(
  admin: Admin,
  rideId: string,
  marker: string,
  to: string,
  key: string,
  args: unknown[],
): Promise<boolean> {
  if (!hasTemplate(key)) {
    console.warn(`settlement mail '${key}' skipped: template not available`);
    return false;
  }
  if (!(await claimMarker(admin, rideId, marker))) return false;
  const queued = await enqueueTemplate(admin, to, key, args);
  if (!queued) await releaseMarker(admin, rideId, marker);
  return queued;
}

function configValue(key: string): string | undefined {
  try {
    return (cfg as unknown as (k: string) => string | undefined)(key);
  } catch {
    return undefined;
  }
}

function denoEnv(key: string): string | undefined {
  const deno = (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno;
  try {
    return deno?.env?.get?.(key) || undefined;
  } catch {
    return undefined;
  }
}

/** ADMIN_ALERT_EMAIL (spec D.4, Vault key): config first, then the function env; null when unset. */
export function adminAlertEmail(): string | null {
  const value = configValue("ADMIN_ALERT_EMAIL") ?? denoEnv("ADMIN_ALERT_EMAIL");
  return value && value.includes("@") ? value : null;
}

function siteBase(): string {
  // Same default as _shared/config.ts (www is the primary host since the domain move)
  return (configValue("SITE_URL") ?? "https://www.taxi-teilen.de").replace(/\/+$/, "");
}

/** Kinds of urgent admin alerts raised by the money path. */
export type MoneyAlertKind =
  | "balance_low"
  | "settlement_refund_failed"
  | "capacity_invariant"
  | "settlement_amount_invalid"
  | "payment_refunded_by_hand"
  | "second_settlement_refund"
  | "chargeback_blocks_refund"
  | "chargeback_lost_after_transfer"
  | "correction_refund_failed"
  | "fixed_resale_capacity"
  | "reconciliation_mismatch"
  | "topup_failed"
  | "topup_defaulted"
  | "topup_advance_short"
  | "topup_disputed"
  | "topup_duplicate_refunded"
  | "topup_error"
  | "topup_capped"
  | "topup_mandate_missing";

export interface MoneyAlertInfo {
  rideId?: string | null;
  paymentId?: string | null;
  /** Plain-text detail for the admin (codes and amounts only, no personal data). */
  detail: string;
  /** Further lines after the detail, each at most 300 characters (the template cuts longer lines). */
  notes?: string[];
}

export const MONEY_ALERT_TITLES: Record<MoneyAlertKind, string> = {
  balance_low: "Plattform-Guthaben reicht nicht",
  settlement_refund_failed: "Abrechnungs-Erstattung fehlgeschlagen",
  capacity_invariant: "Abrechnung gestoppt: mehr Plätze bezahlt als angeboten",
  settlement_amount_invalid: "Abrechnung gestoppt: Betrag fehlt oder passt nicht",
  payment_refunded_by_hand: "Zahlung wurde von Hand voll erstattet",
  second_settlement_refund: "Zweite Abrechnungs-Erstattung für eine Zahlung",
  chargeback_blocks_refund: "Rückbuchung blockiert Erstattung",
  chargeback_lost_after_transfer: "Rückbuchung verloren, Anteil war schon ausgezahlt",
  correction_refund_failed: "Korrektur-Erstattung fehlgeschlagen",
  fixed_resale_capacity: "Festpreis-Fahrt: mehr Plätze gehalten als angeboten",
  reconciliation_mismatch: "Abgleich mit Stripe passt nicht",
  topup_failed: "Nachbelastung fehlgeschlagen (Zahlungslink verschickt)",
  topup_defaulted: "Nachzahlung nach Frist offen",
  topup_advance_short: "Vorschuss reicht nicht für den offenen Anteil",
  topup_disputed: "Rückbuchung einer Nachbelastung",
  topup_duplicate_refunded: "Doppelte Nachzahlung erstattet",
  topup_error: "Nachbelastung hängt",
  topup_capped: "Nachbelastung gekürzt (Mitteilung oder Einwilligung)",
  topup_mandate_missing: "Zahlungsart für Nachbelastung nicht gespeichert",
};

/** Kind of the lifecycle template (SettlementAlertKind in emails.ts) for a money alert. */
const TEMPLATE_KIND: Record<MoneyAlertKind, string> = {
  balance_low: "other",
  settlement_refund_failed: "refund_failed",
  capacity_invariant: "stuck_executing",
  settlement_amount_invalid: "stuck_executing",
  payment_refunded_by_hand: "other",
  second_settlement_refund: "other",
  chargeback_blocks_refund: "blocked_chargeback",
  chargeback_lost_after_transfer: "other",
  correction_refund_failed: "refund_failed",
  fixed_resale_capacity: "other",
  reconciliation_mismatch: "other",
  topup_failed: "topup_failed",
  topup_defaulted: "topup_defaulted",
  topup_advance_short: "topup_advance_short",
  topup_disputed: "topup_disputed",
  topup_duplicate_refunded: "topup_duplicate_refunded",
  topup_error: "topup_error",
  topup_capped: "topup_capped",
  topup_mandate_missing: "other",
};

export function moneyAlertLines(kind: MoneyAlertKind, info: MoneyAlertInfo): string[] {
  return [
    MONEY_ALERT_TITLES[kind],
    info.detail,
    ...(info.notes ?? []),
    ...(info.rideId ? [`Fahrt: ${info.rideId}`] : []),
    ...(info.paymentId ? [`Zahlung: ${info.paymentId}`] : []),
    `Code: ${kind}`,
  ];
}

export function adminRideUrl(rideId?: string | null): string {
  return `${siteBase()}/admin?tab=belege${rideId ? `&fahrt=${rideId}` : ""}`;
}

/** Internal fallback when emails.ts has no admin_settlement_urgent template (admins only, German). */
export function renderMoneyAlert(kind: MoneyAlertKind, info: MoneyAlertInfo, url: string): Rendered {
  const title = MONEY_ALERT_TITLES[kind];
  return renderMail({
    subject: `[TaxiTeilen Admin] Dringend: ${title}`,
    preheader: info.detail.slice(0, 120),
    kicker: { label: "Dringend", tone: "danger" },
    headline: title,
    blocks: [
      ...moneyAlertLines(kind, info).slice(1).map((line) => para(t`${line}`)),
      button("Öffnen", url),
    ],
    reason: "Du bekommst diese E-Mail, weil du bei TaxiTeilen Belege prüfst.",
  });
}

/** Marker that records "this alert was logged without a recipient" (keeps the mail marker free). */
export function loggedAlertMarker(marker: string): string {
  return `${marker}:logged`;
}

/**
 * Urgent admin alert (spec E.4 admin_settlement_urgent). With `marker`, at
 * most once per (ride, marker). Without ADMIN_ALERT_EMAIL it is only logged,
 * and with a marker only once: the claim goes to `<marker>:logged`, so the
 * mail marker stays free and the alert is mailed once the address is set.
 * Never throws: an alert must not undo the money step that raised it.
 */
export async function sendMoneyAlert(
  admin: Admin,
  kind: MoneyAlertKind,
  info: MoneyAlertInfo,
  opts: { marker?: string } = {},
): Promise<boolean> {
  try {
    const to = adminAlertEmail();
    const marked = !!(opts.marker && info.rideId);
    const logLine = () =>
      console.error(`settlement alert ${kind}`, { ride: info.rideId ?? null, payment: info.paymentId ?? null, detail: info.detail });
    if (!to) {
      if (marked && !(await claimMarker(admin, info.rideId!, loggedAlertMarker(opts.marker!)))) return false;
      logLine();
      console.error("ADMIN_ALERT_EMAIL is not configured: settlement alert only logged", { kind });
      return false;
    }
    if (marked && !(await claimMarker(admin, info.rideId!, opts.marker!))) return false;
    logLine();
    const url = adminRideUrl(info.rideId);
    const fn = templateFn("admin_settlement_urgent");
    let rendered: Rendered | null = null;
    if (fn) {
      try {
        rendered = fn(TEMPLATE_KIND[kind], moneyAlertLines(kind, info), url);
      } catch (err) {
        console.error("admin_settlement_urgent could not be rendered, using the fallback", { error: (err as Error).message });
      }
    }
    const queued = await enqueueEmail(admin, to, rendered ?? renderMoneyAlert(kind, info, url), `admin_settlement_${kind}`);
    // Not queued: free the marker, so the next run that hits the same state alerts again.
    if (!queued && marked) await releaseMarker(admin, info.rideId!, opts.marker!);
    return queued;
  } catch (err) {
    console.error("settlement alert failed", { kind, error: (err as Error).message });
    return false;
  }
}
