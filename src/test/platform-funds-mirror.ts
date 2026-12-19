// In-memory mirrors of the payout-decoupling SQL (20261219100000_payout_decoupling.sql)
// for the Vitest Postgres fakes: the platform-funds lease, reserved money,
// money_waits and the refund wait sync. One implementation, used by
// settlement-money.test.ts, settlement-sim/mem-db.ts and fakes.ts.
import { reservedPlatformCentsOf } from "../../supabase/functions/_shared/settlement";

type Row = Record<string, any>;

export interface MirrorDb {
  table(name: string): Row[];
  now(): Date;
  newId(prefix: string): string;
  /** topup_advance_budget of a ride (top-up mirrors only; default 0) */
  advanceBudget?: (rideId: string) => number;
}

export const PLATFORM_FUNDS_RPCS = new Set([
  "claim_platform_funds_lease",
  "release_platform_funds_lease",
  "platform_funds_reserved_cents",
  "record_platform_balance",
  "note_money_wait",
  "resolve_money_wait",
  "sync_settlement_refund_wait",
  "reconcile_money_waits",
]);

const KINDS = ["settlement_refund", "settlement_transfer", "topup_advance", "topup_waive", "topup_share"];
const REASONS = ["platform_balance", "stripe_balance_refused", "stripe_refund_pending"];
const HELD = ["paid", "retained", "transfer_failed"];

function state(db: MirrorDb): Row {
  const rows = db.table("platform_funds_state");
  let s = rows.find((r) => r.id === 1);
  if (!s) {
    s = { id: 1, lease_until: null, lease_token: null, last_available_cents: null, last_reserved_cents: null, last_checked_at: null };
    rows.push(s);
  }
  return s;
}

function openWait(db: MirrorDb, kind: string, item: string): Row | undefined {
  return db.table("money_waits").find((w) => w.item_kind === kind && w.item_id === item && w.resolved_at == null);
}

export function noteMoneyWaitMirror(db: MirrorDb, a: Row): { created: boolean; id: string } {
  if (!KINDS.includes(a.p_kind)) throw new Error(`note_money_wait: invalid kind ${a.p_kind}`);
  if (!REASONS.includes(a.p_reason)) throw new Error(`note_money_wait: invalid reason ${a.p_reason}`);
  if (!a.p_item || !a.p_ride) throw new Error("note_money_wait: item and ride required");
  const now = db.now().toISOString();
  const open = openWait(db, a.p_kind, a.p_item);
  if (open) {
    Object.assign(open, {
      reason: a.p_reason, amount_cents: Math.max(0, a.p_amount ?? 0), expected_at: a.p_expected_at ?? null,
      last_checked_at: now, checks: open.checks + 1,
      last_available_cents: a.p_available ?? null, last_reserved_cents: a.p_reserved ?? null,
    });
    return { created: false, id: open.id };
  }
  const row = {
    id: db.newId("money_waits"), item_kind: a.p_kind, item_id: a.p_item, ride_group_id: a.p_ride, reason: a.p_reason,
    amount_cents: Math.max(0, a.p_amount ?? 0), expected_at: a.p_expected_at ?? null, since: now, last_checked_at: now,
    checks: 1, last_available_cents: a.p_available ?? null, last_reserved_cents: a.p_reserved ?? null, resolved_at: null,
  };
  db.table("money_waits").push(row);
  return { created: true, id: row.id };
}

export function resolveMoneyWaitMirror(db: MirrorDb, kind: string, item: string): boolean {
  const open = openWait(db, kind, item);
  if (!open) return false;
  open.resolved_at = db.now().toISOString();
  return true;
}

export function reservedMirror(db: MirrorDb, a: Row = {}): number {
  return reservedPlatformCentsOf({
    payments: db.table("payments") as any,
    topups: db.table("settlement_topups").map((t) => ({ ...t, dispute_status: t.dispute_status ?? "none" })) as any,
    topupTransfers: db.table("settlement_topup_transfers") as any,
    corrections: db.table("settlement_corrections") as any,
  }, db.now(), { excludePaymentId: a.p_exclude_payment ?? null, excludeTopupTransferId: a.p_exclude_topup_transfer ?? null });
}

