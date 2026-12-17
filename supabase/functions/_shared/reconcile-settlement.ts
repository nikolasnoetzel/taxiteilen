// Reconciliation of receipt settlements with Stripe (spec C.7).
//
// reconcilePayment is pure: given a frozen payment, the refunds Stripe lists
// for its charge, its transfer row and the netted receivables, it returns the
// identities that do not hold. reconcileRecentSettlements is the nightly check
// (cron-settlement calls it, batch 25 payments of rides settled in the last 7
// days, plus rides with a correction made in the last 7 days, which can be up
// to 30 days after settlement); it compares the SUM OF STRIPE REFUNDS BY metadata.kind AND STATUS with
// the DB, not charge.amount_refunded alone, and alerts the admin on drift.
// Rules version 2 (D.9): the identity includes topup_cents, the base transfer
// is final_share - topup_share, a correction may be split over the top-up
// charge (topup_refund_cents), and reconcileTopup checks each top-up touched
// in the last days against its PaymentIntent, refunds and transfers.
//
// Imported by the Vitest suite: only TYPES from ./stripe.ts.
import type { Stripe } from "./stripe.ts";
import { type Admin, sendMoneyAlert } from "./stripe-settlement-notify.ts";

export interface ReconcilePaymentRow {
  id: string;
  ride_group_id: string;
  status: string;
  amount_cents: number;
  stripe_charge_id: string | null;
  final_share_cents: number | null;
  final_fee_cents: number | null;
  settlement_refund_cents: number | null;
  prior_refunded_cents: number | null;
  platform_absorbed_cents: number | null;
  settlement_refund_status: string | null;
  out_of_band_paid_cents: number | null;
  /** v2: the top-up of this booking (NULL/0 when none) */
  topup_cents?: number | null;
  topup_share_cents?: number | null;
}

export interface StripeRefundLite {
  id: string;
  amount: number;
  status: string | null;
  /** metadata.kind ('settlement', 'correction') or null for refunds made by hand / full refunds */
  kind: string | null;
}

export interface ReconcileInput {
  payment: ReconcilePaymentRow;
  refunds: StripeRefundLite[];
  transfer: { amount_cents: number; status: string } | null;
  nettedCents: number;
}

export interface ReconcileIssue {
  code: string;
  detail: string;
}

function sumOf(refunds: StripeRefundLite[], kind: string | null, statuses: string[]): number {
  return refunds
    .filter((r) => (kind === null ? true : r.kind === kind) && statuses.includes(r.status ?? ""))
    .reduce((s, r) => s + r.amount, 0);
}

