// Failure injection for the receipt settlement (spec J.3): Stripe errors in
// the middle of an execution, lost responses, expired idempotency keys,
// refund status changes in every order, chargebacks before and after the
// settlement, a short platform balance, overlapping cron runs and races
// between execution, dissolve and objections. Same simulation as
// settlement-lifecycle.sim.test.ts: the real edge functions against the
// in-memory Postgres and the Stripe simulator.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, World } from "./settlement-sim/world";
import { AVAILABLE_AT_ONCE_CARD, StripeError } from "./settlement-sim/stripe-sim";
import {
  blindRead, blindReadAndApprove, checkMoney, decide, HOUR, MIN, receiptRide, type RideSetup, settle, uploadAndSubmit,
} from "./settlement-sim/scenario";

vi.mock("https://deno.land/std@0.190.0/http/server.ts", async () => {
  const { simGlobals } = await import("./settlement-sim/world");
  return { serve: (h: (req: Request) => Promise<Response>) => { simGlobals().serve = h; } };
});
vi.mock("https://esm.sh/stripe@18.5.0", async () => ({ default: (await import("./settlement-sim/world")).FakeStripe }));
vi.mock("@supabase/supabase-js", async () => ({ createClient: (await import("./settlement-sim/world")).fakeSupabaseClient }));
vi.mock("../../supabase/functions/_shared/mailer.ts", async (importOriginal) => {
  const actual = await importOriginal<{ EmailSendError: new (message: string, status: number, body: unknown) => Error }>();
  const { currentWorld } = await import("./settlement-sim/world");
  return {
    ...actual,
    sendEmail: async (mail: { to: string; subject: string; html: string; text: string; idempotencyKey?: string }) => {
      const w = currentWorld();
      const fail = w.takeMailFailure(mail.to);
      if (fail) throw new actual.EmailSendError(fail.message ?? `Resend ${fail.status}`, fail.status, null);
      return w.acceptMail(mail);
    },
  };
});

let w: World;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  w = await World.create();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});


/** A Kiel ride approved at 150 € (refund 4,31 € each), clock at the settle date, execution not started. */
async function dueRide(): Promise<RideSetup> {
  const r = await receiptRide(w);
  await uploadAndSubmit(w, r, { total: 15000 });
  await blindReadAndApprove(w, r, { amount: 15000 });
  const s = w.settlement(r.ride);
  expect(s.status).toBe("approved");
  w.setTime(Date.parse(s.settle_due_at) + MIN);
  return r;
}
async function payoutRun() {
  const res = await w.cron("cron-payout");
  await w.deliverWebhooks();
  await w.processMail();
  return res;
}
const settlementRefunds = (charge: string) => w.stripe.refundList.filter((x) => x.charge === charge && x.metadata.kind === "settlement");
const charges = (r: RideSetup) => r.riders.map((x) => w.paymentOf(r.ride, x).stripe_charge_id as string);
function allSettledOnce(r: RideSetup) {
  for (const ch of charges(r)) expect(settlementRefunds(ch)).toHaveLength(1);
  const perPayment = new Map<string, number>();
  for (const t of w.stripe.transferList) perPayment.set(t.metadata.payment_id, (perPayment.get(t.metadata.payment_id) ?? 0) + 1);
  for (const n of perPayment.values()) expect(n).toBe(1);
}

describe("J.3 refunds.create", () => {
  it("succeeds but the response is lost: the next run finds it by lookup, no second refund", async () => {
    const r = await dueRide();
    w.stripe.fail("refunds.create", "after");
    await payoutRun();
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("settled");
    allSettledOnce(r);
    checkMoney(w, r);
  });

  it("response lost and the idempotency key expired: still found by lookup", async () => {
    const r = await dueRide();
    w.stripe.fail("refunds.create", "after");
    await payoutRun();
    w.stripe.expireIdempotencyKeys();
    w.advance(25 * HOUR);
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("settled");
    allSettledOnce(r);
    checkMoney(w, r);
  });

  it("charge_already_refunded: the payment counts as refunded and the admin is alerted", async () => {
    const r = await dueRide();
    const p = w.paymentOf(r.ride, r.riders[0]);
    // refunded in full outside our flows, the webhook never arrived
    w.stripe.dashboardRefund(p.stripe_charge_id);
    w.stripe.outbox.length = 0;
    await settle(w, r, 24);
    expect(w.paymentOf(r.ride, r.riders[0]).status).toBe("refunded");
    expect(w.stripe.transferList.some((t) => t.metadata.payment_id === p.id)).toBe(false);
    expect(w.adminMails().length).toBeGreaterThan(0);
    expect(w.settlement(r.ride).status).toBe("settled");
    checkMoney(w, r);
  });

  it("a Stripe error in the middle of the execution: the run stops, the next run finishes, nothing twice", async () => {
    const r = await dueRide();
    w.stripe.fail("transfers.create", "before", new StripeError("api_connection_error", "network", 500));
    await payoutRun();
    expect(w.settlement(r.ride).status).toBe("executing");
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("settled");
    allSettledOnce(r);
    checkMoney(w, r);
  });
});

