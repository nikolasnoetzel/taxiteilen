// Stripe simulator for the settlement integration simulation (spec J.2/J.3).
// Extends the money-path simulator (settlement-money.test.ts) with Checkout,
// customers, Connect accounts, webhook events and signatures:
//   - refunds create/list/retrieve with statuses (succeeded, pending, failed,
//     canceled), completed or failed later via settleRefund(),
//   - disputes (charge.dispute.created / closed won|lost), a disputed charge
//     refuses refunds with code charge_disputed,
//   - platform balance (balance.retrieve, transfers without source_transaction),
//   - charge availability (payout decoupling): a charge is pending until
//     availableOn (7 days; card "0077" is available at once), refunds and
//     sourced transfers of a pending charge are netted against it, a settled
//     charge's refunds draw on availableEur (holdRefundsWhenShort: held
//     pending with insufficient_funds, like live mode),
//   - idempotency keys with parameter check, required on every write here,
//   - failure injection per API, before the call (nothing happens) or after it
//     (it happened, the response is lost).
// Every state change queues the webhook event Stripe would send; world.ts
// delivers them to the real stripe-webhook function.

export class StripeError extends Error {
  type = "StripeInvalidRequestError";
  constructor(public code: string, message = code, public statusCode = 400, public param?: string) {
    super(message);
  }
}

export interface SimCharge {
  id: string; object: "charge"; amount: number; amount_refunded: number; refunded: boolean; disputed: boolean;
  payment_intent: string; payment_method_details: { card: { fingerprint: string } }; created: number;
  /** unix time the funds become available; settled once they are (chargeSettle) */
  availableOn: number; settled: boolean; pendingSourced: number;
}
export interface SimRefund {
  id: string; object: "refund"; amount: number; charge: string; payment_intent: string; status: string;
  metadata: Record<string, string>; created: number; failure_reason: string | null; pending_reason?: string | null;
}
export interface SimTransfer {
  id: string; object: "transfer"; amount: number; destination: string; transfer_group: string | null; metadata: Record<string, string>;
  source_transaction: string | null; reversed: boolean; created: number;
}
export interface SimDispute { id: string; object: "dispute"; charge: string; status: string; amount: number; created: number; payment_intent: string }
export interface SimSession {
  id: string; object: "checkout.session"; status: "open" | "complete" | "expired"; url: string; metadata: Record<string, string>;
  customer: string | null; payment_intent: string | null; amount_total: number; params: any; consent: { terms_of_service: string } | null;
}
export interface SimAccount { id: string; object: "account"; details_submitted: boolean; payouts_enabled: boolean; capabilities: { transfers: string }; bank_fingerprint: string }
export interface SimEvent { id: string; type: string; created: number; data: { object: any }; account?: string }

const CLOSED_DISPUTE = ["won", "lost", "warning_closed", "prevented"];
/** Stripe test card whose charge is available at once (the live E2E helper card). */
export const AVAILABLE_AT_ONCE_CARD = "4000000000000077";

export class StripeSim {
  charges_ = new Map<string, SimCharge>();
  intents = new Map<string, { id: string; object: "payment_intent"; latest_charge: string; amount: number }>();
  refundList: SimRefund[] = [];
  transferList: SimTransfer[] = [];
  disputeList: SimDispute[] = [];
  sessions = new Map<string, SimSession>();
  accounts_ = new Map<string, SimAccount>();
  customers_ = new Set<string>();
  availableEur = 10_000_000;
  calls: Array<{ api: string; params: any; key?: string; opts?: any }> = [];
  /** Status a partial refund gets at creation (Stripe: usually succeeded, sometimes pending). */
  refundStatusOnCreate = "succeeded";
  /** live mode: a refund of a settled charge without enough available balance is held pending (insufficient_funds) */
  holdRefundsWhenShort = false;
  /** a transfer with source_transaction on a SETTLED charge draws on the available balance */
  sourceNeedsAvailableWhenSettled = false;
  /** Webhook events not delivered yet (world.deliverWebhooks). */
  outbox: SimEvent[] = [];
  delivered: SimEvent[] = [];
  private idem = new Map<string, { params: string; result: any }>();
  private failures: Array<{ api: string; when: "before" | "after"; error: Error }> = [];
  private n = 0;

