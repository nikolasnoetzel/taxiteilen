// Review process after AGB receipt-2 (package B2), end to end through the real
// edge functions in the settlement simulation:
//   P21  admin-record-complaint: objections and reports that came by e-mail
//        hold the settlement like the ones from the app (§ 6 Abs. 6 and 7,
//        § 9 Abs. 1); deadlines count from the e-mail's arrival; while the
//        settlement executes an objection is taken as post_settlement and the
//        rest of the execution waits for the admin's decision.
//   Q3   a rider cannot cancel after the departure time (§ 8, the way is a
//        report under § 9).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { World } from "./settlement-sim/world";
import { blindReadAndApprove, checkMoney, decide, HOUR, MIN, receiptRide, settle, uploadAndSubmit } from "./settlement-sim/scenario";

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

const emailOf = (userId: string): string => w.db.one("profiles", (p) => p.user_id === userId).email;
const openObjections = (ride: string) => w.db.all("receipt_objections", (o) => o.ride_group_id === ride && o.status === "open");

describe("Q3: no cancellation after the departure time", () => {
  it("a paid rider gets ride_departed and keeps the seat; the way is a report", async () => {
    const r = await receiptRide(w);
    const res = await w.call("cancel-membership", r.riders[0], { ride_group_id: r.ride });
    expect([res.status, res.body.error]).toEqual([409, "ride_departed"]);
    expect(w.membershipOf(r.ride, r.riders[0]).status).toBe("active");
    await w.ok("open-dispute", r.riders[0], { ride_group_id: r.ride, reason: "Das Taxi kam nicht." });
  });

  it("before the departure a late cancellation still works", async () => {
    const r = await receiptRide(w, { stopAt: "locked" });
    await w.ok("cancel-membership", r.riders[0], { ride_group_id: r.ride });
    expect(w.membershipOf(r.ride, r.riders[0]).status).toBe("cancelled_late");
  });
});

describe("P21: objection by e-mail before the execution", () => {
  it("escalates like one from the app, also for a rider suspended in the app, and holds the money", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    // § 6 Abs. 7: the in-app suspension does not cover e-mails
    w.db.insertRow("profile_settlement_private",
      { user_id: r.riders[1], objections_suspended_until: new Date(Date.now() + 30 * 24 * HOUR).toISOString() });
    const res = await w.ok("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: `https://www.taxi-teilen.de/fahrt/${r.ride}`, email: emailOf(r.riders[1]).toUpperCase(),
      reason_code: "amount_wrong", note: "Laut E-Mail standen 140 Euro auf dem Taxameter.",
    });
    expect(res.phase).toBe("pre_settlement");
    expect(w.settlement(r.ride).status).toBe("escalated");
    expect(w.settlement(r.ride).escalation_reasons).toContain("objection_open");
    const objection = w.db.one("receipt_objections", (o) => o.ride_group_id === r.ride);
    expect([objection.user_id, objection.phase, objection.reason_code]).toEqual([r.riders[1], "pre_settlement", "amount_wrong"]);
    const event = w.db.all("settlement_events", (e) => e.ride_group_id === r.ride && e.kind === "objection").at(-1)!;
    expect([event.actor_kind, event.payload.channel]).toEqual(["admin", "email"]);
    const labels = w.queued().map((m) => m.label);
    expect(labels).toContain("objection_received");
    expect(labels).toContain("objection_initiator");

    // a second one for the same person is refused, the first stays
    const again = await w.call("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, user_id: r.riders[1], reason_code: "detour",
    });
    expect([again.status, again.body.error]).toEqual([409, "complaint_already_open"]);
    await settle(w, r, 72);
    expect(w.settlement(r.ride).status).toBe("escalated");
    expect(w.stripe.refundList).toHaveLength(0);

    await decide(w, r, "approve", { objections: [{ id: objection.id, outcome: "rejected" }] });
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
  });

  it("the deadline counts from the e-mail's arrival, not from the recording", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    const deadline = Date.parse(w.settlement(r.ride).objection_deadline);
    w.setTime(deadline + 30 * MIN); // recorded after the deadline, before the execution run
    const late = await w.call("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, user_id: r.riders[0], reason_code: "date_wrong",
      received_at: new Date(deadline + 5 * MIN).toISOString(),
    });
    expect([late.status, late.body.error]).toEqual([409, "complaint_window_closed"]);
    const future = await w.call("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, user_id: r.riders[0], reason_code: "date_wrong",
      received_at: new Date(Date.now() + 2 * HOUR).toISOString(),
    });
    expect([future.status, future.body.error]).toEqual([400, "complaint_received_in_future"]);
    const inTime = await w.ok("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, user_id: r.riders[0], reason_code: "date_wrong",
      received_at: new Date(deadline - HOUR).toISOString(),
    });
    expect(inTime.phase).toBe("pre_settlement");
    expect(w.settlement(r.ride).status).toBe("escalated");
  });

  it("only for people of the ride who paid; only admins", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    const stranger = await w.call("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, email: "jemand@example.org", reason_code: "other",
    });
    expect([stranger.status, stranger.body.error]).toEqual([404, "complaint_user_not_found"]);
    const initiator = await w.call("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, user_id: r.initiator, reason_code: "other",
    });
    expect([initiator.status, initiator.body.error]).toEqual([409, "complaint_not_a_member"]);
    const notAdmin = await w.call("admin-record-complaint", r.riders[0], {
      action: "objection", ride_group_id: r.ride, user_id: r.riders[1], reason_code: "other",
    });
    expect(notAdmin.status).toBe(403);
    expect(openObjections(r.ride)).toHaveLength(0);
  });
});

