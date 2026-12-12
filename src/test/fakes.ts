// In-Memory-Fakes für die Lebenszyklus-Simulation (src/test/lifecycle.sim.test.ts).
//
// FakeDb bildet genau die Query-Builder-Teilmenge nach, die die Module unter
// supabase/functions/_shared/ benutzen (select/eq/in/is/single/maybeSingle,
// update mit und ohne .select(), upsert, delete, injizierte DB-Fehler,
// rpc). FakeStripe führt ein Geld-Ledger, damit Tests Erhaltungssätze prüfen
// können ("kein Cent entsteht oder verschwindet").

type Row = Record<string, unknown>;

class FakeQuery {
  private filters: Array<(r: Row) => boolean> = [];
  private mode: "select" | "update" | "upsert" | "delete" = "select";
  private patch: Row = {};
  private upsertRow: Row = {};
  private conflictKey = "id";
  private wantSingle = false;
  private wantMaybeSingle = false;
  /** update/upsert followed by .select(): return the written rows (PostgREST "returning"). */
  private returning = false;
  private selectCols = "*";

  constructor(private db: FakeDb, private table: string) {}

  select(cols = "*", _opts?: unknown) {
    if (this.mode !== "select") this.returning = true;
    else this.selectCols = cols;
    return this;
  }
  update(patch: Row) {
    this.mode = "update";
    this.patch = patch;
    return this;
  }
  delete() {
    this.mode = "delete";
    return this;
  }
  upsert(row: Row, opts?: { onConflict?: string }) {
    this.mode = "upsert";
    this.upsertRow = row;
    this.conflictKey = opts?.onConflict ?? "id";
    return this;
  }
  eq(key: string, value: unknown) {
    this.filters.push((r) => r[key] === value);
    return this;
  }
  in(key: string, values: unknown[]) {
    this.filters.push((r) => values.includes(r[key]));
    return this;
  }
  /** Only `.is(col, null)` is used: SQL "IS NULL" (a missing key counts as NULL). */
  is(key: string, value: null) {
    this.filters.push((r) => (r[key] ?? null) === value);
    return this;
  }
  single() {
    this.wantSingle = true;
    return this;
  }
  maybeSingle() {
    this.wantMaybeSingle = true;
    return this;
  }

  private matches(): Row[] {
    const rows = this.db.tables[this.table] ?? [];
    return rows.filter((r) => this.filters.every((f) => f(r)));
  }

  private shape(rows: Row[]): { data: unknown; error: null | { message: string } } {
    if (this.wantMaybeSingle) {
      if (rows.length > 1) return { data: null, error: { message: `expected 0..1 rows, got ${rows.length}` } };
      return { data: rows[0] ?? null, error: null };
    }
    if (this.wantSingle) {
      if (rows.length !== 1) return { data: null, error: { message: `expected 1 row, got ${rows.length}` } };
      return { data: rows[0], error: null };
    }
    return { data: rows, error: null };
  }

  private execute(): { data: unknown; error: null | { message: string } } {
    const injected = this.db.takeFailure(this.table, this.mode);
    if (injected) return { data: null, error: injected };
    if (this.mode === "update") {
      const rows = this.matches();
      for (const r of rows) Object.assign(r, this.patch);
      this.db.onWrite?.(this.table, rows);
      if (this.returning) return this.shape(rows.map((r) => ({ ...r })));
      return { data: null, error: null };
    }
    if (this.mode === "delete") {
      const rows = this.db.tables[this.table] ?? [];
      const gone = this.matches();
      this.db.tables[this.table] = rows.filter((r) => !gone.includes(r));
      return { data: null, error: null };
    }
    if (this.mode === "upsert") {
      const rows = this.db.tables[this.table] ?? (this.db.tables[this.table] = []);
      const existing = rows.find((r) => r[this.conflictKey] === this.upsertRow[this.conflictKey]);
      if (existing) Object.assign(existing, this.upsertRow);
      else rows.push({ ...this.upsertRow });
      return { data: null, error: null };
    }
    let rows = this.matches().map((r) => ({ ...r }));
    // Join-Emulation für loadGroup: ride_groups.select("*, routes(...)")
    if (this.table === "ride_groups" && this.selectCols.includes("routes(")) {
      rows = rows.map((r) => ({
        ...r,
        routes: (this.db.tables["routes"] ?? []).find((rt) => rt.id === r.route_id) ?? null,
      }));
    }
    return this.shape(rows);
  }

  // thenable → `await query` funktioniert wie beim echten Client
  then<T>(resolve: (v: { data: unknown; error: null | { message: string } }) => T) {
    return Promise.resolve(this.execute()).then(resolve);
  }
}

export class FakeDb {
  tables: Record<string, Row[]> = {};
  rpcCalls: Array<{ fn: string; args: Row }> = [];
  /** Injected DB errors: the next query on (table, mode) answers with an error. */
  private failures: Array<{ table: string; mode: string }> = [];
  /** Called after every update (e.g. to simulate a webhook racing a flow). */
  onWrite?: (table: string, rows: Row[]) => void;