  private now() {
    return Math.floor(Date.now() / 1000);
  }
  private id(prefix: string) {
    return `${prefix}_${(++this.n).toString().padStart(6, "0")}`;
  }
  emit(type: string, object: any, account?: string) {
    this.outbox.push({ id: this.id("evt"), type, created: this.now(), data: { object: structuredClone(object) }, ...(account ? { account } : {}) });
  }

  // ------------------------------------------------------------ test controls
  /** Next call of `api` fails: "before" = rejected, nothing happened; "after" = happened, response lost. */
  fail(api: string, when: "before" | "after", error: Error = new Error("network error")) {
    this.failures.push({ api, when, error });
  }
  private take(api: string, when: "before" | "after"): Error | null {
    const i = this.failures.findIndex((f) => f.api === api && f.when === when);
    return i < 0 ? null : this.failures.splice(i, 1)[0].error;
  }
  /** Forget an idempotency key (Stripe keeps them 24 h). */
  expireIdempotencyKeys() {
    this.idem.clear();
  }
  private idempotent<T>(api: string, key: string | undefined, params: any, make: () => T): T {
    if (!key) throw new StripeError("missing_idempotency_key", `${api} without idempotency key (simulation requires one on every write)`);
    const hit = this.idem.get(`${api}:${key}`);
    if (hit) {
      if (hit.params !== JSON.stringify(params)) throw new StripeError("idempotency_error", "Keys for idempotent requests can only be used with the same parameters");
      return hit.result;
    }
    const result = make();
    this.idem.set(`${api}:${key}`, { params: JSON.stringify(params), result });
    return result;
  }
  of(api: string) {
    return this.calls.filter((c) => c.api === api);
  }

  addAccount(id: string, ready = true, bankFingerprint = `bank_${id}`) {
    const a: SimAccount = { id, object: "account", details_submitted: ready, payouts_enabled: ready, capabilities: { transfers: ready ? "active" : "inactive" }, bank_fingerprint: bankFingerprint };
    this.accounts_.set(id, a);
    return a;
  }
  /** Onboarding finished later: account.updated goes to the Connect endpoint. */
  completeOnboarding(id: string) {
    const a = this.accounts_.get(id)!;
    Object.assign(a, { details_submitted: true, payouts_enabled: true, capabilities: { transfers: "active" } });
    this.emit("account.updated", a, id);
  }