describe("J.3 refund statuses", () => {
  it("a failed refund is sticky: failed, admin path, never retried or reported as paid back", async () => {
    const r = await dueRide();
    w.stripe.refundStatusOnCreate = "failed";
    await payoutRun();
    w.stripe.refundStatusOnCreate = "succeeded";
    await settle(w, r, 24);
    for (const ch of charges(r)) expect(settlementRefunds(ch).map((x) => x.status)).toEqual(["failed"]);
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).settlement_refund_status).toBe("failed");
    expect(w.adminMails().some((m) => /Erstattung|Rückzahlung|refund/i.test(m.subject + m.text))).toBe(true);
    // C.2 step 8: failed is terminal for now; the admin records manual_paid after paying by hand
    expect(w.stripe.refundList.filter((x) => x.status === "succeeded" && x.metadata.kind === "settlement")).toHaveLength(0);
  });

  it("pending, later refund.updated(succeeded): pending counts for refunds_done_at, the webhook completes it", async () => {
    const r = await dueRide();
    w.stripe.refundStatusOnCreate = "pending";
    await payoutRun();
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).settlement_refund_status).toBe("pending");
    // C.2 step 8: pending with a Refund id counts as done for now; Stripe completes it, the webhook moves it on
    await settle(w, r, 3);
    expect(w.settlement(r.ride).refunds_done_at).toBeTruthy();
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).settlement_refund_status).toBe("pending");
    for (const ch of charges(r)) w.stripe.settleRefund(settlementRefunds(ch)[0].id, "succeeded");
    await w.deliverWebhooks();
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).settlement_refund_status).toBe("succeeded");
    await settle(w, r, 6);
    expect(w.settlement(r.ride).status).toBe("settled");
    allSettledOnce(r);
    checkMoney(w, r);
  });

  it("succeeded, then refund.failed: failed + alert; a late refund.updated(succeeded) older than the failure is ignored", async () => {
    const r = await dueRide();
    await settle(w, r, 6);
    expect(w.settlement(r.ride).status).toBe("settled");
    const ch = charges(r)[0];
    const refund = settlementRefunds(ch)[0];
    const alertsBefore = w.adminMails().length;
    w.advance(HOUR);
    w.stripe.settleRefund(refund.id, "failed");
    const stale = { ...w.stripe.outbox[w.stripe.outbox.length - 1] };
    await w.deliverWebhooks();
    await w.processMail();
    const p = w.paymentOf(r.ride, r.riders[0]);
    expect(p.settlement_refund_status).toBe("failed");
    expect(w.adminMails().length).toBeGreaterThan(alertsBefore);
    // an older "succeeded" arrives late
    w.stripe.outbox.push({
      ...stale, id: "evt_late", type: "refund.updated", created: stale.created - 600,
      data: { object: { ...stale.data.object, status: "succeeded" } },
    });
    await w.deliverWebhooks();
    expect(w.paymentOf(r.ride, r.riders[0]).settlement_refund_status).toBe("failed");
  });

  it("charge.refunded arrives before the refund id is recorded: no case (metadata sum)", async () => {
    const r = await dueRide();
    w.stripe.fail("refunds.create", "after");
    await w.cron("cron-payout");
    await w.deliverWebhooks(); // charge.refunded + refund.created of the unrecorded refund
    expect(w.db.all("disputes", (d) => d.ride_group_id === r.ride)).toHaveLength(0);
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(w.db.all("disputes", (d) => d.ride_group_id === r.ride)).toHaveLength(0);
    allSettledOnce(r);
  });
});

