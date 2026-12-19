// Receipt settlement money path (spec C.2 to C.6) against the REAL code in
// supabase/functions/_shared/stripe-settlement*.ts. Postgres and Stripe are
// in-memory fakes defined below (fuller than src/test/fakes.ts: filters,
// unique keys, the payments CHECK constraints, the settlement RPCs, refunds
// with statuses, disputes, balance, idempotency keys, lost responses).
//
// Every scenario ends with the money identities of A.4: per payment
// final_share + final_fee + settlement_refund + X = amount + absorbed, no
// rider pays more than the upfront amount, sum of transfers <= f * K.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyFixedResaleCap,
  emptySettlementResults,
  refundPendingReason,
  settlementRefundParams,
  fixedResaleCapEnabled,
  refundHalfDone,
  refundStatusFromStripe,
  runReceiptSettlements,
  settlementAmounts,
  settlementTransferCents,
  settlementTransferMoved,
  withinCapacity,
  type SettlementRunResults,
} from "../../supabase/functions/_shared/stripe-settlement";
import {
  classifyChargeRefund,
  handleDisputeClosed,
  handleRefundEvent,
  ownRefundCents,
  receiptCardFingerprint,
  receiptCheckoutFields,
  storeCardFingerprint,
} from "../../supabase/functions/_shared/stripe-settlement-webhook";
import { reconcilePayment, reconcileRecentSettlements } from "../../supabase/functions/_shared/reconcile-settlement";
import {
  allocateResoldPersons,
  canTransition,
  divRound,
  nextRefundStatus,
  settlementTerms,
  topupResolvedForInitiator,
  upfrontCharge,
  type SettlementRefundStatus,
  type SettlementStatus,
} from "../../supabase/functions/_shared/settlement";
import { riderCharge } from "../../supabase/functions/_shared/pricing";
import { hasTemplate, sendMoneyAlert } from "../../supabase/functions/_shared/stripe-settlement-notify";
import {
  fillChargeAvailability,
  isBalanceRefusal,
  PLATFORM_FUNDS_LEASE_SECONDS,
  PLATFORM_FUNDS_STRIPE_OPTIONS,
  settlementRefundKey,
  withPlatformFunds,
} from "../../supabase/functions/_shared/platform-funds";
import { planTopupTick, topupStep } from "../../supabase/functions/_shared/settlement-topup-cron";
import { DEFAULT_TOPUP_CONFIG, endMandate } from "../../supabase/functions/_shared/stripe-topup";
import { openWaitsOf, PLATFORM_FUNDS_RPCS, platformFundsRpc, TOPUP_TRANSFER_RPCS, topupRpc, type MirrorDb } from "./platform-funds-mirror";

// The settlement templates are written by the lifecycle stage in emails.ts.
// The money path looks them up by key; these stand-ins are used only where
// emails.ts has none yet (the real ones win), so the scenarios do not depend
// on that stage. "with the real templates" below checks the real signatures.
const { STAND_INS, TEMPLATE_CALLS } = vi.hoisted(() => {
  const mail = (subject: string, text: string) => ({ subject, html: `<p>${text}</p>`, text });
  return {
    TEMPLATE_CALLS: [] as Array<{ key: string; args: unknown[]; real: boolean }>,
    STAND_INS: {
      settlement_result_rider: (_ctx: unknown, _id: string, a: { refundCents: number }) => mail("Abgerechnet", `Erstattet ${a.refundCents}`),
      payout_sent_receipt: (_ctx: unknown, amount: number, a: { nettedCents?: number }) =>
        mail("Auszahlung", `Überwiesen ${amount}${a.nettedCents ? `, ${a.nettedCents} verrechnet` : ""}`),
    } as Record<string, (...args: any[]) => { subject: string; html: string; text: string }>,
  };
});
vi.mock("../../supabase/functions/_shared/emails.ts", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const real = (actual.settlementTemplates ?? {}) as Record<string, (...args: unknown[]) => unknown>;
  const merged: Record<string, unknown> = { ...real };
  for (const [key, fn] of Object.entries({ ...STAND_INS, ...real })) {
    merged[key] = (...args: unknown[]) => {
      TEMPLATE_CALLS.push({ key, args, real: key in real });
      return (fn as (...a: unknown[]) => unknown)(...args);
    };
  }
  return { ...actual, settlementTemplates: merged };
});

// ===========================================================================
// In-memory Postgres (the subset the money path uses)
// ===========================================================================

type Row = Record<string, any>;
type DbError = { message: string; code?: string };
type Result = { data: any; error: DbError | null; count?: number | null };

const UNIQUE: Record<string, string[][]> = {
  ride_group_events: [["ride_group_id", "event"]],
  receivable_recoveries: [["receivable_id", "payment_id"]],
  transfers: [["payment_id"]],
  payment_signals: [["payment_id"]],
  initiator_receivables: [["correction_id"]],
};
const NO_ID = new Set(["ride_group_events", "receivable_recoveries", "ride_settlements", "settlement_config", "payment_signals"]);
const HELD_ALLOC = ["paid", "retained", "transfer_failed", "transferred"];
const LATE_ALLOC = ["retained", "transfer_failed", "transferred"];

function paymentCheck(p: Row): string | null {
  if (p.amount_cents !== p.share_cents + p.fee_cents + (p.buffer_cents ?? 0)) return "payments_amount_parts";
  const parts = ["final_share_cents", "final_fee_cents", "settlement_refund_cents", "prior_refunded_cents", "platform_absorbed_cents"];
  const set = parts.filter((k) => p[k] != null).length;
  if (set === 0) return null;
  if (set !== parts.length) return "payments_settlement_parts";
  if (parts.some((k) => p[k] < 0)) return "payments_settlement_parts";
  if (p.final_share_cents + p.final_fee_cents + p.settlement_refund_cents + p.prior_refunded_cents !== p.amount_cents + p.platform_absorbed_cents) {
    return "payments_settlement_parts";
  }
  return null;
}

class Query implements PromiseLike<Result> {
  private filters: Array<(r: Row) => boolean> = [];
  private op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private payload: any = null;
  private returning = false;
  private head = false;
  private counting = false;
  private orders: Array<{ col: string; asc: boolean; nullsFirst: boolean }> = [];
  private lim: number | null = null;
  private mode: "many" | "single" | "maybe" = "many";

  constructor(private db: MemDb, private table: string) {}

  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    if (this.op !== "select") this.returning = true;
    if (opts?.head) this.head = true;
    if (opts?.count) this.counting = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = "insert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Row | Row[], _opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  update(patch: Row) {
    this.op = "update";
    this.payload = patch;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(c: string, v: unknown) { this.filters.push((r) => r[c] === v); return this; }
  neq(c: string, v: unknown) { this.filters.push((r) => r[c] !== v); return this; }
  in(c: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[c])); return this; }
  is(c: string, v: unknown) { this.filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return this; }
  not(c: string, op: string, v: unknown) {
    if (op !== "is" || v !== null) throw new Error(`fake: not(${op}) unsupported`);
    this.filters.push((r) => r[c] != null);
    return this;
  }
  lt(c: string, v: any) { this.filters.push((r) => r[c] != null && r[c] < v); return this; }
  lte(c: string, v: any) { this.filters.push((r) => r[c] != null && r[c] <= v); return this; }
  gt(c: string, v: any) { this.filters.push((r) => r[c] != null && r[c] > v); return this; }
  gte(c: string, v: any) { this.filters.push((r) => r[c] != null && r[c] >= v); return this; }
  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    const asc = opts?.ascending !== false;
    this.orders.push({ col, asc, nullsFirst: opts?.nullsFirst ?? !asc });
    return this;
  }
  /** PostgREST or(): "col.op.value,col.op.value" with is/eq/neq/lt/lte/gt/gte. */
  or(expr: string) {
    const tests = expr.split(",").map((part) => {
      const m = /^([a-z_]+)\.([a-z]+)\.(.*)$/.exec(part);
      if (!m) throw new Error(`fake: or(${part}) unsupported`);
      const [, c, op, raw] = m;
      const v = raw === "null" ? null : raw;
      return (r: Row) => {
        const x = r[c];
        switch (op) {
          case "is": return v === null ? x == null : String(x) === v;
          case "eq": return x != null && String(x) === v;
          case "neq": return x != null && String(x) !== v;
          case "lt": return x != null && x < (v as string);
          case "lte": return x != null && x <= (v as string);
          case "gt": return x != null && x > (v as string);
          case "gte": return x != null && x >= (v as string);
          default: throw new Error(`fake: or op ${op} unsupported`);
        }
      };
    });
    this.filters.push((r) => tests.some((t) => t(r)));
    return this;
  }
  limit(n: number) { this.lim = n; return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, fail?: ((e: any) => B | PromiseLike<B>) | null) {
    return Promise.resolve().then(() => this.exec()).then(ok, fail);
  }

  private shape(rows: Row[]): Result {
    const copies = rows.map((r) => ({ ...r }));
    if (this.mode === "single") {
      return copies.length === 1 ? { data: copies[0], error: null } : { data: null, error: { message: "not exactly one row", code: "PGRST116" } };
    }
    if (this.mode === "maybe") {
      return copies.length > 1 ? { data: null, error: { message: "more than one row" } } : { data: copies[0] ?? null, error: null };
    }
    return { data: copies, error: null };
  }

  private exec(): Result {
    const fail = this.db.takeFailure(this.table, this.op);
    if (fail) return { data: null, error: fail };
    const rows = this.db.table(this.table);
    const match = (r: Row) => this.filters.every((f) => f(r));

    if (this.op === "select") {
      let out = rows.filter(match);
      for (const o of [...this.orders].reverse()) {
        out = [...out].sort((a, b) => {
          const x = a[o.col], y = b[o.col];
          if (x == null || y == null) return x == null && y == null ? 0 : (x == null ? -1 : 1) * (o.nullsFirst ? 1 : -1);
          return x === y ? 0 : (x < y ? -1 : 1) * (o.asc ? 1 : -1);
        });
      }
      if (this.lim != null) out = out.slice(0, this.lim);
      if (this.head) return { data: null, error: null, count: out.length };
      const res = this.shape(out);
      if (this.counting) res.count = out.length;
      return res;
    }
    if (this.op === "insert" || this.op === "upsert") {
      const written: Row[] = [];
      for (const raw of this.payload as Row[]) {
        const row = { ...raw };
        if (!NO_ID.has(this.table) && row.id == null) row.id = `${this.table}_${++this.db.seq}`;
        const dup = this.db.findDuplicate(this.table, row);
        if (dup) {
          if (this.op === "insert") return { data: null, error: { message: "duplicate key value", code: "23505" } };
          Object.assign(dup, row);
          written.push(dup);
          continue;
        }
        if (this.table === "payments") {
          const bad = paymentCheck(row);
          if (bad) return { data: null, error: { message: `check constraint ${bad}` } };
        }
        rows.push(row);
        written.push(row);
      }
      return this.returning ? this.shape(written) : { data: null, error: null };
    }
    if (this.op === "update") {
      this.db.updates.push({ table: this.table, patch: { ...this.payload } });
      const hits = rows.filter(match);
      for (const r of hits) {
        const next = { ...r, ...this.payload };
        if (this.table === "payments") {
          const bad = paymentCheck(next);
          if (bad) return { data: null, error: { message: `check constraint ${bad}` } };
        }
      }
      for (const r of hits) {
        Object.assign(r, this.payload);
        if (this.table === "payments") r.updated_at = this.db.tick();
      }
      return this.returning ? this.shape(hits) : { data: null, error: null };
    }
    // delete
    const keep = rows.filter((r) => !match(r));
    const removed = rows.length - keep.length;
    rows.splice(0, rows.length, ...keep);
    return { data: null, error: null, count: removed };
  }
}

class MemDb {
  tables: Record<string, Row[]> = {};
  seq = 0;
  clock = Date.parse("2026-12-20T10:00:00Z");
  now = new Date("2026-12-20T10:00:00Z");
  mails: Array<{ to: string; label: string; subject: string; text: string }> = [];
  settlementEvents: Row[] = [];
  rpcCalls: Array<{ fn: string; args: Row }> = [];
  /** every update statement (table, patch), for write-count assertions */
  updates: Array<{ table: string; patch: Row }> = [];
  /** test hook: runs before each rpc (to interleave a concurrent writer) */
  beforeRpc: ((fn: string) => void) | null = null;
  private failures: Array<{ key: string; error: DbError }> = [];
  advanceBudgetCents = 0;
  readonly mirror: MirrorDb = {
    table: (n) => this.table(n), now: () => this.now, newId: (p) => `${p}_${++this.seq}`, advanceBudget: () => this.advanceBudgetCents,
  };

  table(name: string): Row[] {
    return (this.tables[name] ??= []);
  }
  tick(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }
  failNext(table: string, op: string, message = "simulated db error") {
    this.failures.push({ key: `${table}:${op}`, error: { message } });
  }
  takeFailure(table: string, op: string): DbError | null {
    const i = this.failures.findIndex((f) => f.key === `${table}:${op}`);
    if (i < 0) return null;
    return this.failures.splice(i, 1)[0].error;
  }
  findDuplicate(table: string, row: Row): Row | null {
    for (const cols of UNIQUE[table] ?? [["id"]]) {
      const hit = this.table(table).find((r) => cols.every((c) => r[c] != null && r[c] === row[c]));
      if (hit) return hit;
    }
    if (table === "payments" || table === "ride_groups") {
      return this.table(table).find((r) => r.id === row.id) ?? null;
    }
    return null;
  }
  from(table: string) {
    return new Query(this, table);
  }
  one(table: string, pred: (r: Row) => boolean): Row {
    const r = this.table(table).find(pred);
    if (!r) throw new Error(`fake: no row in ${table}`);
    return r;
  }

