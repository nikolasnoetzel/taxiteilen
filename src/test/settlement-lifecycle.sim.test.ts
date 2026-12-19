// Receipt settlement lifecycle simulation (spec J.2): the real edge functions
// (create-ride, join-ride, stripe-webhook, cron-lock-rides, cron-settlement,
// submit-receipt, review-receipt, attest-ride, object-receipt, cron-payout,
// process-email-queue, ...) run end to end against an in-memory Postgres
// (settlement-sim/mem-db.ts, mirrors the migrations' RPCs, triggers and
// constraints) and a Stripe simulator (settlement-sim/stripe-sim.ts) under a
// simulated clock. Every ride ends in a terminal state of B.1 (settled or
// void) and is checked against the money identities of A.4 and C.7.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { World } from "./settlement-sim/world";
import {
  blindRead, blindReadAndApprove, checkMoney, decide, HOUR, MIN, receiptRide, type RideSetup, settle, uploadAndSubmit,
} from "./settlement-sim/scenario";
import { finalCharge, finalSeatShare } from "@/lib/settlement";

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

describe("J.2 #1 happy path at 150 €, manual review with blind read", () => {
  it("refunds 3 x 4,31 €, transfers 3 x 37,50 €, refunds before transfers, settled", async () => {
    const r = await receiptRide(w, { riders: [1, 1, 1] });
    await uploadAndSubmit(w, r, { total: 15000 });
    expect(w.settlement(r.ride).status).toBe("in_review");
    await blindReadAndApprove(w, r, { amount: 15000 });
    expect(w.settlement(r.ride).status).toBe("approved");
    await settle(w, r);
    const s = w.settlement(r.ride);
    expect(s.status).toBe("settled");
    for (const rider of r.riders) {
      const p = w.paymentOf(r.ride, rider);
      expect(p.amount_cents).toBe(4744);
      expect(p.settlement_refund_cents).toBe(431);
      expect(p.settlement_refund_status).toBe("succeeded");
      expect(p.final_share_cents).toBe(3750);
    }
    expect(w.transfersOf(r.ride).map((t) => t.amount)).toEqual([3750, 3750, 3750]);
    expect(Date.parse(s.refunds_done_at)).toBeLessThanOrEqual(Date.parse(s.transfers_done_at));
    checkMoney(w, r);
  });
});

/** Every rider booking against A.4 with the final seat share f; refunds succeeded, transfers made. */
function expectRiders(r: RideSetup, seatShare: number) {
  for (const [i, rider] of r.riders.entries()) {
    const p = w.paymentOf(r.ride, rider);
    const want = finalCharge({ amountCents: p.amount_cents, seatShareCents: seatShare, persons: r.persons[i], feePct: 15 });
    expect({ share: p.final_share_cents, fee: p.final_fee_cents, refund: p.settlement_refund_cents })
      .toEqual({ share: want.final_share_cents, fee: want.final_fee_cents, refund: want.settlement_refund_cents });
    expect(p.status).toBe("transferred");
    expect(p.settlement_refund_status).toBe(want.settlement_refund_cents > 0 ? "succeeded" : "none");
  }
}
const sent = (template: string) => w.db.all("email_send_log", (x) => x.template_name === template && x.status === "sent");