describe("J.3 chargebacks", () => {
  async function disputedBeforeExecution() {
    const r = await dueRide();
    const ch = charges(r)[0];
    // the chargeback opens after our dispute check; its webhook is not here yet
    w.stripe.openDispute(ch);
    w.stripe.outbox = w.stripe.outbox.filter((e) => e.type !== "charge.dispute.created");
    await settle(w, r, 6);
    expect(w.paymentOf(r.ride, r.riders[0]).settlement_refund_status).toBe("blocked_chargeback");
    expect(settlementRefunds(ch)).toHaveLength(0);
    return { r, ch };
  }

  it("charge_disputed: blocked_chargeback; dispute won: pending, refunded under the same key", async () => {
    const { r, ch } = await disputedBeforeExecution();
    w.stripe.closeDispute(w.stripe.disputeList.find((d) => d.charge === ch)!.id, "won");
    await w.deliverWebhooks();
    expect(w.paymentOf(r.ride, r.riders[0]).settlement_refund_status).toBe("pending");
    await settle(w, r, 24);
    const p = w.paymentOf(r.ride, r.riders[0]);
    expect(p.settlement_refund_status).toBe("succeeded");
    expect(settlementRefunds(ch)).toHaveLength(1);
    expect(w.stripe.calls.filter((c) => c.api === "refunds.create" && c.key === `settle-refund-${p.id}`).length).toBeGreaterThanOrEqual(1);
    checkMoney(w, r);
  });

  it("dispute lost: not_needed_chargeback, payment refunded, no transfer for it", async () => {
    const { r, ch } = await disputedBeforeExecution();
    w.stripe.closeDispute(w.stripe.disputeList.find((d) => d.charge === ch)!.id, "lost");
    await w.deliverWebhooks();
    await settle(w, r, 24);
    const p = w.paymentOf(r.ride, r.riders[0]);
    expect(p.settlement_refund_status).toBe("not_needed_chargeback");
    expect(p.status).toBe("refunded");
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(w.stripe.transferList.some((t) => t.metadata.payment_id === p.id)).toBe(false);
  });

  it("chargeback after the settlement: no automatic money movement, a case for the admin", async () => {
    const r = await dueRide();
    await settle(w, r, 6);
    expect(w.settlement(r.ride).status).toBe("settled");
    const refundsBefore = w.stripe.refundList.length;
    const transfersBefore = w.stripe.transferList.length;
    w.stripe.openDispute(charges(r)[1]);
    await w.deliverWebhooks();
    await w.advanceWithCrons(24 * HOUR, 60);
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(w.stripe.refundList.length).toBe(refundsBefore);
    expect(w.stripe.transferList.length).toBe(transfersBefore);
    // the existing chargeback case for the admin, as for fixed rides
    expect(w.db.all("disputes", (d) => d.ride_group_id === r.ride && d.source === "stripe_chargeback" && d.status === "open")).toHaveLength(1);
  });
});