/** C.7 identities of one payment by its terminal state. Empty = consistent. */
export function reconcilePayment(input: ReconcileInput): ReconcileIssue[] {
  const p = input.payment;
  const issues: ReconcileIssue[] = [];
  if (p.final_share_cents == null) return [{ code: "not_frozen", detail: "Zahlung ohne eingefrorene Beträge" }];
  const share = p.final_share_cents;
  const fee = p.final_fee_cents ?? 0;
  const refund = p.settlement_refund_cents ?? 0;
  const prior = p.prior_refunded_cents ?? 0;
  const absorbed = p.platform_absorbed_cents ?? 0;
  const topup = p.topup_cents ?? 0;
  if (share + fee + refund + prior !== p.amount_cents + absorbed + topup) {
    issues.push({ code: "amount_identity", detail: `${share}+${fee}+${refund}+${prior} != ${p.amount_cents}+${absorbed}+${topup}` });
  }

  const settlementSucceeded = sumOf(input.refunds, "settlement", ["succeeded"]);
  const allSucceeded = sumOf(input.refunds, null, ["succeeded"]);
  const standingTransfer = input.transfer && input.transfer.status === "paid" ? input.transfer : null;
  const status = p.settlement_refund_status;

  if (p.status === "refunded") {
    if (standingTransfer && standingTransfer.amount_cents > 0) {
      issues.push({ code: "refunded_but_transferred", detail: `Transfer ${standingTransfer.amount_cents} trotz voller Erstattung` });
    }
    if (status === "not_needed_chargeback") {
      if (settlementSucceeded > 0) issues.push({ code: "refund_after_chargeback", detail: `Abrechnungs-Erstattung ${settlementSucceeded} trotz Rückbuchung` });
    } else if (allSucceeded !== p.amount_cents) {
      issues.push({ code: "full_refund_sum", detail: `Stripe-Erstattungen ${allSucceeded}, Zahlung ${p.amount_cents}` });
    }
    return issues;
  }

  if (p.status !== "transferred") return issues; // still running: nothing terminal to check

  // The top-up share goes out as its own transfer (settlement_topup_transfers)
  const expectedTransfer = Math.max(0, share - (p.topup_share_cents ?? 0) - input.nettedCents);
  if (!standingTransfer) {
    issues.push({ code: "transfer_missing", detail: `kein Transfer, erwartet ${expectedTransfer}` });
  } else if (standingTransfer.amount_cents !== expectedTransfer) {
    issues.push({ code: "transfer_amount", detail: `Transfer ${standingTransfer.amount_cents}, erwartet ${expectedTransfer}` });
  }

  switch (status) {
    case "succeeded":
    case "none":
      if (settlementSucceeded !== (status === "none" ? 0 : refund)) {
        issues.push({ code: "refund_sum", detail: `Stripe ${settlementSucceeded}, erwartet ${status === "none" ? 0 : refund}` });
      }
      break;
    case "manual_paid":
      if (settlementSucceeded !== 0) issues.push({ code: "refund_sum", detail: `Stripe ${settlementSucceeded}, erwartet 0 (von Hand bezahlt)` });
      if ((p.out_of_band_paid_cents ?? 0) !== refund) {
        issues.push({ code: "out_of_band", detail: `von Hand ${p.out_of_band_paid_cents ?? 0}, erwartet ${refund}` });
      }
      break;
    case "failed":
    case "canceled":
      issues.push({ code: "refund_unpaid", detail: `Erstattung ${status}, ${refund} noch von Hand auszuzahlen` });
      break;
    case "pending":
      // Not terminal: Stripe completes or fails it (webhook). Checked again later.
      break;
    case "not_needed_refunded":
      // Fully refunded by hand after the transfer went out: the platform carries the share.
      issues.push({ code: "refunded_by_hand", detail: `Zahlung von Hand voll erstattet, Transfer ${standingTransfer?.amount_cents ?? 0} steht` });
      break;
    default:
      issues.push({ code: "refund_status", detail: `Status ${status ?? "leer"} bei ausgezahlter Zahlung` });
  }
  return issues;
}

/**
 * C.7 corrections: sum of corrections = sum of Stripe refunds tagged
 * 'correction' on the booking charge; each has a receivable. The part a
 * correction took from the top-up charge (topup_refund_cents, C.6) is checked
 * by reconcileTopup against that charge.
 */