describe("J.2 #2 other amounts", () => {
  it("120 €: every rider gets 12,94 € back, the initiator 3 x 30,00 €", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 12000 });
    await blindReadAndApprove(w, r, { amount: 12000 });
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    for (const rider of r.riders) expect(w.paymentOf(r.ride, rider).settlement_refund_cents).toBe(1294);
    expectRiders(r, 3000);
    expect(w.transfersOf(r.ride).map((t) => t.amount)).toEqual([3000, 3000, 3000]);
    checkMoney(w, r);
  });

  it("163 € in rules mode waits for a witness, the witness confirms the notice, the rules approve (0,58 € back)", async () => {
    await w.setConfig("review_mode", "rules");
    await w.setConfig("legal_gate_version", 1);
    await w.setConfig("rules_sample_pct", 0);
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 16300 });
    // above the Richtpreis: no auto approval without an unlinked witness (G.3)
    expect(w.settlement(r.ride).status).toBe("in_review");
    expect(w.settlement(r.ride).shown_amount_cents).toBe(16300);
    await w.advanceWithCrons(2 * HOUR, 30);
    expect(w.settlement(r.ride).status).toBe("in_review");
    const a = await w.ok("attest-ride", r.riders[0], { ride_group_id: r.ride, ride_happened: "yes", receipt_answer: "confirm", in_cab_until_end: true });
    expect(a.settlement_status).toBe("approved");
    const s = w.settlement(r.ride);
    expect([s.decision, s.decided_by_kind, s.counted_amount_cents]).toEqual(["approve", "rules", 16300]);
    expect(w.db.all("receipt_reviews", (x) => x.kind === "rules" && x.decided_by === "rules" && x.decision === "approve")).toHaveLength(1);
    await w.processMail();
    expect(sent("receipt_submitted_initiator").length).toBeGreaterThanOrEqual(1);
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    for (const rider of r.riders) expect(w.paymentOf(r.ride, rider).settlement_refund_cents).toBe(58);
    expectRiders(r, 4075);
    checkMoney(w, r);
  });

  it("163 € in manual mode: a witness confirmation alone never approves", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 16300 });
    const a = await w.ok("attest-ride", r.riders[0], { ride_group_id: r.ride, ride_happened: "yes", receipt_answer: "confirm" });
    expect(a.settlement_status).toBe("in_review");
    expect(w.settlement(r.ride).decision ?? null).toBeNull();
    expect(w.settlement(r.ride).status).toBe("in_review");
  });

  it("190 €: escalated (above the cap and implausible), admin approves capped at 165 €, nothing back (spec A table)", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 19000 });
    const s0 = w.settlement(r.ride);
    expect(s0.status).toBe("escalated");
    expect(s0.escalation_reasons).toContain("amount_within_cap");
    await blindReadAndApprove(w, r, { amount: 19000 }, "approve_capped");
    expect(w.settlement(r.ride).counted_amount_cents).toBe(16500);
    expect(sent("settlement_capped_initiator")).toHaveLength(1);
    await settle(w, r);
    for (const rider of r.riders) expect(w.paymentOf(r.ride, rider).settlement_refund_cents).toBe(0);
    expectRiders(r, 4125);
    expect(w.transfersOf(r.ride).reduce((a, t) => a + t.amount, 0)).toBe(12375);
    checkMoney(w, r);
  });

  it("N.2: 168 € is only above the cap, the rule caps it at 165 € in manual mode without an admin", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 16800 });
    const s = w.settlement(r.ride);
    expect([s.status, s.decision, s.decided_by_kind, s.counted_amount_cents]).toEqual(["approved", "approve_capped", "rules", 16500]);
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    expectRiders(r, 4125);
    checkMoney(w, r);
  });
});

describe("J.2 #6 no receipt", () => {
  async function toHold(): Promise<RideSetup> {
    const r = await receiptRide(w);
    await w.advanceWithCrons(72 * HOUR, 10);
    expect(w.settlement(r.ride).status).toBe("no_receipt_hold");
    return r;
  }

  it("reminders go out exactly once over 10-minute runs, the hold starts at 72 h", async () => {
    const r = await toHold();
    const ina = w.mailsTo(r.initiator).map((m) => m.subject);
    expect(sent("receipt_nudge")).toHaveLength(1);
    const reminders = w.db.all("email_send_log", (x) => /reminder/.test(x.template_name) && x.status === "sent");
    expect(reminders).toHaveLength(2);
    expect(new Set(ina).size).toBe(ina.length);
    const s = w.settlement(r.ride);
    expect(Date.parse(s.hold_started_at)).toBeGreaterThanOrEqual(Date.parse(r.departure) + 72 * HOUR);
  });

  it("a witness says the ride happened: the backstop settles at F_nr = min(R, fare_low) after 120 h", async () => {
    const r = await toHold();
    await w.ok("attest-ride", r.riders[1], { ride_group_id: r.ride, ride_happened: "yes", in_cab_until_end: true });
    await w.advanceWithCrons(119 * HOUR, 30);
    expect(w.settlement(r.ride).status).toBe("no_receipt_hold");
    await w.advanceWithCrons(2 * HOUR, 30);
    const s = w.settlement(r.ride);
    expect([s.decision, s.decided_by_kind, s.counted_amount_cents]).toEqual(["settle_no_receipt", "backstop", 13000]);
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    expectRiders(r, finalSeatShare(13000, 4));
    checkMoney(w, r);
  });

  it("nobody attests: the backstop dissolves the ride, every rider gets the full amount back (void)", async () => {
    const r = await toHold();
    await settle(w, r, 130);
    const s = w.settlement(r.ride);
    expect(s.status).toBe("void");
    expect(w.ride(r.ride).status).not.toBe("completed");
    for (const rider of r.riders) {
      const p = w.paymentOf(r.ride, rider);
      expect(p.status).toBe("refunded");
      expect(w.stripe.chargeOf(p.stripe_payment_intent_id ?? p.stripe_charge_id)?.amount_refunded ?? w.stripe.charges_.get(p.stripe_charge_id)!.amount_refunded).toBe(p.amount_cents);
    }
    expect(w.transfersOf(r.ride)).toHaveLength(0);
    checkMoney(w, r);
  });

  it("a late upload during the hold escalates and is approved at most at R", async () => {
    const r = await toHold();
    await w.ok("submit-receipt", r.initiator, (await import("./settlement-sim/scenario")).receiptBody(w, r, { total: 16000 }));
    await w.processMail();
    const s0 = w.settlement(r.ride);
    expect(s0.status).toBe("escalated");
    await blindReadAndApprove(w, r, { amount: 16000 });
    expect(w.settlement(r.ride).counted_amount_cents).toBe(15000);
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    expectRiders(r, 3750);
    checkMoney(w, r);
  });

  it("\"kein Beleg\" declared: escalated at once", async () => {
    const r = await receiptRide(w);
    w.advance(3 * HOUR);
    await w.ok("declare-no-receipt", r.initiator, { ride_group_id: r.ride, reason: "driver_no_receipt" });
    await w.processMail();
    const s = w.settlement(r.ride);
    expect(s.status).toBe("escalated");
    expect(w.adminMails().length).toBeGreaterThan(0);
  });
});