describe("J.3 balance, overlap and races", () => {
  // Payout decoupling (live test 18.12.2026): the ride-wide balance gate is
  // gone. Refunds are netted against the pending charges and transfers carry
  // source_transaction, so neither needs available balance.
  it("balance short: refunds and sourced transfers run, the ride settles, no alert", async () => {
    const r = await dueRide();
    w.stripe.availableEur = -396;
    await payoutRun();
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(w.stripe.refundList.filter((x) => x.metadata.kind === "settlement")).toHaveLength(3);
    expect(w.stripe.transferList).toHaveLength(3);
    for (const t of w.stripe.transferList) expect(t.source_transaction).toBeTruthy();
    expect(w.stripe.availableEur).toBe(-396);
    expect(w.db.all("money_waits")).toHaveLength(0);
    expect(w.adminMails().filter((m) => /Plattform-Guthaben/.test(m.subject + m.text))).toHaveLength(0);
    allSettledOnce(r);
    checkMoney(w, r);
  });

  /** A due ride whose first rider was refunded 10 EUR by hand before the freeze: that transfer needs platform money. */
  async function dueRideWithAbsorbed(): Promise<RideSetup> {
    const r = await receiptRide(w);
    const p0 = w.paymentOf(r.ride, r.riders[0]);
    w.stripe.dashboardRefund(p0.stripe_charge_id, 1000);
    await w.deliverWebhooks();
    const cases = w.db.all("disputes", (d) => d.ride_group_id === r.ride);
    await w.ok("resolve-dispute", r.admin, { dispute_id: cases[0].id, resolution: "resolved_payout", note: "Kulanz." });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    w.setTime(Date.parse(w.settlement(r.ride).settle_due_at) + MIN);
    return r;
  }
  const balanceMarkers = () => w.db.all("ride_group_events", (e) => String(e.event).startsWith("alert:balance_low:"));

  it("balance short with an absorbed payment: only that transfer waits, one alert per Berlin day", async () => {
    const r = await dueRideWithAbsorbed();
    w.stripe.availableEur = 0;
    await w.advanceWithCrons(30 * HOUR, 15);
    const p0 = w.paymentOf(r.ride, r.riders[0]);
    expect(w.settlement(r.ride).status).toBe("executing");
    expect(w.settlement(r.ride).refunds_done_at).toBeTruthy();
    expect(p0.status).toBe("paid");
    expect(w.stripe.transferList.map((t) => t.metadata.payment_id).sort())
      .toEqual(r.riders.slice(1).map((x) => w.paymentOf(r.ride, x).id).sort());
    const waits = w.db.all("money_waits", (x) => x.resolved_at == null);
    expect(waits).toEqual([expect.objectContaining({ item_kind: "settlement_transfer", item_id: p0.id, reason: "platform_balance", amount_cents: 3750 })]);
    expect(waits[0].checks).toBeGreaterThan(100); // every 15 minutes, one row
    // one alert per Berlin day (30 h span at most two days), one marker each
    const markers = balanceMarkers();
    expect(markers.length).toBeGreaterThanOrEqual(1);
    expect(markers.length).toBeLessThanOrEqual(2);
    expect(new Set(markers.map((m) => m.event)).size).toBe(markers.length);
    expect(w.adminMails().filter((m) => /Plattform-Guthaben reicht nicht/.test(m.subject + m.text))).toHaveLength(markers.length);
    w.stripe.availableEur = 10_000_000;
    await settle(w, r, 6);
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(w.db.all("money_waits", (x) => x.resolved_at == null)).toHaveLength(0);
    const t = w.stripe.transferList.find((x) => x.metadata.payment_id === p0.id)!;
    expect([t.amount, t.source_transaction ?? null]).toEqual([3750, null]);
    checkMoney(w, r);
  });

  it("without ADMIN_ALERT_EMAIL the balance alert is logged once per day, not every tick", async () => {
    const r = await dueRideWithAbsorbed();
    const errors = vi.spyOn(console, "error");
    const saved = ENV.ADMIN_ALERT_EMAIL;
    ENV.ADMIN_ALERT_EMAIL = "";
    try {
      w.stripe.availableEur = 0;
      await w.advanceWithCrons(2 * HOUR, 15);
      const logged = errors.mock.calls.filter((c) => c[0] === "settlement alert balance_low");
      expect(logged).toHaveLength(1);
      expect(balanceMarkers()).toHaveLength(1);
      expect(w.paymentOf(r.ride, r.riders[0]).status).toBe("paid");
    } finally {
      ENV.ADMIN_ALERT_EMAIL = saved;
    }
  });

  it("two overlapping cron-payout runs: every payment refunded and transferred once", async () => {
    const r = await dueRide();
    const [a, b] = await Promise.all([w.cron("cron-payout"), w.cron("cron-payout")]);
    expect([a.status, b.status]).toEqual([200, 200]);
    await w.deliverWebhooks();
    await Promise.all([w.cron("cron-payout"), w.cron("cron-payout")]);
    await w.deliverWebhooks();
    await settle(w, r, 6);
    expect(w.settlement(r.ride).status).toBe("settled");
    allSettledOnce(r);
    checkMoney(w, r);
  });

  it("dissolve racing approved -> executing: exactly one wins, no partial money movement", async () => {
    const r = await dueRide();
    let dissolve: Promise<any> | null = null;
    w.db.beforeNext("rpc:settlement_transition", "call", () => {
      dissolve = w.call("review-receipt", r.admin, {
        ride_group_id: r.ride, phase: "decide", decision: "dissolve", expected_version: w.settlement(r.ride).version, reason_code: "ride_not_happened",
      });
    });
    await w.cron("cron-payout");
    const lost = await dissolve!;
    await w.deliverWebhooks();
    await settle(w, r, 24);
    const s = w.settlement(r.ride);
    if (s.status === "void") {
      expect(w.stripe.transferList).toHaveLength(0);
      expect(w.stripe.refundList.filter((x) => x.metadata.kind === "settlement")).toHaveLength(0);
      for (const x of r.riders) expect(w.paymentOf(r.ride, x).status).toBe("refunded");
    } else {
      expect(s.status).toBe("settled");
      expect(lost.status).toBeGreaterThanOrEqual(400);
      allSettledOnce(r);
    }
    checkMoney(w, r);
  });

  it("objection racing the execution at the deadline: exactly one wins", async () => {
    const r = await dueRide();
    let objection: Promise<any> | null = null;
    w.db.beforeNext("rpc:settlement_transition", "call", () => {
      objection = w.call("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong", seen_amount_cents: 12000 });
    });
    await payoutRun();
    const o = await objection!;
    const s = w.settlement(r.ride);
    const open = w.db.all("receipt_objections", (x) => x.ride_group_id === r.ride && x.status === "open");
    if (s.status === "executing" || s.status === "settled") {
      // execution won: the objection is refused or, once settled, kept as a post-settlement complaint
      expect(open.filter((x) => x.phase === "pre_settlement")).toHaveLength(0);
      if (o.status === 200) expect(open.map((x) => x.phase)).toEqual(["post_settlement"]);
      else expect(o.body.error).toBe("objection_window_closed");
    } else {
      expect(o.status).toBe(200);
      expect(s.status).toBe("escalated");
      expect(w.stripe.refundList).toHaveLength(0);
    }
  });

  it("duplicate and reversed webhooks during the execution change nothing", async () => {
    const r = await dueRide();
    w.stripe.refundStatusOnCreate = "pending";
    await w.cron("cron-payout");
    for (const ch of charges(r)) w.stripe.settleRefund(settlementRefunds(ch)[0].id, "succeeded");
    await w.deliverWebhooks({ duplicate: true, reverse: true });
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).settlement_refund_status).toBe("succeeded");
    await settle(w, r, 6);
    expect(w.settlement(r.ride).status).toBe("settled");
    allSettledOnce(r);
    checkMoney(w, r);
  });
});