  async rpc(fn: string, args: Row): Promise<Result> {
    this.rpcCalls.push({ fn, args });
    this.beforeRpc?.(fn);
    const fail = this.takeFailure(`rpc:${fn}`, "call");
    if (fail) return { data: null, error: fail };
    try {
      if (PLATFORM_FUNDS_RPCS.has(fn)) return { data: platformFundsRpc(this.mirror, fn, args), error: null };
      if (TOPUP_TRANSFER_RPCS.has(fn)) return { data: topupRpc(this.mirror, fn, args), error: null };
      switch (fn) {
        case "settlement_transition":
          return { data: this.transition(args), error: null };
        case "set_settlement_refund_status":
          return { data: this.setRefundStatus(args), error: null };
        case "ride_resale_allocation":
          return { data: this.allocation(args.p_group), error: null };
        case "set_topup_status": {
          // Mirror of set_topup_status for the tick tests: sticky end states, the patch as given.
          const t = this.table("settlement_topups").find((r) => r.id === args.p_topup);
          if (!t) return { data: { applied: false, reason: "not_found" }, error: null };
          if (t.status !== args.p_to && ["succeeded", "waived", "canceled"].includes(t.status)) {
            return { data: { applied: false, reason: "ignored_sticky", from: t.status, to: args.p_to, version: t.version }, error: null };
          }
          const from = t.status;
          Object.assign(t, args.p_patch ?? {});
          t.status = args.p_to;
          t.version = (t.version ?? 0) + 1;
          return { data: { applied: true, from, to: args.p_to, version: t.version }, error: null };
        }
        case "enqueue_email": {
          const p = args.payload;
          this.mails.push({ to: p.to, label: p.label, subject: p.subject, text: p.text });
          return { data: 1, error: null };
        }
        default:
          return { data: null, error: { message: `fake: rpc ${fn} unknown` } };
      }
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  private transition(a: Row): Row {
    const s = this.table("ride_settlements").find((r) => r.ride_group_id === a.p_ride);
    if (!s) return { applied: false, reason: "not_found" };
    const ride = this.one("ride_groups", (r) => r.id === a.p_ride);
    const to = a.p_to as SettlementStatus;
    const out = (reason: string) => ({ applied: false, reason, status: s.status, version: s.version });
    if (s.status === to && (to === "settled" || to === "void")) return out("unchanged");
    if (to === "void" && ["executing", "settled"].includes(s.status)) return out("settlement_executing");
    if (!a.p_from.includes(s.status)) return out("status_mismatch");
    if (a.p_expected_version != null && a.p_expected_version !== s.version) return out("version_conflict");
    if (!canTransition(s.status, to)) throw new Error(`invalid transition ${s.status} -> ${to}`);
    if (to === "executing" && s.status !== "executing") {
      if (ride.status !== "locked") return out("ride_not_locked");
      if (!s.settle_due_at || Date.parse(s.settle_due_at) > this.now.getTime()) return out("not_due");
      if (this.table("disputes").some((d) => d.ride_group_id === a.p_ride && d.status === "open")) return out("open_dispute");
      if (this.table("receipt_objections").some((o) => o.ride_group_id === a.p_ride && o.status === "open")) return out("open_objection");
      if (this.table("profiles").some((p) => p.user_id === ride.initiator_id && p.blocked_at)) return out("initiator_blocked");
    }
    const patch = { ...(a.p_patch ?? {}) };
    const add: string[] = patch.add_escalation_reasons ?? [];
    delete patch.add_escalation_reasons;
    if (to === "executing" && s.status !== "executing" && !patch.execution_started_at) patch.execution_started_at = this.now.toISOString();
    if (to === "settled" && !patch.settled_at) patch.settled_at = this.now.toISOString();
    const from = s.status;
    Object.assign(s, patch);
    s.escalation_reasons = [...new Set([...(s.escalation_reasons ?? []), ...add])];
    s.status = to;
    s.version += 1;
    this.settlementEvents.push({ ride: a.p_ride, from, to, patch: a.p_patch });
    return { applied: true, from, status: to, version: s.version };
  }

  private setRefundStatus(a: Row): string {
    const p = this.table("payments").find((r) => r.id === a.p_payment);
    if (!p) return "not_found";
    const outcome = nextRefundStatus(p.settlement_refund_status ?? null, a.p_to, {
      eventCreatedAt: a.p_event_created, lastEventAt: p.last_refund_event_at,
    });
    if (outcome === "applied" || outcome === "unchanged") {
      p.settlement_refund_status = a.p_to;
      if (a.p_event_created) {
        p.last_refund_event_at = !p.last_refund_event_at || a.p_event_created > p.last_refund_event_at ? a.p_event_created : p.last_refund_event_at;
      }
      if (a.p_to === "succeeded") p.settlement_refunded_at ??= this.now.toISOString();
      p.updated_at = this.tick();
    }
    return outcome;
  }

  /** Mirror of ride_resale_allocation (A.6). */
  private allocation(rideId: string): Row[] {
    const ride = this.one("ride_groups", (r) => r.id === rideId);
    const own = this.table("memberships").find((m) => m.ride_group_id === rideId && m.user_id === ride.initiator_id && m.status === "active");
    const capacity = ride.seats_total - (own?.num_persons ?? 1);
    const held: Row[] = [];
    for (const m of this.table("memberships")) {
      if (m.ride_group_id !== rideId || m.role !== "rider" || m.user_id === ride.initiator_id) continue;
      const p = this.table("payments").find((x) => x.membership_id === m.id);
      if (!p) continue;
      const ok = (["active", "no_show"].includes(m.status) && HELD_ALLOC.includes(p.status)) ||
        (m.status === "cancelled_late" && LATE_ALLOC.includes(p.status));
      if (ok) held.push({ m, p });
    }
    const alloc = allocateResoldPersons(
      held.map(({ m, p }) => ({ id: p.id, persons: m.num_persons, kind: m.status, cancelledAt: m.cancelled_at ?? null, paymentId: p.id })),
      capacity,
    );
    return held.map(({ m, p }) => ({
      membership_id: m.id, payment_id: p.id, user_id: m.user_id, kind: m.status, num_persons: m.num_persons,
      cancelled_at: m.cancelled_at ?? null, payment_status: p.status, resold_persons: alloc.resold[p.id],
      capacity, held_persons: alloc.heldPersons, unassigned_excess: alloc.unassignedExcess,
    }));
  }
}

// ===========================================================================
// Stripe simulator
// ===========================================================================

class StripeError extends Error {
  /** like stripe-node: a definite 4xx answer */
  type = "StripeInvalidRequestError";
  statusCode = 400;
  constructor(public code: string, message = code) {
    super(message);
  }
}

interface SimCharge {
  id: string; amount: number; amount_refunded: number; refunded: boolean; disputed: boolean;
  payment_intent: string; payment_method_details: any;
  /** payout decoupling: when the charge's funds become available (unix) and whether they are */
  availableOn: number; settled: boolean; pendingSourced: number;
}
interface SimRefund {
  id: string; object: "refund"; amount: number; charge: string; payment_intent: string; status: string;
  metadata: Record<string, string>; created: number; failure_reason: string | null; pending_reason?: string | null;
}
/** 25.12.2026 00:00 UTC: a booking charge's funds are pending until then (after db.now). */
const DEFAULT_AVAILABLE_ON = Math.floor(Date.parse("2026-12-25T00:00:00Z") / 1000);
interface SimTransfer {
  id: string; amount: number; destination: string; transfer_group: string; metadata: Record<string, string>;
  source_transaction: string | null; reversed: boolean;
}

class StripeSim {
  chargeMap = new Map<string, SimCharge>();
  intentMap = new Map<string, { id: string; latest_charge: string }>();
  refundList: SimRefund[] = [];
  transferList: SimTransfer[] = [];
  disputeList: Array<{ id: string; charge: string; status: string; created: number }> = [];
  availableEur = 10_000_000;
  calls: Array<{ api: string; params: any; key?: string; opts?: any }> = [];
  /** balance reads with their request options (kept out of `calls`) */
  balanceReads: Array<{ params: any; opts: any }> = [];
  refundStatusOnCreate = "succeeded";
  /** live mode: a refund on a settled charge without enough available balance is held pending (insufficient_funds) */
  holdRefundsWhenShort = false;
  /** a transfer with source_transaction on a SETTLED charge draws on the available balance */
  sourceNeedsAvailableWhenSettled = false;
  private idem = new Map<string, { params: string; result: any }>();
  private failures: Array<{ api: string; when: "before" | "after"; error: Error; match?: (params: any) => boolean }> = [];
  private n = 0;
  private clock = 1_800_000_000;

  addCharge(id: string, amount: number, pi: string, opts: { settled?: boolean; availableOn?: number } = {}) {
    this.chargeMap.set(id, {
      id, amount, amount_refunded: 0, refunded: false, disputed: false, payment_intent: pi, payment_method_details: { card: { fingerprint: `fp_${id}` } },
      availableOn: opts.availableOn ?? DEFAULT_AVAILABLE_ON, settled: !!opts.settled, pendingSourced: 0,
    });
    this.intentMap.set(pi, { id: pi, latest_charge: id });
  }
  /** The charge's funds become available: its net (minus refunds and sourced transfers) moves into availableEur. */
  chargeSettle(id: string) {
    const ch = this.chargeMap.get(id)!;
    if (ch.settled) return;
    ch.settled = true;
    this.availableEur += ch.amount - ch.amount_refunded - ch.pendingSourced;
  }
  fail(api: string, when: "before" | "after", error: Error = new Error("network error")) {
    this.failures.push({ api, when, error });
  }
  /** Like fail, but only for a call whose params match (e.g. one booking's refund). */
  failWhen(api: string, when: "before" | "after", error: Error, match: (params: any) => boolean) {
    this.failures.push({ api, when, error, match });
  }
  private take(api: string, when: "before" | "after", params?: any): Error | null {
    const i = this.failures.findIndex((f) => f.api === api && f.when === when && (!f.match || f.match(params)));
    return i < 0 ? null : this.failures.splice(i, 1)[0].error;
  }
  private idempotent<T>(api: string, key: string | undefined, params: any, make: () => T): T {
    if (key) {
      const hit = this.idem.get(`${api}:${key}`);
      if (hit) {
        if (hit.params !== JSON.stringify(params)) throw new StripeError("idempotency_error", "Keys for idempotent requests can only be used with the same parameters");
        return hit.result;
      }
    }
    const result = make();
    if (key) this.idem.set(`${api}:${key}`, { params: JSON.stringify(params), result });
    return result;
  }
  openDispute(chargeId: string, status = "needs_response") {
    const d = { id: `dp_${++this.n}`, charge: chargeId, status, created: ++this.clock };
    this.disputeList.push(d);
    this.chargeMap.get(chargeId)!.disputed = true;
    return d;
  }
  closeDispute(id: string, status: "won" | "lost") {
    const d = this.disputeList.find((x) => x.id === id)!;
    d.status = status;
    return d;
  }
  /** A refund that Stripe completes or fails later (webhook refund.updated / refund.failed). */
  settleRefund(id: string, status: "succeeded" | "failed" | "canceled") {
    const r = this.refundList.find((x) => x.id === id)!;
    const ch = this.chargeMap.get(r.charge)!;
    if (status !== "succeeded" && r.status !== "failed" && r.status !== "canceled") {
      ch.amount_refunded -= r.amount;
      ch.refunded = false;
    }
    // a refund Stripe held for balance is paid from the available balance when it goes through
    if (status === "succeeded" && r.status === "pending" && r.pending_reason === "insufficient_funds") this.availableEur -= r.amount;
    r.status = status;
    r.pending_reason = null;
    r.failure_reason = status === "failed" ? "expired_or_canceled_card" : null;
    return { ...r };
  }
  /** A refund made by hand in the dashboard (no metadata). */
  dashboardRefund(chargeId: string, amount?: number) {
    const ch = this.chargeMap.get(chargeId)!;
    const amt = amount ?? ch.amount - ch.amount_refunded;
    const r: SimRefund = { id: `re_${++this.n}`, object: "refund", amount: amt, charge: chargeId, payment_intent: ch.payment_intent, status: "succeeded", metadata: {}, created: ++this.clock, failure_reason: null };
    this.refundList.push(r);
    ch.amount_refunded += amt;
    ch.refunded = ch.amount_refunded >= ch.amount;
    return r;
  }
  of(api: string) {
    return this.calls.filter((c) => c.api === api);
  }
  openDisputeOf(chargeId: string) {
    return this.disputeList.some((d) => d.charge === chargeId && !["won", "lost", "warning_closed", "prevented"].includes(d.status));
  }

  paymentIntents = {
    retrieve: async (id: string) => {
      const pi = this.intentMap.get(id);
      if (!pi) throw new StripeError("resource_missing");
      return { ...pi };
    },
  };
  charges = {
    retrieve: async (id: string, params?: { expand?: string[] }) => {
      this.calls.push({ api: "charges.retrieve", params: id });
      const ch = this.chargeMap.get(id);
      if (!ch) throw new StripeError("resource_missing");
      const { availableOn, settled, pendingSourced: _p, ...plain } = ch;
      if (params?.expand?.includes("balance_transaction")) {
        return { ...plain, balance_transaction: { id: `txn_${id}`, available_on: availableOn, status: settled ? "available" : "pending" } };
      }
      return { ...plain, balance_transaction: `txn_${id}` };
    },
  };
  disputes = {
    list: async (params: { charge: string }) => ({
      data: this.disputeList.filter((d) => d.charge === params.charge).map((d) => ({ ...d })),
      has_more: false,
    }),
  };
  balance = {
    retrieve: async (params?: any, opts?: any) => {
      this.balanceReads.push({ params, opts });
      return { available: [{ currency: "eur", amount: this.availableEur }, { currency: "usd", amount: 999 }] };
    },
  };
  refunds = {
    create: async (params: any, opts?: { idempotencyKey?: string }) => {
      this.calls.push({ api: "refunds.create", params, key: opts?.idempotencyKey });
      const before = this.take("refunds.create", "before", params);
      if (before) throw before;
      const refund = this.idempotent("refunds", opts?.idempotencyKey, params, () => {
        const chargeId = params.charge ?? this.intentMap.get(params.payment_intent)?.latest_charge;
        const ch = this.chargeMap.get(chargeId);
        if (!ch) throw new StripeError("resource_missing");
        if (ch.disputed && this.openDisputeOf(ch.id)) throw new StripeError("charge_disputed");
        const remaining = ch.amount - ch.amount_refunded;
        if (remaining <= 0) throw new StripeError("charge_already_refunded");
        const amount = params.amount ?? remaining;
        if (amount > remaining) throw new StripeError("amount_too_large");
        let status = params.amount == null ? "succeeded" : this.refundStatusOnCreate;
        let pendingReason: string | null = status === "pending" ? "charge_pending" : null;
        if (ch.settled) {
          // live mode: a refund of a settled charge comes from the available balance
          if (this.holdRefundsWhenShort && this.availableEur < amount) {
            status = "pending";
            pendingReason = "insufficient_funds";
          } else {
            this.availableEur -= amount;
            if (status === "pending") pendingReason = "processing";
          }
        }
        const r: SimRefund = {
          id: `re_${++this.n}`, object: "refund", amount, charge: ch.id, payment_intent: ch.payment_intent,
          status, pending_reason: pendingReason,
          metadata: params.metadata ?? {}, created: ++this.clock, failure_reason: null,
        };
        ch.amount_refunded += amount;
        ch.refunded = ch.amount_refunded >= ch.amount;
        this.refundList.push(r);
        return r;
      });
      const after = this.take("refunds.create", "after", params);
      if (after) throw after; // the refund exists, the response is lost
      return { ...refund };
    },
    list: async (params: { charge: string }) => ({
      data: this.refundList.filter((r) => r.charge === params.charge).sort((a, b) => b.created - a.created).map((r) => ({ ...r })),
      has_more: false,
    }),
    retrieve: async (id: string) => {
      this.calls.push({ api: "refunds.retrieve", params: id });
      const r = this.refundList.find((x) => x.id === id);
      if (!r) throw new StripeError("resource_missing");
      return { ...r };
    },
  };
  transfers = {
    create: async (params: any, opts?: { idempotencyKey?: string }) => {
      this.calls.push({ api: "transfers.create", params, key: opts?.idempotencyKey, opts });
      const before = this.take("transfers.create", "before", params);
      if (before) throw before;
      const transfer = this.idempotent("transfers", opts?.idempotencyKey, params, () => {
        if (params.source_transaction) {
          const ch = this.chargeMap.get(params.source_transaction);
          if (!ch) throw new StripeError("resource_missing");
          if (params.amount > ch.amount - ch.amount_refunded) throw new StripeError("insufficient_funds", "source_transaction has less left than the transfer");
          if (ch.settled && this.sourceNeedsAvailableWhenSettled) {
            if (this.availableEur < params.amount) throw new StripeError("balance_insufficient");
            this.availableEur -= params.amount;
          } else if (!ch.settled) {
            ch.pendingSourced += params.amount;
          }
        } else {
          if (this.availableEur < params.amount) throw new StripeError("balance_insufficient");
          this.availableEur -= params.amount;
        }
        const t: SimTransfer = {
          id: `tr_${++this.n}`, amount: params.amount, destination: params.destination, transfer_group: params.transfer_group,
          metadata: params.metadata ?? {}, source_transaction: params.source_transaction ?? null, reversed: false,
        };
        this.transferList.push(t);
        return t;
      });
      const after = this.take("transfers.create", "after", params);
      if (after) throw after;
      return { ...transfer };
    },
    list: async (params: { transfer_group: string }) => ({
      data: this.transferList.filter((t) => t.transfer_group === params.transfer_group).map((t) => ({ ...t })),
      has_more: false,
    }),
  };
}

// ===========================================================================
// Scenario helpers
// ===========================================================================

let db: MemDb;
let stripe: StripeSim;
const admin = () => db as any;
const sk = () => stripe as any;
let connectReady = true;

const RIDE = "ride-1";
const INITIATOR = "user-init";

interface RiderSpec { persons?: number; status?: string; paymentStatus?: string; cancelledAt?: string }

function seedReceiptRide(opts: {
  riders?: RiderSpec[];
  richtpreis?: number;
  seats?: number;
  initiatorPersons?: number;
  approved?: number | null;
  total?: number | null;
  decision?: string;
  settleDueAt?: string;
  /** a second ride next to RIDE (payout decoupling): its own id and an id suffix */
  rideId?: string;
  tag?: string;
} = {}) {
  const RID = opts.rideId ?? RIDE;
  const tag = opts.tag ?? "";
  const R = opts.richtpreis ?? 15000;
  const N = opts.seats ?? 4;
  // Rules version 1 rides (cap, 10 % buffer): the rows carry no rules version,
  // which the code reads as 1 (rides created before the democratic settlement).
  const terms = settlementTerms(R, N, 15, 10, { rulesVersion: 1 });
  const approved = opts.approved === undefined ? R : opts.approved;
  const counted = approved == null ? null : Math.min(approved, terms.rCapCents);
  if (!db.table("profiles").some((p) => p.user_id === INITIATOR)) db.table("profiles").push({
    user_id: INITIATOR, full_name: "Ina Initiator", email: "ina@example.org", stripe_customer_id: null,
    stripe_connect_account_id: "acct_init", stripe_connect_onboarding_complete: true, blocked_at: null, is_admin: false,
  });
  db.table("ride_groups").push({
    id: RID, route_id: "route-kiel", direction: "to_hub", departure_at: "2026-12-14T06:00:00Z", meeting_point: null,
    seats_total: N, seat_price_cents: terms.seatShareCents, seat_cap_cents: terms.seatCapCents, fee_pct: 15, buffer_pct: 10,
    richtpreis_cents: R, initiator_id: INITIATOR, status: "locked", settlement_model: "receipt", payout_due_at: "2026-12-16T06:00:00Z",
    routes: { id: "route-kiel", fixed_price_cents: 15000, duration_min: 75, hubs: { code: "HAM", name: "Hamburg Airport", city_name: "Hamburg" }, cities: { name: "Kiel", slug: "kiel" } },
  });
  db.table("memberships").push({ id: `m-init${tag}`, ride_group_id: RID, user_id: INITIATOR, role: "initiator", status: "active", num_persons: opts.initiatorPersons ?? 1, cancelled_at: null });
  const riders = opts.riders ?? [{}, {}, {}];
  const payIds: string[] = [];
  riders.forEach((spec, i) => {
    const n = `${i + 1}${tag}`;
    const uid = `user-r${n}`;
    const persons = spec.persons ?? 1;
    const charge = upfrontCharge(terms, persons);
    db.table("profiles").push({ user_id: uid, full_name: `Rider ${i + 1}`, email: `r${n}@example.org`, stripe_connect_account_id: null, stripe_connect_onboarding_complete: false, blocked_at: null, is_admin: false });
    db.table("memberships").push({ id: `m-r${n}`, ride_group_id: RID, user_id: uid, role: "rider", status: spec.status ?? "active", num_persons: persons, cancelled_at: spec.cancelledAt ?? null });
    const payId = `pay-r${n}`;
    db.table("payments").push({
      id: payId, membership_id: `m-r${n}`, ride_group_id: RID, user_id: uid,
      stripe_checkout_session_id: `cs_${n}`, stripe_payment_intent_id: `pi_${n}`, stripe_charge_id: `ch_${n}`,
      share_cents: charge.share_cents, fee_cents: charge.fee_cents, buffer_cents: charge.buffer_cents, amount_cents: charge.amount_cents,
      status: spec.paymentStatus ?? "paid", updated_at: db.tick(),
      final_share_cents: null, final_fee_cents: null, settlement_refund_cents: null, prior_refunded_cents: null,
      platform_absorbed_cents: null, resold_persons: null, settlement_refund_status: null, stripe_settlement_refund_id: null,
      settlement_refunded_at: null, last_refund_event_at: null, out_of_band_paid_cents: null,
      charge_available_on: null, charge_available_checked_at: null, settlement_refund_attempt: 1,
      settlement_refund_pending_reason: null, settlement_refund_checked_at: null, created_at: db.tick(),
    });
    stripe.addCharge(`ch_${n}`, charge.amount_cents, `pi_${n}`);
    payIds.push(payId);
  });
  db.table("ride_settlements").push({
    ride_group_id: RID, status: "approved", version: 3, richtpreis_cents: R, seats_total: N, seat_cap_cents: terms.seatCapCents,
    r_cap_cents: terms.rCapCents, approved_total_cents: opts.total === undefined ? approved : opts.total,
    approved_amount_cents: approved, counted_amount_cents: counted,
    final_seat_share_cents: counted == null ? null : divRound(counted, N), decision: opts.decision ?? "approve",
    settle_due_at: opts.settleDueAt ?? "2026-12-19T06:00:00Z", execution_started_at: null, refunds_done_at: null,
    transfers_done_at: null, settled_at: null, escalation_reasons: [],
  });
  return { terms, payIds };
}

async function run(): Promise<SettlementRunResults> {
  const results = emptySettlementResults();
  await runReceiptSettlements(admin(), sk(), { connectReady: async () => connectReady, now: () => db.now }, results);
  return results;
}

const pay = (id: string) => db.one("payments", (p) => p.id === id);
const settlement = () => db.one("ride_settlements", (s) => s.ride_group_id === RIDE);
const ride = () => db.one("ride_groups", (r) => r.id === RIDE);
const mailsOf = (label: string) => db.mails.filter((m) => m.label === label);
const settlementRefunds = () => stripe.refundList.filter((r) => r.metadata.kind === "settlement");

/** A.4 identities over every frozen payment, plus the ride-level never-profit cap. */
function assertMoneyInvariants(f: number, capacity: number) {
  for (const p of db.table("payments")) {
    if (p.final_share_cents == null) continue;
    expect(p.final_share_cents + p.final_fee_cents + p.settlement_refund_cents + p.prior_refunded_cents)
      .toBe(p.amount_cents + p.platform_absorbed_cents);
    expect(p.final_share_cents + p.final_fee_cents).toBeLessThanOrEqual(p.amount_cents); // never charge more
  }
  const transferred = stripe.transferList.filter((t) => t.transfer_group === RIDE && !t.reversed).reduce((s, t) => s + t.amount, 0);
  expect(transferred).toBeLessThanOrEqual(f * capacity); // the initiator never profits
  // Stripe never refunds more than was charged
  for (const ch of stripe.chargeMap.values()) expect(ch.amount_refunded).toBeLessThanOrEqual(ch.amount);
}

beforeEach(() => {
  db = new MemDb();
  stripe = new StripeSim();
  connectReady = true;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { Deno?: unknown }).Deno;
});

function withAdminAlerts() {
  (globalThis as { Deno?: unknown }).Deno = { env: { get: (k: string) => (k === "ADMIN_ALERT_EMAIL" ? "admin@example.org" : undefined) } };
}

// ===========================================================================
// Pure helpers
// ===========================================================================

describe("pure helpers", () => {
  it("settlementAmounts takes F_eff and f from the decision and refuses what does not add up", () => {
    const base = { r_cap_cents: 16500, seats_total: 4 };
    expect(settlementAmounts({ ...base, counted_amount_cents: 15000, approved_amount_cents: 15000, final_seat_share_cents: 3750 }))
      .toEqual({ countedCents: 15000, seatShareCents: 3750 });
    // counted missing: min(F, R_cap)
    expect(settlementAmounts({ ...base, counted_amount_cents: null, approved_amount_cents: 19000, final_seat_share_cents: null }))
      .toEqual({ countedCents: 16500, seatShareCents: 4125 });
    expect(settlementAmounts({ ...base, counted_amount_cents: null, approved_amount_cents: null, final_seat_share_cents: null })).toBeNull();
    expect(settlementAmounts({ ...base, counted_amount_cents: 17000, approved_amount_cents: 17000, final_seat_share_cents: 4250 })).toBeNull();
    expect(settlementAmounts({ ...base, counted_amount_cents: 15000, approved_amount_cents: 15000, final_seat_share_cents: 3700 })).toBeNull();
  });

  it("refund status comes from the Refund object", () => {
    expect(refundStatusFromStripe("succeeded")).toBe("succeeded");
    expect(refundStatusFromStripe("pending")).toBe("pending");
    expect(refundStatusFromStripe("requires_action")).toBe("pending");
    expect(refundStatusFromStripe("failed")).toBe("failed");
    expect(refundStatusFromStripe("canceled")).toBe("canceled");
  });

  it("refund half is done for terminal-for-now states only (C.2 step 8)", () => {
    const p = (st: string | null, id: string | null = null, status = "paid") =>
      ({ status, settlement_refund_status: st, stripe_settlement_refund_id: id, final_share_cents: 3750 });
    for (const st of ["none", "succeeded", "failed", "canceled", "manual_paid", "not_needed_chargeback"]) expect(refundHalfDone(p(st))).toBe(true);
    expect(refundHalfDone(p("pending", "re_1"))).toBe(true);
    expect(refundHalfDone(p("pending"))).toBe(false);
    expect(refundHalfDone(p("blocked_chargeback"))).toBe(false);
    expect(refundHalfDone({ ...p(null), final_share_cents: null })).toBe(false);
    expect(refundHalfDone(p(null, null, "refunded"))).toBe(true);
  });

  it("capacity and transfer amounts", () => {
    expect(withinCapacity([3750, 3750, 3750], 3750, 3)).toBe(true);
    expect(withinCapacity([3750, 3750, 3750, 3750], 3750, 3)).toBe(false);
    expect(settlementTransferCents(3750, 1000)).toBe(2750);
    expect(settlementTransferCents(3750, 5000)).toBe(0);
    expect(() => settlementTransferCents(null, 0)).toThrow();
  });
});

// ===========================================================================
// Execution (C.2)
// ===========================================================================

describe("execution in two halves: Kiel, Richtpreis 150 EUR, 4 seats, 3 riders", () => {
  it("settles at 150 EUR: refunds 3 x 4,31, transfers 3 x 37,50, then completes", async () => {
    const { payIds } = seedReceiptRide();
    const r = await run();

    expect(r.settlements_started).toBe(1);
    expect(r.settled).toBe(1);
    for (const id of payIds) {
      const p = pay(id);
      expect(p.amount_cents).toBe(4744);
      expect([p.final_share_cents, p.final_fee_cents, p.settlement_refund_cents, p.prior_refunded_cents, p.platform_absorbed_cents])
        .toEqual([3750, 563, 431, 0, 0]);
      expect(p.settlement_refund_status).toBe("succeeded");
      expect(p.status).toBe("transferred");
    }
    expect(settlementRefunds().map((x) => x.amount)).toEqual([431, 431, 431]);
    expect(stripe.of("refunds.create").map((c) => c.key)).toEqual(payIds.map((id) => `settle-refund-${id}`));
    expect(stripe.of("refunds.create")[0].params).toMatchObject({ charge: "ch_1", amount: 431, reason: "requested_by_customer", metadata: { kind: "settlement", payment_id: "pay-r1", ride_group_id: RIDE } });
    expect(stripe.transferList.map((t) => [t.amount, t.source_transaction, t.metadata.kind])).toEqual([
      [3750, "ch_1", "settlement"], [3750, "ch_2", "settlement"], [3750, "ch_3", "settlement"],
    ]);
    const s = settlement();
    expect(s.status).toBe("settled");
    expect(s.refunds_done_at).toBeTruthy();
    expect(s.transfers_done_at).toBeTruthy();
    expect(ride().status).toBe("completed");
    // refunds_done is set before transfers_done (two halves)
    const order = db.settlementEvents.map((e) => Object.keys(e.patch ?? {}).join(",") || e.to);
    expect(order.indexOf("refunds_done_at")).toBeLessThan(order.indexOf("transfers_done_at"));
    // mails: one result per rider, one payout mail
    expect(mailsOf("settlement_result_rider").map((m) => m.to).sort()).toEqual(["r1@example.org", "r2@example.org", "r3@example.org"]);
    expect(mailsOf("payout_sent_receipt")).toHaveLength(1);
    expect(mailsOf("payout_sent_receipt")[0].to).toBe("ina@example.org");
    assertMoneyInvariants(3750, 3);
  });

  it("is idempotent: a second run moves no money and sends no mail", async () => {
    seedReceiptRide();
    await run();
    const calls = stripe.calls.filter((c) => c.api.endsWith(".create")).length;
    const mails = db.mails.length;
    const r = await run();
    expect(stripe.calls.filter((c) => c.api.endsWith(".create")).length).toBe(calls);
    expect(db.mails.length).toBe(mails);
    expect(r.settled).toBe(0);
  });

  it("settles below the Richtpreis at 120 EUR: 12,94 back, 30 EUR per seat to the initiator", async () => {
    const { payIds } = seedReceiptRide({ approved: 12000 });
    await run();
    for (const id of payIds) {
      expect([pay(id).final_share_cents, pay(id).final_fee_cents, pay(id).settlement_refund_cents]).toEqual([3000, 450, 1294]);
    }
    expect(stripe.transferList.map((t) => t.amount)).toEqual([3000, 3000, 3000]);
    assertMoneyInvariants(3000, 3);
  });

  it("above the cap counts R_cap: no refund, nobody pays more than upfront", async () => {
    const { payIds } = seedReceiptRide({ approved: 19000, decision: "approve_capped" });
    await run();
    for (const id of payIds) {
      expect(pay(id).final_share_cents).toBe(4125);
      expect(pay(id).settlement_refund_cents).toBe(0);
      expect(pay(id).settlement_refund_status).toBe("none");
    }
    expect(settlementRefunds()).toHaveLength(0);
    expect(settlement().status).toBe("settled");
    assertMoneyInvariants(4125, 3);
  });

  it("a two-person booking pays and gets back for both persons", async () => {
    const { payIds } = seedReceiptRide({ riders: [{ persons: 2 }, {}] });
    await run();
    const two = pay(payIds[0]);
    expect(two.amount_cents).toBe(9488);
    expect([two.final_share_cents, two.final_fee_cents, two.settlement_refund_cents]).toEqual([7500, 1125, 863]);
    assertMoneyInvariants(3750, 3);
  });

  it("does nothing before settle_due_at", async () => {
    seedReceiptRide({ settleDueAt: "2026-12-21T06:00:00Z" });
    const r = await run();
    expect(r.settlements_started).toBe(0);
    expect(settlement().status).toBe("approved");
    expect(stripe.calls).toHaveLength(0);
  });

  it("an open dispute (P8) keeps the ride from starting", async () => {
    seedReceiptRide();
    db.table("disputes").push({ id: "d1", ride_group_id: RIDE, status: "open" });
    const r = await run();
    expect(r.waiting_for_settlement).toBe(1);
    expect(settlement().status).toBe("approved");
    expect(stripe.of("refunds.create")).toHaveLength(0);
  });

  it("an open dispute pauses an executing settlement before the next Stripe call", async () => {
    seedReceiptRide();
    connectReady = false;
    await run(); // refunds done, transfers wait
    db.table("disputes").push({ id: "d1", ride_group_id: RIDE, status: "open" });
    connectReady = true;
    const r = await run();
    expect(r.settlement_paused).toBe(1);
    expect(stripe.transferList).toHaveLength(0);
  });

  it("refuses an approved settlement without an explainable amount and alerts once", async () => {
    withAdminAlerts();
    seedReceiptRide({ approved: null });
    await run();
    await run();
    expect(settlement().status).toBe("approved");
    expect(stripe.calls).toHaveLength(0);
    expect(db.mails.filter((m) => m.label === "admin_settlement_settlement_amount_invalid")).toHaveLength(1);
  });
});

describe("Connect, initiator and the transfer half", () => {
  it("a broken Connect account does not block the riders' refunds", async () => {
    seedReceiptRide();
    connectReady = false;
    await run();
    expect(settlementRefunds()).toHaveLength(3);
    expect(settlement().refunds_done_at).toBeTruthy();
    expect(settlement().transfers_done_at).toBeNull();
    expect(settlement().status).toBe("executing");
    expect(mailsOf("settlement_result_rider")).toHaveLength(3);
    expect(mailsOf("payout_blocked")).toHaveLength(1);

    await run(); // still broken: no second payout_blocked mail
    expect(mailsOf("payout_blocked")).toHaveLength(1);

    connectReady = true;
    const r = await run();
    expect(r.settled).toBe(1);
    expect(stripe.transferList).toHaveLength(3);
    expect(settlementRefunds()).toHaveLength(3); // no second refund
    expect(mailsOf("settlement_result_rider")).toHaveLength(3);
  });

  it("a blocked initiator: the settlement does not start", async () => {
    seedReceiptRide();
    db.one("profiles", (p) => p.user_id === INITIATOR).blocked_at = "2026-12-19T00:00:00Z";
    const r = await run();
    expect(r.waiting_for_settlement).toBe(1);
    expect(stripe.calls).toHaveLength(0);
  });

  it("a failed transfer is marked transfer_failed and retried with a fresh key, never paid twice", async () => {
    const { payIds } = seedReceiptRide();
    stripe.fail("transfers.create", "before", new StripeError("balance_insufficient"));
    const r1 = await run();
    // payout decoupling: a balance refusal is a wait of this payment, not an error
    expect(r1.settlement_transfers_waiting_balance).toBe(1);
    expect(r1.settlement_transfer_errors).toBe(0);
    expect(pay(payIds[0]).status).toBe("transfer_failed");
    expect(openWaitsOf(db.mirror)).toEqual([
      expect.objectContaining({ item_kind: "settlement_transfer", item_id: payIds[0], reason: "stripe_balance_refused", amount_cents: 3750 }),
    ]);
    expect(settlement().status).toBe("executing");
    const failedAt = Date.parse(pay(payIds[0]).updated_at);
    await run();
    expect(settlement().status).toBe("settled");
    expect(stripe.transferList.filter((t) => t.metadata.payment_id === payIds[0])).toHaveLength(1);
    expect(stripe.of("transfers.create").filter((c) => c.params.metadata.payment_id === payIds[0]).map((c) => c.key))
      .toEqual([`transfer-${payIds[0]}`, `transfer-${payIds[0]}-r${failedAt}`]);
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
    assertMoneyInvariants(3750, 3);
  });

  it("a lost transfer response is found by the lookup, not paid again", async () => {
    const { payIds } = seedReceiptRide();
    stripe.fail("transfers.create", "after");
    await run();
    await run();
    expect(stripe.transferList.filter((t) => t.metadata.payment_id === payIds[0])).toHaveLength(1);
    expect(pay(payIds[0]).status).toBe("transferred");
    expect(settlement().status).toBe("settled");
  });

  it("nets an open receivable of the initiator against the first transfer (G.6)", async () => {
    seedReceiptRide();
    db.table("initiator_receivables").push({ id: "rcv-1", user_id: INITIATOR, source_ride_group_id: "old-ride", amount_cents: 1000, recovered_cents: 0, status: "open", created_at: "2026-11-01T00:00:00Z" });
    await run();
    expect(stripe.transferList.map((t) => t.amount)).toEqual([2750, 3750, 3750]);
    expect(stripe.transferList[0].metadata.netted_cents).toBe("1000");
    expect(db.table("receivable_recoveries")).toEqual([{ receivable_id: "rcv-1", payment_id: "pay-r1", amount_cents: 1000 }]);
    expect(db.one("initiator_receivables", (r) => r.id === "rcv-1")).toMatchObject({ recovered_cents: 1000, status: "recovered" });
    expect(mailsOf("payout_sent_receipt")[0].text).toMatch(/verrechnet/);
  });
});

describe("refund failures and lookups (C.3)", () => {
  it("lost refund response: the next run finds the refund by metadata and records it", async () => {
    const { payIds } = seedReceiptRide();
    stripe.fail("refunds.create", "after");
    const r1 = await run();
    expect(r1.settlement_refund_errors).toBe(1);
    expect(pay(payIds[0]).settlement_refund_status).toBe("pending");
    expect(pay(payIds[0]).stripe_settlement_refund_id).toBeNull();
    expect(settlement().refunds_done_at).toBeNull();

    const r2 = await run();
    expect(r2.settlement_refunds_recovered).toBe(1);
    expect(settlementRefunds().filter((x) => x.metadata.payment_id === payIds[0])).toHaveLength(1);
    expect(pay(payIds[0]).stripe_settlement_refund_id).toBe(settlementRefunds().find((x) => x.metadata.payment_id === payIds[0])!.id);
    expect(settlement().status).toBe("settled");
  });

  it("network error before the create: stays pending without id, created on the next run under the same key", async () => {
    const { payIds } = seedReceiptRide();
    stripe.fail("refunds.create", "before");
    await run();
    expect(settlementRefunds()).toHaveLength(2);
    await run();
    expect(settlementRefunds()).toHaveLength(3);
    const keys = stripe.of("refunds.create").filter((c) => c.params.metadata?.payment_id === payIds[0]).map((c) => c.key);
    expect(new Set(keys)).toEqual(new Set([`settle-refund-${payIds[0]}`]));
  });

  it("a failed freeze write stops the run before any money moves; the next run settles", async () => {
    const { payIds } = seedReceiptRide();
    db.failNext("payments", "update"); // the freeze of pay-r1 fails: nothing moves for the ride this run
    await run();
    expect(stripe.of("refunds.create")).toHaveLength(0);
    await run();
    expect(settlementRefunds()).toHaveLength(3);
    expect(pay(payIds[0]).final_share_cents).toBe(3750);
  });

  it("a pending refund counts as done; webhook events move it on (stale and sticky rules)", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    stripe.refundStatusOnCreate = "pending";
    await run();
    const id = payIds[0];
    expect(pay(id).settlement_refund_status).toBe("pending");
    expect(pay(id).stripe_settlement_refund_id).toBeTruthy();
    expect(settlement().refunds_done_at).toBeTruthy();
    expect(settlement().status).toBe("settled");

    const refundId = pay(id).stripe_settlement_refund_id;
    const ok = stripe.settleRefund(refundId, "succeeded");
    expect(await handleRefundEvent(admin(), sk(), ok as any, 1_900_000_100)).toBe("applied");
    expect(pay(id).settlement_refund_status).toBe("succeeded");
    // an older event never moves it back (the stale event is resolved from Stripe: still succeeded)
    expect(await handleRefundEvent(admin(), sk(), { ...ok, status: "pending" } as any, 1_900_000_050)).toBe("unchanged");
    expect(pay(id).settlement_refund_status).toBe("succeeded");
    // card refunds can fail later: succeeded -> failed, admin alert
    const failed = stripe.settleRefund(refundId, "failed");
    expect(await handleRefundEvent(admin(), sk(), failed as any, 1_900_000_200)).toBe("applied");
    expect(pay(id).settlement_refund_status).toBe("failed");
    expect(db.mails.filter((m) => m.label === "admin_settlement_settlement_refund_failed")).toHaveLength(1);
    // sticky: a late succeeded event never overwrites failed
    expect(await handleRefundEvent(admin(), sk(), { ...failed, status: "succeeded" } as any, 1_900_000_300)).toBe("ignored_sticky");
    expect(pay(id).settlement_refund_status).toBe("failed");
  });

  it("two events in the same second: the stale one is resolved from Stripe", async () => {
    const { payIds } = seedReceiptRide();
    stripe.refundStatusOnCreate = "pending";
    await run();
    const id = payIds[1];
    const refundId = pay(id).stripe_settlement_refund_id;
    await handleRefundEvent(admin(), sk(), { ...stripe.refundList.find((r) => r.id === refundId)!, status: "pending" } as any, 1_900_000_000);
    stripe.settleRefund(refundId, "succeeded");
    const outcome = await handleRefundEvent(admin(), sk(), { ...stripe.refundList.find((r) => r.id === refundId)! } as any, 1_900_000_000);
    expect(outcome).toBe("applied");
    expect(pay(id).settlement_refund_status).toBe("succeeded");
  });

  it("refund created by the cron but its DB write lost: the webhook records the id", async () => {
    const { payIds } = seedReceiptRide();
    stripe.fail("refunds.create", "after");
    await run();
    const refund = settlementRefunds().find((r) => r.metadata.payment_id === payIds[0])!;
    expect(await handleRefundEvent(admin(), sk(), refund as any, 1_900_000_000)).toBe("applied");
    expect(pay(payIds[0]).stripe_settlement_refund_id).toBe(refund.id);
    expect(pay(payIds[0]).settlement_refund_status).toBe("succeeded");
    await run();
    expect(settlementRefunds()).toHaveLength(3);
  });

  it("ignores refunds that are not ours", async () => {
    seedReceiptRide();
    const r = stripe.dashboardRefund("ch_1", 100);
    expect(await handleRefundEvent(admin(), sk(), r as any, 1_900_000_000)).toBe("ignored");
  });

  it("charge fully refunded by hand before the freeze: payment refunded, never settled or paid out", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    stripe.dashboardRefund("ch_2");
    await run();
    expect(pay(payIds[1]).status).toBe("refunded");
    expect(pay(payIds[1]).final_share_cents).toBeNull();
    expect(stripe.transferList.map((t) => t.metadata.payment_id)).toEqual([payIds[0], payIds[2]]);
    expect(settlement().status).toBe("settled");
    expect(db.mails.filter((m) => m.label === "admin_settlement_payment_refunded_by_hand")).toHaveLength(1);
  });

