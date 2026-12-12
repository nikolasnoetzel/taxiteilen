// Regression tests for the review findings fixed in "settlement: review fixes".
// Same harness as settlement-lifecycle.sim.test.ts: the real edge functions run
// against the in-memory Postgres mirror and the Stripe simulator.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { World, fakeSupabaseClient } from "./settlement-sim/world";
import { StripeError } from "./settlement-sim/stripe-sim";
import { blindRead, blindReadAndApprove, MIN, receiptRide, type RideSetup, settle, uploadAndSubmit } from "./settlement-sim/scenario";
import { committedSettlementCents } from "../../supabase/functions/_shared/stripe-settlement";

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

async function dueRide(): Promise<RideSetup> {
  const r = await receiptRide(w);
  await uploadAndSubmit(w, r, { total: 15000 });
  await blindReadAndApprove(w, r, { amount: 15000 });
  w.setTime(Date.parse(w.settlement(r.ride).settle_due_at) + MIN);
  return r;
}

async function settledRide(): Promise<RideSetup> {
  const r = await dueRide();
  await settle(w, r, 24);
  expect(w.settlement(r.ride).status).toBe("settled");
  return r;
}

function correctionRefunds() {
  return w.stripe.refundList.filter((x) => x.metadata.kind === "correction");
}

describe("M1: correction refunds survive a lost Stripe response", () => {
  it("a lost response keeps the row pending, the webhook books the receivable, and a retry refunds nothing twice", async () => {
    const r = await settledRide();
    const p = w.paymentOf(r.ride, r.riders[0]);
    w.stripe.fail("refunds.create", "after"); // refund created at Stripe, response lost
    const first = await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 500, reason_code: "other" });
    expect(first.status).toBe(502);
    expect(first.body.error).toBe("correction_pending");
    expect(w.db.all("settlement_corrections", (c) => c.payment_id === p.id).map((c) => c.status)).toEqual(["pending"]);

    await w.deliverWebhooks();
    const [row] = w.db.all("settlement_corrections", (c) => c.payment_id === p.id);
    expect(row).toMatchObject({ status: "succeeded" });
    expect(row.stripe_refund_id).toBeTruthy();
    expect(w.db.all("initiator_receivables", (x) => x.correction_id === row.id).map((x) => x.amount_cents)).toEqual([500]);

    const retry = await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 500, reason_code: "other" });
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ correction_id: row.id, already_done: true });
    await w.deliverWebhooks();
    expect(correctionRefunds().filter((x) => x.status === "succeeded").map((x) => x.amount)).toEqual([500]);
    expect(w.db.all("settlement_corrections", (c) => c.payment_id === p.id)).toHaveLength(1);
    expect(w.db.all("initiator_receivables", (x) => x.user_id === r.initiator).map((x) => x.amount_cents)).toEqual([500]);
  });

  it("a retry before the webhook finds the refund at Stripe instead of creating a second one", async () => {
    const r = await settledRide();
    const p = w.paymentOf(r.ride, r.riders[0]);
    w.stripe.fail("refunds.create", "after");
    expect((await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 500, reason_code: "other" })).status).toBe(502);
    // a different amount while one is open is refused
    const other = await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 700, reason_code: "other" });
    expect(other.status).toBe(409);
    const retry = await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 500, reason_code: "other" });
    expect(retry.status).toBe(200);
    expect(retry.body.stripe_refund_id).toBe(correctionRefunds()[0].id);
    await w.deliverWebhooks();
    expect(correctionRefunds()).toHaveLength(1);
    expect(w.db.all("settlement_corrections", (c) => c.payment_id === p.id).map((c) => c.status)).toEqual(["succeeded"]);
    expect(w.db.all("initiator_receivables", (x) => x.user_id === r.initiator)).toHaveLength(1);
  });

  it("a refund that never reached Stripe is created on the retry under the same key", async () => {
    const r = await settledRide();
    const p = w.paymentOf(r.ride, r.riders[0]);
    w.stripe.fail("refunds.create", "before", new StripeError("api_error", "Stripe 500", 500));
    expect((await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 500, reason_code: "other" })).status).toBe(502);
    expect(correctionRefunds()).toHaveLength(0);
    const retry = await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 500, reason_code: "other" });
    expect(retry.status).toBe(200);
    const [row] = w.db.all("settlement_corrections", (c) => c.payment_id === p.id);
    const keys = w.stripe.calls.filter((c) => c.api === "refunds.create" && c.params.metadata?.kind === "correction").map((c) => c.key);
    expect(new Set(keys)).toEqual(new Set([`correction-${row.id}`]));
    expect(correctionRefunds()).toHaveLength(1);
  });

  it("a definitive Stripe refusal marks the row failed and books nothing", async () => {
    const r = await settledRide();
    const p = w.paymentOf(r.ride, r.riders[0]);
    w.stripe.fail("refunds.create", "before", new StripeError("amount_too_large", "too large", 400));
    const res = await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 500, reason_code: "other" });
    expect(res.status).toBe(400);
    expect(w.db.all("settlement_corrections", (c) => c.payment_id === p.id).map((c) => c.status)).toEqual(["failed"]);
    expect(w.db.all("initiator_receivables", (x) => x.user_id === r.initiator)).toHaveLength(0);
  });

  it("only one pending correction per payment (unique index serialises parallel submits)", async () => {
    const r = await settledRide();
    const p = w.paymentOf(r.ride, r.riders[0]);
    w.db.insertRow("settlement_corrections", {
      payment_id: p.id, ride_group_id: r.ride, amount_cents: 300, reason_code: "other", status: "pending", created_by: r.admin,
    });
    expect(() => w.db.insertRow("settlement_corrections", {
      payment_id: p.id, ride_group_id: r.ride, amount_cents: 300, reason_code: "other", status: "pending", created_by: r.admin,
    })).toThrow();
  });
});