export function reconcileCorrections(input: {
  corrections: Array<{ id: string; amount_cents: number; status: string; topup_refund_cents?: number | null }>;
  refunds: StripeRefundLite[];
  receivableCorrectionIds: string[];
}): ReconcileIssue[] {
  const issues: ReconcileIssue[] = [];
  const dbSum = input.corrections.filter((c) => c.status === "succeeded")
    .reduce((s, c) => s + c.amount_cents - (c.topup_refund_cents ?? 0), 0);
  const stripeSum = sumOf(input.refunds, "correction", ["succeeded"]);
  if (dbSum !== stripeSum) issues.push({ code: "correction_sum", detail: `DB ${dbSum}, Stripe ${stripeSum}` });
  for (const c of input.corrections) {
    if (!input.receivableCorrectionIds.includes(c.id)) issues.push({ code: "correction_receivable", detail: `Korrektur ${c.id} ohne Forderung` });
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Top-ups (D.9)
// ---------------------------------------------------------------------------

export interface ReconcileTopupRow {
  id: string;
  ride_group_id: string;
  status: string;
  amount_cents: number;
  share_cents: number;
  refunded_cents: number;
  dispute_status: string;
  stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null;
}

export interface ReconcileTopupInput {
  topup: ReconcileTopupRow;
  /** the top-up's PaymentIntent as Stripe has it (null: none recorded or not found) */
  intent: { status: string; amount_received: number; topup_id: string | null } | null;
  /** refunds on the top-up charge */
  refunds: StripeRefundLite[];
  /** settlement_topup_transfers of this top-up */
  transfers: Array<{ kind: string; amount_cents: number; status: string }>;
  /** the ride's top-up half is finished (ride_settlements.topups_done_at) */
  rideTopupsDone: boolean;
}

/** D.9 identities of one top-up. Empty = consistent. */
export function reconcileTopup(input: ReconcileTopupInput): ReconcileIssue[] {
  const t = input.topup;
  const issues: ReconcileIssue[] = [];
  const committed = input.transfers.filter((x) => x.status === "paid" || x.status === "pending")
    .reduce((s, x) => s + x.amount_cents, 0);
  const paid = input.transfers.filter((x) => x.status === "paid").reduce((s, x) => s + x.amount_cents, 0);
  if (committed > t.share_cents) {
    issues.push({ code: "topup_transfer_over_share", detail: `Transfers ${committed}, Anteil ${t.share_cents}` });
  }
  if (input.intent && input.intent.topup_id && input.intent.topup_id !== t.id) {
    issues.push({ code: "topup_intent_foreign", detail: `PaymentIntent gehört zu ${input.intent.topup_id}` });
  }
  switch (t.status) {
    case "succeeded": {
      // paid through the link or out of band: no off-session PI to compare
      if (input.intent && input.intent.amount_received !== t.amount_cents) {
        issues.push({ code: "topup_amount_received", detail: `Stripe ${input.intent.amount_received}, Nachzahlung ${t.amount_cents}` });
      }
      const refunded = input.refunds.filter((r) => r.kind !== "topup_duplicate" && r.status === "succeeded")
        .reduce((s, r) => s + r.amount, 0);
      if (t.stripe_charge_id && refunded !== t.refunded_cents) {
        issues.push({ code: "topup_refund_sum", detail: `Stripe ${refunded}, DB ${t.refunded_cents}` });
      }
      if (input.rideTopupsDone && t.dispute_status !== "open" && t.dispute_status !== "lost" && paid !== t.share_cents) {
        issues.push({ code: "topup_transfer_sum", detail: `Transfers ${paid}, Anteil ${t.share_cents}` });
      }
      break;
    }
    case "defaulted":
      if (input.intent && input.intent.status === "succeeded") {
        issues.push({ code: "topup_paid_but_defaulted", detail: "Stripe meldet die Nachzahlung als bezahlt" });
      }
      break;
    case "waived":
    case "canceled":
      if (input.intent && input.intent.status === "succeeded") {
        issues.push({ code: "topup_paid_but_closed", detail: `Stripe meldet die Nachzahlung als bezahlt, Status ${t.status}` });
      }
      if (input.transfers.some((x) => x.kind === "share" && (x.status === "paid" || x.status === "pending"))) {
        issues.push({ code: "topup_share_without_payment", detail: "Anteil überwiesen, aber Nachzahlung nicht bezahlt" });
      }
      break;
    default:
      break; // still running
  }
  return issues;
}

/**
 * Nightly D.9 check over top-ups touched in the last `days` days (at most
 * `batch`). A top-up that cannot be checked is reported as a mismatch.
 */
export async function reconcileRecentTopups(
  admin: Admin,
  stripe: Stripe,
  opts: { days?: number; batch?: number; now?: Date; alert?: boolean } = {},
): Promise<ReconcileReport> {
  const days = opts.days ?? 7;
  const batch = opts.batch ?? 25;
  const since = new Date((opts.now ?? new Date()).getTime() - days * 86_400_000).toISOString();
  const report: ReconcileReport = { checked: 0, mismatches: [] };
  const { data, error } = await admin.from("settlement_topups")
    .select("id, ride_group_id, status, amount_cents, share_cents, refunded_cents, dispute_status, stripe_payment_intent_id, stripe_charge_id")
    .gte("updated_at", since)
    .in("status", ["succeeded", "defaulted", "waived", "canceled"])
    .order("updated_at", { ascending: false })
    .limit(batch);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return report;
    throw new Error(`settlement_topups lookup failed: ${error.message}`);
  }
  for (const t of (data ?? []) as ReconcileTopupRow[]) {
    report.checked++;
    try {
      let intent: ReconcileTopupInput["intent"] = null;
      if (t.stripe_payment_intent_id) {
        const pi = await stripe.paymentIntents.retrieve(t.stripe_payment_intent_id);
        intent = { status: pi.status, amount_received: pi.amount_received ?? 0, topup_id: pi.metadata?.topup_id ?? null };
      }
      const refunds = t.stripe_charge_id ? await listRefunds(stripe, t.stripe_charge_id) : [];
      const [{ data: transfers, error: tError }, { data: settlement, error: sError }] = await Promise.all([
        admin.from("settlement_topup_transfers").select("kind, amount_cents, status").eq("topup_id", t.id),
        admin.from("ride_settlements").select("topups_done_at").eq("ride_group_id", t.ride_group_id).maybeSingle(),
      ]);
      if (tError || sError) throw new Error(`lookup failed: ${(tError ?? sError)?.message}`);
      const issues = reconcileTopup({
        topup: t,
        intent,
        refunds,
        transfers: (transfers ?? []) as ReconcileTopupInput["transfers"],
        rideTopupsDone: !!(settlement as { topups_done_at: string | null } | null)?.topups_done_at,
      });
      if (issues.length > 0) report.mismatches.push({ ride_group_id: t.ride_group_id, payment_id: null, issues: issues.map((i) => ({ ...i, detail: `Nachzahlung ${t.id}: ${i.detail}` })) });
    } catch (err) {
      report.mismatches.push({ ride_group_id: t.ride_group_id, payment_id: null, issues: [{ code: "topup_check_failed", detail: `Nachzahlung ${t.id}: ${(err as Error).message}` }] });
    }
  }
  if (opts.alert !== false) {
    for (const m of report.mismatches) {
      await sendMoneyAlert(admin, "reconciliation_mismatch", {
        rideId: m.ride_group_id,
        paymentId: null,
        detail: m.issues.map((i) => `${i.code}: ${i.detail}`).join("; "),
      }, { marker: `alert:reconcile_topup:${m.issues.map((i) => i.detail.slice(12, 48)).join(",")}:${m.issues.map((i) => i.code).join(",")}` });
    }
  }
  return report;
}

async function listRefunds(stripe: Stripe, chargeId: string): Promise<StripeRefundLite[]> {
  const out: StripeRefundLite[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 10; page++) {
    const params: Stripe.RefundListParams = { charge: chargeId, limit: 100 };
    if (startingAfter) params.starting_after = startingAfter;
    const list: Stripe.ApiList<Stripe.Refund> = await stripe.refunds.list(params);
    for (const r of list.data) out.push({ id: r.id, amount: r.amount, status: r.status, kind: r.metadata?.kind ?? null });
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return out;
}

export interface ReconcileReport {
  checked: number;
  mismatches: Array<{ ride_group_id: string; payment_id: string | null; issues: ReconcileIssue[] }>;
}

/**
 * Nightly C.7 check over payments of rides settled in the last `days` days
 * (at most `batch` payments). Throws only when the ride list cannot be read;
 * a single payment that cannot be checked is reported as a mismatch.
 */
export async function reconcileRecentSettlements(
  admin: Admin,
  stripe: Stripe,
  opts: { days?: number; correctionDays?: number; batch?: number; now?: Date; alert?: boolean } = {},
): Promise<ReconcileReport> {
  const days = opts.days ?? 7;
  // Corrections are allowed up to 30 days after settled_at (B.6): rides with a
  // recent correction are checked again, whatever their settled_at.
  const correctionDays = opts.correctionDays ?? 7;
  const batch = opts.batch ?? 25;
  const nowMs = (opts.now ?? new Date()).getTime();
  const since = new Date(nowMs - days * 86_400_000).toISOString();
  const correctionsSince = new Date(nowMs - correctionDays * 86_400_000).toISOString();
  const report: ReconcileReport = { checked: 0, mismatches: [] };

  const [{ data: rides, error }, { data: corrected, error: correctedError }] = await Promise.all([
    admin
      .from("ride_settlements")
      .select("ride_group_id, settled_at")
      .eq("status", "settled")
      .gte("settled_at", since)
      .order("settled_at", { ascending: false })
      .limit(batch),
    admin
      .from("settlement_corrections")
      .select("ride_group_id, created_at")
      .gte("created_at", correctionsSince)
      .order("created_at", { ascending: false })
      .limit(batch),
  ]);
  if (error) throw new Error(`settled rides lookup failed: ${error.message}`);
  if (correctedError) throw new Error(`corrected rides lookup failed: ${correctedError.message}`);
  const rideIds: string[] = [];
  for (const r of [...((corrected ?? []) as Array<{ ride_group_id: string }>), ...((rides ?? []) as Array<{ ride_group_id: string }>)]) {
    if (!rideIds.includes(r.ride_group_id)) rideIds.push(r.ride_group_id);
  }

  for (const rideId of rideIds) {
    if (report.checked >= batch) break;
    try {
      const { data: payments, error: payError } = await admin
        .from("payments")
        .select("id, ride_group_id, status, amount_cents, stripe_charge_id, final_share_cents, final_fee_cents, " +
          "settlement_refund_cents, prior_refunded_cents, platform_absorbed_cents, settlement_refund_status, out_of_band_paid_cents, " +
          "topup_cents, topup_share_cents")
        .eq("ride_group_id", rideId)
        .not("final_share_cents", "is", null);
      if (payError) throw new Error(`payments lookup failed: ${payError.message}`);
      const rows = (payments ?? []) as unknown as ReconcilePaymentRow[];
      const ids = rows.map((p) => p.id);
      const [{ data: transfers, error: tError }, { data: recoveries, error: rError }, { data: corrections, error: cError }] = await Promise.all([
        admin.from("transfers").select("payment_id, amount_cents, status").eq("ride_group_id", rideId),
        ids.length ? admin.from("receivable_recoveries").select("payment_id, amount_cents").in("payment_id", ids) : Promise.resolve({ data: [], error: null }),
        admin.from("settlement_corrections").select("id, payment_id, amount_cents, status, topup_refund_cents").eq("ride_group_id", rideId),
      ]);
      if (tError || rError || cError) throw new Error(`lookup failed: ${(tError ?? rError ?? cError)?.message}`);
      const transferBy = new Map(((transfers ?? []) as Array<{ payment_id: string; amount_cents: number; status: string }>).map((t) => [t.payment_id, t]));
      const nettedBy = new Map<string, number>();
      for (const r of (recoveries ?? []) as Array<{ payment_id: string; amount_cents: number }>) {
        nettedBy.set(r.payment_id, (nettedBy.get(r.payment_id) ?? 0) + r.amount_cents);
      }
      const correctionRows = (corrections ?? []) as Array<{ id: string; payment_id: string; amount_cents: number; status: string; topup_refund_cents?: number | null }>;
      let receivableIds: string[] = [];
      if (correctionRows.length > 0) {
        const { data: rec, error: recError } = await admin
          .from("initiator_receivables")
          .select("correction_id")
          .in("correction_id", correctionRows.map((c) => c.id));
        if (recError) throw new Error(`receivables lookup failed: ${recError.message}`);
        receivableIds = ((rec ?? []) as Array<{ correction_id: string }>).map((r) => r.correction_id);
      }

      for (const p of rows) {
        report.checked++;
        const refunds = p.stripe_charge_id ? await listRefunds(stripe, p.stripe_charge_id) : [];
        const issues = reconcilePayment({ payment: p, refunds, transfer: transferBy.get(p.id) ?? null, nettedCents: nettedBy.get(p.id) ?? 0 });
        const mine = correctionRows.filter((c) => c.payment_id === p.id);
        if (mine.length > 0) issues.push(...reconcileCorrections({ corrections: mine, refunds, receivableCorrectionIds: receivableIds }));
        if (issues.length > 0) report.mismatches.push({ ride_group_id: rideId, payment_id: p.id, issues });
      }
    } catch (err) {
      report.mismatches.push({ ride_group_id: rideId, payment_id: null, issues: [{ code: "check_failed", detail: (err as Error).message }] });
    }
  }

  if (opts.alert !== false) {
    for (const m of report.mismatches) {
      await sendMoneyAlert(admin, "reconciliation_mismatch", {
        rideId: m.ride_group_id,
        paymentId: m.payment_id,
        detail: m.issues.map((i) => `${i.code}: ${i.detail}`).join("; "),
      }, { marker: `alert:reconcile:${m.payment_id ?? "ride"}:${m.issues.map((i) => i.code).join(",")}` });
    }
  }
  return report;
}