  it("charge_already_refunded on create (key expired, refunded by hand): payment refunded, no transfer", async () => {
    const { payIds } = seedReceiptRide();
    connectReady = false;
    stripe.fail("refunds.create", "before", new StripeError("charge_already_refunded"));
    await run();
    expect(pay(payIds[0]).status).toBe("refunded");
    connectReady = true;
    await run();
    expect(stripe.transferList.some((t) => t.metadata.payment_id === payIds[0])).toBe(false);
    expect(settlement().status).toBe("settled");
  });
});

describe("manual partial refund before the freeze (A.7)", () => {
  it("X above the gap: no refund, the platform absorbs the rest, transfer without source_transaction", async () => {
    const { payIds } = seedReceiptRide();
    stripe.dashboardRefund("ch_1", 1000);
    await run();
    const p = pay(payIds[0]);
    expect([p.final_share_cents, p.final_fee_cents, p.settlement_refund_cents, p.prior_refunded_cents, p.platform_absorbed_cents])
      .toEqual([3750, 563, 0, 1000, 569]);
    const t = stripe.transferList.find((x) => x.metadata.payment_id === payIds[0])!;
    expect(t.amount).toBe(3750);
    expect(t.source_transaction).toBeNull();
    expect(stripe.transferList.find((x) => x.metadata.payment_id === payIds[1])!.source_transaction).toBe("ch_2");
    // payout decoupling: the platform-funded transfer passed the lease and one balance read
    expect(stripe.balanceReads).toEqual([{ params: {}, opts: { timeout: 30_000, maxNetworkRetries: 0 } }]);
    expect(stripe.of("transfers.create").find((c) => c.params.metadata.payment_id === payIds[0])!.opts)
      .toMatchObject({ idempotencyKey: `transfer-${payIds[0]}`, timeout: 30_000, maxNetworkRetries: 0 });
    expect(stripe.of("transfers.create").find((c) => c.params.metadata.payment_id === payIds[1])!.opts)
      .toEqual({ idempotencyKey: `transfer-${payIds[1]}` });
    expect(db.one("platform_funds_state", (r) => r.id === 1)).toMatchObject({ lease_token: null, lease_until: null, lease_seconds: 600 });
    expect(db.table("money_waits")).toHaveLength(0);
    assertMoneyInvariants(3750, 3);
  });

  it("X below the gap: only the rest comes back", async () => {
    const { payIds } = seedReceiptRide();
    stripe.dashboardRefund("ch_1", 200);
    await run();
    expect([pay(payIds[0]).settlement_refund_cents, pay(payIds[0]).platform_absorbed_cents]).toEqual([231, 0]);
    expect(stripe.chargeMap.get("ch_1")!.amount_refunded).toBe(431);
  });
});