describe("B.1 terminal state void before departure", () => {
  it("the initiator cancels the locked ride: settlement void first, every rider fully refunded", async () => {
    const r = await receiptRide(w, { stopAt: "locked" });
    await w.ok("cancel-ride", r.initiator, { ride_group_id: r.ride });
    await w.deliverWebhooks();
    expect(w.settlement(r.ride).status).toBe("void");
    for (const rider of r.riders) expect(w.paymentOf(r.ride, rider).status).toBe("refunded");
    await w.advanceWithCrons(80 * HOUR, 60);
    expect(w.settlement(r.ride).status).toBe("void");
    expect(w.transfersOf(r.ride)).toHaveLength(0);
    checkMoney(w, r);
  });

  it("the admin dissolves after the receipt: void, full refunds, no transfer", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindRead(w, r, { amount: 15000 });
    await decide(w, r, "dissolve", { reason_code: "ride_not_happened" });
    await w.deliverWebhooks();
    expect(w.settlement(r.ride).status).toBe("void");
    await w.advanceWithCrons(80 * HOUR, 60);
    for (const rider of r.riders) expect(w.paymentOf(r.ride, rider).status).toBe("refunded");
    expect(w.transfersOf(r.ride)).toHaveLength(0);
    checkMoney(w, r);
  });
});

describe("J.2 #3 mixed ride", () => {
  it("2-person booking no-show, P1 cancel refilled, late cancel retained: each booking settles by A.4", async () => {
    const r = await receiptRide(w, { riders: [2, 1], stopAt: "booked" });
    const [anna, ben] = r.riders;
    // P1: Ben cancels 46 h before departure, full refund, his seat is sold again before the lock
    await w.ok("cancel-membership", ben, { ride_group_id: r.ride });
    await w.deliverWebhooks();
    expect(w.paymentOf(r.ride, ben).status).toBe("refunded");
    const cleo = w.user("Cleo", { terms: true });
    await w.joinAndPay(r.ride, cleo, 1);
    const { lock, depart } = await import("./settlement-sim/scenario");
    await lock(w, r);
    // late cancel after the lock: retained, no resale
    await w.ok("cancel-membership", cleo, { ride_group_id: r.ride });
    expect(w.membershipOf(r.ride, cleo).status).toBe("cancelled_late");
    expect(w.paymentOf(r.ride, cleo).status).not.toBe("refunded");
    await depart(w, r);
    await w.ok("mark-no-show", r.initiator, { ride_group_id: r.ride, rider_user_id: anna });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    const a = w.paymentOf(r.ride, anna);
    const c = w.paymentOf(r.ride, cleo);
    expect([a.amount_cents, a.final_share_cents, a.final_fee_cents, a.settlement_refund_cents]).toEqual([9488, 7500, 1125, 863]);
    expect([c.amount_cents, c.final_share_cents, c.settlement_refund_cents]).toEqual([4744, 3750, 431]);
    expect(w.paymentOf(r.ride, ben).final_share_cents ?? null).toBeNull();
    expect(w.transfersOf(r.ride).map((t) => t.amount).sort()).toEqual([3750, 7500]);
    checkMoney(w, { ...r, riders: [anna, cleo], persons: [2, 1] });
  });
});