describe("M3: a payment refunded by hand leaves no phantom pending settlement refund", () => {
  it("held payment: the pending refund is resolved and the balance guard is back to 0", async () => {
    const r = await receiptRide(w);
    const acct = w.db.one("profiles", (p) => p.user_id === r.initiator).stripe_connect_account_id;
    Object.assign(w.stripe.accounts_.get(acct)!, { payouts_enabled: false, capabilities: { transfers: "inactive" } });
    w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === r.initiator), { stripe_connect_onboarding_complete: false });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    w.setTime(Date.parse(w.settlement(r.ride).settle_due_at) + MIN);
    w.stripe.fail("refunds.create", "before", new StripeError("api_error", "Stripe 500", 500));
    await w.cron("cron-payout");
    await w.deliverWebhooks();
    const p0 = w.paymentOf(r.ride, r.riders[0]);
    expect(p0.settlement_refund_status).toBe("pending");
    w.stripe.dashboardRefund(p0.stripe_charge_id);
    await w.deliverWebhooks();
    w.stripe.completeOnboarding(acct);
    await w.deliverWebhooks();
    await settle(w, r, 24);
    const after = w.paymentOf(r.ride, r.riders[0]);
    expect(after.status).toBe("refunded");
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(after.settlement_refund_status).not.toBe("pending");
    expect(await committedSettlementCents(fakeSupabaseClient() as never)).toBe(0);
  });

  it("transferred payment: the ride does not stay in executing and the riders get their result mail", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    w.setTime(Date.parse(w.settlement(r.ride).settle_due_at) + MIN);
    // run 1 transfers rider 0's share while that rider's refund create fails
    w.stripe.fail("refunds.create", "before", new StripeError("api_error", "Stripe 500", 500));
    await w.cron("cron-payout");
    await w.deliverWebhooks();
    const p0 = w.paymentOf(r.ride, r.riders[0]);
    expect(p0.settlement_refund_status).toBe("pending");
    w.stripe.dashboardRefund(p0.stripe_charge_id);
    await w.deliverWebhooks();
    await settle(w, r, 24);
    const after = w.paymentOf(r.ride, r.riders[0]);
    expect(after.settlement_refund_status).toBe("not_needed_refunded");
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(await committedSettlementCents(fakeSupabaseClient() as never)).toBe(0);
    await w.processMail();
    const resultMails = w.db.all("email_send_log", (x) => x.template_name === "settlement_result_rider" && x.status === "sent");
    expect(resultMails.length).toBeGreaterThanOrEqual(r.riders.length - 1);
  });
});

