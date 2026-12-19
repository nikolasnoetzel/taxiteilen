// In-memory Postgres + PostgREST for the settlement integration simulation
// (spec J.2/J.3). The edge functions run unchanged against it through a fake
// supabase-js client (see world.ts). It mirrors, from the migrations:
//   - column defaults, primary keys and (partial) unique indexes of the tables
//     the settlement and fixed-price flows touch (23505 on conflict),
//   - the payments CHECKs payments_amount_parts / payments_settlement_parts,
//   - the triggers ride_groups_settlement_guard, block_after_three_strikes,
//     profiles_blocked_settlements, memberships_settlement_event,
//   - every RPC the functions call (settlement_transition with its guards,
//     set_settlement_refund_status, settlement_refresh_due,
//     mark_settlement_notice_sent, the lifecycle RPCs, create_ride_with_settlement,
//     reserve_membership, pgmq e-mail queue, ...), written from the SQL,
//   - the view settlement_reconciliation, storage buckets and auth users.
// Time is Date.now() (vitest fake timers), like now() in Postgres.
import {
  allocateResoldPersons,
  canTransition,
  nextRefundStatus,
  settlementTerms,
  type SettlementStatus,
} from "../../../supabase/functions/_shared/settlement";
import { PLATFORM_FUNDS_RPCS, platformFundsRpc, type MirrorDb } from "../platform-funds-mirror";

export type Row = Record<string, any>;
export type DbError = { message: string; code?: string; details?: string };
export type Result = { data: any; error: DbError | null; count?: number | null; status?: number };

const NOW = Symbol("now");
const UUID = Symbol("uuid");

// Column defaults, generated from the migrations (CREATE TABLE / ADD COLUMN ... DEFAULT).
const DEFAULTS: Record<string, Record<string, unknown>> = {
  // reminder_emails: 20261213100000_account (NOT NULL DEFAULT true)
  profiles: { created_at: NOW, updated_at: NOW, stripe_connect_onboarding_complete: false, is_admin: false, reminder_emails: true },
  ride_groups: { status: "open", created_at: NOW, updated_at: NOW, seats_total: 4, settlement_model: "fixed", fee_pct: 15, buffer_pct: 0, vehicle_class: "standard" },
  // settlement_refund_attempt: 20261219100000_payout_decoupling (NOT NULL DEFAULT 1)
  payments: { currency: "eur", status: "requires_payment", created_at: NOW, updated_at: NOW, buffer_cents: 0, settlement_refund_attempt: 1 },
  money_waits: { since: NOW, last_checked_at: NOW, checks: 1 },
  email_send_log: { created_at: NOW },
  email_send_state: { id: 1, batch_size: 10, send_delay_ms: 200, auth_email_ttl_minutes: 15, transactional_email_ttl_minutes: 60, updated_at: NOW },
  app_settings: { updated_at: NOW },
  hubs: { active: true, created_at: NOW },
  cities: { active: true, created_at: NOW },
  routes: { active: true, created_at: NOW, large_vehicle_surcharge_cents: 0 },
  memberships: { num_persons: 1, status: "pending_payment", joined_at: NOW },
  transfers: { status: "pending", created_at: NOW },
  strikes: { created_at: NOW },
  disputes: { status: "open", created_at: NOW, source: "user" },
  ride_group_events: { created_at: NOW },
  route_fare_stats: { computed_at: NOW },
  ride_settlements: { status: "pending_ride", receipts_count: 0, escalation_reasons: [], approved_tip_cents: 0, approved_private_extra_cents: 0, version: 0, notice_generation: 0, created_at: NOW, updated_at: NOW },
  receipts: { cab_index: 1, declared_tip_cents: 0, status: "active", uploaded_at: NOW },
  receipt_reviews: { blind: false, checks: [], created_at: NOW },
  rider_attestations: { linked_to_initiator: false, witness: false, answered_at: NOW },
  receipt_objections: { phase: "pre_settlement", linked_to_initiator: false, witness: false, status: "open", created_at: NOW },
  settlement_events: { payload: {}, created_at: NOW },
  review_drills: { created_at: NOW },
  settlement_corrections: { status: "pending", created_at: NOW },
  initiator_receivables: { recovered_cents: 0, status: "open", created_at: NOW },
  terms_acceptances: { accepted_at: NOW },
  settlement_config: { updated_at: NOW },
  // 20261220100000_sanctions_moderation
  chat_messages: { created_at: NOW },
  sanction_events: { payload: {}, created_at: NOW },
  chat_message_reports: { status: "open", created_at: NOW },
  chat_message_removals: { removed_at: NOW },
};

/** Primary key of tables without an `id uuid` column. */
const PK: Record<string, string[]> = {
  ride_group_events: ["ride_group_id", "event"],
  receivable_recoveries: ["receivable_id", "payment_id"],
  rider_attestations: ["ride_group_id", "user_id"],
  terms_acceptances: ["user_id", "version"],
  ride_settlements: ["ride_group_id"],
  settlement_config: ["key"],
  app_settings: ["key"],
  route_fare_stats: ["route_id", "direction", "tariff_period", "vehicle_class"],
  email_send_state: ["id"],
  payment_signals: ["payment_id"],
  profile_settlement_private: ["user_id"],
  platform_funds_state: ["id"],
  chat_message_removals: ["message_id"],
};
const NO_UUID = new Set(Object.keys(PK));

interface UniqueSpec { name: string; cols: string[]; where?: (r: Row) => boolean }
const UNIQUES: Record<string, UniqueSpec[]> = {
  profiles: [{ name: "profiles_user_id_key", cols: ["user_id"] }],
  payments: [{ name: "payments_membership_id_key", cols: ["membership_id"] }],
  memberships: [{ name: "idx_memberships_one_live_per_user", cols: ["ride_group_id", "user_id"], where: (r) => ["pending_payment", "active"].includes(r.status) }],
  transfers: [{ name: "transfers_payment_id_key", cols: ["payment_id"] }],
  settlement_corrections: [{ name: "uq_corrections_one_pending", cols: ["payment_id"], where: (r) => r.status === "pending" }],
  initiator_receivables: [{ name: "uq_receivables_correction", cols: ["correction_id"] }],
  receipts: [
    { name: "receipts_storage_path_key", cols: ["storage_path"] },
    { name: "uq_receipts_content_key", cols: ["content_key"], where: (r) => r.status === "active" },
    { name: "uq_receipts_tse_tx", cols: ["tse_serial", "tse_tx_number"], where: (r) => r.status === "active" },
    { name: "uq_receipts_ride_cab_active", cols: ["ride_group_id", "cab_index"], where: (r) => r.status === "active" },
  ],
  receipt_objections: [{ name: "idx_objections_one_open", cols: ["ride_group_id", "user_id"], where: (r) => r.status === "open" }],
  strikes: [
    { name: "uq_strikes_receipt_fraud_per_ride", cols: ["user_id", "ride_group_id"], where: (r) => r.reason === "receipt_fraud" },
    { name: "idx_strikes_one_no_show_per_ride", cols: ["user_id", "ride_group_id"], where: (r) => r.reason === "no_show_initiator" },
  ],
  disputes: [{ name: "idx_disputes_one_open_user_report", cols: ["ride_group_id", "raised_by"], where: (r) => r.status === "open" && r.source === "user" }],
  email_send_log: [{ name: "idx_email_send_log_message_sent_unique", cols: ["message_id"], where: (r) => r.status === "sent" }],
  money_waits: [{ name: "uq_money_waits_open", cols: ["item_kind", "item_id"], where: (r) => r.resolved_at == null }],
  chat_message_reports: [{ name: "chat_message_reports_message_id_reporter_id_key", cols: ["message_id", "reporter_id"] }],
};