  /** The rider pays the Checkout session: PaymentIntent + charge, then checkout.session.completed. */
  pay(sessionId: string, card = "card_default") {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`sim: no session ${sessionId}`);
    if (s.status !== "open") throw new Error(`sim: session ${sessionId} is ${s.status}`);
    const ch = this.addCharge(this.id("ch"), s.amount_total, this.id("pi"), card);
    s.status = "complete";
    s.payment_intent = ch.payment_intent;
    if (s.params?.consent_collection?.terms_of_service === "required") s.consent = { terms_of_service: "accepted" };
    this.emit("checkout.session.completed", s);
    return ch;
  }
  addCharge(id: string, amount: number, pi: string, card = "card_default") {
    // test card 4000 0000 0000 0077: the funds are available at once (bypasses the pending balance)
    const atOnce = card === AVAILABLE_AT_ONCE_CARD;
    const ch: SimCharge = {
      id, object: "charge", amount, amount_refunded: 0, refunded: false, disputed: false, payment_intent: pi,
      payment_method_details: { card: { fingerprint: `fp_${card}` } }, created: this.now(),
      availableOn: atOnce ? this.now() : this.now() + 7 * 86_400, settled: atOnce, pendingSourced: 0,
    };
    if (atOnce) this.availableEur += amount;
    this.charges_.set(id, ch);
    this.intents.set(pi, { id: pi, object: "payment_intent", latest_charge: id, amount });
    return ch;
  }
  /** The charge's funds become available: its net (minus refunds and sourced transfers) moves into availableEur. */
  chargeSettle(id: string) {
    const ch = this.charges_.get(id)!;
    if (ch.settled) return;
    ch.settled = true;
    ch.availableOn = Math.min(ch.availableOn, this.now());
    this.availableEur += ch.amount - ch.amount_refunded - ch.pendingSourced;
  }
  /** Every charge whose availableOn has passed (the sim clock) settles. */
  settleDueCharges() {
    for (const ch of this.charges_.values()) if (!ch.settled && ch.availableOn <= this.now()) this.chargeSettle(ch.id);
  }
  openDispute(chargeId: string, status = "needs_response") {
    const ch = this.charges_.get(chargeId)!;
    const d: SimDispute = { id: this.id("dp"), object: "dispute", charge: chargeId, status, amount: ch.amount - ch.amount_refunded, created: this.now(), payment_intent: ch.payment_intent };
    this.disputeList.push(d);
    ch.disputed = true;
    this.emit("charge.dispute.created", d);
    return d;
  }
  closeDispute(id: string, status: "won" | "lost") {
    const d = this.disputeList.find((x) => x.id === id)!;
    d.status = status;
    this.emit("charge.dispute.closed", d);
    return d;
  }
  /** A refund Stripe completes or fails later (refund.updated / refund.failed). */
  settleRefund(id: string, status: "succeeded" | "failed" | "canceled") {
    const r = this.refundList.find((x) => x.id === id)!;
    const ch = this.charges_.get(r.charge)!;
    if (status !== "succeeded" && r.status !== "failed" && r.status !== "canceled") {
      ch.amount_refunded -= r.amount;
      ch.refunded = false;
    }
    // a refund Stripe held for balance is paid from the available balance when it goes through
    if (status === "succeeded" && r.status === "pending" && r.pending_reason === "insufficient_funds") this.availableEur -= r.amount;
    r.status = status;
    r.pending_reason = null;
    r.failure_reason = status === "failed" ? "expired_or_canceled_card" : null;
    this.emit(status === "failed" ? "refund.failed" : "refund.updated", r);
    return { ...r };
  }
  /** A refund made by hand in the Stripe dashboard (no metadata). */
  dashboardRefund(chargeId: string, amount?: number) {
    const ch = this.charges_.get(chargeId)!;
    const amt = amount ?? ch.amount - ch.amount_refunded;
    const r: SimRefund = { id: this.id("re"), object: "refund", amount: amt, charge: chargeId, payment_intent: ch.payment_intent, status: "succeeded", metadata: {}, created: this.now(), failure_reason: null };
    this.refundList.push(r);
    ch.amount_refunded += amt;
    ch.refunded = ch.amount_refunded >= ch.amount;
    this.emit("refund.created", r);
    this.emit("charge.refunded", ch);
    return r;
  }
  openDisputeOf(chargeId: string) {
    return this.disputeList.some((d) => d.charge === chargeId && !CLOSED_DISPUTE.includes(d.status));
  }
  chargeOf(pi: string) {
    return this.charges_.get(this.intents.get(pi)!.latest_charge)!;
  }
  /** Net money a charge left with the rider (amount - succeeded or pending refunds). */
  netCharged(chargeId: string) {
    const ch = this.charges_.get(chargeId)!;
    return ch.amount - ch.amount_refunded;
  }

  // ------------------------------------------------------------ Stripe API surface
  webhooks = {
    constructEventAsync: async (body: string, signature: string, secret: string) => {
      if (signature !== `t=0,v1=${secret}`) throw new StripeError("signature_verification_failed");
      return JSON.parse(body);
    },
  };
  customers = {
    create: async (params: any, opts?: { idempotencyKey?: string }) => {
      this.calls.push({ api: "customers.create", params, key: opts?.idempotencyKey });
      const id = this.id("cus");
      this.customers_.add(id);
      return { id, object: "customer", email: params?.email ?? null };
    },
  };
  checkout = {
    sessions: {
      create: async (params: any, opts?: { idempotencyKey?: string }) => {
        this.calls.push({ api: "checkout.sessions.create", params, key: opts?.idempotencyKey });
        const before = this.take("checkout.sessions.create", "before");
        if (before) throw before;
        if (params.customer && !this.customers_.has(params.customer)) throw new StripeError("resource_missing", "No such customer", 400, "customer");
        const amount = (params.line_items ?? []).reduce((s: number, li: any) => s + li.price_data.unit_amount * (li.quantity ?? 1), 0);
        const id = this.id("cs");
        const s: SimSession = {
          id, object: "checkout.session", status: "open", url: `https://checkout.stripe.test/${id}`, metadata: { ...(params.metadata ?? {}) },
          customer: params.customer ?? null, payment_intent: null, amount_total: amount, params: structuredClone(params), consent: null,
        };
        this.sessions.set(id, s);
        return { ...s };
      },
      expire: async (id: string) => {
        this.calls.push({ api: "checkout.sessions.expire", params: id });
        const s = this.sessions.get(id);
        if (!s) throw new StripeError("resource_missing");
        if (s.status !== "open") throw new StripeError("checkout_session_not_open", `session is ${s.status}`);
        s.status = "expired";
        this.emit("checkout.session.expired", s);
        return { ...s };
      },
    },
  };
  accounts = {
    retrieve: async (id: string) => {
      const a = this.accounts_.get(id);
      if (!a) throw new StripeError("account_invalid", "No such account", 403);
      return structuredClone(a);
    },
    listExternalAccounts: async (id: string) => {
      const a = this.accounts_.get(id);
      if (!a) throw new StripeError("account_invalid", "No such account", 403);
      return { data: [{ id: `ba_${id}`, object: "bank_account", fingerprint: a.bank_fingerprint }], has_more: false };
    },
    create: async (params: any) => {
      const a = this.addAccount(this.id("acct"), false);
      return { ...a, email: params?.email };
    },
    createLoginLink: async (id: string) => ({ url: `https://connect.stripe.test/${id}` }),
  };
  accountLinks = { create: async (params: any) => ({ url: `https://connect.stripe.test/onboarding/${params.account}` }) };
  paymentIntents = {
    retrieve: async (id: string) => {
      const pi = this.intents.get(id);
      if (!pi) throw new StripeError("resource_missing");
      return { ...pi };
    },
  };
  charges = {
    retrieve: async (id: string, params?: { expand?: string[] }) => {
      this.calls.push({ api: "charges.retrieve", params: id });
      const ch = this.charges_.get(id);
      if (!ch) throw new StripeError("resource_missing");
      const { availableOn, settled, pendingSourced: _p, ...plain } = structuredClone(ch);
      if (params?.expand?.includes("balance_transaction")) {
        return { ...plain, balance_transaction: { id: `txn_${id}`, object: "balance_transaction", available_on: availableOn, status: settled ? "available" : "pending" } };
      }
      return { ...plain, balance_transaction: `txn_${id}` };
    },
  };
  disputes = {
    list: async (params: { charge: string }) => ({
      data: this.disputeList.filter((d) => d.charge === params.charge).map((d) => ({ ...d })),
      has_more: false,
    }),
    retrieve: async (id: string) => {
      const d = this.disputeList.find((x) => x.id === id);
      if (!d) throw new StripeError("resource_missing");
      return { ...d };
    },
  };
  balance = {
    retrieve: async (params?: any, opts?: any) => {
      this.calls.push({ api: "balance.retrieve", params: params ?? null, opts });
      return { object: "balance", available: [{ currency: "eur", amount: this.availableEur }, { currency: "usd", amount: 999 }], pending: [] };
    },
  };
  refunds = {
    create: async (params: any, opts?: { idempotencyKey?: string }) => {
      this.calls.push({ api: "refunds.create", params, key: opts?.idempotencyKey });
      const before = this.take("refunds.create", "before");
      if (before) throw before;
      let created = false;
      const refund = this.idempotent("refunds", opts?.idempotencyKey, params, () => {
        const chargeId = params.charge ?? this.intents.get(params.payment_intent)?.latest_charge;
        const ch = this.charges_.get(chargeId);
        if (!ch) throw new StripeError("resource_missing");
        if (ch.disputed && this.openDisputeOf(ch.id)) throw new StripeError("charge_disputed", "Charge has an open dispute");
        const remaining = ch.amount - ch.amount_refunded;
        if (remaining <= 0) throw new StripeError("charge_already_refunded", "Charge has already been refunded");
        const amount = params.amount ?? remaining;
        if (amount > remaining) throw new StripeError("amount_too_large", "Refund amount is greater than unrefunded amount");
        let status = params.amount == null ? "succeeded" : this.refundStatusOnCreate;
        let pendingReason: string | null = status === "pending" ? "charge_pending" : null;
        if (ch.settled) {
          if (this.holdRefundsWhenShort && this.availableEur < amount) {
            status = "pending";
            pendingReason = "insufficient_funds";
          } else {
            this.availableEur -= amount;
            if (status === "pending") pendingReason = "processing";
          }
        }
        const r: SimRefund = {
          id: this.id("re"), object: "refund", amount, charge: ch.id, payment_intent: ch.payment_intent,
          status, pending_reason: pendingReason,
          metadata: { ...(params.metadata ?? {}) }, created: this.now(), failure_reason: null,
        };
        ch.amount_refunded += amount;
        ch.refunded = ch.amount_refunded >= ch.amount;
        this.refundList.push(r);
        created = true;
        return r;
      });
      if (created) {
        this.emit("refund.created", refund);
        this.emit("charge.refunded", this.charges_.get(refund.charge));
      }
      const after = this.take("refunds.create", "after");
      if (after) throw after; // the refund exists, the response is lost
      return { ...refund };
    },
    list: async (params: { charge?: string; payment_intent?: string; limit?: number }) => {
      this.calls.push({ api: "refunds.list", params });
      const charge = params.charge ?? (params.payment_intent ? this.intents.get(params.payment_intent)?.latest_charge : undefined);
      return {
        data: this.refundList.filter((r) => r.charge === charge).sort((a, b) => b.created - a.created).map((r) => ({ ...r })),
        has_more: false,
      };
    },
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
      const before = this.take("transfers.create", "before");
      if (before) throw before;
      const transfer = this.idempotent("transfers", opts?.idempotencyKey, params, () => {
        const acct = this.accounts_.get(params.destination);
        if (!acct || acct.capabilities.transfers !== "active") throw new StripeError("account_invalid", "Destination cannot receive transfers");
        if (params.source_transaction) {
          const ch = this.charges_.get(params.source_transaction);
          if (!ch) throw new StripeError("resource_missing");
          if (params.amount > ch.amount - ch.amount_refunded) throw new StripeError("insufficient_funds", "source_transaction has less left than the transfer");
          if (ch.settled && this.sourceNeedsAvailableWhenSettled) {
            if (this.availableEur < params.amount) throw new StripeError("balance_insufficient", "Insufficient available balance");
            this.availableEur -= params.amount;
          } else if (!ch.settled) {
            ch.pendingSourced += params.amount;
          }
        } else {
          if (this.availableEur < params.amount) throw new StripeError("balance_insufficient", "Insufficient available balance");
          this.availableEur -= params.amount;
        }
        const t: SimTransfer = {
          id: this.id("tr"), object: "transfer", amount: params.amount, destination: params.destination, transfer_group: params.transfer_group ?? null,
          metadata: { ...(params.metadata ?? {}) }, source_transaction: params.source_transaction ?? null, reversed: false, created: this.now(),
        };
        this.transferList.push(t);
        return t;
      });
      const after = this.take("transfers.create", "after");
      if (after) throw after;
      return { ...transfer };
    },
    list: async (params: { transfer_group?: string; destination?: string }) => ({
      data: this.transferList.filter((t) => (!params.transfer_group || t.transfer_group === params.transfer_group) &&
        (!params.destination || t.destination === params.destination)).map((t) => ({ ...t })),
      has_more: false,
    }),
    createReversal: async (id: string, params: any, opts?: { idempotencyKey?: string }) => {
      this.calls.push({ api: "transfers.createReversal", params: { id, ...params }, key: opts?.idempotencyKey });
      const t = this.transferList.find((x) => x.id === id)!;
      t.reversed = true;
      return { id: this.id("trr"), object: "transfer_reversal", transfer: id, amount: params?.amount ?? t.amount };
    },
  };
}