describe("chargebacks (C.4)", () => {
  it("open dispute at the freeze: refund blocked, others settle, ride waits; won -> refund under the same key", async () => {
    const { payIds } = seedReceiptRide();
    const dispute = stripe.openDispute("ch_2");
    await run();
    expect(pay(payIds[1]).settlement_refund_status).toBe("blocked_chargeback");
    expect(settlementRefunds().map((r) => r.metadata.payment_id)).toEqual([payIds[0], payIds[2]]);
    expect(stripe.transferList.map((t) => t.metadata.payment_id)).toEqual([payIds[0], payIds[2]]);
    expect(settlement().refunds_done_at).toBeNull();
    expect(settlement().status).toBe("executing");

    stripe.closeDispute(dispute.id, "won");
    expect(await handleDisputeClosed(admin(), sk(), { id: dispute.id, charge: "ch_2", status: "won" } as any, 1_900_000_000)).toBe("retry_refund");
    expect(pay(payIds[1]).settlement_refund_status).toBe("pending");
    await run();
    expect(stripe.of("refunds.create").find((c) => c.params.metadata?.payment_id === payIds[1])!.key).toBe(`settle-refund-${payIds[1]}`);
    expect(pay(payIds[1]).settlement_refund_status).toBe("succeeded");
    expect(settlement().status).toBe("settled");
    assertMoneyInvariants(3750, 3);
  });

  it("dispute lost: not_needed_chargeback, payment refunded by the bank, never transferred", async () => {
    const { payIds } = seedReceiptRide();
    const dispute = stripe.openDispute("ch_3");
    await run();
    stripe.closeDispute(dispute.id, "lost");
    expect(await handleDisputeClosed(admin(), sk(), { id: dispute.id, charge: "ch_3", status: "lost" } as any, 1_900_000_000)).toBe("chargeback_lost");
    expect(pay(payIds[2]).settlement_refund_status).toBe("not_needed_chargeback");
    expect(pay(payIds[2]).status).toBe("refunded");
    await run();
    expect(settlement().status).toBe("settled");
    expect(stripe.transferList.some((t) => t.metadata.payment_id === payIds[2])).toBe(false);
    expect(settlementRefunds().some((r) => r.metadata.payment_id === payIds[2])).toBe(false);
  });

  it("without the webhook, the cron re-checks a blocked refund at Stripe", async () => {
    const { payIds } = seedReceiptRide();
    const dispute = stripe.openDispute("ch_1");
    await run();
    stripe.closeDispute(dispute.id, "won");
    await run();
    expect(pay(payIds[0]).settlement_refund_status).toBe("succeeded");
    expect(settlement().status).toBe("settled");
  });

  it("dispute opened between freeze and create: charge_disputed blocks the refund", async () => {
    const { payIds } = seedReceiptRide();
    connectReady = false;
    stripe.fail("refunds.create", "before", new StripeError("charge_disputed"));
    await run();
    expect(pay(payIds[0]).settlement_refund_status).toBe("blocked_chargeback");
  });

  it("charge.dispute.closed leaves fixed-price payments alone", async () => {
    db.table("payments").push({ id: "fixed-1", ride_group_id: "fixed-ride", stripe_charge_id: "ch_fixed", status: "paid", amount_cents: 3450, share_cents: 3000, fee_cents: 450, buffer_cents: 0, settlement_refund_status: null, final_share_cents: null });
    const before = JSON.stringify(db.table("payments"));
    expect(await handleDisputeClosed(admin(), sk(), { id: "dp_x", charge: "ch_fixed", status: "lost" } as any, 1_900_000_000)).toBe("not_blocked");
    expect(JSON.stringify(db.table("payments"))).toBe(before);
  });
});

describe("resold seats and capacity (A.6)", () => {
  it("a late-cancelled seat sold again: k = 1, share back, fee kept, zero transfer", async () => {
    // K = 3: riders 1, 2 active, rider 3 cancelled late (retained), rider 4 bought the freed seat
    const { payIds } = seedReceiptRide({
      riders: [{}, {}, { status: "cancelled_late", paymentStatus: "retained", cancelledAt: "2026-12-13T20:00:00Z" }, {}],
    });
    await run();
    const late = pay(payIds[2]);
    expect([late.resold_persons, late.final_share_cents, late.final_fee_cents, late.settlement_refund_cents]).toEqual([1, 0, 563, 4181]);
    expect(late.status).toBe("transferred");
    const zero = db.one("transfers", (t) => t.payment_id === payIds[2]);
    expect(zero).toMatchObject({ amount_cents: 0, stripe_transfer_id: null, status: "paid" });
    expect(stripe.transferList.map((t) => t.amount)).toEqual([3750, 3750, 3750]);
    expect(settlement().status).toBe("settled");
    assertMoneyInvariants(3750, 3);
  });

  it("more held persons than seats without a late cancellation: escalated, alert, no money moves", async () => {
    withAdminAlerts();
    seedReceiptRide({ riders: [{}, {}, {}, {}] });
    await run();
    expect(settlement().status).toBe("escalated");
    expect(settlement().escalation_reasons).toContain("capacity_invariant");
    expect(stripe.calls.filter((c) => c.api.endsWith(".create"))).toHaveLength(0);
    expect(db.mails.filter((m) => m.label === "admin_settlement_capacity_invariant")).toHaveLength(1);
  });
});