describe("J.2 #4 resale", () => {
  it("late cancel + resale: the canceller keeps only the fee, transfers stay at 3 x 37,50 €", async () => {
    const r = await receiptRide(w, { stopAt: "locked" });
    const ben = r.riders[1];
    await w.ok("cancel-membership", ben, { ride_group_id: r.ride });
    const dora = w.user("Dora", { terms: true });
    await w.joinAndPay(r.ride, dora, 1);
    const { depart } = await import("./settlement-sim/scenario");
    await depart(w, r);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    const b = w.paymentOf(r.ride, ben);
    expect([b.resold_persons, b.final_share_cents, b.final_fee_cents, b.settlement_refund_cents]).toEqual([1, 0, 563, 4181]);
    for (const x of [r.riders[0], r.riders[2], dora]) expect(w.paymentOf(r.ride, x).settlement_refund_cents).toBe(431);
    const transfers = w.transfersOf(r.ride).map((t) => t.amount);
    expect(transfers.reduce((s, t) => s + t, 0)).toBe(11250);
    checkMoney(w, { ...r, riders: [r.riders[0], ben, r.riders[2], dora], persons: [1, 1, 1, 1] });
  });

  it("double late cancel + double resale: both cancellers get k = 1, transfers never exceed f x K", async () => {
    const r = await receiptRide(w, { stopAt: "locked" });
    const [, ben, cem] = r.riders;
    await w.ok("cancel-membership", ben, { ride_group_id: r.ride });
    const dora = w.user("Dora", { terms: true });
    await w.joinAndPay(r.ride, dora, 1);
    w.advance(30 * MIN);
    await w.ok("cancel-membership", cem, { ride_group_id: r.ride });
    const emil = w.user("Emil", { terms: true });
    await w.joinAndPay(r.ride, emil, 1);
    const { depart } = await import("./settlement-sim/scenario");
    await depart(w, r);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r);
    for (const x of [ben, cem]) {
      const p = w.paymentOf(r.ride, x);
      expect([p.resold_persons, p.final_share_cents, p.settlement_refund_cents]).toEqual([1, 0, 4181]);
    }
    expect(w.transfersOf(r.ride).reduce((s, t) => s + t.amount, 0)).toBe(11250);
    checkMoney(w, { ...r, riders: [r.riders[0], ben, cem, dora, emil], persons: [1, 1, 1, 1, 1] });
  });
});

/** A fixed-price ride with the flag off, through the real create/join/pay/lock/payout path. */
async function fixedRide(o: { resale?: boolean } = {}) {
  const ina = w.user("Ina", { connect: "ready" });
  const created = await w.ok("create-ride", ina, {
    route_id: World.KIEL, direction: "to_hub", departure_at: "2026-12-16T06:00:00.000Z", seats_total: 4, num_persons: 1,
    rides_along: true,
  });
  const ride = created.ride_group_id as string;
  const riders = [w.user("Rider1"), w.user("Rider2"), w.user("Rider3")];
  for (const x of riders) await w.joinAndPay(ride, x, 1);
  const r: RideSetup = { ride, initiator: ina, riders, admin: "", departure: "2026-12-16T06:00:00.000Z", persons: [1, 1, 1] };
  const { lock } = await import("./settlement-sim/scenario");
  await lock(w, r);
  let dora: string | null = null;
  if (o.resale) {
    await w.ok("cancel-membership", riders[1], { ride_group_id: ride });
    dora = w.user("Dora");
    await w.joinAndPay(ride, dora, 1);
  }
  w.setTime(Date.parse(r.departure) + 10 * MIN);
  await w.advanceWithCrons(60 * HOUR, 30);
  return { r, dora };
}

describe("J.2 #14 fixed-price ride, flag off: today's behaviour", () => {
  it("one Checkout line, no settlement row, 43,13 € charged, 37,50 € per seat paid out after 48 h", async () => {
    const { r } = await fixedRide();
    expect(w.ride(r.ride).settlement_model).toBe("fixed");
    expect(w.db.all("ride_settlements", (s) => s.ride_group_id === r.ride)).toHaveLength(0);
    const sessions = [...w.stripe.sessions.values()].filter((s) => s.metadata.ride_group_id === r.ride);
    for (const s of sessions) {
      expect(s.params.line_items).toHaveLength(1);
      expect(s.metadata.settlement_model).toBeUndefined();
    }
    for (const x of r.riders) {
      const p = w.paymentOf(r.ride, x);
      expect([p.amount_cents, p.buffer_cents ?? 0, p.status, p.final_share_cents ?? null]).toEqual([4313, 0, "transferred", null]);
    }
    const transfers = w.transfersOf(r.ride);
    expect(transfers.map((t) => t.amount)).toEqual([3750, 3750, 3750]);
    expect(w.stripe.refundList.filter((x) => x.metadata?.kind === "settlement")).toHaveLength(0);
    expect(w.unexpectedFetches).toHaveLength(0);
  });

  it("late cancel + resale with fixed_resale_cap_enabled off: paid out as today (4 x 37,50 €)", async () => {
    const { r, dora } = await fixedRide({ resale: true });
    const ben = w.paymentOf(r.ride, r.riders[1]);
    expect(ben.status).toBe("transferred");
    expect(w.paymentOf(r.ride, dora!).status).toBe("transferred");
    expect(w.transfersOf(r.ride)).toHaveLength(4);
  });

  it("late cancel + resale with fixed_resale_cap_enabled on: the resold booking is fully refunded", async () => {
    await w.setConfig("fixed_resale_cap_enabled", true);
    const { r, dora } = await fixedRide({ resale: true });
    const ben = w.paymentOf(r.ride, r.riders[1]);
    expect(ben.status).toBe("refunded");
    expect(w.stripe.charges_.get(ben.stripe_charge_id)!.amount_refunded).toBe(4313);
    expect(w.paymentOf(r.ride, dora!).status).toBe("transferred");
    expect(w.transfersOf(r.ride).map((t) => t.amount)).toEqual([3750, 3750, 3750]);
  });
});

