// Regression tests for the review findings fixed in "settlement: review fixes".
// Same harness as settlement-lifecycle.sim.test.ts: the real edge functions run
// against the in-memory Postgres mirror and the Stripe simulator.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { World, fakeSupabaseClient } from "./settlement-sim/world";
import { StripeError } from "./settlement-sim/stripe-sim";
import { blindRead, blindReadAndApprove, decide, MIN, receiptBody, receiptRide, type RideSetup, settle, uploadAndSubmit } from "./settlement-sim/scenario";
import { reservedPlatformCents } from "../../supabase/functions/_shared/platform-funds";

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
    expect(await reservedPlatformCents(fakeSupabaseClient() as never)).toBe(0);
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
    expect(await reservedPlatformCents(fakeSupabaseClient() as never)).toBe(0);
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
    const fin = await w.call("takeover-initiator", taker, { ride_group_id: r.ride, rides_along: true, receipt_duty_accepted: true, accepted_terms_version: "receipt-1" });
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
    const fin = await w.call("takeover-initiator", taker, { ride_group_id: r.ride, rides_along: true, receipt_duty_accepted: true, accepted_terms_version: "receipt-1" });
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
    const res = await w.call("takeover-initiator", taker, { ride_group_id: r.ride, rides_along: true, receipt_duty_accepted: true, accepted_terms_version: "receipt-1" });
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

describe("S1/S2: rider notices delivered late or from an older receipt", () => {
  const riderNotices = () => w.queued().filter((m) => m.notice && m.label === "receipt_submitted_rider");

  it("S1: an older notice with a lower figure delivered after the raised one neither lowers shown nor drops settle_due_at", async () => {
    const r = await receiptRide(w);
    if (Date.now() < Date.parse(r.departure) + 2 * 3_600_000) w.setTime(Date.parse(r.departure) + 2 * 3_600_000);
    await w.ok("submit-receipt", r.initiator, receiptBodyFor(r, 14000));
    const old = riderNotices()[0];
    expect(old.notice.shown_amount_cents).toBe(14000);
    await w.processMail();
    await blindRead(w, r, { amount: 15000 });
    await decide(w, r, "adjust", { amount_total_cents: 15000, reason_code: "typo" });
    const raised = { ...w.settlement(r.ride) };
    expect(raised.shown_amount_cents).toBe(15000);
    expect(raised.settle_due_at).toBeTruthy();
    // the old mail is retried and delivered now
    await w.db.rpc("enqueue_email", { queue_name: "transactional_emails", payload: old });
    await w.processMail();
    const after = w.settlement(r.ride);
    expect(after.shown_amount_cents).toBe(15000);
    expect(after.settle_due_at).toBe(raised.settle_due_at);
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
  });

  it("S2: a notice of a replaced receipt does not start the window for the new one", async () => {
    const r = await receiptRide(w);
    if (Date.now() < Date.parse(r.departure) + 2 * 3_600_000) w.setTime(Date.parse(r.departure) + 2 * 3_600_000);
    await w.ok("submit-receipt", r.initiator, receiptBodyFor(r, 16000));
    const first = { ...w.settlement(r.ride) };
    const oldNotices = riderNotices();
    expect(oldNotices.length).toBeGreaterThan(0);
    // the replacement comes in before process-email-queue drained the first notices
    await w.ok("submit-receipt", r.initiator, receiptBodyFor(r, 15000, "b"));
    const replaced = { ...w.settlement(r.ride) };
    expect(replaced.notice_generation).toBe((first.notice_generation ?? 0) + 1);
    for (const m of oldNotices) expect(m.notice.generation).toBe(first.notice_generation ?? 0);
    await w.processMail();
    const s = w.settlement(r.ride);
    expect(s.shown_amount_cents).not.toBe(16000);
    const staleEvents = w.db.all("settlement_events", (e) => e.ride_group_id === r.ride && e.kind === "notice_sent" &&
      e.payload?.shown_amount_cents === 16000 && Date.parse(e.created_at) >= Date.parse(replaced.updated_at));
    expect(staleEvents).toEqual([]);
  });

  function receiptBodyFor(r: RideSetup, total: number, scene = "a") {
    return receiptBody(w, r, { total, scene });
  }
});

describe("S5: a refused backstop writes no review row per tick and alerts once", () => {
  it("open objection carried into the hold", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await w.ok("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong", seen_amount_cents: 12000 });
    await decide(w, r, "resubmit", { reason_code: "unreadable" });
    expect(w.settlement(r.ride).status).toBe("resubmit_requested");
    expect(w.db.all("receipt_objections", (o) => o.ride_group_id === r.ride && o.status === "open")).toHaveLength(1);
    await w.advanceWithCrons(50 * 3_600_000, 30);
    expect(w.settlement(r.ride).status).toBe("no_receipt_hold");
    await w.ok("attest-ride", r.riders[1], { ride_group_id: r.ride, ride_happened: "yes", in_cab_until_end: true });
    const backstopAt = Date.parse(w.settlement(r.ride).hold_backstop_at);
    w.setTime(backstopAt + 60_000);
    await w.advanceWithCrons(3 * 3_600_000, 10, ["cron-settlement"]);
    expect(w.settlement(r.ride).status).toBe("no_receipt_hold");
    expect(w.db.all("receipt_reviews", (x) => x.ride_group_id === r.ride && x.kind === "backstop")).toEqual([]);
    await w.processMail();
    const alerts = w.adminMails().filter((m) => /Regel nach 5 Tagen ohne Beleg/.test(m.text));
    expect(alerts).toHaveLength(1);
  }, 60_000);
});