describe("money alerts without ADMIN_ALERT_EMAIL (E2E: the same alert logged on every cron run)", () => {
  it("are logged once per marker and mailed once the address is set", async () => {
    seedReceiptRide();
    const errors = vi.mocked(console.error);
    const alert = () => sendMoneyAlert(admin(), "topup_failed", { rideId: RIDE, detail: "x" }, { marker: "alert:topup_failed:t1" });
    for (let i = 0; i < 3; i++) expect(await alert()).toBe(false);
    expect(errors.mock.calls.filter((c) => c[0] === "settlement alert topup_failed")).toHaveLength(1);
    expect(db.mails).toHaveLength(0);
    withAdminAlerts();
    expect(await alert()).toBe(true);
    expect(await alert()).toBe(false);
    expect(mailsOf("admin_settlement_topup_failed")).toHaveLength(1);
  });

  it("without a marker every call is logged (nothing to remember it by)", async () => {
    const errors = vi.mocked(console.error);
    await sendMoneyAlert(admin(), "topup_error", { detail: "x" });
    await sendMoneyAlert(admin(), "topup_error", { detail: "x" });
    expect(errors.mock.calls.filter((c) => c[0] === "settlement alert topup_error")).toHaveLength(2);
  });
});

describe("mandate end (E2E: ended_at before the top-up succeeded)", () => {
  it("stamps the time of the write, detach after the end", async () => {
    db.table("payment_mandates").push({ payment_id: "pay-m", stripe_payment_method_id: "pm_1", pm_saved_before: false, ended_at: null, detached_at: null });
    const before = Date.now();
    await endMandate(admin(), { paymentMethods: { detach: async () => ({}) } } as any, "pay-m");
    const m = db.one("payment_mandates", (r) => r.payment_id === "pay-m");
    expect(Date.parse(m.ended_at)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(m.detached_at)).toBeGreaterThanOrEqual(Date.parse(m.ended_at));
    // the signature has no run-start clock any more
    expect(endMandate.length).toBe(3);
  });
});

// ===========================================================================
// Payout decoupling (19.12.2026): no ride-wide balance gate. Live E2E of
// 18.12.2026: available -396 Cent, the ride's charges pending until 25.12.,
// cron-payout said waiting_for_balance for refunds AND the initiator's
// transfers, although both are funded by the booking charges.
// ===========================================================================