describe("J.2 #10 Connect account not ready", () => {
  it("refunds run, transfers wait, settled only after onboarding", async () => {
    const r = await receiptRide(w);
    const acct = w.db.one("profiles", (p) => p.user_id === r.initiator).stripe_connect_account_id;
    Object.assign(w.stripe.accounts_.get(acct)!, { payouts_enabled: false, capabilities: { transfers: "inactive" } });
    w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === r.initiator), { stripe_connect_onboarding_complete: false });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r, 100);
    const s = w.settlement(r.ride);
    expect(s.status).toBe("executing");
    expect(s.refunds_done_at).toBeTruthy();
    expect(s.transfers_done_at ?? null).toBeNull();
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).settlement_refund_status).toBe("succeeded");
    expect(w.transfersOf(r.ride)).toHaveLength(0);
    w.stripe.completeOnboarding(acct);
    await w.deliverWebhooks();
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("settled");
    expectRiders(r, 3750);
    checkMoney(w, r);
  });
});

describe("J.2 #11 takeover before departure", () => {
  it("the new initiator accepts the receipt duty, uploads and gets the payout", async () => {
    const r = await receiptRide(w, { stopAt: "booked" });
    await w.ok("cancel-ride", r.initiator, { ride_group_id: r.ride });
    await w.deliverWebhooks();
    expect(w.ride(r.ride).status).toBe("initiator_needed");
    const taker = r.riders[0];
    w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === taker), { stripe_connect_account_id: "acct_taker", stripe_connect_onboarding_complete: true });
    w.stripe.addAccount("acct_taker", true);
    const refused = await w.call("takeover-initiator", taker, { ride_group_id: r.ride });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    // AGB § 2 Abs. 5 (P22): without "Ich fahre selbst mit." nothing happens
    const noRidesAlong = await w.call("takeover-initiator", taker, { ride_group_id: r.ride, receipt_duty_accepted: true, accepted_terms_version: "receipt-1" });
    expect(noRidesAlong.status).toBe(400);
    expect(noRidesAlong.body.error).toBe("rides_along_required");
    expect(w.ride(r.ride).status).toBe("initiator_needed");
    await w.ok("takeover-initiator", taker, { ride_group_id: r.ride, rides_along: true, receipt_duty_accepted: true, accepted_terms_version: "receipt-1" });
    await w.deliverWebhooks();
    expect(w.ride(r.ride).initiator_id).toBe(taker);
    const r2: RideSetup = { ...r, initiator: taker, riders: r.riders.slice(1), persons: [1, 1] };
    const { lock, depart } = await import("./settlement-sim/scenario");
    await lock(w, r2);
    await depart(w, r2);
    await uploadAndSubmit(w, r2, { total: 15000 });
    await blindReadAndApprove(w, r2, { amount: 15000 });
    await settle(w, r2);
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(w.transfersOf(r.ride).every((t) => t.destination === "acct_taker")).toBe(true);
    checkMoney(w, r2);
  });
});

describe("J.2 #5 objections", () => {
  it("an objection in the window escalates; the admin rejects it and the ride settles as read", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    const res = await w.ok("object-receipt", r.riders[2], { ride_group_id: r.ride, reason_code: "amount_wrong", seen_amount_cents: 14000 });
    expect(res).toBeTruthy();
    expect(w.settlement(r.ride).status).toBe("escalated");
    const objection = w.db.one("receipt_objections", (o) => o.ride_group_id === r.ride);
    await settle(w, r, 72);
    expect(w.settlement(r.ride).status).toBe("escalated"); // no money moves while it is open
    expect(w.stripe.refundList).toHaveLength(0);
    await decide(w, r, "approve", { objections: [{ id: objection.id, outcome: "rejected" }] });
    expect(w.db.one("receipt_objections", (o) => o.id === objection.id).status).toBe("rejected");
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    expectRiders(r, 3750);
    checkMoney(w, r);
  });

  it("upheld with adjust: 140 € counted, every rider gets more back", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await w.ok("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong", seen_amount_cents: 14000 });
    const objection = w.db.one("receipt_objections", (o) => o.ride_group_id === r.ride);
    await blindRead(w, r, { amount: 14000 });
    await decide(w, r, "adjust", { amount_total_cents: 14000, reason_code: "objection_upheld", objections: [{ id: objection.id, outcome: "upheld" }] });
    expect(w.settlement(r.ride).counted_amount_cents).toBe(14000);
    await settle(w, r);
    expectRiders(r, 3500);
    checkMoney(w, r);
  });

  it("the admin raises the amount: new notice mail, new objection window", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 14000 });
    const first = { ...w.settlement(r.ride) };
    expect(first.shown_amount_cents).toBe(14000);
    w.advance(3 * HOUR);
    await blindRead(w, r, { amount: 15000 });
    const out = await decide(w, r, "adjust", { amount_total_cents: 15000, reason_code: "typo" });
    expect(out.new_objection_window).toBe(true);
    const s = w.settlement(r.ride);
    expect(s.shown_amount_cents).toBe(15000);
    expect(Date.parse(s.objection_deadline)).toBeGreaterThan(Date.parse(first.objection_deadline ?? r.departure));
    expect(Date.parse(s.objection_deadline)).toBeGreaterThanOrEqual(Date.parse(s.amount_notified_at) + 48 * HOUR);
    for (const x of r.riders) expect(w.mailsTo(x).length).toBeGreaterThanOrEqual(2);
    await settle(w, r);
    expectRiders(r, 3750);
  });

  it("a suspended objector is sent to the P8 path", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    w.db.insertRow("profile_settlement_private",
      { user_id: r.riders[0], objections_suspended_until: new Date(Date.now() + 30 * 24 * HOUR).toISOString() });
    const res = await w.call("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong" });
    expect([res.status, res.body.error]).toEqual([409, "objections_suspended"]);
    expect(w.settlement(r.ride).status).toBe("in_review");
    await w.ok("open-dispute", r.riders[0], { ride_group_id: r.ride, reason: "Der Betrag stimmt nicht." });
    expect(w.db.all("disputes", (d) => d.ride_group_id === r.ride && d.status === "open")).toHaveLength(1);
  });
});