describe("X8: an admin never reviews or corrects a ride they are on", () => {
  it("refuses the initiator-admin in every review phase and logs the refusal", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    w.db.all("profiles", (p) => p.user_id === r.initiator)[0].is_admin = true;
    const s = w.settlement(r.ride);
    const rc = w.db.all("receipts", (x) => x.ride_group_id === r.ride && x.status === "active")[0];
    const read = await w.call("review-receipt", r.initiator, {
      ride_group_id: r.ride, phase: "blind_read",
      blind_read: { receipt_id: rc.id, amount_total_cents: 15000, tip_cents: 0, receipt_datetime: new Date(Date.parse(r.departure) + 70 * MIN).toISOString(), company: "Taxi Kiel", taxi_number: "17", receipt_kind: rc.declared_kind, tse: null },
    });
    expect(read.status).toBe(403);
    expect(read.body.error).toBe("conflict_of_interest");
    const approve = await w.call("review-receipt", r.initiator, { ride_group_id: r.ride, phase: "decide", decision: "approve", expected_version: s.version });
    expect(approve.status).toBe(403);
    expect(approve.body.error).toBe("conflict_of_interest");
    expect(w.settlement(r.ride).status).toBe(s.status);
    expect(w.settlement(r.ride).version).toBe(s.version);
    const events = w.db.all("settlement_events", (e) => e.ride_group_id === r.ride && e.kind === "access_refused");
    expect(events.map((e) => e.payload.action)).toEqual(["blind_read", "decide"]);

    // An uninvolved admin still decides as before.
    await blindReadAndApprove(w, r, { amount: 15000 });
    expect(w.settlement(r.ride).status).toBe("approved");
  });

  it("refuses a correction by an admin who rode along", async () => {
    const r = await settledRide();
    w.db.all("profiles", (p) => p.user_id === r.riders[1])[0].is_admin = true;
    const p = w.paymentOf(r.ride, r.riders[0]);
    const res = await w.call("settlement-correction", r.riders[1], { payment_id: p.id, amount_cents: 500, reason_code: "other" });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("conflict_of_interest");
    expect(w.db.all("settlement_corrections", (c) => c.payment_id === p.id)).toEqual([]);
    expect(correctionRefunds()).toEqual([]);
  });
});

describe("X5: uploads are checked against storage.objects.owner, not the list() result", () => {
  it("a rider cannot attach another rider's meter photo", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    const path = `${r.ride}/witness/${w.db.uuid()}.jpg`;
    w.upload("receipts", path, new Uint8Array([1, 2, 3]), r.riders[0]);
    const foreign = await w.call("attest-ride", r.riders[1], { ride_group_id: r.ride, meter_photo_path: path });
    expect(foreign.status).toBe(400);
    expect(foreign.body.error).toBe("receipt_file_missing");
    const own = await w.call("attest-ride", r.riders[0], { ride_group_id: r.ride, meter_photo_path: path });
    expect(own.status).toBe(200);
  });

  it("submit-receipt refuses a receipt file that the initiator did not upload", async () => {
    const r = await receiptRide(w);
    w.setTime(Date.parse(r.departure) + 2 * 60 * MIN);
    const body = receiptBody(w, r, { total: 15000 });
    const stored = w.db.storage.get(`receipts/${body.receipts[0].storage_path}`)!;
    stored.owner = r.riders[0];
    const res = await w.call("submit-receipt", r.initiator, body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("receipt_file_invalid");
    expect(w.db.all("receipts", (x) => x.ride_group_id === r.ride)).toEqual([]);
  });
});

describe("X9: retention clears the typed taxi number and old image fingerprints", () => {
  it("purges declared_taxi_number with the image, and phash after phash_lookback_days", async () => {
    const r = await settledRide();
    const [rc] = w.db.all("receipts", (x) => x.ride_group_id === r.ride);
    expect(rc.declared_taxi_number).toBe("17");
    expect(rc.phash).not.toBeNull();

    w.advance(181 * 24 * 60 * MIN);
    const first = await w.cron("cron-receipt-retention");
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ rides_purged: 1, errors: 0, phash_cleared: 0 });
    expect(rc).toMatchObject({ storage_path: null, declared_taxi_number: null });
    expect(rc.phash).not.toBeNull(); // still inside the 365-day duplicate window

    w.advance(185 * 24 * 60 * MIN);
    const second = await w.cron("cron-receipt-retention");
    expect(second.body).toMatchObject({ rides_purged: 0, phash_cleared: 1, errors: 0 });
    expect(rc.phash).toBeNull();
  });
});

describe("D2: the receipt duty reminder is not an optional reminder mail", () => {
  it("goes out under its own label, riders keep reminder_48h", async () => {
    const r = await receiptRide(w, { stopAt: "booked" });
    w.setTime(Date.parse(r.departure) - 47 * 60 * MIN);
    expect((await w.cron("cron-reminders")).status).toBe(200);
    await w.processMail();
    const labels = w.db.all("email_send_log", (l) => l.status === "sent" && /reminder/.test(l.template_name))
      .map((l) => l.template_name).sort();
    expect(labels).toEqual(["reminder_48h", "reminder_48h", "reminder_48h", "reminder_initiator_receipt"]);
  });
});