function syncRefundWait(db: MirrorDb, paymentId: string): { open: boolean; created: boolean } {
  const p = db.table("payments").find((r) => r.id === paymentId);
  if (!p) return { open: false, created: false };
  if (p.settlement_refund_status === "pending" && p.stripe_settlement_refund_id == null) {
    return { open: !!openWait(db, "settlement_refund", p.id), created: false };
  }
  if (p.settlement_refund_status === "pending" && p.settlement_refund_pending_reason === "insufficient_funds") {
    const note = noteMoneyWaitMirror(db, {
      p_kind: "settlement_refund", p_item: p.id, p_ride: p.ride_group_id, p_reason: "stripe_refund_pending",
      p_amount: p.settlement_refund_cents ?? 0,
    });
    return { open: true, created: note.created };
  }
  resolveMoneyWaitMirror(db, "settlement_refund", p.id);
  return { open: false, created: false };
}

function reconcile(db: MirrorDb): number {
  let n = 0;
  const pays = db.table("payments");
  const topups = db.table("settlement_topups");
  const tts = db.table("settlement_topup_transfers");
  for (const w of db.table("money_waits")) {
    if (w.resolved_at != null) continue;
    let close = false;
    if (w.item_kind === "settlement_refund") {
      close = !pays.some((p) => p.id === w.item_id && p.settlement_refund_status === "pending" &&
        (p.stripe_settlement_refund_id == null || p.settlement_refund_pending_reason === "insufficient_funds"));
    } else if (w.item_kind === "settlement_transfer") {
      close = !pays.some((p) => p.id === w.item_id && HELD.includes(p.status));
    } else {
      const kind = w.item_kind.slice(6);
      const paid = tts.some((x) => x.topup_id === w.item_id && x.status === "paid" && x.kind === kind);
      const t = topups.find((x) => x.id === w.item_id);
      const dispute = t?.dispute_status ?? "none";
      const advancePending = tts.some((x) => x.topup_id === w.item_id && x.kind === "advance" && x.status === "pending");
      const needed = !!t && (
        (kind === "advance" && (t.advance_shortfall_cents == null || advancePending) &&
          (t.status === "defaulted" || (t.status === "succeeded" && dispute === "lost"))) ||
        (kind === "waive" && t.status === "waived") ||
        (kind === "share" && t.status === "succeeded" && dispute !== "open" && dispute !== "lost"));
      close = paid || !needed;
    }
    if (close) {
      w.resolved_at = db.now().toISOString();
      n++;
    }
  }
  return n;
}

/** Runs one of PLATFORM_FUNDS_RPCS. Throws like Postgres on invalid input. */
export function platformFundsRpc(db: MirrorDb, fn: string, a: Row): unknown {
  switch (fn) {
    case "claim_platform_funds_lease": {
      if (!a.p_token) throw new Error("claim_platform_funds_lease: token required");
      const s = state(db);
      const now = db.now().getTime();
      if (s.lease_until != null && Date.parse(s.lease_until) >= now) return false;
      const secs = Math.max(30, Math.min(a.p_seconds ?? 600, 600));
      s.lease_until = new Date(now + secs * 1000).toISOString();
      s.lease_token = a.p_token;
      s.lease_seconds = secs; // test aid (not a column)
      return true;
    }
    case "release_platform_funds_lease": {
      const s = state(db);
      if (!a.p_token || s.lease_token !== a.p_token) return false;
      s.lease_until = null;
      s.lease_token = null;
      return true;
    }
    case "platform_funds_reserved_cents":
      return reservedMirror(db, a);
    case "record_platform_balance": {
      const s = state(db);
      s.last_available_cents = a.p_available;
      s.last_reserved_cents = a.p_reserved;
      s.last_checked_at = db.now().toISOString();
      return null;
    }
    case "note_money_wait":
      return noteMoneyWaitMirror(db, a);
    case "resolve_money_wait":
      return resolveMoneyWaitMirror(db, a.p_kind, a.p_item);
    case "sync_settlement_refund_wait":
      return syncRefundWait(db, a.p_payment);
    case "reconcile_money_waits":
      return reconcile(db);
    default:
      throw new Error(`platform funds mirror: ${fn} unknown`);
  }
}

// ---------------------------------------------------------------------------
// Top-up transfer RPCs (20261217100000_democratic_settlement.sql, with
// finish_topup_transfer as replaced in 20261219100000), the subset
// transferTopupPart and topupStep use.
// ---------------------------------------------------------------------------

export const TOPUP_TRANSFER_RPCS = new Set([
  "claim_topup_lease", "release_topup_lease", "topup_advance_budget", "reserve_topup_transfer", "finish_topup_transfer",
]);