describe("J.2 #8 P8 dispute during approved", () => {
  async function approvedWithDispute() {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await w.ok("open-dispute", r.riders[1], { ride_group_id: r.ride, reason: "Ich war gar nicht im Taxi." });
    const dispute = w.db.one("disputes", (d) => d.ride_group_id === r.ride);
    await settle(w, r, 96);
    expect(w.settlement(r.ride).status).toBe("approved"); // no execution while the case is open
    expect(w.stripe.refundList).toHaveLength(0);
    return { r, dispute };
  }

  it("resolved_refund: the reporter is fully refunded, the others settle", async () => {
    const { r, dispute } = await approvedWithDispute();
    await w.ok("resolve-dispute", r.admin, { dispute_id: dispute.id, resolution: "resolved_refund", note: "Belegt." });
    await w.deliverWebhooks();
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    const reporter = w.paymentOf(r.ride, r.riders[1]);
    expect(reporter.status).toBe("refunded");
    expect(w.stripe.charges_.get(reporter.stripe_charge_id)!.amount_refunded).toBe(reporter.amount_cents);
    for (const x of [r.riders[0], r.riders[2]]) expect(w.paymentOf(r.ride, x).status).toBe("transferred");
    checkMoney(w, r);
  });

  it("resolved_dissolve: void, full refunds", async () => {
    const { r, dispute } = await approvedWithDispute();
    await w.ok("resolve-dispute", r.admin, { dispute_id: dispute.id, resolution: "resolved_dissolve", note: "Fahrt fand nicht statt." });
    await w.deliverWebhooks();
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("void");
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).status).toBe("refunded");
    expect(w.transfersOf(r.ride)).toHaveLength(0);
    checkMoney(w, r);
  });
});

describe("J.2 #9 dashboard partial refund, then resolved_payout", () => {
  it("X is counted, no new case, the platform absorbs, the transfer goes without source_transaction", async () => {
    const r = await receiptRide(w);
    const p0 = w.paymentOf(r.ride, r.riders[0]);
    w.stripe.dashboardRefund(p0.stripe_charge_id, 1000);
    await w.deliverWebhooks();
    const cases = () => w.db.all("disputes", (d) => d.ride_group_id === r.ride);
    expect(cases()).toHaveLength(1);
    await w.ok("resolve-dispute", r.admin, { dispute_id: cases()[0].id, resolution: "resolved_payout", note: "Kulanz." });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(cases()).toHaveLength(1);
    const p = w.paymentOf(r.ride, r.riders[0]);
    // gap 431 < X 1000: no settlement refund, the platform absorbs 569
    expect([p.prior_refunded_cents, p.settlement_refund_cents, p.platform_absorbed_cents, p.final_share_cents]).toEqual([1000, 0, 569, 3750]);
    const t = w.stripe.transferList.find((x) => x.metadata.payment_id === p.id)!;
    expect(t.amount).toBe(3750);
    expect(t.source_transaction ?? null).toBeNull();
    checkMoney(w, r);
  });
});