  failNext(table: string, mode: "select" | "update" | "upsert" | "delete") {
    this.failures.push({ table, mode });
  }
  takeFailure(table: string, mode: string): { message: string } | null {
    const i = this.failures.findIndex((f) => f.table === table && f.mode === mode);
    if (i < 0) return null;
    this.failures.splice(i, 1);
    return { message: `injected ${mode} failure on ${table}` };
  }

  from(table: string) {
    return new FakeQuery(this, table);
  }
  rpc(fn: string, args: Row) {
    this.rpcCalls.push({ fn, args });
    return Promise.resolve({ data: null, error: null });
  }
  /** Alle über enqueue_email eingereihten Mails (Empfänger + Betreff + Label). */
  get emails(): Array<{ to: string; subject: string; label: string }> {
    return this.rpcCalls
      .filter((c) => c.fn === "enqueue_email")
      .map((c) => {
        const payload = (c.args.payload ?? {}) as Record<string, unknown>;
        return { to: String(payload.to ?? ""), subject: String(payload.subject ?? ""), label: String(payload.label ?? "") };
      });
  }
}

export interface StripeCall {
  api: string;
  params: Record<string, unknown>;
  idempotencyKey?: string;
}

export interface FakeTransfer {
  id: string;
  amount: number;
  destination: string;
  transfer_group: string | null;
  metadata: Record<string, string>;
  reversed: boolean;
  idempotencyKey?: string;
}

export class FakeStripe {
  calls: StripeCall[] = [];
  /** Ledger in Cents: was die Plattform je payment_intent eingenommen hat. */
  charged = new Map<string, number>();
  refundedCents = 0;
  transferredCents = 0;
  failNextTransfer = false;
  /** Der nächste Transfer wird bei Stripe angelegt, die Antwort geht aber verloren (Netzwerkfehler). */
  loseNextTransferResponse = false;
  /** Alle bei "Stripe" existierenden Transfers (auch die mit verlorener Antwort). */
  transferLedger: FakeTransfer[] = [];
  /** payment_intent → Stripe-Fehlercode, mit dem refunds.create abgelehnt wird (z. B. charge_disputed). */
  refundErrors = new Map<string, string>();
  /** Wird vor jeder Erstattung aufgerufen (Zustand prüfen / Race simulieren). */
  onRefund?: (paymentIntent: string) => void;
  /** Wird bei jedem transfers.list aufgerufen (Race während der Transfer-Suche simulieren). */
  onTransferList?: () => void;
  /** Idempotency: Stripe liefert für denselben Key dasselbe Ergebnis. */
  private transfersByKey = new Map<string, FakeTransfer>();
  private transferErrorsByKey = new Map<string, string>();

  refunds = {
    create: (params: { payment_intent: string }, opts?: { idempotencyKey?: string }) => {
      this.calls.push({ api: "refunds.create", params, idempotencyKey: opts?.idempotencyKey });
      this.onRefund?.(params.payment_intent);
      const code = this.refundErrors.get(params.payment_intent);
      if (code) return Promise.reject(Object.assign(new Error(code), { code }));
      const amount = this.charged.get(params.payment_intent) ?? 0;
      this.refundedCents += amount;
      this.charged.set(params.payment_intent, 0);
      return Promise.resolve({ id: `re_${this.calls.length}` });
    },
  };

  transfers = {
    create: (
      params: { amount: number; destination?: string; transfer_group?: string; metadata?: Record<string, string> },
      opts?: { idempotencyKey?: string },
    ) => {
      this.calls.push({ api: "transfers.create", params: params as Record<string, unknown>, idempotencyKey: opts?.idempotencyKey });
      const key = opts?.idempotencyKey;
      // Stripe speichert auch 4xx-Antworten je Key (24 h) und spielt sie erneut ab
      if (key && this.transferErrorsByKey.has(key)) return Promise.reject(new Error(this.transferErrorsByKey.get(key)!));
      if (this.failNextTransfer) {
        this.failNextTransfer = false;
        if (key) this.transferErrorsByKey.set(key, "balance_insufficient");
        return Promise.reject(new Error("balance_insufficient"));
      }
      if (key && this.transfersByKey.has(key)) return Promise.resolve({ ...this.transfersByKey.get(key)! });
      const transfer: FakeTransfer = {
        id: `tr_${this.calls.length}`,
        amount: params.amount,
        destination: params.destination ?? "acct_unknown",
        transfer_group: params.transfer_group ?? null,
        metadata: { ...(params.metadata ?? {}) },
        reversed: false,
        idempotencyKey: key,
      };
      this.transferLedger.push(transfer);
      if (key) this.transfersByKey.set(key, transfer);
      this.transferredCents += params.amount;
      if (this.loseNextTransferResponse) {
        this.loseNextTransferResponse = false;
        return Promise.reject(new Error("socket hang up")); // angelegt, Antwort verloren
      }
      return Promise.resolve({ ...transfer });
    },
    list: (params: { transfer_group?: string; limit?: number; starting_after?: string }) => {
      this.calls.push({ api: "transfers.list", params: params as Record<string, unknown> });
      this.onTransferList?.();
      const all = this.transferLedger.filter((t) => !params.transfer_group || t.transfer_group === params.transfer_group);
      const start = params.starting_after ? all.findIndex((t) => t.id === params.starting_after) + 1 : 0;
      const limit = params.limit ?? 10;
      const data = all.slice(start, start + limit).map((t) => ({ ...t }));
      return Promise.resolve({ object: "list", data, has_more: start + limit < all.length });
    },
  };