describe("P21: report by e-mail", () => {
  it("before the execution: an open user report that keeps the settlement from executing", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    const res = await w.ok("admin-record-complaint", r.admin, {
      action: "report", ride_group_id: r.ride, email: emailOf(r.riders[2]), reason: "Ich war gar nicht im Taxi.",
      received_at: new Date(Date.now() - HOUR).toISOString(),
    });
    const dispute = w.db.one("disputes", (d) => d.id === res.dispute_id);
    expect([dispute.raised_by, dispute.source, dispute.status]).toEqual([r.riders[2], "user", "open"]);
    expect(dispute.reason).toMatch(/^Per E-Mail \(Eingang .+\): Ich war gar nicht im Taxi\.$/);
    expect(w.queued().map((m) => m.label)).toContain("dispute_opened");
    await settle(w, r, 96);
    expect(w.settlement(r.ride).status).toBe("approved");
    expect(w.stripe.refundList).toHaveLength(0);
    const again = await w.call("open-dispute", r.riders[2], { ride_group_id: r.ride, reason: "Noch einmal." });
    expect([again.status, again.body.error]).toEqual([409, "dispute_already_open"]);
  });
});

describe("P21: objection by e-mail while the settlement executes", () => {
  async function executingRide() {
    const r = await receiptRide(w);
    const acct = w.db.one("profiles", (p) => p.user_id === r.initiator).stripe_connect_account_id;
    Object.assign(w.stripe.accounts_.get(acct)!, { payouts_enabled: false, capabilities: { transfers: "inactive" } });
    w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === r.initiator), { stripe_connect_onboarding_complete: false });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r, 100);
    expect(w.settlement(r.ride).status).toBe("executing");
    expect(w.transfersOf(r.ride)).toHaveLength(0);
    return { r, acct };
  }

  it("counts as post_settlement, the payout waits until the admin decides, then the ride settles", async () => {
    const { r, acct } = await executingRide();
    // the app does not take objections while executing (§ 6 Abs. 6: by e-mail)
    const inApp = await w.call("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong" });
    expect([inApp.status, inApp.body.error]).toEqual([409, "objection_window_closed"]);
    const res = await w.ok("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, user_id: r.riders[0], reason_code: "amount_wrong",
    });
    expect([res.phase, res.settlement_status]).toEqual(["post_settlement", "executing"]);
    // a report is no longer possible: the admin is sent to the objection
    const report = await w.call("admin-record-complaint", r.admin, {
      action: "report", ride_group_id: r.ride, user_id: r.riders[1], reason: "Fahrt fand nicht statt.",
    });
    expect([report.status, report.body.error]).toEqual([409, "complaint_use_objection"]);

    w.stripe.completeOnboarding(acct);
    await w.deliverWebhooks();
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("executing");
    expect(w.transfersOf(r.ride)).toHaveLength(0);

    const list = await w.ok("admin-record-complaint", r.admin, { action: "list" });
    expect(list.objections.map((o: { id: string }) => o.id)).toEqual([res.objection_id]);
    expect(list.objections[0].ride.settlement_status).toBe("executing");
    const noNote = await w.call("admin-record-complaint", r.admin, {
      action: "decide_objection", objection_id: res.objection_id, outcome: "rejected", note: "",
    });
    expect([noNote.status, noNote.body.error]).toEqual([400, "decision_note_required"]);
    await w.ok("admin-record-complaint", r.admin, {
      action: "decide_objection", objection_id: res.objection_id, outcome: "rejected", note: "Der Beleg passt zur Fahrt.",
    });
    expect(w.db.one("receipt_objections", (o) => o.id === res.objection_id).status).toBe("rejected");
    expect(w.queued().map((m) => m.label)).toContain("objection_decided");
    const twice = await w.call("admin-record-complaint", r.admin, {
      action: "decide_objection", objection_id: res.objection_id, outcome: "upheld", note: "Doch berechtigt.",
    });
    expect([twice.status, twice.body.error]).toEqual([409, "objection_not_open"]);

    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(w.transfersOf(r.ride)).toHaveLength(3);
  });

  it("upheld only once the refund is booked: the correction runs while executing and comes off that booking's transfer", async () => {
    const { r, acct } = await executingRide();
    const res = await w.ok("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, user_id: r.riders[0], reason_code: "amount_wrong",
    });
    // "upheld" would lift the hold on the transfers: refused until the refund is booked
    const early = await w.call("admin-record-complaint", r.admin, {
      action: "decide_objection", objection_id: res.objection_id, outcome: "upheld", note: "Der Beleg war zu hoch.",
    });
    expect([early.status, early.body.error]).toEqual([409, "objection_refund_first"]);
    expect(w.db.one("receipt_objections", (o) => o.id === res.objection_id).status).toBe("open");

    const p = w.paymentOf(r.ride, r.riders[0]);
    const refundedBefore = w.stripe.charges_.get(p.stripe_charge_id)!.amount_refunded;
    const corr = await w.ok("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 1000, reason_code: "objection_upheld_late" });
    expect(["pending", "succeeded"]).toContain(corr.status);
    await w.deliverWebhooks();
    expect(w.stripe.charges_.get(p.stripe_charge_id)!.amount_refunded).toBe(refundedBefore + 1000);
    // the receivable is netted against this booking's own transfer
    expect(w.db.all("receivable_recoveries", (x) => x.payment_id === p.id).map((x) => x.amount_cents)).toEqual([1000]);

    await w.ok("admin-record-complaint", r.admin, {
      action: "decide_objection", objection_id: res.objection_id, outcome: "upheld", note: "Der Beleg war zu hoch.",
    });
    expect(w.db.one("receipt_objections", (o) => o.id === res.objection_id).status).toBe("upheld");

    w.stripe.completeOnboarding(acct);
    await w.deliverWebhooks();
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("settled");
    const after = w.paymentOf(r.ride, r.riders[0]);
    const mine = w.stripe.transferList.filter((t) => t.metadata.payment_id === p.id && !t.reversed);
    expect(mine.reduce((a, t) => a + t.amount, 0)).toBe(after.final_share_cents - 1000);
    expect(w.db.one("initiator_receivables", (x) => x.user_id === r.initiator).status).toBe("recovered");
    checkMoney(w, r);
  });

  it("upheld without money owed: an explicit no_refund releases the transfers in full", async () => {
    const { r, acct } = await executingRide();
    const res = await w.ok("admin-record-complaint", r.admin, {
      action: "objection", ride_group_id: r.ride, user_id: r.riders[0], reason_code: "amount_wrong",
    });
    await w.ok("admin-record-complaint", r.admin, {
      action: "decide_objection", objection_id: res.objection_id, outcome: "upheld", note: "Berechtigt, der Betrag stimmte aber schon.", no_refund: true,
    });
    const event = w.db.all("settlement_events", (e) => e.ride_group_id === r.ride && e.kind === "objection")
      .find((e) => e.payload?.decision === "upheld");
    expect(event?.payload).toMatchObject({ no_refund: true });
    w.stripe.completeOnboarding(acct);
    await w.deliverWebhooks();
    await settle(w, r, 24);
    expect(w.settlement(r.ride).status).toBe("settled");
    expect(w.db.all("initiator_receivables", (x) => x.user_id === r.initiator)).toHaveLength(0);
    checkMoney(w, r);
  });

  it("a correction needs an executing or settled settlement", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    const p = w.paymentOf(r.ride, r.riders[0]);
    const res = await w.call("settlement-correction", r.admin, { payment_id: p.id, amount_cents: 500, reason_code: "other" });
    expect([res.status, res.body.error]).toEqual([409, "correction_window_closed"]);
  });

  it("a pre_settlement objection is decided in the receipt review, not here", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await w.ok("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong" });
    const objection = w.db.one("receipt_objections", (o) => o.ride_group_id === r.ride);
    const res = await w.call("admin-record-complaint", r.admin, {
      action: "decide_objection", objection_id: objection.id, outcome: "rejected", note: "Passt.",
    });
    expect([res.status, res.body.error]).toEqual([409, "objection_in_review"]);
  });
});