describe("J.3 database and config", () => {
  it("payments_settlement_parts rejects a partial freeze write", async () => {
    const r = await dueRide();
    const p = w.paymentOf(r.ride, r.riders[0]);
    const { createClient } = await import("@supabase/supabase-js");
    const admin = (createClient as any)("http://supabase.sim", "service-role-key");
    const { error } = await admin.from("payments").update({ final_share_cents: 3750 }).eq("id", p.id);
    expect(error?.code).toBe("23514");
    expect(w.paymentOf(r.ride, r.riders[0]).final_share_cents ?? null).toBeNull();
  });

  it("a failed config read means manual, never automatic", async () => {
    await w.setConfig("review_mode", "rules");
    await w.setConfig("legal_gate_version", 1);
    await w.setConfig("rules_sample_pct", 0);
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 16300 });
    expect(w.settlement(r.ride).status).toBe("in_review");
    w.advance(2 * MIN); // past the 60 s config cache
    w.db.failNext("settlement_config", "select");
    const a = await w.ok("attest-ride", r.riders[0], { ride_group_id: r.ride, ride_happened: "yes", receipt_answer: "confirm" });
    expect(a.settlement_status).toBe("in_review");
    expect(w.settlement(r.ride).decision ?? null).toBeNull();
    // config readable again: the next confirmation routes the receipt
    w.advance(2 * MIN);
    const b = await w.ok("attest-ride", r.riders[1], { ride_group_id: r.ride, ride_happened: "yes", receipt_answer: "confirm" });
    expect(b.settlement_status).toBe("approved");
  });

  it("upload ok, submit-receipt fails: the resend is idempotent", async () => {
    const r = await receiptRide(w);
    w.setTime(Date.parse(r.departure) + 2 * HOUR);
    const { receiptBody } = await import("./settlement-sim/scenario");
    const body = receiptBody(w, r, { total: 15000 });
    w.db.failNext("rpc:settlement_submit_receipts", "call");
    const first = await w.call("submit-receipt", r.initiator, body);
    expect(first.status).toBe(500);
    expect(w.db.all("receipts", (x) => x.ride_group_id === r.ride)).toHaveLength(0);
    expect(w.settlement(r.ride).status).toBe("awaiting_receipt");
    const again = await w.ok("submit-receipt", r.initiator, body);
    const twice = await w.ok("submit-receipt", r.initiator, body);
    expect(twice.receipt_ids).toEqual(again.receipt_ids);
    expect(w.db.all("receipts", (x) => x.ride_group_id === r.ride)).toHaveLength(1);
    expect(w.settlement(r.ride).receipts_count).toBe(1);
  });
});

// ===========================================================================
// Payout decoupling (19.12.2026): live timing and self-healing
// ===========================================================================