describe("M4: the ride being decided is not its own earlier no-receipt case", () => {
  async function noReceiptApproved(): Promise<{ r: RideSetup; first: number }> {
    const r = await receiptRide(w);
    await w.advanceWithCrons(72 * 3_600_000, 10);
    expect(w.settlement(r.ride).status).toBe("no_receipt_hold");
    await w.ok("attest-ride", r.riders[1], { ride_group_id: r.ride, ride_happened: "yes", in_cab_until_end: true });
    const s0 = w.settlement(r.ride);
    await w.ok("review-receipt", r.admin, { ride_group_id: r.ride, phase: "decide", decision: "settle_no_receipt", expected_version: s0.version });
    const first = w.settlement(r.ride).counted_amount_cents;
    expect(first).toBe(13000); // Kiel fare_low, no earlier case
    return { r, first };
  }

  it("reopen and approve again keeps 100 % of F_nr", async () => {
    const { r, first } = await noReceiptApproved();
    const s1 = w.settlement(r.ride);
    await w.ok("review-receipt", r.admin, { ride_group_id: r.ride, phase: "decide", decision: "reopen", expected_version: s1.version });
    const s2 = w.settlement(r.ride);
    await w.ok("review-receipt", r.admin, { ride_group_id: r.ride, phase: "decide", decision: "settle_no_receipt", expected_version: s2.version });
    expect(w.settlement(r.ride).counted_amount_cents).toBe(first);
  });

  it("a rider objection and the admin's new decision keep 100 % of F_nr", async () => {
    const { r, first } = await noReceiptApproved();
    await w.processMail();
    await w.ok("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong", seen_amount_cents: 12000 });
    const objection = w.db.one("receipt_objections", (o) => o.ride_group_id === r.ride);
    const s = w.settlement(r.ride);
    await w.ok("review-receipt", r.admin, {
      ride_group_id: r.ride, phase: "decide", decision: "settle_no_receipt", expected_version: s.version,
      objections: [{ id: objection.id, outcome: "rejected" }],
    });
    expect(w.settlement(r.ride).counted_amount_cents).toBe(first);
  });

  it("a real earlier no-receipt ride of the same initiator still gives 80 %", async () => {
    const { r } = await noReceiptApproved();
    const signals = await fakeSupabaseClient().rpc("initiator_signals", { p_user: r.initiator, p_exclude_ride: "another-ride" });
    expect((signals.data as { no_receipt_180d: number }).no_receipt_180d).toBe(1);
    const own = await fakeSupabaseClient().rpc("initiator_signals", { p_user: r.initiator, p_exclude_ride: r.ride });
    expect((own.data as { no_receipt_180d: number }).no_receipt_180d).toBe(0);
  });
});