const SINGULAR: Record<string, string> = {
  ride_groups: "ride_group", routes: "route", hubs: "hub", cities: "city", memberships: "membership",
  payments: "payment", receipts: "receipt", profiles: "profile", disputes: "dispute",
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function cmp(a: any, b: any): number {
  if (typeof a === "string" && typeof b === "string" && ISO.test(a) && ISO.test(b)) return Date.parse(a) - Date.parse(b);
  if (typeof a === "number" && typeof b === "string" && /^-?\d+$/.test(b)) b = Number(b);
  return a === b ? 0 : a < b ? -1 : 1;
}
function same(a: any, b: any): boolean {
  if (a == null || b == null) return false;
  if (typeof a === "number" && typeof b === "string") return String(a) === b;
  if (typeof a === "string" && typeof b === "number") return a === String(b);
  if (typeof a === "boolean" && typeof b === "string") return String(a) === b;
  if (typeof a === "string" && typeof b === "string" && ISO.test(a) && ISO.test(b)) return Date.parse(a) === Date.parse(b);
  return a === b;
}
const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
const nowIso = () => new Date().toISOString();

/** Splits on top-level commas (not inside parentheses). */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

interface Embed { name: string; table: string; inner: boolean; children: Embed[] }
function parseSelect(sel: string | undefined): Embed[] {
  if (!sel) return [];
  const out: Embed[] = [];
  for (const item of splitTop(sel)) {
    const m = /^([a-z_]+)(?:!([a-z_]+))?\((.*)\)$/s.exec(item);
    if (!m) continue;
    out.push({ name: m[1], table: m[1], inner: m[2] === "inner", children: parseSelect(m[3]) });
  }
  return out;
}

type Filter = (r: Row) => boolean;
type Pred = { col: string; test: (v: any) => boolean };

function parseList(v: string): string[] {
  return v.replace(/^\(/, "").replace(/\)$/, "").split(",").map((x) => x.trim().replace(/^"|"$/g, ""));
}
function opPred(op: string, raw: any): (v: any) => boolean {
  switch (op) {
    case "eq": return (v) => same(v, raw);
    case "neq": return (v) => v != null && !same(v, raw);
    case "lt": return (v) => v != null && cmp(v, raw) < 0;
    case "lte": return (v) => v != null && cmp(v, raw) <= 0;
    case "gt": return (v) => v != null && cmp(v, raw) > 0;
    case "gte": return (v) => v != null && cmp(v, raw) >= 0;
    case "is": return (v) => (raw === null || raw === "null" ? v == null : String(v) === String(raw));
    case "in": {
      const list = Array.isArray(raw) ? raw : parseList(String(raw));
      return (v) => v != null && list.some((x: any) => same(v, x));
    }
    case "like":
    case "ilike": {
      const re = new RegExp(`^${String(raw).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, op === "ilike" ? "i" : "");
      return (v) => v != null && re.test(String(v));
    }
    case "cs": return (v) => Array.isArray(v) && (raw as any[]).every((x) => v.includes(x));
    default: throw new Error(`mem-db: filter op ${op} unsupported`);
  }
}

export class Query implements PromiseLike<Result> {
  private preds: Pred[] = [];
  private ors: Filter[] = [];
  private op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private payload: any = null;
  private returning = false;
  private head = false;
  private counting = false;
  private selectStr = "*";
  private orders: Array<{ col: string; asc: boolean }> = [];
  private lim: number | null = null;
  private range_: [number, number] | null = null;
  private mode: "many" | "single" | "maybe" = "many";
  private conflict: string | null = null;
  private ignoreDup = false;

  constructor(private db: MemDb, private table: string) {}

  select(cols?: string, opts?: { count?: string; head?: boolean }) {
    if (this.op !== "select") this.returning = true;
    if (cols) this.selectStr = cols;
    if (opts?.head) this.head = true;
    if (opts?.count) this.counting = true;
    return this;
  }
  insert(rows: Row | Row[]) { this.op = "insert"; this.payload = Array.isArray(rows) ? rows : [rows]; return this; }
  upsert(rows: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = "upsert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.conflict = opts?.onConflict ?? null;
    this.ignoreDup = !!opts?.ignoreDuplicates;
    return this;
  }
  update(patch: Row) { this.op = "update"; this.payload = patch; return this; }
  delete() { this.op = "delete"; return this; }
  private add(col: string, test: (v: any) => boolean) { this.preds.push({ col, test }); return this; }
  eq(c: string, v: unknown) { return this.add(c, opPred("eq", v)); }
  match(obj: Row) { for (const [c, v] of Object.entries(obj)) this.eq(c, v); return this; }
  neq(c: string, v: unknown) { return this.add(c, opPred("neq", v)); }
  in(c: string, vs: unknown[]) { return this.add(c, opPred("in", vs)); }
  is(c: string, v: unknown) { return this.add(c, opPred("is", v)); }
  lt(c: string, v: unknown) { return this.add(c, opPred("lt", v)); }
  lte(c: string, v: unknown) { return this.add(c, opPred("lte", v)); }
  gt(c: string, v: unknown) { return this.add(c, opPred("gt", v)); }
  gte(c: string, v: unknown) { return this.add(c, opPred("gte", v)); }
  like(c: string, v: unknown) { return this.add(c, opPred("like", v)); }
  ilike(c: string, v: unknown) { return this.add(c, opPred("ilike", v)); }
  contains(c: string, v: unknown) { return this.add(c, opPred("cs", v)); }
  filter(c: string, op: string, v: unknown) { return this.add(c, opPred(op, v)); }
  not(c: string, op: string, v: unknown) {
    const p = opPred(op, v);
    return this.add(c, (x) => (op === "is" ? !p(x) : x != null && !p(x)));
  }
  or(expr: string) {
    const parts = splitTop(expr).map((part) => {
      const m = /^([a-z_]+)\.(not\.)?([a-z]+)\.(.*)$/.exec(part);
      if (!m) throw new Error(`mem-db: or(${part}) unsupported`);
      const p = opPred(m[3], m[4] === "null" ? null : m[4]);
      return (r: Row) => (m[2] ? (m[3] === "is" ? !p(r[m[1]]) : r[m[1]] != null && !p(r[m[1]])) : p(r[m[1]]));
    });
    this.ors.push((r) => parts.some((f) => f(r)));
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) { this.orders.push({ col, asc: opts?.ascending !== false }); return this; }
  limit(n: number) { this.lim = n; return this; }
  range(a: number, b: number) { this.range_ = [a, b]; return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }
  abortSignal() { return this; }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, fail?: ((e: any) => B | PromiseLike<B>) | null) {
    return this.db.run(() => this.exec()).then(ok, fail);
  }

  private shape(rows: Row[]): Result {
    if (this.mode === "single") {
      return rows.length === 1 ? { data: rows[0], error: null }
        : { data: null, error: { message: `JSON object requested, multiple (or no) rows returned (${rows.length})`, code: "PGRST116" } };
    }
    if (this.mode === "maybe") {
      return rows.length > 1 ? { data: null, error: { message: "more than one row", code: "PGRST116" } } : { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  }

  /** Base row plus embedded relations; null when an !inner embed (or its filter) has no match. */
  private view(r: Row, embeds: Embed[], table: string, prefix: string): Row | null {
    const out = clone(r);
    for (const e of embeds) {
      const rel = this.db.related(table, e.table, r);
      const path = prefix ? `${prefix}.${e.name}` : e.name;
      const own = this.preds.filter((p) => p.col.startsWith(`${path}.`) && !p.col.slice(path.length + 1).includes("."));
      const keep = (x: Row) => own.every((p) => p.test(x[p.col.slice(path.length + 1)]));
      if (rel.kind === "one") {
        let v = rel.rows[0] ? this.view(rel.rows[0], e.children, e.table, path) : null;
        if (v && !keep(v)) v = null;
        if (!v && e.inner) return null;
        out[e.name] = v;
      } else {
        const list = rel.rows.map((x) => this.view(x, e.children, e.table, path)).filter((x): x is Row => !!x && keep(x));
        if (e.inner && list.length === 0) return null;
        out[e.name] = list;
      }
    }
    return out;
  }

  private rowsFor(): Row[] {
    const base = this.db.rowsOf(this.table);
    const direct = this.preds.filter((p) => !p.col.includes("."));
    return base.filter((r) => direct.every((p) => p.test(r[p.col])) && this.ors.every((f) => f(r)));
  }

  private exec(): Result {
    const fail = this.db.takeFailure(this.table, this.op);
    if (fail) return { data: null, error: fail };
    try {
      if (this.op === "select") return this.execSelect();
      if (this.op === "insert" || this.op === "upsert") return this.execInsert();
      if (this.op === "update") return this.execUpdate();
      return this.execDelete();
    } catch (err) {
      const e = err as Error & { code?: string };
      return { data: null, error: { message: e.message, code: e.code } };
    }
  }

  private project(rows: Row[]): Row[] {
    const embeds = parseSelect(this.selectStr);
    return rows.map((r) => this.view(r, embeds, this.table, "")).filter((r): r is Row => !!r);
  }

  private execSelect(): Result {
    let out = this.project(this.rowsFor());
    for (const o of [...this.orders].reverse()) {
      out = [...out].sort((a, b) => {
        const av = a[o.col], bv = b[o.col];
        if (av == null && bv == null) return 0;
        if (av == null) return o.asc ? 1 : -1; // NULLS LAST asc, FIRST desc (Postgres default)
        if (bv == null) return o.asc ? -1 : 1;
        return cmp(av, bv) * (o.asc ? 1 : -1);
      });
    }
    const total = out.length;
    if (this.range_) out = out.slice(this.range_[0], this.range_[1] + 1);
    if (this.lim != null) out = out.slice(0, this.lim);
    if (this.head) return { data: null, error: null, count: total };
    const res = this.shape(out);
    if (this.counting) res.count = total;
    return res;
  }

  private execInsert(): Result {
    const written: Row[] = [];
    const conflictCols = this.conflict ? this.conflict.split(",").map((s) => s.trim()) : null;
    for (const raw of this.payload as Row[]) {
      if (this.op === "upsert") {
        const keyCols = conflictCols ?? PK[this.table] ?? ["id"];
        const hit = keyCols.every((c) => raw[c] != null)
          ? this.db.rowsOf(this.table).find((r) => keyCols.every((c) => same(r[c], raw[c]))) : undefined;
        if (hit) {
          if (this.ignoreDup) continue;
          this.db.updateRow(this.table, hit, raw);
          written.push(hit);
          continue;
        }
      }
      written.push(this.db.insertRow(this.table, raw));
    }
    return this.returning ? this.shape(this.project(written)) : { data: null, error: null, status: 201 };
  }

  private execUpdate(): Result {
    const hits = this.rowsFor();
    const embedsFiltered = this.preds.some((p) => p.col.includes("."));
    const targets = embedsFiltered ? hits.filter((r) => this.project([r]).length > 0) : hits;
    this.db.updateRows(this.table, targets, this.payload);
    return this.returning ? this.shape(this.project(targets)) : { data: null, error: null, count: targets.length };
  }

  private execDelete(): Result {
    const hits = new Set(this.rowsFor());
    const rows = this.db.table(this.table);
    const keep = rows.filter((r) => !hits.has(r));
    rows.splice(0, rows.length, ...keep);
    return this.returning ? this.shape(clone([...hits])) : { data: null, error: null, count: hits.size };
  }
}

class PgError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
  }
}

export interface QueueMessage { msg_id: number; read_ct: number; vt: number; enqueued_at: string; message: Row }
export interface StoredObject { bucket: string; path: string; bytes: Uint8Array; owner: string | null; created_at: string }

export class MemDb {
  tables: Record<string, Row[]> = {};
  queues: Record<string, QueueMessage[]> = {};
  storage = new Map<string, StoredObject>();
  users = new Map<string, { id: string; email: string }>();
  rpcLog: Array<{ fn: string; args: Row }> = [];
  /** payout decoupling RPCs (platform-funds-mirror.ts) on this database */
  readonly mirror: MirrorDb = { table: (n) => this.table(n), now: () => new Date(), newId: () => this.uuid() };
  private seq = 0;
  private msgSeq = 0;
  private failures: Array<{ key: string; error: DbError; times: number }> = [];
  private hooks: Array<{ key: string; fn: () => void | Promise<void> }> = [];
  private busy: Promise<unknown> = Promise.resolve();

  table(name: string): Row[] {
    return (this.tables[name] ??= []);
  }
  rowsOf(name: string): Row[] {
    if (name === "settlement_reconciliation") return this.reconciliationView();
    return this.table(name);
  }
  uuid(): string {
    return `00000000-0000-4000-8000-${(++this.seq).toString(16).padStart(12, "0")}`;
  }

  /** Statements run one at a time (one connection), like a serialised Postgres session. */
  run<T>(fn: () => T | Promise<T>): Promise<T> {
    const next = this.busy.then(fn, fn);
    this.busy = next.catch(() => undefined);
    return next;
  }

  /** Inject a DB error for the next `times` statements of `table:op` (op: select/insert/update/upsert/delete, or `rpc:<fn>`). */
  failNext(table: string, op: string, message = "simulated db error", times = 1) {
    this.failures.push({ key: `${table}:${op}`, error: { message }, times });
  }
  takeFailure(table: string, op: string): DbError | null {
    const i = this.failures.findIndex((f) => f.key === `${table}:${op}`);
    if (i < 0) return null;
    const f = this.failures[i];
    if (--f.times <= 0) this.failures.splice(i, 1);
    return f.error;
  }
  /** Run `fn` right before the next statement `table:op` (to interleave a concurrent writer). */
  beforeNext(table: string, op: string, fn: () => void | Promise<void>) {
    this.hooks.push({ key: `${table}:${op}`, fn });
  }
  async fireHook(table: string, op: string) {
    const i = this.hooks.findIndex((h) => h.key === `${table}:${op}`);
    if (i < 0) return;
    const [h] = this.hooks.splice(i, 1);
    await h.fn();
  }

  from(table: string) {
    const q = new Query(this, table);
    // hooks run before the statement is queued
    const then = q.then.bind(q);
    (q as any).then = (ok: any, fail: any) => this.fireHookFor(table, q).then(() => then(ok, fail));
    return q;
  }
  private async fireHookFor(table: string, q: Query) {
    const op = (q as any).op as string;
    await this.fireHook(table, op);
  }

  one(table: string, pred: (r: Row) => boolean): Row {
    const r = this.table(table).find(pred);
    if (!r) throw new Error(`mem-db: no row in ${table}`);
    return r;
  }
  find(table: string, pred: (r: Row) => boolean): Row | undefined {
    return this.table(table).find(pred);
  }
  all(table: string, pred: (r: Row) => boolean = () => true): Row[] {
    return this.table(table).filter(pred);
  }

  // ---------------------------------------------------------------- relations
  related(from: string, to: string, r: Row): { kind: "one" | "many"; rows: Row[] } {
    const fk = `${SINGULAR[to] ?? to.replace(/s$/, "")}_id`;
    if (fk in r || (from === "payments" && to === "memberships")) {
      return { kind: "one", rows: this.table(to).filter((x) => r[fk] != null && x.id === r[fk]) };
    }
    const back = `${SINGULAR[from] ?? from.replace(/s$/, "")}_id`;
    const rows = this.table(to).filter((x) => x[back] != null && x[back] === (r.id ?? r[back]));
    const unique = (UNIQUES[to] ?? []).some((u) => u.cols.length === 1 && u.cols[0] === back && !u.where);
    return { kind: unique ? "one" : "many", rows };
  }

  // ---------------------------------------------------------------- writes
  private applyDefaults(table: string, raw: Row): Row {
    const row: Row = {};
    for (const [k, v] of Object.entries(DEFAULTS[table] ?? {})) {
      row[k] = v === NOW ? nowIso() : v === UUID ? this.uuid() : clone(v);
    }
    for (const [k, v] of Object.entries(raw)) if (v !== undefined) row[k] = clone(v);
    if (!NO_UUID.has(table) && row.id == null) row.id = this.uuid();
    return row;
  }
  private checkUnique(table: string, row: Row, self?: Row) {
    const pk = PK[table] ?? ["id"];
    if (pk.every((c) => row[c] != null) && this.table(table).some((r) => r !== self && pk.every((c) => same(r[c], row[c])))) {
      throw new PgError(`duplicate key value violates unique constraint "${table}_pkey"`, "23505");
    }
    for (const u of UNIQUES[table] ?? []) {
      if (!u.cols.every((c) => row[c] != null) || (u.where && !u.where(row))) continue;
      const clash = this.table(table).some((r) => r !== self && (!u.where || u.where(r)) && u.cols.every((c) => same(r[c], row[c])));
      if (clash) throw new PgError(`duplicate key value violates unique constraint "${u.name}"`, "23505");
    }
  }
  private check(table: string, row: Row) {
    // chat_messages_message_length (20261220100000_sanctions_moderation)
    if (table === "chat_messages" && (typeof row.message !== "string" || [...row.message].length > 1000 || !row.message.trim())) {
      throw new PgError('new row for relation "chat_messages" violates check constraint "chat_messages_message_length"', "23514");
    }
    if (table === "payments") {
      if (row.amount_cents !== row.share_cents + row.fee_cents + (row.buffer_cents ?? 0)) {
        throw new PgError('new row for relation "payments" violates check constraint "payments_amount_parts"', "23514");
      }
      const parts = ["final_share_cents", "final_fee_cents", "settlement_refund_cents", "prior_refunded_cents", "platform_absorbed_cents"];
      const set = parts.filter((k) => row[k] != null).length;
      if (set !== 0 && (set !== parts.length || parts.some((k) => row[k] < 0) ||
        row.final_share_cents + row.final_fee_cents + row.settlement_refund_cents + row.prior_refunded_cents !== row.amount_cents + row.platform_absorbed_cents)) {
        throw new PgError('new row for relation "payments" violates check constraint "payments_settlement_parts"', "23514");
      }
    }
  }

  insertRow(table: string, raw: Row): Row {
    const row = this.applyDefaults(table, raw);
    if (table === "ride_groups" && row.settlement_model === "receipt" && !this.configBool("receipt_model_enabled", false)) {
      throw new PgError("receipt_model_disabled", "P0001");
    }
    // ride_groups_settlement_guard (20261220120000_terms_per_ride): the AGB version of the ride
    if (table === "ride_groups" && row.settlement_model === "receipt") {
      row.terms_version = this.configText("terms_version_receipt", "receipt-2");
    }
    this.check(table, row);
    this.checkUnique(table, row);
    this.table(table).push(row);
    if (table === "strikes") this.afterStrike(row);
    if (table === "settlement_config") this.event(null, "config_change", { kind: "config_change", key: row.key });
    return row;
  }

  updateRow(table: string, row: Row, patch: Row) {
    this.updateRows(table, [row], patch);
  }

  updateRows(table: string, rows: Row[], patch: Row) {
    const nexts = rows.map((r) => {
      const next = { ...r, ...clone(patch) };
      if (["payments", "ride_settlements", "ride_groups", "profiles"].includes(table) && !("updated_at" in patch)) next.updated_at = nowIso();
      if (table === "ride_groups") this.guardRideTerms(r, next);
      this.check(table, next);
      this.checkUnique(table, next, r);
      return next;
    });
    rows.forEach((r, i) => {
      const before = { ...r };
      Object.assign(r, nexts[i]);
      if (table === "profiles" && before.blocked_at == null && r.blocked_at != null) this.afterBlocked(r.user_id);
      if (table === "profiles" && before.deleted_at == null && r.deleted_at != null) this.afterDeletedModeration(r.user_id);
      if (table === "memberships" && before.status !== r.status && this.find("ride_settlements", (s) => s.ride_group_id === r.ride_group_id)) {
        this.event(r.ride_group_id, "membership_change", { membership_id: r.id, role: r.role, num_persons: r.num_persons, from: before.status, to: r.status });
      }
    });
  }

  // ---------------------------------------------------------------- triggers
  private guardRideTerms(old: Row, next: Row) {
    const frozen = ["settlement_model", "richtpreis_cents", "fee_pct", "buffer_pct", "seat_cap_cents", "vehicle_class"];
    if (frozen.some((k) => (old[k] ?? null) !== (next[k] ?? null)) ||
      (old.terms_version != null && old.terms_version !== (next.terms_version ?? null)) ||
      (old.settlement_model === "receipt" && old.seat_price_cents !== next.seat_price_cents)) {
      throw new PgError("settlement_terms_frozen", "P0001");
    }
  }
  /** Mirror of public.active_strike_count (20261220100000): not revoked, younger than 12 months. */
  activeStrikeCount(userId: string, at: string = nowIso()): number {
    const end = Date.parse(at);
    const start = new Date(end);
    start.setUTCMonth(start.getUTCMonth() - 12);
    return this.all("strikes", (s) => s.user_id === userId && s.revoked_at == null &&
      Date.parse(s.created_at) <= end && Date.parse(s.created_at) > start.getTime()).length;
  }
  /** Mirror of trigger block_after_three_strikes (20261220100000). */
  private afterStrike(row: Row) {
    if (row.revoked_at) return;
    const cause = row.reason === "receipt_fraud" ? "receipt_fraud" : this.activeStrikeCount(row.user_id) >= 3 ? "warnings" : null;
    if (!cause) return;
    const profile = this.find("profiles", (p) => p.user_id === row.user_id);
    if (!profile || profile.blocked_at) return;
    const at = nowIso();
    this.updateRow("profiles", profile, { blocked_at: at });
    this.insertRow("sanction_events", {
      user_id: row.user_id, kind: "ban_started", strike_id: row.id, ride_group_id: row.ride_group_id ?? null,
      payload: { cause, active_count: this.activeStrikeCount(row.user_id) }, created_at: at,
    });
  }
  /** Mirror of trigger profiles_deleted_moderation_scrub (20261220100000). */
  private afterDeletedModeration(userId: string) {
    const gone = "Entfernt (Konto gelöscht)";
    for (const r of this.all("chat_message_removals", (x) => x.author_id === userId)) {
      r.original_message = null;
      r.reason = gone;
    }
    const ownMessages = new Set(this.all("chat_messages", (m) => m.user_id === userId).map((m) => m.id));
    for (const r of this.all("chat_message_reports", (x) => x.reporter_id === userId)) r.note = null;
    for (const r of this.all("chat_message_reports", (x) => x.reporter_id === userId || ownMessages.has(x.message_id))) r.decision_reason = null;
    for (const e of this.all("sanction_events", (x) => x.user_id === userId)) e.reason = null;
    for (const s of this.all("strikes", (x) => x.user_id === userId && x.revoked_at != null)) s.revoke_reason = gone;
  }
  /** Mirror of public.revoke_strike (20261220100000). */
  private revokeStrike(a: Row): Row {
    const reason = typeof a.p_reason === "string" ? a.p_reason.trim() : "";
    if (!reason) throw new PgError("reason_required", "P0001");
    const s = this.find("strikes", (x) => x.id === a.p_strike);
    if (!s || s.revoked_at) return { applied: false, found: Boolean(s), user_id: s?.user_id ?? null };
    this.updateRow("strikes", s, { revoked_at: nowIso(), revoked_by: a.p_admin, revoke_reason: reason.slice(0, 1000) });
    this.insertRow("sanction_events", {
      user_id: s.user_id, kind: "warning_revoked", strike_id: s.id, ride_group_id: s.ride_group_id ?? null, actor_id: a.p_admin, reason,
    });
    const profile = this.find("profiles", (p) => p.user_id === s.user_id);
    const blocked: string | null = profile?.blocked_at ?? null;
    const deleted = profile?.deleted_at ?? null;
    let basis = true;
    let lifted = false;
    if (profile && blocked && !deleted) {
      basis = Boolean(this.find("strikes", (x) => x.user_id === s.user_id && x.reason === "receipt_fraud" && x.revoked_at == null &&
        Date.parse(x.created_at) <= Date.parse(blocked))) ||
        this.activeStrikeCount(s.user_id, blocked) >= 3 || this.activeStrikeCount(s.user_id) >= 3;
      const triggerBan = Boolean(this.find("sanction_events", (e) => e.user_id === s.user_id && e.kind === "ban_started" &&
        Date.parse(e.created_at) === Date.parse(blocked)));
      if (!basis && triggerBan) {
        this.updateRow("profiles", profile, { blocked_at: null });
        lifted = true;
        this.insertRow("sanction_events", {
          user_id: s.user_id, kind: "ban_lifted", strike_id: s.id, actor_id: a.p_admin, reason,
          payload: { blocked_at: blocked, automatic: true },
        });
      }
    }
    return {
      applied: true, user_id: s.user_id, reason: s.reason, ride_group_id: s.ride_group_id ?? null, created_at: s.created_at,
      active_count: this.activeStrikeCount(s.user_id), blocked: blocked != null && !lifted, ban_lifted: lifted,
      ban_basis_gone: blocked != null && !deleted && !basis && !lifted,
    };
  }
  /** Mirror of public.lift_account_ban (20261220100000). */
  private liftAccountBan(a: Row): Row {
    const reason = typeof a.p_reason === "string" ? a.p_reason.trim() : "";
    if (!reason) throw new PgError("reason_required", "P0001");
    const profile = this.find("profiles", (p) => p.user_id === a.p_user);
    if (!profile) return { applied: false, reason: "not_found" };
    if (profile.deleted_at) return { applied: false, reason: "account_deleted" };
    if (!profile.blocked_at) return { applied: false, reason: "not_blocked" };
    const blocked = profile.blocked_at;
    this.updateRow("profiles", profile, { blocked_at: null });
    this.insertRow("sanction_events", {
      user_id: a.p_user, kind: "ban_lifted", actor_id: a.p_admin, reason, payload: { blocked_at: blocked, automatic: false },
    });
    return { applied: true, blocked_at: blocked, active_count: this.activeStrikeCount(a.p_user) };
  }
  /** Mirror of public.remove_chat_message (20261220100000). */
  private removeChatMessage(a: Row): Row {
    const reason = typeof a.p_reason === "string" ? a.p_reason.trim() : "";
    if (!reason) throw new PgError("reason_required", "P0001");
    const m = this.find("chat_messages", (x) => x.id === a.p_message);
    if (!m) return { applied: false, reason: "not_found" };
    if (m.removed_at) return { applied: false, reason: "already_removed", author_id: m.user_id, ride_group_id: m.ride_group_id };
    if (!this.find("chat_message_removals", (x) => x.message_id === m.id)) {
      this.insertRow("chat_message_removals", {
        message_id: m.id, ride_group_id: m.ride_group_id, author_id: m.user_id, original_message: m.message,
        reason: reason.slice(0, 1000), removed_by: a.p_admin,
      });
    }
    this.updateRow("chat_messages", m, { message: "Diese Nachricht wurde von TaxiTeilen entfernt.", removed_at: nowIso(), removed_by: a.p_admin });
    const open = this.all("chat_message_reports", (r) => r.message_id === m.id && r.status === "open");
    this.updateRows("chat_message_reports", open, { status: "removed", decided_by: a.p_admin, decided_at: nowIso(), decision_reason: reason.slice(0, 1000) });
    this.insertRow("sanction_events", {
      user_id: m.user_id, kind: "chat_message_removed", ride_group_id: m.ride_group_id, actor_id: a.p_admin, reason,
      payload: { message_id: m.id, reports_closed: open.length },
    });
    return { applied: true, author_id: m.user_id, ride_group_id: m.ride_group_id, created_at: m.created_at, reports_closed: open.length };
  }
  private afterBlocked(userId: string) {
    for (const s of this.all("ride_settlements")) {
      const g = this.find("ride_groups", (x) => x.id === s.ride_group_id);
      if (!g || g.initiator_id !== userId || ["executing", "settled", "void"].includes(s.status)) continue;
      this.transition({
        p_ride: s.ride_group_id, p_from: [s.status], p_to: s.status === "pending_ride" ? "pending_ride" : "escalated",
        p_patch: { add_escalation_reasons: ["initiator_blocked"] }, p_actor_kind: "system",
      });
    }
  }
  event(rideId: string | null, kind: string, payload: Row, extra: Row = {}) {
    this.table("settlement_events").push({ id: this.uuid(), ride_group_id: rideId, kind, payload, created_at: nowIso(), ...extra });
  }

  // ---------------------------------------------------------------- config
  configValue(key: string): unknown {
    return this.find("settlement_config", (c) => c.key === key)?.value;
  }
  configInt(key: string, dflt: number): number {
    const v = this.configValue(key);
    return typeof v === "number" ? Math.round(v) : dflt;
  }
  configBool(key: string, dflt: boolean): boolean {
    const v = this.configValue(key);
    return typeof v === "boolean" ? v : dflt;
  }
  configText(key: string, dflt: string): string {
    const v = this.configValue(key);
    return typeof v === "string" && v ? v : dflt;
  }

  // ---------------------------------------------------------------- views
  private reconciliationView(): Row[] {
    return this.all("payments", (p) => p.final_share_cents != null).flatMap((p) => {
      const s = this.find("ride_settlements", (x) => x.ride_group_id === p.ride_group_id);
      if (!s) return [];
      return [{
        payment_id: p.id, ride_group_id: p.ride_group_id, settlement_status: s.status, settled_at: s.settled_at,
        payment_status: p.status, settlement_refund_status: p.settlement_refund_status, amount_cents: p.amount_cents,
        final_share_cents: p.final_share_cents, final_fee_cents: p.final_fee_cents, settlement_refund_cents: p.settlement_refund_cents,
        prior_refunded_cents: p.prior_refunded_cents, platform_absorbed_cents: p.platform_absorbed_cents,
        out_of_band_paid_cents: p.out_of_band_paid_cents, resold_persons: p.resold_persons,
        identity_ok: p.final_share_cents + p.final_fee_cents + p.settlement_refund_cents + p.prior_refunded_cents - p.platform_absorbed_cents === p.amount_cents,
        transferred_cents: this.all("transfers", (t) => t.payment_id === p.id).reduce((a, t) => a + t.amount_cents, 0),
        corrected_cents: this.all("settlement_corrections", (c) => c.payment_id === p.id && ["succeeded", "manual_paid"].includes(c.status))
          .reduce((a, c) => a + c.amount_cents, 0),
      }];
    });
  }

  // ---------------------------------------------------------------- RPC
  rpc(fn: string, args: Row = {}): Promise<Result> {
    return this.run(async () => {
      await this.fireHook(`rpc:${fn}`, "call");
      this.rpcLog.push({ fn, args: clone(args) });
      const fail = this.takeFailure(`rpc:${fn}`, "call");
      if (fail) return { data: null, error: fail };
      try {
        return { data: clone(this.call(fn, args)), error: null };
      } catch (err) {
        const e = err as PgError;
        return { data: null, error: { message: e.message, code: e.code ?? "P0001" } };
      }
    });
  }

  private call(fn: string, a: Row): unknown {
    if (PLATFORM_FUNDS_RPCS.has(fn)) return platformFundsRpc(this.mirror, fn, a);
    switch (fn) {
      case "get_app_secrets": return {};
      case "active_strike_count": return this.activeStrikeCount(a.p_user, a.p_at ?? undefined);
      case "revoke_strike": return this.revokeStrike(a);
      case "lift_account_ban": return this.liftAccountBan(a);
      case "remove_chat_message": return this.removeChatMessage(a);
      case "claim_auth_rate": return true;
      case "settlement_transition": return this.transition(a);
      case "set_settlement_refund_status": return this.setRefundStatus(a);
      case "ride_resale_allocation": return this.allocation(a.p_group);
      case "settlement_refresh_due": return this.refreshDue(a.p_ride);
      case "mark_settlement_notice_sent": return this.markNotice(a);
      case "settlement_submit_receipts": return this.submitReceipts(a);
      case "settlement_add_objection": return this.addObjection(a);
      case "settlement_record_objection": return this.recordObjection(a);
      case "settlement_record_attestation": return this.recordAttestation(a);
      case "settlement_claim_slot": return this.claimSlot(a);
      case "create_ride_with_settlement": return this.createRide(a);
      case "reserve_membership": return this.reserveMembership(a);
      case "initiator_signals": return this.initiatorSignals(a.p_user, a.p_exclude_ride ?? null);
      case "find_similar_receipts": return this.findSimilar(a);
      case "tse_key_reputation": return this.tseReputation(a.p_key_hash);
      case "refresh_route_fare_stats": return 0;
      case "receipt_retention_due": return this.retentionDue(a.p_days, a.p_limit ?? 200);
      case "receipt_storage_orphans": return [];
      case "storage_object_owner": return this.storage.get(`${a.p_bucket}/${a.p_name}`)?.owner ?? null;
      case "enqueue_email": return this.enqueue(a.queue_name, a.payload);
      case "read_email_batch": return this.readBatch(a.queue_name, a.batch_size, a.vt);
      case "delete_email": return this.deleteMsg(a.queue_name, a.message_id);
      case "move_to_dlq": {
        const id = this.enqueue(a.dlq_name, a.payload);
        this.deleteMsg(a.source_queue, a.message_id);
        return id;
      }
      default: throw new PgError(`function public.${fn} does not exist (mem-db)`, "42883");
    }
  }

  /** Mirror of public.receipt_retention_due (migration 20261215110000). */
  retentionDue(days: number, limit: number): Row[] {
    const cutoff = Date.now() - Math.max(days, 1) * 86_400_000;
    const ride = (r: Row, s: Row) => r.ride_group_id === s.ride_group_id;
    return this.all("ride_settlements", (s) => ["settled", "void"].includes(s.status)
      && Date.parse(s.settled_at ?? s.updated_at) < cutoff
      && !this.find("ride_group_events", (e) => ride(e, s) && e.event === "receipt_retention_done")
      && !this.find("receipt_objections", (o) => ride(o, s) && o.status === "open")
      && !this.find("disputes", (d) => ride(d, s) && d.status === "open")
      && !this.find("payments", (p) => ride(p, s) && ["pending", "failed", "canceled", "blocked_chargeback"].includes(p.settlement_refund_status))
      && !this.find("settlement_corrections", (c) => ride(c, s) && ["pending", "failed"].includes(c.status)))
      .slice(0, limit).map((s) => ({ ride_group_id: s.ride_group_id }));
  }

  /** Mirror of public.settlement_transition (migration 20261215100000). */
  transition(a: Row): Row {
    const s = this.find("ride_settlements", (r) => r.ride_group_id === a.p_ride);
    if (!s) return { applied: false, reason: "not_found" };
    const to = a.p_to as SettlementStatus;
    const from: SettlementStatus = s.status;
    const ride = this.one("ride_groups", (r) => r.id === a.p_ride);
    const out = (reason: string) => ({ applied: false, reason, status: s.status, version: s.version });
    if (s.status === to && (to === "settled" || to === "void")) return out("unchanged");
    if (to === "void" && ["executing", "settled"].includes(s.status)) return out("settlement_executing");
    if (!a.p_from.includes(s.status)) return out("status_mismatch");
    if (a.p_expected_version != null && a.p_expected_version !== s.version) return out("version_conflict");
    if (to === "void" && Array.isArray(a.p_ride_statuses) && !a.p_ride_statuses.includes(ride.status)) {
      return { ...out("ride_status_mismatch"), ride_status: ride.status };
    }
    if (!canTransition(from, to)) throw new PgError(`settlement_transition: invalid transition ${from} -> ${to}`);
    const now = Date.now();
    if (to === "awaiting_receipt" && from === "pending_ride") {
      if (ride.status !== "locked") return out("ride_not_locked");
      if (Date.parse(ride.departure_at) > now) return out("not_departed");
    }
    if (to === "executing" && from !== "executing") {
      if (ride.status !== "locked") return out("ride_not_locked");
      if (!s.settle_due_at || Date.parse(s.settle_due_at) > now) return out("not_due");
      if (this.all("disputes", (d) => d.ride_group_id === a.p_ride && d.status === "open").length) return out("open_dispute");
      if (this.all("receipt_objections", (o) => o.ride_group_id === a.p_ride && o.status === "open").length) return out("open_objection");
      if (this.find("profiles", (p) => p.user_id === ride.initiator_id && p.blocked_at)) return out("initiator_blocked");
    }
    if (to === "approved" && from !== "approved" && this.all("receipt_objections", (o) => o.ride_group_id === a.p_ride && o.status === "open").length) {
      return out("open_objection");
    }
    const patch: Row = { ...(a.p_patch ?? {}) };
    if (to === "no_receipt_hold" && from !== "no_receipt_hold") {
      if (!("hold_started_at" in patch)) patch.hold_started_at = nowIso();
      if (!("hold_backstop_at" in patch)) {
        patch.hold_backstop_at = new Date(Date.parse(patch.hold_started_at) + this.configInt("hold_backstop_hours", 120) * 3_600_000).toISOString();
      }
    }
    if (to === "approved" && from !== "approved" && !("decided_at" in patch)) patch.decided_at = nowIso();
    if (to === "executing" && from !== "executing" && !("execution_started_at" in patch)) patch.execution_started_at = nowIso();
    if (to === "settled" && !("settled_at" in patch)) patch.settled_at = nowIso();
    const allowed = new Set(["effective_departure_at", "receipt_due_at", "quoted_fare_cents", "fare_low_cents", "trip_shape", "common_destination",
      "declared_total_cents", "declared_tip_cents", "declared_private_extra_cents", "no_receipt_declared_reason", "receipts_count", "submitted_at",
      "rider_notified_at", "amount_notified_at", "shown_amount_cents", "objection_deadline", "settle_due_at", "hold_started_at", "hold_backstop_at",
      "escalation_reasons", "recommendation", "approved_total_cents", "approved_tip_cents", "approved_private_extra_cents", "approved_amount_cents",
      "counted_amount_cents", "final_seat_share_cents", "decision", "decided_by_kind", "decided_by", "decided_at", "decision_reason_code",
      "decision_note", "execution_started_at", "refunds_done_at", "transfers_done_at", "settled_at"]);
    const set: Row = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k === "add_escalation_reasons" || k === "escalation_reasons") continue;
      if (!allowed.has(k)) throw new PgError(`settlement_transition: invalid patch key ${k}`);
      set[k] = v instanceof Date ? v.toISOString() : v;
    }
    let reasons: string[] = [...(s.escalation_reasons ?? [])];
    if ("escalation_reasons" in patch) reasons = [...(patch.escalation_reasons ?? [])];
    for (const r of patch.add_escalation_reasons ?? []) if (!reasons.includes(r)) reasons.push(r);
    const bump = "rider_notified_at" in patch && patch.rider_notified_at == null ? 1 : 0;
    this.updateRow("ride_settlements", s, {
      ...set, status: to, version: s.version + 1, escalation_reasons: reasons, notice_generation: (s.notice_generation ?? 0) + bump,
    });
    const { decision_note: _n, ...logged } = patch;
    this.event(a.p_ride, "transition", { version: s.version, patch: logged }, {
      from_status: from, to_status: to, actor_kind: a.p_actor_kind ?? "system", actor_id: a.p_actor_id ?? null,
    });
    return { applied: true, from, status: to, version: s.version, notice_generation: s.notice_generation };
  }

  /** Mirror of public.set_settlement_refund_status. */
  setRefundStatus(a: Row): string {
    const p = this.find("payments", (r) => r.id === a.p_payment);
    if (!p) return "not_found";
    const outcome = nextRefundStatus(p.settlement_refund_status ?? null, a.p_to, {
      eventCreatedAt: a.p_event_created ?? null, lastEventAt: p.last_refund_event_at ?? null,
    });
    if (outcome === "applied" || outcome === "unchanged") {
      const patch: Row = { settlement_refund_status: a.p_to };
      if (a.p_event_created) {
        patch.last_refund_event_at = !p.last_refund_event_at || cmp(a.p_event_created, p.last_refund_event_at) > 0 ? a.p_event_created : p.last_refund_event_at;
      }
      if (a.p_to === "succeeded") patch.settlement_refunded_at = p.settlement_refunded_at ?? nowIso();
      if (a.p_to === "manual_paid" && outcome === "applied") patch.out_of_band_paid_cents = a.p_out_of_band_paid_cents ?? p.settlement_refund_cents;
      const before = p.settlement_refund_status;
      this.updateRow("payments", p, patch);
      if (outcome === "applied") {
        this.event(p.ride_group_id, "refund_status", { payment_id: p.id, event_created: a.p_event_created ?? null }, { from_status: before, to_status: a.p_to, actor_kind: "system" });
      }
    }
    return outcome;
  }

  /** Mirror of public.ride_resale_allocation (A.6). */
  allocation(rideId: string): Row[] {
    const HELD = ["paid", "retained", "transfer_failed", "transferred"];
    const LATE = ["retained", "transfer_failed", "transferred"];
    const ride = this.one("ride_groups", (r) => r.id === rideId);
    const own = this.find("memberships", (m) => m.ride_group_id === rideId && m.user_id === ride.initiator_id && m.status === "active");
    const capacity = ride.seats_total - (own?.num_persons ?? 1);
    const held: Array<{ m: Row; p: Row }> = [];
    for (const m of this.all("memberships", (x) => x.ride_group_id === rideId && x.role === "rider" && x.user_id !== ride.initiator_id)) {
      const p = this.find("payments", (x) => x.membership_id === m.id);
      if (!p) continue;
      if ((["active", "no_show"].includes(m.status) && HELD.includes(p.status)) || (m.status === "cancelled_late" && LATE.includes(p.status))) held.push({ m, p });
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

  /** Mirror of public.settlement_refresh_due. */
  refreshDue(rideId: string): Row | null {
    const s = this.find("ride_settlements", (r) => r.ride_group_id === rideId);
    if (!s) return null;
    const payoutDue: string | null = this.one("ride_groups", (r) => r.id === rideId).payout_due_at ?? null;
    let deadline: string | null = null;
    if (s.rider_notified_at) {
      const latest = Math.max(Date.parse(s.rider_notified_at), Date.parse(s.amount_notified_at ?? s.rider_notified_at));
      const d = latest + this.configInt("objection_window_hours", 48) * 3_600_000;
      deadline = new Date(payoutDue ? Math.max(d, Date.parse(payoutDue)) : d).toISOString();
    }
    const held = this.allocation(rideId).filter((x) => ["paid", "retained", "transfer_failed"].includes(x.payment_status)).length;
    let settle: string | null;
    if (held === 0) settle = payoutDue;
    else if (s.shown_amount_cents == null || (s.counted_amount_cents != null && s.counted_amount_cents > s.shown_amount_cents)) settle = null;
    else if (deadline == null) settle = null;
    else settle = new Date(Math.max(Date.parse(deadline), payoutDue ? Date.parse(payoutDue) : 0)).toISOString();
    this.updateRow("ride_settlements", s, { objection_deadline: deadline, settle_due_at: settle });
    return { objection_deadline: deadline, settle_due_at: settle };
  }

  /** Mirror of public.mark_settlement_notice_sent. */
  markNotice(a: Row): Row {
    if (!["receipt", "amount"].includes(a.p_kind)) throw new PgError(`mark_settlement_notice_sent: invalid kind ${a.p_kind}`);
    const s = this.find("ride_settlements", (r) => r.ride_group_id === a.p_ride);
    if (!s) return { applied: false, reason: "not_found" };
    if (["executing", "settled", "void"].includes(s.status)) return { applied: false, reason: "too_late", status: s.status };
    if (a.p_generation != null && a.p_generation !== (s.notice_generation ?? 0)) return { applied: false, reason: "stale_notice", status: s.status };
    const shownBefore = s.shown_amount_cents ?? null;
    const p = a.p_shown_amount_cents ?? null;
    const restart = a.p_kind === "receipt"
      ? s.rider_notified_at == null || (p != null && (shownBefore == null || p > shownBefore))
      : s.amount_notified_at == null || shownBefore == null || (p != null && p > shownBefore);
    const shown = p != null ? Math.max(shownBefore ?? 0, p) : shownBefore;
    this.updateRow("ride_settlements", s, {
      rider_notified_at: a.p_kind === "receipt" && restart ? nowIso() : s.rider_notified_at ?? null,
      amount_notified_at: a.p_kind === "amount" && restart ? nowIso() : s.amount_notified_at ?? null,
      shown_amount_cents: shown,
    });
    const due = this.refreshDue(a.p_ride);
    if (restart || shown !== shownBefore) this.event(a.p_ride, "notice_sent", { kind: a.p_kind, shown_amount_cents: shown, restarted: restart });
    return { applied: restart || shown !== shownBefore, restarted: restart, ...(due ?? {}) };
  }

  /** Mirror of public.settlement_submit_receipts (migration 20261215110000). */
  submitReceipts(a: Row): Row {
    const list = a.p_receipts as Row[];
    if (!Array.isArray(list) || list.length < 1 || list.length > 2) throw new PgError("settlement_submit_receipts: 1 or 2 receipts");
    const s = this.find("ride_settlements", (r) => r.ride_group_id === a.p_ride);
    if (!s) return { applied: false, reason: "not_found" };
    const paths = list.map((r) => r.storage_path);
    const existing = this.all("receipts", (r) => r.ride_group_id === a.p_ride && paths.includes(r.storage_path)).sort((x, y) => x.cab_index - y.cab_index);
    if (existing.length) return { applied: false, reason: "duplicate", receipt_ids: existing.map((r) => r.id), status: s.status, version: s.version };
    if (!a.p_from.includes(s.status)) return { applied: false, reason: "status_mismatch", status: s.status, version: s.version };
    if (a.p_expected_version != null && s.version !== a.p_expected_version) return { applied: false, reason: "version_conflict", status: s.status, version: s.version };
    const g = this.one("ride_groups", (r) => r.id === a.p_ride);
    if (g.initiator_id !== a.p_user) return { applied: false, reason: "not_initiator", status: s.status, version: s.version };
    return this.atomic(() => {
      this.updateRows("receipts", this.all("receipts", (r) => r.ride_group_id === a.p_ride && r.status === "active"), { status: "superseded" });
      const ids: string[] = [];
      for (const r of list) {
        const row = this.insertRow("receipts", {
          ride_group_id: a.p_ride, cab_index: Number(r.cab_index), uploaded_by: a.p_user, storage_path: r.storage_path, mime_type: r.mime_type,
          size_bytes: r.size_bytes, width: r.width, height: r.height, sha256: r.sha256, phash: r.phash == null ? null : String(r.phash),
          original_sha256: r.original_sha256 ?? null, original_mime: r.original_mime ?? null, exif_datetime: r.exif_datetime ?? null,
          exif_time_in_window: r.exif_time_in_window ?? null, gps_present: r.gps_present ?? null, gps_near_route_end: r.gps_near_route_end ?? null,
          c2pa_status: r.c2pa_status ?? null, capture_source: r.capture_source ?? null, client_captured_at: r.client_captured_at ?? null,
          declared_kind: r.declared_kind, declared_total_cents: r.declared_total_cents, declared_tip_cents: r.declared_tip_cents ?? 0,
          declared_receipt_date: r.declared_receipt_date ?? null, declared_taxi_number: r.declared_taxi_number || null,
        });
        ids.push(row.id);
      }
      const rv = a.p_review ?? {};
      this.insertRow("receipt_reviews", {
        receipt_id: ids[0], ride_group_id: a.p_ride, kind: "rules", checks: rv.checks ?? [], recommendation: rv.recommendation ?? null,
        recommended_amount_cents: rv.recommended_amount_cents ?? null, decided_by: rv.decided_by ?? null, input_snapshot: rv.input_snapshot ?? null,
        input_sha256: rv.input_sha256 ?? null, rule_set_version: rv.rule_set_version ?? "unknown",
      });
      const res = this.transition({
        p_ride: a.p_ride, p_from: a.p_from, p_to: a.p_to,
        p_patch: { ...(a.p_patch ?? {}), receipts_count: s.receipts_count + list.length, submitted_at: nowIso() },
        p_actor_kind: "initiator", p_actor_id: a.p_user, p_expected_version: a.p_expected_version,
      });
      if (!res.applied) throw new PgError(`settlement_submit_refused:${res.reason ?? "unknown"}`);
      return { ...res, receipt_ids: ids };
    });
  }

  /** Mirror of public.settlement_add_objection. */
  addObjection(a: Row): Row {
    const s = this.find("ride_settlements", (r) => r.ride_group_id === a.p_ride);
    if (!s) return { applied: false, reason: "not_found" };
    const receipt = this.all("receipts", (r) => r.ride_group_id === a.p_ride && r.status === "active").sort((x, y) => x.cab_index - y.cab_index)[0];
    let phase: string;
    if (s.status === "settled") {
      if (!s.settled_at || Date.now() > Date.parse(s.settled_at) + this.configInt("post_settlement_complaint_days", 30) * 86_400_000) {
        return { applied: false, reason: "window_closed", status: s.status };
      }
      phase = "post_settlement";
    } else if (["extracting", "in_review", "escalated", "approved"].includes(s.status)) {
      if (s.objection_deadline && Date.now() >= Date.parse(s.objection_deadline)) return { applied: false, reason: "window_closed", status: s.status };
      if (!receipt && s.decision !== "settle_no_receipt") return { applied: false, reason: "no_receipt_yet", status: s.status };
      phase = "pre_settlement";
    } else if (["executing", "void"].includes(s.status)) {
      return { applied: false, reason: "window_closed", status: s.status };
    } else {
      return { applied: false, reason: "no_receipt_yet", status: s.status };
    }
    let row: Row;
    try {
      row = this.insertRow("receipt_objections", {
        ride_group_id: a.p_ride, receipt_id: receipt?.id ?? null, user_id: a.p_user, phase, reason_code: a.p_reason,
        witness: !!a.p_witness, linked_to_initiator: !!a.p_linked, seen_amount_cents: a.p_seen_amount_cents ?? null,
        in_cab_until_end: a.p_in_cab_until_end ?? null, meter_photo_path: a.p_meter_photo_path ?? null,
        note: a.p_note ? String(a.p_note).slice(0, 1000) || null : null,
      });
    } catch (err) {
      if ((err as PgError).code === "23505") return { applied: false, reason: "already_open", status: s.status };
      throw err;
    }
    let status = s.status;
    if (phase === "pre_settlement") {
      const res = this.transition({ p_ride: a.p_ride, p_from: ["extracting", "in_review", "escalated", "approved"], p_to: "escalated",
        p_patch: { add_escalation_reasons: ["objection_open"] }, p_actor_kind: "rider", p_actor_id: a.p_user });
      status = res.status ?? status;
    }
    this.event(a.p_ride, "objection", { objection_id: row.id, reason_code: a.p_reason, phase }, { actor_kind: "rider", actor_id: a.p_user });
    return { applied: true, objection_id: row.id, phase, status };
  }

  /** Mirror of public.settlement_record_objection (20261220110000_review_process.sql): by e-mail, admin. */
  recordObjection(a: Row): Row {
    const received = a.p_received_at ? Date.parse(a.p_received_at) : Date.now();
    if (received > Date.now() + 5 * 60_000) return { applied: false, reason: "received_in_future" };
    const s = this.find("ride_settlements", (r) => r.ride_group_id === a.p_ride);
    if (!s) return { applied: false, reason: "not_found" };
    const receipt = this.all("receipts", (r) => r.ride_group_id === a.p_ride && r.status === "active").sort((x, y) => x.cab_index - y.cab_index)[0];
    let phase: string;
    if (s.status === "settled") {
      if (!s.settled_at || received > Date.parse(s.settled_at) + this.configInt("post_settlement_complaint_days", 30) * 86_400_000) {
        return { applied: false, reason: "window_closed", status: s.status };
      }
      phase = "post_settlement";
    } else if (s.status === "executing") {
      phase = "post_settlement";
    } else if (["extracting", "in_review", "escalated", "approved"].includes(s.status)) {
      if (s.objection_deadline && received >= Date.parse(s.objection_deadline)) return { applied: false, reason: "window_closed", status: s.status };
      if (!receipt && s.decision !== "settle_no_receipt") return { applied: false, reason: "no_receipt_yet", status: s.status };
      phase = "pre_settlement";
    } else if (s.status === "void") {
      return { applied: false, reason: "window_closed", status: s.status };
    } else {
      return { applied: false, reason: "no_receipt_yet", status: s.status };
    }
    let row: Row;
    try {
      row = this.insertRow("receipt_objections", {
        ride_group_id: a.p_ride, receipt_id: receipt?.id ?? null, user_id: a.p_user, phase, reason_code: a.p_reason,
        witness: !!a.p_witness, linked_to_initiator: !!a.p_linked, note: a.p_note ? String(a.p_note).slice(0, 1000) || null : null,
      });
    } catch (err) {
      if ((err as PgError).code === "23505") return { applied: false, reason: "already_open", status: s.status };
      throw err;
    }
    let status = s.status;
    if (phase === "pre_settlement") {
      const res = this.transition({ p_ride: a.p_ride, p_from: ["extracting", "in_review", "escalated", "approved"], p_to: "escalated",
        p_patch: { add_escalation_reasons: ["objection_open"] }, p_actor_kind: "admin", p_actor_id: a.p_admin });
      status = res.status ?? status;
    }
    this.event(a.p_ride, "objection", { objection_id: row.id, reason_code: a.p_reason, phase, channel: "email", rider_user_id: a.p_user,
      received_at: new Date(received).toISOString(), settlement_status: s.status }, { actor_kind: "admin", actor_id: a.p_admin });
    return { applied: true, objection_id: row.id, phase, status };
  }

  /** Mirror of public.settlement_record_attestation. */
  recordAttestation(a: Row): Row {
    const s = this.find("ride_settlements", (r) => r.ride_group_id === a.p_ride);
    if (!s) return { applied: false, reason: "not_found" };
    if (s.status === "pending_ride") return { applied: false, reason: "not_departed", status: s.status };
    if (["executing", "settled", "void"].includes(s.status) || (s.objection_deadline && Date.now() >= Date.parse(s.objection_deadline))) {
      return { applied: false, reason: "attestation_closed", status: s.status };
    }
    const ex = this.find("rider_attestations", (r) => r.ride_group_id === a.p_ride && r.user_id === a.p_user);
    const vals = {
      membership_status_at_answer: a.p_membership_status, witness: !!a.p_witness, linked_to_initiator: !!a.p_linked,
      ride_happened: a.p_ride_happened ?? null, receipt_answer: a.p_receipt_answer ?? null, confirmed_amount_cents: a.p_confirmed_amount_cents ?? null,
      seen_amount_cents: a.p_seen_amount_cents ?? null, in_cab_until_end: a.p_in_cab_until_end ?? null, meter_photo_path: a.p_meter_photo_path ?? null,
      answered_at: nowIso(),
    };
    if (!ex) {
      this.insertRow("rider_attestations", { ride_group_id: a.p_ride, user_id: a.p_user, ...vals });
    } else {
      this.updateRow("rider_attestations", ex, {
        membership_status_at_answer: vals.membership_status_at_answer, witness: vals.witness, linked_to_initiator: vals.linked_to_initiator,
        ride_happened: vals.ride_happened ?? ex.ride_happened, receipt_answer: vals.receipt_answer ?? ex.receipt_answer,
        confirmed_amount_cents: vals.receipt_answer != null ? vals.confirmed_amount_cents : ex.confirmed_amount_cents,
        seen_amount_cents: vals.seen_amount_cents ?? ex.seen_amount_cents, in_cab_until_end: vals.in_cab_until_end ?? ex.in_cab_until_end,
        meter_photo_path: vals.meter_photo_path ?? ex.meter_photo_path, answered_at: vals.answered_at,
      });
    }
    this.event(a.p_ride, "attestation", { ride_happened: a.p_ride_happened, receipt_answer: a.p_receipt_answer }, { actor_kind: "rider", actor_id: a.p_user });
    let status = s.status;
    if (a.p_escalate_reason && ["extracting", "in_review", "escalated", "approved"].includes(s.status)) {
      const res = this.transition({ p_ride: a.p_ride, p_from: ["extracting", "in_review", "escalated", "approved"], p_to: "escalated",
        p_patch: { add_escalation_reasons: [a.p_escalate_reason] }, p_actor_kind: "rider", p_actor_id: a.p_user });
      status = res.status ?? status;
    }
    return { applied: true, status };
  }

  private claimSlot(a: Row): boolean {
    if (!String(a.p_key ?? "").startsWith("settlement_") || a.p_slot == null) throw new PgError("settlement_claim_slot: invalid key");
    const row = this.find("app_settings", (r) => r.key === a.p_key);
    if (!row) { this.insertRow("app_settings", { key: a.p_key, value: a.p_slot }); return true; }
    if (row.value === a.p_slot) return false;
    this.updateRow("app_settings", row, { value: a.p_slot, updated_at: nowIso() });
    return true;
  }

  /** Mirror of public.create_ride_with_settlement (+ route_richtpreis, settlement_terms). */
  private createRide(a: Row): string {
    if (!this.configBool("receipt_model_enabled", false)) throw new PgError("receipt_model_disabled");
    if (!["to_hub", "from_hub"].includes(a.p_direction)) throw new PgError("invalid_direction");
    if (!(a.p_seats_total >= 2 && a.p_seats_total <= 8)) throw new PgError("invalid_seats");
    if (!(a.p_persons >= 1 && a.p_persons < a.p_seats_total)) throw new PgError("invalid_persons");
    if (!a.p_initiator || !a.p_departure_at || !a.p_payout_due_at) throw new PgError("invalid_input");
    const route = this.find("routes", (r) => r.id === a.p_route && r.active);
    if (!route) throw new PgError("route_not_found");
    const buffer = this.configInt("buffer_pct", 10);
    if (buffer < 1 || buffer > 30) throw new PgError("invalid_buffer_pct");
    const fee = a.p_fee_pct ?? 15;
    const base = (a.p_direction === "to_hub" ? route.richtpreis_to_hub_cents : route.richtpreis_from_hub_cents) ?? route.fixed_price_cents;
    const vehicleClass = a.p_seats_total >= 5 ? "large" : "standard";
    const surcharge = vehicleClass === "large" ? route.large_vehicle_surcharge_cents ?? 0 : 0;
    const richtpreis = base + surcharge;
    const terms = settlementTerms(richtpreis, a.p_seats_total, fee, buffer);
    // AGB § 6 Abs. 9 a: the lowest route fare plus the large-vehicle surcharge (migration 20261220110000).
    const baseLow = a.p_direction === "to_hub" ? route.fare_low_to_hub_cents : route.fare_low_from_hub_cents;
    const fareLow = baseLow == null ? null : baseLow + surcharge;
    return this.atomic(() => {
      const g = this.insertRow("ride_groups", {
        route_id: a.p_route, direction: a.p_direction, departure_at: a.p_departure_at,
        meeting_point: a.p_meeting_point ? String(a.p_meeting_point).slice(0, 200) || null : null, seats_total: a.p_seats_total,
        seat_price_cents: terms.seatShareCents, initiator_id: a.p_initiator, status: "open", payout_due_at: a.p_payout_due_at,
        settlement_model: "receipt", richtpreis_cents: richtpreis, fee_pct: fee, buffer_pct: buffer, seat_cap_cents: terms.seatCapCents,
        vehicle_class: vehicleClass,
      });
      this.insertRow("memberships", { ride_group_id: g.id, user_id: a.p_initiator, role: "initiator", num_persons: a.p_persons, status: "active" });
      this.insertRow("ride_settlements", {
        ride_group_id: g.id, status: "pending_ride", richtpreis_cents: richtpreis, seats_total: a.p_seats_total, seat_cap_cents: terms.seatCapCents,
        r_cap_cents: terms.rCapCents, fare_low_cents: fareLow ?? null, effective_departure_at: a.p_departure_at,
        receipt_due_at: new Date(Date.parse(a.p_departure_at) + this.configInt("receipt_deadline_hours", 72) * 3_600_000).toISOString(),
      });
      this.event(g.id, "transition", { version: 0, richtpreis_cents: richtpreis, surcharge_cents: surcharge }, { to_status: "pending_ride", actor_kind: "initiator", actor_id: a.p_initiator });
      return g.id;
    });
  }

  /** Mirror of public.reserve_membership (v2_rebuild). */
  private reserveMembership(a: Row): string {
    const g = this.find("ride_groups", (r) => r.id === a.p_group);
    if (!g) throw new PgError("group_not_found");
    if (!["open", "locked"].includes(g.status)) throw new PgError("group_not_joinable");
    if (Date.parse(g.departure_at) <= Date.now() + 60 * 60_000) throw new PgError("too_close_to_departure");
    this.updateRows("memberships", this.all("memberships", (m) => m.ride_group_id === a.p_group && m.status === "pending_payment" &&
      m.pending_expires_at && Date.parse(m.pending_expires_at) < Date.now()), { status: "expired" });
    const live = this.all("memberships", (m) => m.ride_group_id === a.p_group && ["pending_payment", "active"].includes(m.status));
    if (live.some((m) => m.user_id === a.p_user)) throw new PgError("already_member");
    const taken = live.reduce((s, m) => s + m.num_persons, 0);
    if (taken + a.p_persons > g.seats_total) throw new PgError("not_enough_seats");
    return this.insertRow("memberships", {
      ride_group_id: a.p_group, user_id: a.p_user, role: "rider", num_persons: a.p_persons, status: "pending_payment",
      pending_expires_at: new Date(Date.now() + (a.p_ttl_minutes ?? 30) * 60_000).toISOString(),
    }).id;
  }

  /** Mirror of public.initiator_signals. */
  private initiatorSignals(userId: string, excludeRide: string | null): Row {
    const now = Date.now();
    const within = (at: string | null | undefined, days: number) => !!at && Date.parse(at) > now - days * 86_400_000;
    const allRides = new Set(this.all("ride_groups", (g) => g.initiator_id === userId).map((g) => g.id));
    const rides = new Set([...allRides].filter((id) => id !== excludeRide));
    const mine = this.all("ride_settlements", (s) => allRides.has(s.ride_group_id));
    const history = mine.filter((s) => s.ride_group_id !== excludeRide);
    return {
      blocked: !!this.find("profiles", (p) => p.user_id === userId)?.blocked_at,
      receipts_30d: this.all("receipts", (r) => r.uploaded_by === userId && within(r.uploaded_at, 30)).length,
      no_receipt_180d: history.filter((s) => s.decision === "settle_no_receipt" && within(s.decided_at, 180)).length,
      upheld_objections_180d: this.all("receipt_objections", (o) => rides.has(o.ride_group_id) && o.status === "upheld" && within(o.resolved_at, 180)).length,
      fraud_labels_180d: new Set(this.all("receipt_reviews", (r) => rides.has(r.ride_group_id) &&
        ["inflated", "reused", "other_trip", "edited_image"].includes(r.fraud_label) && within(r.created_at, 180)).map((r) => r.ride_group_id)).size,
      settled_receipt_rides: mine.filter((s) => s.status === "settled").length,
      recent_fares: history.filter((s) => ["approve", "adjust", "approve_capped"].includes(s.decision) && s.approved_amount_cents != null)
        .sort((x, y) => cmp(y.decided_at, x.decided_at)).slice(0, 10)
        .map((s) => ({ amount_cents: s.approved_amount_cents, median_cents: s.richtpreis_cents })),
    };
  }

  /** Mirror of public.find_similar_receipts (bit_count of the xor of the signed 64-bit dHash). */
  private findSimilar(a: Row): Row[] {
    const target = BigInt.asUintN(64, BigInt(a.p_phash));
    const since = a.p_since ? Date.parse(a.p_since) : Date.now() - 365 * 86_400_000;
    const max = a.p_max_distance ?? 6;
    return this.all("receipts", (r) => r.phash != null && Date.parse(r.uploaded_at) >= since && (a.p_exclude_ride == null || r.ride_group_id !== a.p_exclude_ride))
      .map((r) => {
        let x = BigInt.asUintN(64, BigInt(r.phash)) ^ target;
        let d = 0;
        while (x) { d += Number(x & 1n); x >>= 1n; }
        return { receipt_id: r.id, ride_group_id: r.ride_group_id, uploaded_by: r.uploaded_by, uploaded_at: r.uploaded_at, status: r.status, distance: d, same_sha: r.sha256 === a.p_sha };
      })
      .filter((r) => r.same_sha || r.distance <= max)
      .sort((x, y) => x.distance - y.distance || cmp(y.uploaded_at, x.uploaded_at))
      .slice(0, 20);
  }

  private tseReputation(hash: string): Row[] {
    const rs = this.all("receipts", (r) => r.tse_public_key_hash === hash);
    const ids = new Set(rs.map((r) => r.id));
    return [{
      receipts: rs.length,
      distinct_initiators: new Set(rs.map((r) => r.uploaded_by)).size,
      distinct_companies: new Set(this.all("receipt_reviews", (v) => ids.has(v.receipt_id) && v.company).map((v) => String(v.company).toLowerCase())).size,
      first_seen: rs.map((r) => r.uploaded_at).sort()[0] ?? null,
      last_seen: rs.map((r) => r.uploaded_at).sort().reverse()[0] ?? null,
    }];
  }

  // ---------------------------------------------------------------- pgmq
  enqueue(queue: string, payload: Row): number {
    const id = ++this.msgSeq;
    (this.queues[queue] ??= []).push({ msg_id: id, read_ct: 0, vt: Date.now(), enqueued_at: nowIso(), message: clone(payload) });
    return id;
  }
  private readBatch(queue: string, n: number, vt: number): Row[] {
    const now = Date.now();
    const visible = (this.queues[queue] ?? []).filter((m) => m.vt <= now).slice(0, n);
    for (const m of visible) { m.read_ct++; m.vt = now + vt * 1000; }
    return visible.map((m) => ({ msg_id: m.msg_id, read_ct: m.read_ct, vt: new Date(m.vt).toISOString(), enqueued_at: m.enqueued_at, message: clone(m.message) }));
  }
  private deleteMsg(queue: string, id: number): boolean {
    const q = this.queues[queue] ?? [];
    const i = q.findIndex((m) => m.msg_id === id);
    if (i >= 0) q.splice(i, 1);
    return i >= 0;
  }

  /** A sequence of writes that rolls back on error (the plpgsql function body). */
  atomic<T>(fn: () => T): T {
    const snap = structuredClone(this.tables);
    try {
      return fn();
    } catch (err) {
      for (const k of Object.keys(this.tables)) delete this.tables[k];
      Object.assign(this.tables, snap);
      throw err;
    }
  }
}