describe("J.2 #12 fraud and correction", () => {
  it("receipt_fraud strike blocks the initiator, other settlements escalate", async () => {
    const r1 = await receiptRide(w);
    const r2 = await receiptRide(w, { initiator: r1.initiator, admin: r1.admin, departure: "2026-12-20T06:00:00.000Z", stopAt: "booked" });
    await uploadAndSubmit(w, r1, { total: 15000 });
    await blindRead(w, r1, { amount: 9000 });
    await decide(w, r1, "dissolve", { reason_code: "fraud", fraud_label: "inflated", strike_initiator: "receipt_fraud" });
    await w.deliverWebhooks();
    expect(w.settlement(r1.ride).status).toBe("void");
    expect(w.db.one("profiles", (p) => p.user_id === r1.initiator).blocked_at).toBeTruthy();
    const s2 = w.settlement(r2.ride);
    expect(s2.escalation_reasons).toContain("initiator_blocked");
    for (const x of r1.riders) expect(w.paymentOf(r1.ride, x).status).toBe("refunded");
    checkMoney(w, r1);
  });

  it("correction after settlement: refund kind=correction, receivable netted on the next transfer", async () => {
    const r1 = await receiptRide(w);
    await uploadAndSubmit(w, r1, { total: 15000 });
    await blindReadAndApprove(w, r1, { amount: 15000 });
    await settle(w, r1);
    expect(w.settlement(r1.ride).status).toBe("settled");
    const p = w.paymentOf(r1.ride, r1.riders[0]);
    await w.ok("settlement-correction", r1.admin, { payment_id: p.id, amount_cents: 500, reason_code: "duplicate_found" });
    await w.deliverWebhooks();
    const corr = w.stripe.refundList.filter((x) => x.metadata.kind === "correction");
    expect(corr.map((x) => [x.amount, x.metadata.payment_id])).toEqual([[500, p.id]]);
    expect(w.stripe.calls.some((c) => c.api === "refunds.create" && String(c.key).startsWith("correction-"))).toBe(true);
    expect(w.db.all("disputes", (d) => d.ride_group_id === r1.ride)).toHaveLength(0);
    const receivables = w.db.all("initiator_receivables", (x) => x.user_id === r1.initiator);
    expect(receivables.map((x) => x.amount_cents)).toEqual([500]);
    // the next ride of the same initiator nets the 5 € off the first transfer
    const r2 = await receiptRide(w, { initiator: r1.initiator, admin: r1.admin, departure: "2026-12-22T06:00:00.000Z" });
    await uploadAndSubmit(w, r2, { total: 15000 });
    await blindReadAndApprove(w, r2, { amount: 15000 });
    await settle(w, r2);
    expect(w.settlement(r2.ride).status).toBe("settled");
    expect(w.transfersOf(r2.ride).map((t) => t.amount).sort((a, b) => a - b)).toEqual([3250, 3750, 3750]);
    expect(w.db.one("initiator_receivables", (x) => x.user_id === r1.initiator).status).not.toBe("open");
    checkMoney(w, r2);
  });
});

describe("J.2 #13 two cabs, private extra, tip", () => {
  it("tip and private extra are not shared, both cabs add up", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 9000, tip: 500, secondTotal: 7000, privateExtra: 1000 });
    const s = w.settlement(r.ride);
    expect([s.trip_shape, s.declared_total_cents, s.declared_tip_cents, s.declared_private_extra_cents]).toEqual(["two_cabs", 16000, 500, 1000]);
    await blindRead(w, r, { amount: 9000, tip: 500 });
    await decide(w, r, "approve");
    expect(w.settlement(r.ride).counted_amount_cents).toBe(14500);
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    expectRiders(r, finalSeatShare(14500, 4));
    checkMoney(w, r);
  });
});

describe("J.2 #15 webhook classification (spec C.5)", () => {
  it("frozen, refunded, transfer waiting: own refunds open no case, a manual refund on top opens one for the difference, a full refund marks refunded", async () => {
    const r = await receiptRide(w);
    const acct = w.db.one("profiles", (p) => p.user_id === r.initiator).stripe_connect_account_id;
    Object.assign(w.stripe.accounts_.get(acct)!, { payouts_enabled: false, capabilities: { transfers: "inactive" } });
    w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === r.initiator), { stripe_connect_onboarding_complete: false });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r, 100);
    expect(w.settlement(r.ride).refunds_done_at).toBeTruthy();
    // every refund event delivered twice
    for (const e of [...w.stripe.delivered]) w.stripe.outbox.push(e);
    await w.deliverWebhooks();
    expect(w.db.all("disputes", (d) => d.ride_group_id === r.ride)).toHaveLength(0);
    const p = w.paymentOf(r.ride, r.riders[0]);
    w.stripe.dashboardRefund(p.stripe_charge_id, 700);
    await w.deliverWebhooks();
    const cases = w.db.all("disputes", (d) => d.ride_group_id === r.ride);
    expect(cases).toHaveLength(1);
    expect(String(cases[0].reason)).toMatch(/7,00/);
    const q = w.paymentOf(r.ride, r.riders[1]);
    w.stripe.dashboardRefund(q.stripe_charge_id);
    await w.deliverWebhooks();
    expect(w.paymentOf(r.ride, r.riders[1]).status).toBe("refunded");
  });

  it("transferred: our settlement refund opens no case, a manual refund on top is logged for the admin", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r);
    for (const e of [...w.stripe.delivered]) w.stripe.outbox.push(e);
    await w.deliverWebhooks();
    expect(w.db.all("disputes", (d) => d.ride_group_id === r.ride)).toHaveLength(0);
    const p = w.paymentOf(r.ride, r.riders[0]);
    w.stripe.dashboardRefund(p.stripe_charge_id, 700);
    await w.deliverWebhooks();
    expect(w.db.all("disputes", (d) => d.ride_group_id === r.ride)).toHaveLength(0);
    expect(w.logs.some((l) => /already-transferred/.test(l.text))).toBe(true);
    expect(w.paymentOf(r.ride, r.riders[0]).status).toBe("transferred");
  });
});