describe("M2/S4: a takeover racing the void of a lapsed window", () => {
  async function initiatorNeeded() {
    const r = await receiptRide(w, { stopAt: "booked" });
    await w.ok("cancel-ride", r.initiator, { ride_group_id: r.ride });
    await w.deliverWebhooks();
    expect(w.ride(r.ride).status).toBe("initiator_needed");
    const taker = r.riders[0];
    w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === taker), { stripe_connect_account_id: "acct_taker", stripe_connect_onboarding_complete: true });
    w.stripe.addAccount("acct_taker", true);
    return { r, taker };
  }
  const claim = (rideId: string, taker: string) => () => {
    const g = w.ride(rideId);
    w.db.updateRows("ride_groups", [g], { initiator_id: taker, status: "open", takeover_deadline: null });
  };

  it("a claim that commits before the void keeps the settlement: the ride goes on and settles", async () => {
    const { r, taker } = await initiatorNeeded();
    w.setTime(Date.parse(w.ride(r.ride).takeover_deadline) + 30_000);
    w.db.beforeNext("rpc:settlement_transition", "call", claim(r.ride, taker));
    await w.cron("cron-lock-rides");
    expect(w.settlement(r.ride).status).toBe("pending_ride");
    expect(w.ride(r.ride).status).toBe("open");
    const fin = await w.call("takeover-initiator", taker, { ride_group_id: r.ride, receipt_duty_accepted: true, accepted_terms_version: "receipt-1" });
    expect(fin.status).toBe(200);
    const r2: RideSetup = { ...r, initiator: taker, riders: r.riders.slice(1), persons: [1, 1] };
    const dep = Date.parse(w.ride(r.ride).departure_at);
    await w.advanceWithCrons(dep + 3_600_000 - Date.now(), 30);
    expect(w.settlement(r.ride).status).toBe("awaiting_receipt");
    await uploadAndSubmit(w, r2, { total: 15000 });
    expect(w.settlement(r.ride).status).not.toBe("void");
  }, 60_000);

  it("a claim that lands between the void and the dissolve gives the ride back and the next run dissolves it", async () => {
    const { r, taker } = await initiatorNeeded();
    w.setTime(Date.parse(w.ride(r.ride).takeover_deadline) + 30_000);
    // after the void RPC, before dissolveRide reads the ride
    w.db.beforeNext("rpc:settlement_transition", "call", () => {
      w.db.beforeNext("ride_groups", "select", claim(r.ride, taker));
    });
    await w.cron("cron-lock-rides");
    expect(w.settlement(r.ride).status).toBe("void");
    expect(w.ride(r.ride).status).toBe("open"); // dissolve refused, admin alerted
    await w.processMail();
    expect(w.adminMails().some((m) => /aufgelöst, die Fahrt selbst aber nicht/.test(m.text))).toBe(true);
    // the taker's own request finishes on the resume path and gives the ride back
    const fin = await w.call("takeover-initiator", taker, { ride_group_id: r.ride, receipt_duty_accepted: true, accepted_terms_version: "receipt-1" });
    expect(fin.status).toBe(409);
    expect(fin.body.error).toBe("takeover_expired");
    expect(w.ride(r.ride).status).toBe("initiator_needed");
    w.setTime(Date.now() + 10 * MIN);
    await w.cron("cron-lock-rides");
    await w.deliverWebhooks();
    expect(w.ride(r.ride).status).toBe("cancelled");
    const held = w.db.all("payments", (p) => p.ride_group_id === r.ride && ["paid", "retained"].includes(p.status));
    expect(held).toEqual([]);
  }, 60_000);

  it("takeover-initiator refuses a ride whose settlement is already void", async () => {
    const { r, taker } = await initiatorNeeded();
    const s = w.settlement(r.ride);
    await w.db.rpc("settlement_transition", { p_ride: r.ride, p_from: [s.status], p_to: "void", p_patch: {}, p_actor_kind: "cron" });
    const res = await w.call("takeover-initiator", taker, { ride_group_id: r.ride, receipt_duty_accepted: true, accepted_terms_version: "receipt-1" });
    expect(res.status).toBe(409);
    expect(w.ride(r.ride).status).toBe("initiator_needed");
  });

  it("the void refuses a ride that left the expected statuses (SQL guard mirror)", async () => {
    const { r } = await initiatorNeeded();
    w.db.updateRows("ride_groups", [w.ride(r.ride)], { status: "open" });
    const s = w.settlement(r.ride);
    const res = await w.db.rpc("settlement_transition", {
      p_ride: r.ride, p_from: [s.status], p_to: "void", p_patch: {}, p_actor_kind: "cron", p_ride_statuses: ["initiator_needed", "cancelled"],
    });
    expect(res.data).toMatchObject({ applied: false, reason: "ride_status_mismatch", ride_status: "open" });
    expect(w.settlement(r.ride).status).toBe(s.status);
  });
});

describe("S6: an admin dissolve on an old version loses against a concurrent approval", () => {
  it("returns version_conflict and voids nothing", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindRead(w, r, { amount: 15000 });
    const s = w.settlement(r.ride);
    expect(["in_review", "escalated"]).toContain(s.status);
    // Admin A's approval commits while admin B's dissolve (read at the same version) runs
    w.db.beforeNext("rpc:settlement_transition", "call", () => {
      w.db.transition({
        p_ride: r.ride, p_from: [s.status], p_to: "approved", p_actor_kind: "admin",
        p_patch: { decision: "approve", approved_amount_cents: 15000, counted_amount_cents: 15000, decided_by_kind: "admin" },
      });
    });
    const res = await w.call("review-receipt", r.admin, { ride_group_id: r.ride, phase: "decide", decision: "dissolve", expected_version: s.version });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("version_conflict");
    expect(w.settlement(r.ride).status).toBe("approved");
    expect(w.ride(r.ride).status).toBe("locked");
  });
});