describe("payout decoupling (regressions of the live test 18.12.2026)", () => {
  const settlementOf = (id: string) => db.one("ride_settlements", (x) => x.ride_group_id === id);
  const balanceLow = () => mailsOf("admin_settlement_balance_low");
  const riderArgs = () => TEMPLATE_CALLS.filter((c) => c.key === "settlement_result_rider").map((c) => c.args[2] as Record<string, unknown>);
  const PAST = Math.floor(Date.parse("2026-12-10T00:00:00Z") / 1000);
  /** The charges' funds are available already (live: booked more than a week before settle_due_at). */
  function settledCharges(...ids: string[]) {
    for (const id of ids) Object.assign(stripe.chargeMap.get(id)!, { settled: true, availableOn: PAST });
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(db.now);
    TEMPLATE_CALLS.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("1. settles while available <= 0 and the charges are pending: refunds and sourced transfers at once", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    stripe.availableEur = -396;
    const r = await run();
    expect(r.settled).toBe(1);
    expect(settlement().status).toBe("settled");
    expect("waiting_for_balance" in r).toBe(false);
    expect(r.settlement_refunds_waiting_balance + r.settlement_transfers_waiting_balance).toBe(0);
    expect(stripe.of("refunds.create").map((c) => c.key).sort()).toEqual(payIds.map((id) => `settle-refund-${id}`).sort());
    // the initiator is paid in the first tick after settle_due_at, from the booking charges
    expect(stripe.transferList).toHaveLength(3);
    for (const t of stripe.transferList) expect(t.source_transaction).toBe(`ch_${t.metadata.payment_id.slice(5)}`);
    expect(stripe.balanceReads).toHaveLength(0); // nothing was checked against the balance
    expect(stripe.availableEur).toBe(-396); // netted against the pending charges
    expect(db.table("money_waits")).toHaveLength(0);
    expect(balanceLow()).toHaveLength(0);
    expect(mailsOf("settlement_result_rider")).toHaveLength(3);
    expect(mailsOf("payout_sent_receipt")).toHaveLength(1);
    // 6. the freeze stores when each charge becomes available
    for (const id of payIds) expect(pay(id).charge_available_on).toBe("2026-12-25T00:00:00.000Z");
    assertMoneyInvariants(3750, 3);
  });

  it("2. transfers go out while another ride waits for platform money", async () => {
    withAdminAlerts();
    const a = seedReceiptRide();
    stripe.dashboardRefund("ch_1", 1000); // A.7: absorbed, this transfer needs platform money
    const b = seedReceiptRide({ rideId: "ride-2", tag: "b" });
    stripe.availableEur = 0;
    const r1 = await run();
    expect(settlementOf("ride-2").status).toBe("settled");
    expect(stripe.transferList.filter((t) => t.transfer_group === "ride-2")).toHaveLength(b.payIds.length);
    expect(settlement().status).toBe("executing");
    expect(settlement().refunds_done_at).not.toBeNull();
    expect(stripe.transferList.filter((t) => t.transfer_group === RIDE).map((t) => t.metadata.payment_id).sort())
      .toEqual([a.payIds[1], a.payIds[2]]);
    expect(pay(a.payIds[0]).status).toBe("paid");
    expect([r1.settlement_transfers_waiting_balance, r1.settlement_transfer_errors]).toEqual([1, 0]);
    expect(openWaitsOf(db.mirror)).toEqual([expect.objectContaining({
      item_kind: "settlement_transfer", item_id: a.payIds[0], ride_group_id: RIDE, reason: "platform_balance", amount_cents: 3750,
      last_available_cents: 0,
    })]);
    expect(balanceLow()).toHaveLength(1);
    expect(balanceLow()[0].text).toContain("Nur auszahlen, wenn in /admin nichts wartet, und dann höchstens den freien Betrag.");
    stripe.availableEur = 10_000_000;
    await run();
    expect(settlement().status).toBe("settled");
    expect(stripe.transferList.find((t) => t.metadata.payment_id === a.payIds[0])!.source_transaction).toBeNull();
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
    expect(balanceLow()).toHaveLength(1);
    assertMoneyInvariants(3750, 3);
  });

  it("3. reserved money of other rides is never spent on a platform-funded transfer", async () => {
    withAdminAlerts();
    const a = seedReceiptRide();
    stripe.dashboardRefund("ch_1", 1000);
    const c = seedReceiptRide({ rideId: "ride-3", tag: "c", settleDueAt: "2026-12-30T06:00:00Z" });
    for (const id of c.payIds) pay(id).charge_available_on = "2026-12-01T00:00:00Z"; // in the available balance
    const reserved = 3 * 4744;
    // before the freeze ride A's availability is unknown: it counts as available too
    expect((await db.rpc("platform_funds_reserved_cents", {})).data).toBe(2 * reserved);
    stripe.availableEur = reserved + 3749; // one cent short of free = 3750
    await run();
    expect(pay(a.payIds[0]).status).toBe("paid");
    expect(openWaitsOf(db.mirror)).toEqual([expect.objectContaining({
      item_id: a.payIds[0], reason: "platform_balance", last_available_cents: reserved + 3749, last_reserved_cents: reserved,
    })]);
    expect(balanceLow()[0].text).toContain(`gebunden für laufende Fahrten ${reserved} Cent`);
    // ride C's bookings leave the balance (cancelled and refunded): A proceeds
    for (const id of c.payIds) pay(id).status = "refunded";
    await run();
    expect(pay(a.payIds[0]).status).toBe("transferred");
    expect(settlement().status).toBe("settled");
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
  });

  it("4. a refund Stripe refuses for balance waits for that booking only; the next tick retries under -a2", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    const [, B] = payIds;
    stripe.failWhen("refunds.create", "before", new StripeError("balance_insufficient"), (p) => p.metadata.payment_id === B);
    const r1 = await run();
    expect([r1.settlement_refunds_waiting_balance, r1.settlement_refund_errors, r1.settlement_refunds]).toEqual([1, 0, 2]);
    expect(pay(B)).toMatchObject({ settlement_refund_status: "pending", stripe_settlement_refund_id: null, settlement_refund_attempt: 2 });
    expect(openWaitsOf(db.mirror)).toEqual([expect.objectContaining({
      item_kind: "settlement_refund", item_id: B, reason: "stripe_balance_refused", amount_cents: 431, expected_at: "2026-12-25T00:00:00.000Z",
    })]);
    // all transfers went out, the ride waits only for B's refund
    expect(stripe.transferList).toHaveLength(3);
    expect(settlement().status).toBe("executing");
    expect(settlement().refunds_done_at).toBeNull();
    expect(settlement().transfers_done_at).not.toBeNull();
    // figures mail per booking: B gets the waiting variant with the charge's date
    expect(mailsOf("settlement_result_rider").map((m) => m.to).sort()).toEqual(["r1@example.org", "r2@example.org", "r3@example.org"]);
    expect(riderArgs().filter((x) => x.refundState === "waiting")).toEqual([
      expect.objectContaining({ refundCents: 431, refundExpectedOn: "2026-12-25T00:00:00.000Z" }),
    ]);
    if (hasTemplate("settlement_result_rider") && TEMPLATE_CALLS.some((x) => x.real)) {
      expect(mailsOf("settlement_result_rider").find((m) => m.to === "r2@example.org")!.text).toContain("25.12.2026");
    }
    expect(balanceLow()).toHaveLength(1);
    const r2 = await run();
    expect(stripe.of("refunds.create").filter((c) => c.params.metadata.payment_id === B).map((c) => c.key))
      .toEqual([`settle-refund-${B}`, `settle-refund-${B}-a2`]);
    expect(stripe.of("refunds.create").find((c) => c.key === `settle-refund-${B}-a2`)!.params.metadata.attempt).toBe("2");
    expect(settlementRefunds().filter((x) => x.metadata.payment_id === B)).toHaveLength(1);
    expect(r2.settlement_refunds).toBe(1);
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
    expect(settlement().status).toBe("settled");
    expect(mailsOf("settlement_result_rider")).toHaveLength(3); // B was mailed already
    assertMoneyInvariants(3750, 3);
  });

  it("4b. a lost refund response is recorded by the lookup: no second refund, attempt not bumped", async () => {
    const { payIds } = seedReceiptRide();
    const [, B] = payIds;
    stripe.failWhen("refunds.create", "after", new Error("socket hang up"), (p) => p.metadata.payment_id === B);
    const r1 = await run();
    expect(r1.settlement_refund_errors).toBe(1);
    expect(pay(B)).toMatchObject({ stripe_settlement_refund_id: null, settlement_refund_attempt: 1 });
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
    await run();
    expect(settlementRefunds().filter((x) => x.metadata.payment_id === B)).toHaveLength(1);
    expect(pay(B).stripe_settlement_refund_id).toBe(settlementRefunds().find((x) => x.metadata.payment_id === B)!.id);
    expect(pay(B).settlement_refund_attempt).toBe(1);
    expect(settlement().status).toBe("settled");
  });

  it("5. a refund Stripe holds for balance (live) is tracked and reserved; the ride settles; refund.updated closes the wait", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    settledCharges("ch_1", "ch_2", "ch_3");
    stripe.holdRefundsWhenShort = true;
    stripe.availableEur = 0;
    await run();
    for (const id of payIds) {
      expect(pay(id)).toMatchObject({ settlement_refund_status: "pending", settlement_refund_pending_reason: "insufficient_funds", status: "transferred" });
    }
    expect(openWaitsOf(db.mirror).map((w) => [w.item_id, w.reason]).sort()).toEqual(payIds.map((id) => [id, "stripe_refund_pending"]).sort());
    expect((await db.rpc("platform_funds_reserved_cents", {})).data).toBe(3 * 431);
    expect(settlement().status).toBe("settled"); // a refund with an id counts as done
    expect(balanceLow()).toHaveLength(1);
    // the riders' figures mail says the refund comes once the balance allows (no date: the charge is available)
    expect(riderArgs().every((x) => x.refundState === "waiting" && x.refundExpectedOn === null)).toBe(true);
    stripe.availableEur = 10_000;
    for (const [i, id] of payIds.entries()) {
      const refund = stripe.settleRefund(pay(id).stripe_settlement_refund_id, "succeeded");
      expect(await handleRefundEvent(admin(), sk(), refund as any, 1_900_000_000 + i)).toBe("applied");
      expect(pay(id)).toMatchObject({ settlement_refund_status: "succeeded", settlement_refund_pending_reason: null });
    }
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
    expect((await db.rpc("platform_funds_reserved_cents", {})).data).toBe(0);
  });

  it("6. fillChargeAvailability fills held unfrozen bookings once; failures back off 6 h and log once a day", async () => {
    const { payIds } = seedReceiptRide({ settleDueAt: "2026-12-30T06:00:00Z" });
    pay(payIds[2]).stripe_charge_id = "ch_gone"; // deleted at Stripe
    const warn = vi.mocked(console.warn);
    expect(await fillChargeAvailability(admin(), sk(), 20, db.now)).toBe(2);
    expect(pay(payIds[0]).charge_available_on).toBe("2026-12-25T00:00:00.000Z");
    expect(pay(payIds[2])).toMatchObject({ charge_available_on: null, charge_available_checked_at: db.now.toISOString() });
    const unknown = () => warn.mock.calls.filter((c) => c[0] === "charge availability unknown (counts as available)").length;
    expect(unknown()).toBe(1);
    // second tick: nothing to fill, the failed row is not retried within 6 h
    expect(await fillChargeAvailability(admin(), sk(), 20, db.now)).toBe(0);
    expect(stripe.of("charges.retrieve")).toHaveLength(3);
    // 7 h later: retried once, logged no second time that day
    const later = new Date(db.now.getTime() + 7 * 3_600_000);
    await fillChargeAvailability(admin(), sk(), 20, later);
    expect(stripe.of("charges.retrieve")).toHaveLength(4);
    expect(unknown()).toBe(1);
    // the next day it is logged again
    await fillChargeAvailability(admin(), sk(), 20, new Date(db.now.getTime() + 26 * 3_600_000));
    expect(unknown()).toBe(2);
  });

  it("6b. no head-of-line blocking: rows never checked come before a failed one", async () => {
    const { payIds } = seedReceiptRide({ settleDueAt: "2026-12-30T06:00:00Z" });
    pay(payIds[0]).stripe_charge_id = "ch_gone";
    pay(payIds[0]).charge_available_checked_at = "2026-12-20T02:00:00Z"; // failed 8 h ago: due again
    await fillChargeAvailability(admin(), sk(), 2, db.now);
    expect(stripe.of("charges.retrieve").map((c) => c.params)).toEqual(["ch_2", "ch_3"]);
    expect([pay(payIds[1]).charge_available_on, pay(payIds[2]).charge_available_on]).toEqual(["2026-12-25T00:00:00.000Z", "2026-12-25T00:00:00.000Z"]);
  });

  it("8. two overlapping runs, platform items of two rides, balance for one: exactly one platform transfer", async () => {
    withAdminAlerts();
    seedReceiptRide();
    stripe.dashboardRefund("ch_1", 1000);
    seedReceiptRide({ rideId: "ride-2", tag: "b" });
    stripe.dashboardRefund("ch_1b", 1000);
    stripe.availableEur = 3750 + 100;
    const [r1, r2] = await Promise.all([run(), run()]);
    const platform = stripe.transferList.filter((t) => !t.source_transaction);
    expect(platform).toHaveLength(1);
    expect(stripe.availableEur).toBe(100);
    expect(r1.settlement_transfer_errors + r2.settlement_transfer_errors).toBe(0);
    expect(db.table("payments").filter((p) => p.status === "transfer_failed")).toHaveLength(0);
    // the other ride's absorbed payment waits (lease busy or platform balance), nothing was refused by Stripe
    const waiting = db.table("payments").filter((p) => ["pay-r1", "pay-r1b"].includes(p.id) && p.status === "paid");
    expect(waiting).toHaveLength(1);
    expect(r1.settlement_transfers_waiting_balance + r2.settlement_transfers_waiting_balance).toBeGreaterThanOrEqual(1);
    expect(db.one("platform_funds_state", (x) => x.id === 1).lease_token).toBeNull();
  });

  it("9. a sourced transfer of a settled charge refused for balance: only that payment waits, retried under a new key", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    settledCharges("ch_2");
    stripe.sourceNeedsAvailableWhenSettled = true;
    stripe.availableEur = 0;
    const r1 = await run();
    expect([r1.settlement_transfers_waiting_balance, r1.settlement_transfer_errors]).toEqual([1, 0]);
    expect(pay(payIds[1]).status).toBe("transfer_failed");
    expect([pay(payIds[0]).status, pay(payIds[2]).status]).toEqual(["transferred", "transferred"]);
    expect(openWaitsOf(db.mirror)).toEqual([expect.objectContaining({ item_kind: "settlement_transfer", item_id: payIds[1], reason: "stripe_balance_refused" })]);
    expect(balanceLow()).toHaveLength(1);
    const failedAt = Date.parse(pay(payIds[1]).updated_at);
    stripe.availableEur = 10_000;
    await run();
    expect(pay(payIds[1]).status).toBe("transferred");
    expect(stripe.of("transfers.create").filter((c) => c.params.metadata.payment_id === payIds[1]).map((c) => c.key))
      .toEqual([`transfer-${payIds[1]}`, `transfer-${payIds[1]}-r${failedAt}`]);
    expect(stripe.transferList.filter((t) => t.metadata.payment_id === payIds[1])).toHaveLength(1);
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
    expect(settlement().status).toBe("settled");
  });

  it("10. webhook ordering: refund.updated (succeeded) before an older refund.created (insufficient_funds): no reason, no wait", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    stripe.refundStatusOnCreate = "pending";
    await run();
    const id = pay(payIds[0]).stripe_settlement_refund_id;
    expect(pay(payIds[0]).settlement_refund_pending_reason).toBe("charge_pending");
    const done = stripe.settleRefund(id, "succeeded");
    expect(await handleRefundEvent(admin(), sk(), done as any, 1_900_000_100)).toBe("applied");
    const older = { ...done, status: "pending", pending_reason: "insufficient_funds" };
    await handleRefundEvent(admin(), sk(), older as any, 1_900_000_050);
    expect(pay(payIds[0])).toMatchObject({ settlement_refund_status: "succeeded", settlement_refund_pending_reason: null });
    expect(db.table("money_waits")).toHaveLength(0);
    expect(balanceLow()).toHaveLength(0);
  });

  it("10b. a stale event with the same status writes no reason and opens no wait (amendment 1a)", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    stripe.refundStatusOnCreate = "pending";
    await run();
    const refund = stripe.refundList.find((x) => x.id === pay(payIds[0]).stripe_settlement_refund_id)!;
    expect(await handleRefundEvent(admin(), sk(), { ...refund, pending_reason: "charge_pending" } as any, 1_900_000_100)).toBe("unchanged");
    const stale = { ...refund, status: "pending", pending_reason: "insufficient_funds" };
    expect(await handleRefundEvent(admin(), sk(), stale as any, 1_900_000_050)).toBe("ignored_stale");
    expect(pay(payIds[0]).settlement_refund_pending_reason).toBe("charge_pending");
    expect(db.table("money_waits")).toHaveLength(0);
    expect(balanceLow()).toHaveLength(0);
    expect(stripe.of("refunds.retrieve")).toHaveLength(0);
  });

  it("10c. a stale event with another status: the refetched refund's reason is stored and drives the wait (amendment 1b)", async () => {
    withAdminAlerts();
    const { payIds } = seedReceiptRide();
    stripe.refundStatusOnCreate = "pending";
    await run();
    const refund = stripe.refundList.find((x) => x.id === pay(payIds[0]).stripe_settlement_refund_id)!;
    expect(await handleRefundEvent(admin(), sk(), { ...refund } as any, 1_900_000_100)).toBe("unchanged");
    refund.pending_reason = "insufficient_funds"; // Stripe now holds it for balance
    await handleRefundEvent(admin(), sk(), { ...refund, status: "failed" } as any, 1_900_000_050);
    expect(stripe.of("refunds.retrieve")).toHaveLength(1);
    expect(pay(payIds[0])).toMatchObject({ settlement_refund_status: "pending", settlement_refund_pending_reason: "insufficient_funds" });
    expect(openWaitsOf(db.mirror)).toEqual([expect.objectContaining({ item_id: payIds[0], reason: "stripe_refund_pending", amount_cents: 431 })]);
    expect(balanceLow()).toHaveLength(1);
  });

  it("11. without ADMIN_ALERT_EMAIL: 8 ticks over 2 h log the balance alert once (one marker per Berlin day)", async () => {
    seedReceiptRide();
    stripe.dashboardRefund("ch_1", 1000);
    stripe.availableEur = 0;
    for (let i = 0; i < 8; i++) {
      vi.setSystemTime(db.now.getTime() + i * 15 * 60_000);
      await run();
    }
    const markers = db.table("ride_group_events").filter((e) => String(e.event).startsWith("alert:balance_low:"));
    expect(markers.map((e) => e.event)).toEqual(["alert:balance_low:2026-12-20"]);
    expect(vi.mocked(console.error).mock.calls.filter((c) => c[0] === "settlement alert balance_low")).toHaveLength(1);
    expect(openWaitsOf(db.mirror)[0].checks).toBe(8);
    // the next Berlin day alerts again
    vi.setSystemTime(Date.parse("2026-12-21T09:00:00Z"));
    await run();
    expect(vi.mocked(console.error).mock.calls.filter((c) => c[0] === "settlement alert balance_low")).toHaveLength(2);
  });

  it("the balance alert renders through admin_settlement_urgent (or the fallback) with the payout rule", async () => {
    withAdminAlerts();
    seedReceiptRide();
    stripe.dashboardRefund("ch_1", 1000);
    stripe.availableEur = 0;
    await run();
    expect(balanceLow()).toHaveLength(1);
    const m = balanceLow()[0];
    expect(m.to).toBe("admin@example.org");
    expect(m.subject.length).toBeGreaterThan(0);
    expect(m.text).toContain("Auszahlung an die Initiator:in über 3750 Cent wartet");
    expect(m.text).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("payout decoupling: amendments", () => {
  it("amendment 4: attempt 1 sends exactly the refund parameters of the old code; attempt metadata only from 2 on", () => {
    expect(settlementRefundParams("ch_1", 431, "pay-r1", RIDE, 1)).toEqual({
      charge: "ch_1", amount: 431, reason: "requested_by_customer",
      metadata: { kind: "settlement", payment_id: "pay-r1", ride_group_id: RIDE },
    });
    expect(settlementRefundParams("ch_1", 431, "pay-r1", RIDE, 3).metadata).toEqual({
      kind: "settlement", payment_id: "pay-r1", ride_group_id: RIDE, attempt: "3",
    });
    expect(settlementRefundKey("pay-r1", 1)).toBe("settle-refund-pay-r1");
    expect(settlementRefundKey("pay-r1", 2)).toBe("settle-refund-pay-r1-a2");
  });

  it("amendment 4: a retry under the old key within 24 h is accepted by Stripe's idempotency check", async () => {
    const { payIds } = seedReceiptRide();
    const A = payIds[0];
    stripe.failWhen("refunds.create", "before", new Error("network error"), (p) => p.metadata.payment_id === A);
    await run(); // frozen, A's refund pending without id
    // a request of the old code (before this change) under settle-refund-<id>, response lost, not listed yet
    const old = { charge: "ch_1", amount: 431, reason: "requested_by_customer", metadata: { kind: "settlement", payment_id: A, ride_group_id: RIDE } };
    const made = await stripe.refunds.create(old, { idempotencyKey: `settle-refund-${A}` });
    stripe.refundList.splice(stripe.refundList.findIndex((x) => x.id === made.id), 1);
    await run();
    // same key, byte-identical parameters: Stripe replays the refund instead of an idempotency error
    expect(pay(A).stripe_settlement_refund_id).toBe(made.id);
    expect(stripe.of("refunds.create").filter((c) => c.key === `settle-refund-${A}`).map((c) => c.params)).toEqual([old, old, old]);
    expect(settlement().status).toBe("settled");
  });

  it("refund pending reasons as stored", () => {
    expect(refundPendingReason({ status: "succeeded", pending_reason: null } as any)).toBeNull();
    expect(refundPendingReason({ status: "pending", pending_reason: "insufficient_funds" } as any)).toBe("insufficient_funds");
    expect(refundPendingReason({ status: "pending", pending_reason: "charge_pending" } as any)).toBe("charge_pending");
    expect(refundPendingReason({ status: "pending", pending_reason: "processing" } as any)).toBe("processing");
    expect(refundPendingReason({ status: "pending" } as any)).toBe("processing");
  });

  it("isBalanceRefusal: only definite 4xx answers with a balance code; insufficient_funds on a transfer stays an error", () => {
    const e = (code: string, statusCode?: number, type?: string) => Object.assign(new Error(code), { code, statusCode, type });
    expect(isBalanceRefusal(e("balance_insufficient", 400), "refund")).toBe(true);
    expect(isBalanceRefusal(e("insufficient_funds", 400), "refund")).toBe(true);
    expect(isBalanceRefusal(e("balance_insufficient", 400), "transfer")).toBe(true);
    expect(isBalanceRefusal(e("insufficient_funds", 400), "transfer")).toBe(false);
    expect(isBalanceRefusal(e("balance_insufficient", 500), "refund")).toBe(false);
    expect(isBalanceRefusal(e("balance_insufficient", 429), "refund")).toBe(false);
    expect(isBalanceRefusal(e("balance_insufficient", undefined, "StripeInvalidRequestError"), "transfer")).toBe(true);
    expect(isBalanceRefusal(e("balance_insufficient", undefined, "StripeConnectionError"), "transfer")).toBe(false);
    expect(isBalanceRefusal(e("amount_too_large", 400), "refund")).toBe(false);
  });

  it("amendment 6: the lease covers both Stripe calls (600 s, 30 s timeout, no network retries)", async () => {
    expect(PLATFORM_FUNDS_LEASE_SECONDS).toBe(600);
    expect(PLATFORM_FUNDS_STRIPE_OPTIONS).toEqual({ timeout: 30_000, maxNetworkRetries: 0 });
    expect(PLATFORM_FUNDS_LEASE_SECONDS * 1000).toBeGreaterThan(2 * PLATFORM_FUNDS_STRIPE_OPTIONS.timeout * (1 + PLATFORM_FUNDS_STRIPE_OPTIONS.maxNetworkRetries));
    // a held lease makes the item wait without reading the balance or writing a wait row
    db.table("platform_funds_state").push({ id: 1, lease_until: new Date(db.now.getTime() + 60_000).toISOString(), lease_token: "other" });
    const fn = vi.fn(async () => "moved");
    const out = await withPlatformFunds(admin(), sk(), { kind: "topup_waive", itemId: "t-1", rideId: RIDE, amountCents: 100 }, fn, db.now, () => true);
    expect(out).toEqual({ status: "waiting", reason: "lease_busy" });
    expect(fn).not.toHaveBeenCalled();
    expect(stripe.balanceReads).toHaveLength(0);
    expect(db.table("money_waits")).toHaveLength(0);
    // the fn throws: the lease is released all the same
    db.one("platform_funds_state", (x) => x.id === 1).lease_until = null;
    await expect(withPlatformFunds(admin(), sk(), { kind: "topup_waive", itemId: "t-1", rideId: RIDE, amountCents: 100 },
      async () => { throw new Error("boom"); }, db.now, () => true)).rejects.toThrow("boom");
    expect(db.one("platform_funds_state", (x) => x.id === 1)).toMatchObject({ lease_token: null, lease_until: null });
    expect(stripe.balanceReads[0].opts).toEqual({ timeout: 30_000, maxNetworkRetries: 0 });
  });

  it("review fix: withPlatformFunds closes the wait only when the item moved ('skipped' keeps it)", async () => {
    const item = { kind: "settlement_transfer" as const, itemId: "pay-x", rideId: RIDE, amountCents: 100 };
    stripe.availableEur = 0;
    expect(await withPlatformFunds(admin(), sk(), item, async () => "created" as const, db.now, settlementTransferMoved))
      .toMatchObject({ status: "waiting" });
    const since = openWaitsOf(db.mirror)[0].since;
    stripe.availableEur = 10_000;
    expect(await withPlatformFunds(admin(), sk(), item, async () => "skipped" as const, db.now, settlementTransferMoved))
      .toEqual({ status: "done", value: "skipped" });
    expect(openWaitsOf(db.mirror)).toEqual([expect.objectContaining({ item_id: "pay-x", since })]);
    await withPlatformFunds(admin(), sk(), item, async () => "created" as const, db.now, settlementTransferMoved);
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
    expect(settlementTransferMoved("zero")).toBe(true);
    expect(settlementTransferMoved("recovered")).toBe(true);
    expect(settlementTransferMoved("skipped")).toBe(false);
  });

  it("amendment 7: a platform-funded transfer whose row changed while waiting for the lease is skipped, not paid twice", async () => {
    const { payIds } = seedReceiptRide();
    stripe.dashboardRefund("ch_1", 1000);
    // another worker records a transfer under another key while this one waits for the lease
    db.beforeRpc = (fn) => {
      if (fn !== "claim_platform_funds_lease") return;
      db.beforeRpc = null;
      pay(payIds[0]).updated_at = db.tick();
    };
    const r1 = await run();
    expect(stripe.transferList.filter((t) => t.metadata.payment_id === payIds[0])).toHaveLength(0);
    expect(pay(payIds[0]).status).toBe("paid");
    expect(r1.settlement_transfer_errors).toBe(0);
    await run();
    expect(stripe.transferList.filter((t) => t.metadata.payment_id === payIds[0])).toHaveLength(1);
    expect(settlement().status).toBe("settled");
  });

  it("amendment 7: a transfer created by another worker meanwhile is found inside the lease and recorded", async () => {
    const { payIds } = seedReceiptRide();
    stripe.dashboardRefund("ch_1", 1000);
    db.beforeRpc = (fn) => {
      if (fn !== "platform_funds_reserved_cents") return;
      db.beforeRpc = null;
      stripe.transferList.push({
        id: "tr_other", amount: 3750, destination: "acct_init", transfer_group: RIDE,
        metadata: { payment_id: payIds[0], ride_group_id: RIDE, kind: "settlement" }, source_transaction: null, reversed: false,
      });
    };
    await run();
    expect(stripe.transferList.filter((t) => t.metadata.payment_id === payIds[0]).map((t) => t.id)).toEqual(["tr_other"]);
    expect(pay(payIds[0]).status).toBe("transferred");
    expect(stripe.of("transfers.create").filter((c) => c.params.metadata.payment_id === payIds[0])).toHaveLength(0);
  });

  it("amendment 7: the pending reason is written only when it changes (no updated_at bump, no key rotation)", async () => {
    const { payIds } = seedReceiptRide();
    stripe.refundStatusOnCreate = "pending";
    await run();
    const refund = stripe.refundList.find((x) => x.id === pay(payIds[0]).stripe_settlement_refund_id)!;
    const writes = () => db.updates.filter((u) => u.table === "payments" && "settlement_refund_pending_reason" in u.patch).length;
    expect(writes()).toBe(3); // the cron's step 7, one per booking
    await handleRefundEvent(admin(), sk(), { ...refund, pending_reason: "charge_pending" } as any, 1_900_000_100);
    await handleRefundEvent(admin(), sk(), { ...refund, pending_reason: "charge_pending" } as any, 1_900_000_200);
    expect(pay(payIds[0]).settlement_refund_pending_reason).toBe("charge_pending");
    expect(writes()).toBe(3); // same reason: no write
    await handleRefundEvent(admin(), sk(), { ...refund, pending_reason: "insufficient_funds" } as any, 1_900_000_300);
    expect(writes()).toBe(4);
    expect(pay(payIds[0]).settlement_refund_pending_reason).toBe("insufficient_funds");
  });
});

// AGB § 5 Abs. 10: while an objection, a report or a chargeback on the ride is
// open, the payment deadline does not run (no reminder, no default, no
// warning); with the decision it starts anew and the rider gets the new date.
describe("top-up deadline held by objection, report or chargeback (§ 5 Abs. 10)", () => {
  const TOPUP = "topup-held";
  const row = () => db.one("settlement_topups", (t) => t.id === TOPUP);
  function seedOverdueTopup() {
    seedReceiptRide();
    db.table("settlement_topups").push({
      id: TOPUP, payment_id: "pay-r1", ride_group_id: RIDE, user_id: "user-r1", amount_cents: 1035, share_cents: 900, fee_cents: 135,
      status: "action_required", paid_via: null, failure_code: "card_declined", decline_code: null, offsession_attempts: 1, charge_runs: 1,
      checkout_sessions: 0, stripe_payment_intent_id: null, stripe_charge_id: null, stripe_checkout_session_id: null,
      action_required_at: "2026-12-12T10:00:00Z", due_at: "2026-12-19T10:00:00Z", reminders_sent: 2, succeeded_at: null,
      defaulted_at: null, dispute_status: "none", refunded_cents: 0, advance_shortfall_cents: null,
      version: 3, created_at: "2026-12-11T00:00:00Z",
    });
  }
  const tick = () => topupStep(admin(), sk(), TOPUP, { config: DEFAULT_TOPUP_CONFIG, now: db.now, destination: "acct_init" });
  const restarted = () => mailsOf("topup_deadline_restarted");
  // db.now is 20.12.2026 10:00 UTC: the new deadline is 7 days later
  const newDue = "2026-12-27T10:00:00.000Z";
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(db.now);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("an open objection holds the overdue deadline; after the decision it starts anew (7 days, reminders again)", async () => {
    seedOverdueTopup();
    db.table("receipt_objections").push({ id: "obj-1", ride_group_id: RIDE, user_id: "user-r2", status: "open", resolved_at: null });
    expect((await tick())?.actions).toEqual([]);
    expect(row().status).toBe("action_required");
    expect(db.table("strikes")).toHaveLength(0);
    expect(mailsOf("topup_defaulted_rider")).toHaveLength(0);
    Object.assign(db.one("receipt_objections", (o) => o.id === "obj-1"), { status: "rejected", resolved_at: "2026-12-20T09:00:00Z" });
    expect((await tick())?.actions).toEqual(["restart_deadline"]);
    expect(row()).toMatchObject({ status: "action_required", action_required_at: "2026-12-20T10:00:00.000Z", due_at: newDue, reminders_sent: 0 });
    expect(restarted()).toEqual([expect.objectContaining({ to: "r1@example.org" })]);
    expect(restarted()[0].text).toContain("Frist beginnt neu");
    expect(db.table("ride_group_events").some((e) => String(e.event).startsWith("topup_held:"))).toBe(false);
  });

  it("the next tick after a restart sends no second mail and the new deadline runs normally", async () => {
    seedOverdueTopup();
    db.table("disputes").push({ id: "d-1", ride_group_id: RIDE, status: "open", resolved_at: null });
    await tick();
    Object.assign(db.one("disputes", (d) => d.id === "d-1"), { status: "resolved_payout", resolved_at: "2026-12-20T09:30:00Z" });
    await tick();
    expect((await tick())?.actions).toEqual([]);
    expect(restarted()).toHaveLength(1);
    db.now = new Date(Date.parse(newDue) + 60_000);
    vi.setSystemTime(db.now);
    expect((await tick())?.actions[0]).toBe("default");
    expect(row().status).toBe("defaulted");
    expect(db.table("strikes")).toEqual([expect.objectContaining({ user_id: "user-r1", reason: "topup_unpaid" })]);
  });

  it("a report opened and decided between two ticks still restarts the deadline", async () => {
    seedOverdueTopup();
    db.table("disputes").push({ id: "d-2", ride_group_id: RIDE, status: "resolved_payout", resolved_at: "2026-12-19T08:00:00Z" });
    expect((await tick())?.actions).toEqual(["restart_deadline"]);
    expect(row().due_at).toBe(newDue);
  });

  it("a chargeback on the booking holds it too; once closed the deadline starts anew", async () => {
    seedOverdueTopup();
    pay("pay-r1").settlement_refund_status = "blocked_chargeback";
    expect((await tick())?.actions).toEqual([]);
    expect((await tick())?.actions).toEqual([]);
    expect(row().status).toBe("action_required");
    pay("pay-r1").settlement_refund_status = "pending";
    expect((await tick())?.actions).toEqual(["restart_deadline"]);
    expect(row().due_at).toBe(newDue);
  });

  it("without anything open the overdue top-up defaults as before (warning included)", async () => {
    seedOverdueTopup();
    db.table("receipt_objections").push({ id: "obj-old", ride_group_id: RIDE, user_id: "user-r2", status: "rejected", resolved_at: "2026-12-11T00:00:00Z" });
    expect((await tick())?.actions[0]).toBe("default");
    expect(row().status).toBe("defaulted");
    expect(restarted()).toHaveLength(0);
    expect(db.table("strikes")).toHaveLength(1);
  });
});

describe("payout decoupling: top-up advances (amendment 5, regression 7)", () => {
  const TOPUP = "topup-1";
  function seedDefaultedTopup(over: Record<string, unknown> = {}) {
    db.table("settlement_topups").push({
      id: TOPUP, payment_id: "pay-r1", ride_group_id: RIDE, user_id: "user-r1", amount_cents: 1035, share_cents: 900, fee_cents: 135,
      status: "defaulted", paid_via: null, failure_code: null, decline_code: null, offsession_attempts: 3, charge_runs: 3,
      checkout_sessions: 0, stripe_payment_intent_id: null, stripe_charge_id: null, stripe_checkout_session_id: null,
      action_required_at: "2026-12-10T00:00:00Z", due_at: "2026-12-17T00:00:00Z", reminders_sent: 2, succeeded_at: null,
      defaulted_at: "2026-12-17T00:00:00Z", dispute_status: "none", refunded_cents: 0, advance_shortfall_cents: null,
      version: 4, created_at: "2026-12-09T00:00:00Z", ...over,
    });
  }
  const tick = () => topupStep(admin(), sk(), TOPUP, { config: DEFAULT_TOPUP_CONFIG, now: db.now, destination: "acct_init" });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(db.now);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("an advance waits for platform money without burning attempts or leaving a pending row", async () => {
    withAdminAlerts();
    seedDefaultedTopup();
    db.advanceBudgetCents = 5000;
    stripe.availableEur = 0;
    for (let i = 0; i < 3; i++) await tick();
    expect(db.table("settlement_topup_transfers")).toHaveLength(0);
    expect(stripe.of("transfers.create")).toHaveLength(0);
    expect(mailsOf("admin_settlement_topup_advance_short")).toHaveLength(0);
    expect(mailsOf("admin_settlement_balance_low")).toHaveLength(1);
    expect(openWaitsOf(db.mirror)).toEqual([expect.objectContaining({ item_kind: "topup_advance", item_id: TOPUP, reason: "platform_balance", amount_cents: 900, checks: 3 })]);
    expect(db.one("settlement_topups", (t) => t.id === TOPUP).advance_shortfall_cents).toBeNull();
    stripe.availableEur = 10_000;
    const out = await tick();
    expect(out?.transferredCents).toBe(900);
    expect(stripe.of("transfers.create").map((c) => c.key)).toEqual([`topup-advance-${TOPUP}`]);
    expect(stripe.of("transfers.create")[0].opts).toMatchObject({ timeout: 30_000, maxNetworkRetries: 0 });
    expect(db.table("settlement_topup_transfers")).toEqual([expect.objectContaining({ kind: "advance", status: "paid", attempt: 1, amount_cents: 900 })]);
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
  });

  it("the rider pays late while the advance waits: the share goes with source_transaction, no advance at all", async () => {
    seedDefaultedTopup();
    db.advanceBudgetCents = 5000;
    stripe.availableEur = 0;
    await tick();
    expect(openWaitsOf(db.mirror)).toHaveLength(1);
    stripe.addCharge("ch_topup", 1035, "pi_topup");
    Object.assign(db.one("settlement_topups", (t) => t.id === TOPUP), { status: "succeeded", paid_via: "checkout", stripe_charge_id: "ch_topup" });
    await tick();
    expect(stripe.transferList).toEqual([expect.objectContaining({ amount: 900, source_transaction: "ch_topup", metadata: expect.objectContaining({ kind: "settlement_topup_share" }) })]);
    expect(stripe.transferList.some((t) => t.metadata.kind === "settlement_topup_advance")).toBe(false);
    // the advance wait has no item any more: closed by the reconcile of the next cron-payout tick
    expect((await db.rpc("reconcile_money_waits", {})).data).toBe(1);
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
  });

  it("amendment 5: an exhausted advance budget still alerts once; a balance wait does not", async () => {
    withAdminAlerts();
    seedDefaultedTopup();
    db.advanceBudgetCents = 0;
    stripe.availableEur = 0;
    await tick();
    await tick();
    expect(mailsOf("admin_settlement_topup_advance_short")).toHaveLength(1);
    expect(mailsOf("admin_settlement_topup_advance_short")[0].text).toContain("Vorschuss 0 von 900 Cent");
    expect(db.one("settlement_topups", (t) => t.id === TOPUP).advance_shortfall_cents).toBe(900);
    expect(mailsOf("admin_settlement_balance_low")).toHaveLength(0);
    expect(db.table("money_waits")).toHaveLength(0);
  });

  // Review fix (19.12.2026): an advance Stripe refuses is undecided again and
  // retried under attempt + 1; the ride's top-up half stays open until it is
  // paid, and the operator gets one alert per top-up.
  for (const refusal of [
    { name: "balance_insufficient", error: () => new StripeError("balance_insufficient"), balance: true },
    { name: "account_invalid", error: () => new StripeError("account_invalid"), balance: false },
  ]) {
    it(`a refused advance (${refusal.name}) is retried under attempt 2 and the top-up stays unresolved until paid`, async () => {
      withAdminAlerts();
      seedDefaultedTopup();
      db.advanceBudgetCents = 5000;
      stripe.availableEur = 10_000;
      stripe.fail("transfers.create", "before", refusal.error());
      await tick();
      const row = () => db.one("settlement_topups", (t) => t.id === TOPUP);
      const transfers = () => db.table("settlement_topup_transfers") as any[];
      expect(transfers()).toEqual([expect.objectContaining({ kind: "advance", status: "failed", attempt: 1 })]);
      expect(row().advance_shortfall_cents).toBeNull();
      expect(planTopupTick(row() as any, transfers(), db.now)).toEqual(["advance"]);
      expect(topupResolvedForInitiator(row() as any, transfers())).toBe(false);
      const alerts = mailsOf("admin_settlement_topup_error");
      expect(alerts).toHaveLength(1);
      expect(alerts[0].text).toContain(`Stripe hat die Überweisung abgelehnt (${refusal.name})`);
      expect(alerts[0].text).toContain("Der nächste Lauf versucht es mit neuem Schlüssel erneut");
      expect(mailsOf("admin_settlement_topup_advance_short")).toHaveLength(0);
      // a balance refusal is an open wait of this item until the retry moves it
      expect(openWaitsOf(db.mirror)).toEqual(refusal.balance
        ? [expect.objectContaining({ item_kind: "topup_advance", item_id: TOPUP, reason: "stripe_balance_refused" })]
        : []);
      // a reconcile does not close it: the advance is undecided again
      await db.rpc("reconcile_money_waits", {});
      expect(openWaitsOf(db.mirror)).toHaveLength(refusal.balance ? 1 : 0);
      const out = await tick();
      expect(out?.transferredCents).toBe(900);
      expect(stripe.of("transfers.create").map((c) => c.key)).toEqual([`topup-advance-${TOPUP}`, `topup-advance-${TOPUP}-a2`]);
      expect(transfers()).toEqual([expect.objectContaining({ kind: "advance", status: "paid", attempt: 2, amount_cents: 900 })]);
      expect(row().advance_shortfall_cents).toBe(0);
      expect(topupResolvedForInitiator(row() as any, transfers())).toBe(true);
      expect(openWaitsOf(db.mirror)).toHaveLength(0);
      expect(mailsOf("admin_settlement_topup_error")).toHaveLength(1);
    });
  }

  it("a refused advance whose retry finds no budget left records the shortfall and alerts as before", async () => {
    withAdminAlerts();
    seedDefaultedTopup();
    db.advanceBudgetCents = 5000;
    stripe.availableEur = 10_000;
    stripe.fail("transfers.create", "before", new StripeError("account_invalid"));
    await tick();
    db.advanceBudgetCents = 0;
    await tick();
    const t = db.one("settlement_topups", (x) => x.id === TOPUP);
    expect(t.advance_shortfall_cents).toBe(900);
    expect(topupResolvedForInitiator(t as any, db.table("settlement_topup_transfers") as any)).toBe(true);
    expect(mailsOf("admin_settlement_topup_advance_short")).toHaveLength(1);
    expect(stripe.of("transfers.create")).toHaveLength(1);
  });

  it("an advance without an answer from Stripe stays pending and alerts once with an honest text", async () => {
    withAdminAlerts();
    seedDefaultedTopup();
    db.advanceBudgetCents = 5000;
    stripe.availableEur = 10_000;
    stripe.fail("transfers.create", "before", new Error("network error"));
    await tick();
    expect(db.table("settlement_topup_transfers")).toEqual([expect.objectContaining({ kind: "advance", status: "pending", attempt: 1 })]);
    const alerts = mailsOf("admin_settlement_topup_error");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].text).toContain("Antwort von Stripe fehlt");
    expect(topupResolvedForInitiator(db.one("settlement_topups", (x) => x.id === TOPUP) as any, db.table("settlement_topup_transfers") as any)).toBe(false);
  });

  it("a waived or out_of_band share refused by Stripe for balance keeps exactly one open wait until the retry moves it", async () => {
    for (const over of [{ status: "waived" }, { status: "succeeded", paid_via: "out_of_band", succeeded_at: "2026-12-18T00:00:00Z" }]) {
      db = new MemDb();
      stripe = new StripeSim();
      seedDefaultedTopup(over);
      stripe.availableEur = 10_000;
      stripe.fail("transfers.create", "before", new StripeError("balance_insufficient"));
      await tick();
      const kind = over.status === "waived" ? "topup_waive" : "topup_share";
      const open = () => openWaitsOf(db.mirror).filter((w) => w.item_id === TOPUP);
      expect(open()).toEqual([expect.objectContaining({ item_kind: kind, reason: "stripe_balance_refused", amount_cents: 900 })]);
      await db.rpc("reconcile_money_waits", {});
      expect(open()).toHaveLength(1);
      await tick();
      expect(stripe.transferList).toEqual([expect.objectContaining({ amount: 900, source_transaction: null })]);
      expect(open()).toHaveLength(0);
      expect(db.table("money_waits").filter((w) => w.item_id === TOPUP)).toHaveLength(1);
    }
  });

  it("a waiver transfer waits for free money and keeps the reserved balance of other bookings", async () => {
    const { payIds } = seedReceiptRide({ settleDueAt: "2026-12-30T06:00:00Z" });
    for (const id of payIds) pay(id).charge_available_on = "2026-12-01T00:00:00Z";
    seedDefaultedTopup({ status: "waived" });
    stripe.availableEur = 3 * 4744 + 899;
    await tick();
    expect(stripe.of("transfers.create")).toHaveLength(0);
    expect(openWaitsOf(db.mirror)).toEqual([expect.objectContaining({ item_kind: "topup_waive", amount_cents: 900, last_reserved_cents: 3 * 4744 })]);
    stripe.availableEur += 1;
    await tick();
    expect(stripe.transferList).toEqual([expect.objectContaining({ amount: 900, source_transaction: null })]);
    expect(openWaitsOf(db.mirror)).toHaveLength(0);
  });
});