  checkout = {
    sessions: {
      expire: (id: string) => {
        this.calls.push({ api: "checkout.sessions.expire", params: { id } });
        return Promise.resolve({ id });
      },
    },
  };

  /** Admin bucht einen Transfer im Stripe-Dashboard vollständig zurück: der Anteil liegt wieder bei der Plattform. */
  reverseTransfer(transferId: string) {
    const transfer = this.transferLedger.find((t) => t.id === transferId);
    if (!transfer || transfer.reversed) throw new Error(`no standing transfer ${transferId}`);
    transfer.reversed = true;
    this.transferredCents -= transfer.amount;
  }

  of(api: string): StripeCall[] {
    return this.calls.filter((c) => c.api === api);
  }
}

let seq = 0;
const id = (prefix: string) => `${prefix}_${++seq}`;

/** Baut eine Gruppe mit Route/Hub/City-Seed und liefert bequeme Helfer. */
export function seedGroup(
  db: FakeDb,
  opts: { seatPriceCents: number; initiatorId?: string } = { seatPriceCents: 3750 }
) {
  const routeId = id("route");
  const groupId = id("grp");
  const initiatorId = opts.initiatorId ?? id("user");
  db.tables["routes"] = [
    {
      id: routeId,
      fixed_price_cents: opts.seatPriceCents * 4,
      duration_min: 70,
      hubs: { code: "HAM", name: "Hamburg Airport", city_name: "Hamburg" },
      cities: { name: "Kiel", slug: "kiel" },
    },
  ];
  db.tables["ride_groups"] = [
    {
      id: groupId,
      route_id: routeId,
      direction: "to_hub",
      departure_at: new Date(Date.now() + 72 * 3600_000).toISOString(),
      meeting_point: "Hbf Kiel",
      seats_total: 4,
      seat_price_cents: opts.seatPriceCents,
      initiator_id: initiatorId,
      status: "open",
      takeover_deadline: null,
      payout_due_at: new Date(Date.now() + 120 * 3600_000).toISOString(),
    },
  ];
  db.tables["memberships"] = [
    { id: id("mem"), ride_group_id: groupId, user_id: initiatorId, role: "initiator", status: "active", num_persons: 1 },
  ];
  db.tables["payments"] = [];
  db.tables["transfers"] = [];
  db.tables["profiles"] = [
    { user_id: initiatorId, full_name: "Ina Initiator", email: "ina@example.com", stripe_customer_id: null, stripe_connect_account_id: "acct_ina", stripe_connect_onboarding_complete: true, blocked_at: null, is_admin: false },
  ];
  return { groupId, initiatorId, routeId };
}

/** Fügt einen zahlenden Mitfahrer hinzu (Status frei wählbar). */
export function seedRider(
  db: FakeDb,
  stripe: FakeStripe,
  groupId: string,
  o: { status: "paid" | "retained" | "requires_payment" | "transferred"; shareCents: number; feeCents: number; name?: string }
) {
  const userId = id("user");
  const memId = id("mem");
  const payId = id("pay");
  const pi = o.status === "requires_payment" ? null : id("pi");
  const membershipStatus =
    o.status === "requires_payment" ? "pending_payment" : o.status === "retained" ? "cancelled_late" : "active";
  db.tables["memberships"].push({ id: memId, ride_group_id: groupId, user_id: userId, role: "rider", status: membershipStatus, num_persons: 1 });
  db.tables["payments"].push({
    id: payId,
    membership_id: memId,
    ride_group_id: groupId,
    user_id: userId,
    stripe_checkout_session_id: id("cs"),
    stripe_payment_intent_id: pi,
    stripe_charge_id: pi ? id("ch") : null,
    share_cents: o.shareCents,
    fee_cents: o.feeCents,
    amount_cents: o.shareCents + o.feeCents,
    status: o.status,
  });
  db.tables["profiles"].push({ user_id: userId, full_name: o.name ?? "Rita Rider", email: `${userId}@example.com`, stripe_customer_id: null, stripe_connect_account_id: null, stripe_connect_onboarding_complete: false, blocked_at: null, is_admin: false });
  if (pi) stripe.charged.set(pi, o.shareCents + o.feeCents); // Geld ist eingegangen
  return { userId, memId, payId, pi };
}