describe("payout decoupling: live timing and self-healing", () => {
  it("one rider pays with 4242 (pending), one with 0077 (available at once): both settle in the first tick", async () => {
    w.stripe.availableEur = 0; // launch: nothing on the platform balance
    w.stripe.holdRefundsWhenShort = true; // live mode
    w.stripe.sourceNeedsAvailableWhenSettled = true;
    const r = await receiptRide(w, { riders: [1, 1], cards: [undefined, AVAILABLE_AT_ONCE_CARD] });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    w.setTime(Date.parse(w.settlement(r.ride).settle_due_at) + MIN);
    const [pending, atOnce] = r.riders.map((x) => w.paymentOf(r.ride, x));
    expect(w.stripe.charges_.get(pending.stripe_charge_id)!.settled).toBe(false);
    expect(w.stripe.charges_.get(atOnce.stripe_charge_id)!.settled).toBe(true);
    await payoutRun();
    expect(w.settlement(r.ride).status).toBe("settled");
    const after = r.riders.map((x) => w.paymentOf(r.ride, x));
    for (const p of after) {
      expect(p.status).toBe("transferred");
      expect(p.charge_available_on).toBeTruthy();
      const t = w.stripe.transferList.find((x) => x.metadata.payment_id === p.id)!;
      expect(t.source_transaction).toBe(p.stripe_charge_id);
    }
    expect(Date.parse(after[0].charge_available_on)).toBeGreaterThan(Date.now());
    expect(Date.parse(after[1].charge_available_on)).toBeLessThanOrEqual(Date.now());
    expect(w.stripe.availableEur).toBeGreaterThanOrEqual(0);
    expect(w.db.all("money_waits")).toHaveLength(0);
    checkMoney(w, r);
  });

  it("cron-payout closes an orphan wait row and refreshes a pending refund whose webhook was dropped", async () => {
    const r = await dueRide();
    w.stripe.refundStatusOnCreate = "pending";
    await w.cron("cron-payout");
    w.stripe.outbox.length = 0; // refund.created never arrives
    expect(w.settlement(r.ride).status).toBe("settled");
    const p0 = w.paymentOf(r.ride, r.riders[0]);
    expect([p0.settlement_refund_status, p0.settlement_refund_pending_reason]).toEqual(["pending", "charge_pending"]);
    // an orphan: the item was paid long ago (crash between Stripe and the DB)
    w.db.table("money_waits").push({
      id: w.db.uuid(), item_kind: "settlement_transfer", item_id: p0.id, ride_group_id: r.ride, reason: "platform_balance",
      amount_cents: 3750, expected_at: null, since: new Date().toISOString(), last_checked_at: new Date().toISOString(), checks: 1, resolved_at: null,
    });
    // the charge settled and Stripe now holds the refund for balance; no webhook says so
    const refund = w.stripe.refundList.find((x) => x.id === p0.stripe_settlement_refund_id)!;
    refund.pending_reason = "insufficient_funds";
    w.advance(30 * MIN);
    await w.cron("cron-payout");
    expect(w.db.all("money_waits", (x) => x.item_kind === "settlement_transfer")[0].resolved_at).toBeTruthy();
    expect(w.stripe.calls.filter((c) => c.api === "refunds.retrieve")).toHaveLength(0); // younger than 1 h
    w.advance(HOUR);
    await w.cron("cron-payout");
    expect(w.paymentOf(r.ride, r.riders[0]).settlement_refund_pending_reason).toBe("insufficient_funds");
    expect(w.db.all("money_waits", (x) => x.resolved_at == null && x.item_kind === "settlement_refund").map((x) => x.item_id)).toContain(p0.id);
    const retrieved = () => w.stripe.calls.filter((c) => c.api === "refunds.retrieve" && c.params === refund.id).length;
    expect(retrieved()).toBe(1);
    // at most once per 6 h per payment
    w.advance(HOUR);
    await w.cron("cron-payout");
    expect(retrieved()).toBe(1);
    // Stripe pays it out later; that webhook is lost too
    w.stripe.settleRefund(refund.id, "succeeded");
    w.stripe.outbox.length = 0;
    w.advance(6 * HOUR);
    await w.cron("cron-payout");
    expect(retrieved()).toBe(2);
    const done = w.paymentOf(r.ride, r.riders[0]);
    expect([done.settlement_refund_status, done.settlement_refund_pending_reason]).toEqual(["succeeded", null]);
    expect(w.db.all("money_waits", (x) => x.resolved_at == null)).toHaveLength(0);
  });
});