describe("blocked and own payments", () => {
  it("a paid payment next to a late cancel is not settled and keeps the ride from completing", async () => {
    const { payIds } = seedReceiptRide({ riders: [{}, {}, { status: "cancelled_late", paymentStatus: "paid" }] });
    await run();
    expect(pay(payIds[2]).final_share_cents).toBeNull();
    expect(settlement().status).toBe("executing");
    expect(ride().status).toBe("locked");
    // the webhook backstop refunds it; then the ride completes
    pay(payIds[2]).status = "refunded";
    await run();
    expect(settlement().status).toBe("settled");
  });
});

// ===========================================================================
// Webhook pieces (C.5)
// ===========================================================================

describe("charge.refunded on frozen payments", () => {
  it("classifies our own refunds, manual refunds on top and full refunds", () => {
    const base = { chargeRefunded: false, paymentAmount: 4744, priorRefunded: 0 };
    expect(classifyChargeRefund({ ...base, amountRefunded: 431, ourRefunds: 431 })).toEqual({ kind: "ours_only" });
    expect(classifyChargeRefund({ ...base, amountRefunded: 931, ourRefunds: 431 })).toEqual({ kind: "manual_on_top", manualCents: 500 });
    expect(classifyChargeRefund({ ...base, amountRefunded: 1431, priorRefunded: 1000, ourRefunds: 431 })).toEqual({ kind: "ours_only" });
    expect(classifyChargeRefund({ ...base, amountRefunded: 4744, ourRefunds: 431 })).toEqual({ kind: "full" });
    expect(classifyChargeRefund({ ...base, chargeRefunded: true, amountRefunded: 4744, ourRefunds: 0 })).toEqual({ kind: "full" });
  });

  it("sums only settlement and correction refunds from Stripe", async () => {
    seedReceiptRide();
    await run();
    stripe.dashboardRefund("ch_1", 500);
    expect(await ownRefundCents(sk(), "ch_1")).toBe(431);
  });
});