export function topupRpc(db: MirrorDb, fn: string, a: Row): unknown {
  switch (fn) {
    case "claim_topup_lease": {
      const t = db.table("settlement_topups").find((x) => x.id === a.p_topup);
      if (!t) return false;
      if (t.lease_until && Date.parse(t.lease_until) > db.now().getTime()) return false;
      t.lease_until = new Date(db.now().getTime() + (a.p_seconds ?? 300) * 1000).toISOString();
      t.lease_token = a.p_token;
      return true;
    }
    case "release_topup_lease": {
      const t = db.table("settlement_topups").find((x) => x.id === a.p_topup);
      if (t && t.lease_token === a.p_token) {
        t.lease_until = null;
        t.lease_token = null;
      }
      return null;
    }
    case "topup_advance_budget":
      return db.advanceBudget?.(a.p_ride) ?? 0;
    case "reserve_topup_transfer": {
      const kind = a.p_kind as string;
      const t = db.table("settlement_topups").find((x) => x.id === a.p_topup);
      if (!t) return { reserved: false, reason: "not_found" };
      const rows = db.table("settlement_topup_transfers");
      const x = rows.find((r) => r.topup_id === t.id && r.kind === kind);
      if (x && (x.status === "pending" || x.status === "paid")) {
        return { reserved: true, created: false, id: x.id, amount_cents: x.amount_cents, status: x.status, stripe_transfer_id: x.stripe_transfer_id, attempt: x.attempt };
      }
      const dispute = t.dispute_status ?? "none";
      if (kind === "share" && (t.status !== "succeeded" || dispute === "open" || dispute === "lost")) return { reserved: false, reason: "not_collected" };
      if (kind === "advance" && !(t.status === "defaulted" || (t.status === "succeeded" && dispute === "lost"))) return { reserved: false, reason: "not_defaulted" };
      if (kind === "waive" && t.status !== "waived") return { reserved: false, reason: "not_waived" };
      const other = rows.filter((r) => r.topup_id === t.id && r.kind !== kind && (r.status === "pending" || r.status === "paid"))
        .reduce((sum, r) => sum + r.amount_cents, 0);
      const owed = Math.max(0, t.share_cents - other);
      const amount = kind === "advance" ? Math.min(owed, db.advanceBudget?.(t.ride_group_id) ?? 0) : owed;
      if (kind === "advance") t.advance_shortfall_cents = Math.max(0, owed - Math.max(amount, 0));
      if (amount <= 0) return { reserved: false, reason: owed <= 0 ? "nothing_owed" : "no_budget", owed_cents: owed };
      const source = kind === "share" && t.paid_via !== "out_of_band" ? t.stripe_charge_id : null;
      let row = x;
      if (row) {
        Object.assign(row, { amount_cents: amount, status: "pending", stripe_transfer_id: null, attempt: Math.min(row.attempt + 1, 50), source_charge_id: source });
      } else {
        row = { id: db.newId("stt"), topup_id: t.id, ride_group_id: t.ride_group_id, kind, amount_cents: amount, source_charge_id: source, status: "pending", stripe_transfer_id: null, attempt: 1 };
        rows.push(row);
      }
      return { reserved: true, created: true, id: row.id, amount_cents: amount, status: "pending", owed_cents: owed, attempt: row.attempt };
    }
    case "finish_topup_transfer": {
      const x = db.table("settlement_topup_transfers").find((r) => r.id === a.p_transfer);
      if (!x) return { applied: false, reason: "not_found" };
      const ok = (x.status === "pending" && ["paid", "failed", "reversed"].includes(a.p_status)) ||
        (x.status === "paid" && a.p_status === "reversed") ||
        (x.status === "failed" && ["paid", "reversed"].includes(a.p_status) && a.p_stripe_transfer_id) ||
        x.status === a.p_status;
      if (!ok) return { applied: false, reason: "not_allowed", status: x.status };
      const was = x.status;
      x.status = a.p_status;
      x.stripe_transfer_id = a.p_stripe_transfer_id ?? x.stripe_transfer_id;
      x.amount_cents = a.p_amount ?? x.amount_cents;
      // 20261219100000 6b: a refused advance is undecided again (shortfall back to NULL)
      if (x.kind === "advance" && was === "pending" && a.p_status === "failed") {
        const t = db.table("settlement_topups").find((r) => r.id === x.topup_id);
        if (t) t.advance_shortfall_cents = null;
      }
      return { applied: true };
    }
    default:
      throw new Error(`top-up mirror: ${fn} unknown`);
  }
}

/** Open wait rows (test helper). */
export function openWaitsOf(db: MirrorDb): Row[] {
  return db.table("money_waits").filter((w) => w.resolved_at == null);
}