describe("J.2 #16 rider notice never sent", () => {
  it("DLQ: settle_due_at stays NULL, no money moves, the admin is alerted", async () => {
    const r = await receiptRide(w);
    for (const x of r.riders) w.mailFailures.push({ status: 500, to: w.emailOf(x), sticky: true });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r, 96);
    const s = w.settlement(r.ride);
    expect(s.status).toBe("approved");
    expect(s.rider_notified_at ?? null).toBeNull();
    expect(s.settle_due_at ?? null).toBeNull();
    expect(w.stripe.refundList).toHaveLength(0);
    expect(w.db.queues.transactional_emails_dlq?.length ?? w.db.all("email_send_log", (x) => x.status === "dlq").length).toBeGreaterThan(0);
    expect(w.adminMails().some((m) => /Mitfahrer|Benachrichtigung|Hinweis/.test(m.subject + m.text))).toBe(true);
  });
});

describe("J.2 #7 duplicates", () => {
  const failed = (ride: string) => {
    const rows = w.db.all("receipt_reviews", (x) => x.ride_group_id === ride).sort((a, b) => a.created_at.localeCompare(b.created_at));
    const last = rows[rows.length - 1];
    return (last.checks as Array<{ code: string; result: string }>).filter((c) => c.result === "fail").map((c) => c.code);
  };
  async function twoRides() {
    const r1 = await receiptRide(w, { stopAt: "booked" });
    const r2 = await receiptRide(w, {
      admin: r1.admin, initiator: w.user("Ole", { connect: "ready", terms: true }), departure: "2026-12-16T07:00:00.000Z", stopAt: "booked",
    });
    const { lock, depart } = await import("./settlement-sim/scenario");
    for (const r of [r1, r2]) await lock(w, r);
    for (const r of [r1, r2]) await depart(w, r);
    return { r1, r2 };
  }

  it("byte-identical photo on a second ride: duplicate_exact, escalated", async () => {
    const { r1, r2 } = await twoRides();
    await uploadAndSubmit(w, r1, { total: 15000, scene: "shared-receipt", shot: 1 });
    await uploadAndSubmit(w, r2, { total: 15000, scene: "shared-receipt", shot: 1 });
    expect(w.settlement(r2.ride).status).toBe("escalated");
    expect(w.settlement(r2.ride).escalation_reasons).toContain("duplicate_exact");
  });

  it("re-shot photo of the same receipt: only the soft duplicate_near hint, no escalation by itself", async () => {
    const { r1, r2 } = await twoRides();
    await uploadAndSubmit(w, r1, { total: 15000, scene: "shared-receipt", shot: 1 });
    await uploadAndSubmit(w, r2, { total: 15000, scene: "shared-receipt", shot: 2 });
    expect(w.settlement(r2.ride).status).toBe("in_review");
    expect(failed(r2.ride)).toContain("duplicate_near");
    expect(w.settlement(r2.ride).escalation_reasons).not.toContain("duplicate_near");
  });

  it("same TSE tuple read on a second ride: duplicate_content", async () => {
    const { r1, r2 } = await twoRides();
    const tse = { serial: "TSE-0815", tx_number: "4711", public_key_hash: "pk1", start: "2026-12-16T06:05:00Z", end: "2026-12-16T07:15:00Z" };
    await uploadAndSubmit(w, r1, { total: 15000, kind: "meter_print_tse" });
    await blindRead(w, r1, { amount: 15000, tse });
    await uploadAndSubmit(w, r2, { total: 15000, kind: "meter_print_tse" });
    await blindRead(w, r2, { amount: 15000, tse });
    expect(failed(r2.ride)).toContain("duplicate_content");
    // the earlier ride is named in the blind read record and in the admin alert
    const rec = w.db.all("receipt_reviews", (x) => x.ride_group_id === r2.ride && x.kind === "blind_read").pop()!;
    expect(rec.input_snapshot?.content_key_collision_with).toBe(r1.ride);
    await w.processMail();
    expect(w.adminMails().some((m) => m.text.includes(r1.ride))).toBe(true);
  });
});