describe("correction refunds", () => {
  it("moves settlement_corrections by the Refund object with a compare-and-swap", async () => {
    withAdminAlerts();
    seedReceiptRide();
    db.table("settlement_corrections").push({ id: "corr-1", payment_id: "pay-x", ride_group_id: RIDE, amount_cents: 500, status: "pending", stripe_refund_id: null, last_refund_event_at: null });
    const refund = { id: "re_corr", amount: 500, status: "succeeded", metadata: { kind: "correction", correction_id: "corr-1", payment_id: "pay-x" } };
    expect(await handleRefundEvent(admin(), sk(), refund as any, 1_900_000_000)).toBe("applied");
    expect(db.one("settlement_corrections", (c) => c.id === "corr-1")).toMatchObject({ status: "succeeded", stripe_refund_id: "re_corr" });
    // review fix: the refund exists at Stripe, so the receivable exists too (once)
    expect(db.table("initiator_receivables").filter((r) => r.correction_id === "corr-1")).toEqual([
      expect.objectContaining({ user_id: INITIATOR, source_ride_group_id: RIDE, amount_cents: 500 }),
    ]);
    expect(await handleRefundEvent(admin(), sk(), refund as any, 1_900_000_050)).toBe("unchanged");
    expect(db.table("initiator_receivables").filter((r) => r.correction_id === "corr-1")).toHaveLength(1);
    expect(await handleRefundEvent(admin(), sk(), { ...refund, status: "failed" } as any, 1_900_000_100)).toBe("applied");
    expect(db.mails.filter((m) => m.label === "admin_settlement_correction_refund_failed")).toHaveLength(1);
    expect(await handleRefundEvent(admin(), sk(), refund as any, 1_900_000_200)).toBe("ignored_sticky");
  });
});

describe("with the real templates of emails.ts (lifecycle stage)", () => {
  it("renders every settlement mail of the money path with the arguments it passes", async () => {
    withAdminAlerts();
    TEMPLATE_CALLS.length = 0;
    seedReceiptRide({ riders: [{}, {}, { status: "cancelled_late", paymentStatus: "retained", cancelledAt: "2026-12-13T20:00:00Z" }, {}] });
    db.table("initiator_receivables").push({ id: "rcv-1", user_id: INITIATOR, source_ride_group_id: "old", amount_cents: 500, recovered_cents: 0, status: "open", created_at: "2026-11-01T00:00:00Z" });
    await run();
    expect(settlement().status).toBe("settled");
    const keys = new Set(TEMPLATE_CALLS.map((c) => c.key));
    expect(keys.has("settlement_result_rider")).toBe(true);
    expect(keys.has("payout_sent_receipt")).toBe(true);
    // every queued mail has a subject and a text (a template that throws is never queued)
    expect(mailsOf("settlement_result_rider")).toHaveLength(4);
    expect(mailsOf("payout_sent_receipt")).toHaveLength(1);
    for (const m of db.mails) {
      expect(m.subject.length).toBeGreaterThan(0);
      expect(m.text.length).toBeGreaterThan(0);
    }
    const realUsed = TEMPLATE_CALLS.filter((c) => c.real);
    if (hasTemplate("settlement_result_rider") && realUsed.length > 0) {
      const resold = mailsOf("settlement_result_rider").find((m) => m.to === "r3@example.org")!;
      expect(resold.text).toContain("41,81"); // refund of the resold late cancellation
      expect(mailsOf("payout_sent_receipt")[0].text).toContain("107,50"); // 3 x 37,50 minus 5,00 netted
    }
  });
});

describe("checkout.session.completed extras", () => {
  it("fixed rides: nothing extra and no Stripe call", async () => {
    expect(await receiptCheckoutFields(sk(), { metadata: { payment_id: "p" }, consent: null } as any, "ch_1")).toEqual({});
    expect(stripe.calls).toHaveLength(0);
  });

  it("receipt rides: fingerprint and AGB consent", async () => {
    stripe.addCharge("ch_9", 4744, "pi_9");
    expect(await receiptCheckoutFields(sk(), { metadata: { settlement_model: "receipt" }, consent: { terms_of_service: "accepted" } } as any, "ch_9"))
      .toEqual({ tos_accepted_via_checkout: true });
    expect(await receiptCardFingerprint(sk(), { metadata: { settlement_model: "receipt" } } as any, "ch_9")).toBe("fp_ch_9");
    // a failed charge read never fails the payment
    expect(await receiptCheckoutFields(sk(), { metadata: { settlement_model: "receipt" }, consent: null } as any, "ch_missing"))
      .toEqual({ tos_accepted_via_checkout: false });
    expect(await receiptCardFingerprint(sk(), { metadata: { settlement_model: "receipt" } } as any, "ch_missing")).toBeNull();
    // fixed rides: no charge read
    const calls = stripe.calls.length;
    expect(await receiptCardFingerprint(sk(), { metadata: { payment_id: "p" } } as any, "ch_9")).toBeNull();
    expect(stripe.calls).toHaveLength(calls);
  });

  it("the fingerprint is stored outside payments (service role only, security fix)", async () => {
    await storeCardFingerprint(admin(), { id: "pay-x", user_id: "user-x" }, "fp_x");
    expect(db.table("payment_signals")).toEqual([expect.objectContaining({ payment_id: "pay-x", user_id: "user-x", card_fingerprint: "fp_x" })]);
    await storeCardFingerprint(admin(), { id: "pay-x", user_id: "user-x" }, "fp_x");
    expect(db.table("payment_signals")).toHaveLength(1);
    await storeCardFingerprint(admin(), { id: "pay-y", user_id: "user-y" }, null);
    expect(db.table("payment_signals")).toHaveLength(1);
  });
});

// ===========================================================================
// Fixed rides: A.6 resale cap (dark)
// ===========================================================================

describe("fixed rides: resale cap stays off unless switched on", () => {
  function seedFixed() {
    const c = riderCharge(3000, 1);
    db.table("ride_groups").push({ id: "fixed", initiator_id: INITIATOR, seats_total: 4, status: "locked", settlement_model: "fixed" });
    db.table("memberships").push({ id: "fm-init", ride_group_id: "fixed", user_id: INITIATOR, role: "initiator", status: "active", num_persons: 1 });
    const statuses = [["active", "paid"], ["active", "paid"], ["cancelled_late", "retained"], ["active", "paid"]];
    statuses.forEach(([ms, ps], i) => {
      db.table("memberships").push({ id: `fm-${i}`, ride_group_id: "fixed", user_id: `fu-${i}`, role: "rider", status: ms, num_persons: 1, cancelled_at: ms === "cancelled_late" ? "2026-12-13T10:00:00Z" : null });
      db.table("payments").push({ id: `fp-${i}`, membership_id: `fm-${i}`, ride_group_id: "fixed", user_id: `fu-${i}`, stripe_payment_intent_id: `fpi_${i}`, stripe_charge_id: `fch_${i}`, share_cents: c.share_cents, fee_cents: c.fee_cents, buffer_cents: 0, amount_cents: c.amount_cents, status: ps, updated_at: db.tick() });
      stripe.addCharge(`fch_${i}`, c.amount_cents, `fpi_${i}`);
    });
    return db.table("payments").filter((p) => p.ride_group_id === "fixed" && p.status !== "refunded");
  }

  it("the switch is off when the config row is missing", async () => {
    expect(await fixedResaleCapEnabled(admin())).toBe(false);
    db.table("settlement_config").push({ key: "fixed_resale_cap_enabled", value: false });
    expect(await fixedResaleCapEnabled(admin())).toBe(false);
    db.table("settlement_config")[0].value = true;
    expect(await fixedResaleCapEnabled(admin())).toBe(true);
  });

  it("switched on: the resold late cancellation is refunded in full, the others are paid out", async () => {
    const payable = seedFixed();
    const result = await applyFixedResaleCap(admin(), sk(), "fixed", payable as any);
    expect(result.refunded).toBe(1);
    expect(result.capacityViolation).toBe(false);
    expect(result.payable.map((p) => p.id)).toEqual(["fp-0", "fp-1", "fp-3"]);
    expect(pay("fp-2").status).toBe("refunded");
    expect(stripe.of("refunds.create")[0].key).toBe("refund-fp-2");
  });
});

// ===========================================================================
// Reconciliation of a finished run (C.7)
// ===========================================================================

describe("reconciliation identities after a full run", () => {
  it("every settled payment reconciles with Stripe", async () => {
    seedReceiptRide();
    db.table("initiator_receivables").push({ id: "rcv-1", user_id: INITIATOR, source_ride_group_id: "old", amount_cents: 700, recovered_cents: 0, status: "open", created_at: "2026-11-01T00:00:00Z" });
    stripe.dashboardRefund("ch_3", 1000);
    await run();
    for (const p of db.table("payments")) {
      const refunds = stripe.refundList.filter((r) => r.charge === p.stripe_charge_id).map((r) => ({ id: r.id, amount: r.amount, status: r.status, kind: r.metadata.kind ?? null }));
      const transfer = (db.table("transfers").find((t) => t.payment_id === p.id) ?? null) as { amount_cents: number; status: string } | null;
      const netted = db.table("receivable_recoveries").filter((r) => r.payment_id === p.id).reduce((s, r) => s + r.amount_cents, 0);
      expect(reconcilePayment({ payment: p as any, refunds, transfer, nettedCents: netted })).toEqual([]);
    }
  });

  it("the nightly check finds nothing after a clean run and alerts once on drift", async () => {
    withAdminAlerts();
    seedReceiptRide();
    await run();
    const clean = await reconcileRecentSettlements(admin(), sk(), { now: db.now });
    expect(clean).toEqual({ checked: 3, mismatches: [] });
    db.one("transfers", (t) => t.payment_id === "pay-r2").amount_cents = 3700;
    const drift = await reconcileRecentSettlements(admin(), sk(), { now: db.now });
    expect(drift.mismatches).toEqual([{ ride_group_id: RIDE, payment_id: "pay-r2", issues: [expect.objectContaining({ code: "transfer_amount" })] }]);
    await reconcileRecentSettlements(admin(), sk(), { now: db.now });
    expect(db.mails.filter((m) => m.label === "admin_settlement_reconciliation_mismatch")).toHaveLength(1);
    // older than the window: not checked
    expect((await reconcileRecentSettlements(admin(), sk(), { now: new Date("2027-01-31T00:00:00Z") })).checked).toBe(0);
  });
});

// ===========================================================================
// Property test: random rides, fares, resales and manual refunds
// ===========================================================================

describe("property: random settlements keep the money identities", () => {
  function rng(seed: number) {
    let x = seed >>> 0;
    return () => {
      x = (x * 1664525 + 1013904223) >>> 0;
      return x / 2 ** 32;
    };
  }

  it("200 random rides", async () => {
    const rand = rng(20261212);
    let settledRides = 0;
    let withResale = 0;
    let withPrior = 0;
    for (let i = 0; i < 200; i++) {
      db = new MemDb();
      stripe = new StripeSim();
      connectReady = rand() > 0.2;
      const seats = 3 + Math.floor(rand() * 5);
      const R = 3000 + Math.floor(rand() * 20000);
      const riders: RiderSpec[] = [];
      let persons = 0;
      const capacity = seats - 1;
      while (persons < capacity && !(persons > 0 && rand() < 0.15)) {
        const p = 1 + Math.floor(rand() * Math.min(2, capacity - persons));
        const late = rand() < 0.2;
        riders.push(late ? { persons: p, status: "cancelled_late", paymentStatus: "retained", cancelledAt: `2026-12-13T1${riders.length % 10}:00:00Z` } : { persons: p });
        persons += late ? 0 : p;
      }
      const terms = settlementTerms(R, seats, 15, 10, { rulesVersion: 1 });
      const F = Math.max(100, Math.floor(R * (0.5 + rand() * 0.8)));
      const { payIds } = seedReceiptRide({ riders, richtpreis: R, seats, approved: F });
      for (const id of payIds) {
        if (rand() < 0.1) stripe.dashboardRefund(pay(id).stripe_charge_id, 1 + Math.floor(rand() * Math.min(800, pay(id).amount_cents - 1)));
      }
      await run();
      connectReady = true;
      await run();
      const s = settlement();
      if (s.status === "escalated") continue; // capacity violation by construction is allowed to stop
      const f = divRound(Math.min(F, terms.rCapCents), seats);
      assertMoneyInvariants(f, capacity);
      expect(s.status).toBe("settled");
      settledRides++;
      if (payIds.some((id) => (pay(id).resold_persons ?? 0) > 0)) withResale++;
      if (payIds.some((id) => (pay(id).prior_refunded_cents ?? 0) > 0)) withPrior++;
      for (const id of payIds) {
        const p = pay(id);
        if (p.status === "refunded") continue;
        const refunded = stripe.refundList.filter((r) => r.charge === p.stripe_charge_id && r.status === "succeeded").reduce((x, r) => x + r.amount, 0);
        // what the rider finally paid = share + fee (or less when the platform absorbed a manual refund)
        expect(p.amount_cents - refunded).toBe(p.final_share_cents + p.final_fee_cents - p.platform_absorbed_cents);
        expect(p.amount_cents - refunded).toBeLessThanOrEqual(p.amount_cents);
      }
    }
    // the generator really covers the interesting cases
    expect(settledRides).toBe(200);
    expect(withResale).toBeGreaterThan(10);
    expect(withPrior).toBeGreaterThan(10);
  });
});

// Sanity: the fakes mirror the state machine the SQL enforces.
describe("fake state machine", () => {
  it("only allows executing -> settled", () => {
    expect(canTransition("executing" as SettlementStatus, "settled")).toBe(true);
    expect(canTransition("executing" as SettlementStatus, "escalated")).toBe(false);
    expect(nextRefundStatus("blocked_chargeback" as SettlementRefundStatus, "pending")).toBe("applied");
  });
});
