// Regression tests for the findings of the settlement-merge review, fixed in
// "settlement-merge: review fixes". Same harness as
// settlement-lifecycle.sim.test.ts: the real edge functions run against the
// in-memory Postgres mirror and the Stripe simulator.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { World } from "./settlement-sim/world";
import { blindReadAndApprove, HOUR, MIN, receiptRide, type RideSetup, settle, uploadAndSubmit } from "./settlement-sim/scenario";
import { MAIL_RETRY_HOURS } from "../../supabase/functions/_shared/stripe-settlement";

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

/**
 * Make enqueue_email fail for the given labels (an infrastructure error of the
 * queue RPC, not an opt-out). `times` failures per label; Infinity = always.
 */
function failEnqueue(labels: Record<string, number>): string[] {
  const left = new Map(Object.entries(labels));
  const failed: string[] = [];
  const db = w.db as unknown as { rpc: (fn: string, args?: Record<string, unknown>) => Promise<unknown> };
  const orig = db.rpc.bind(db);
  db.rpc = async (fn: string, args: Record<string, unknown> = {}) => {
    const label = (args.payload as { label?: string } | undefined)?.label;
    const n = label ? left.get(label) ?? 0 : 0;
    if (fn === "enqueue_email" && label && n > 0) {
      left.set(label, n - 1);
      failed.push(label);
      return { data: null, error: { message: "simulated transient queue error" } };
    }
    return orig(fn, args);
  };
  return failed;
}

const markersOf = (ride: string) => w.db.all("ride_group_events", (e) => e.ride_group_id === ride).map((e) => e.event as string);
const resultMails = (r: RideSetup) => w.mailsTo(r.riders[0]).filter((m) => m.subject.startsWith("Deine Fahrt ist abgerechnet"));
const payoutMails = (r: RideSetup) => w.mailsTo(r.initiator).filter((m) => m.subject === "Deine Auszahlung ist unterwegs");

async function settleFully(r: RideSetup, maxHours = 120) {
  const end = Date.now() + maxHours * HOUR;
  while (Date.now() < end && !["settled", "void"].includes(w.settlement(r.ride).status)) {
    await w.advanceWithCrons(HOUR, 15);
  }
}

describe("mail finding: the booking confirmation of a receipt ride", () => {
  it("uses join_confirmed_receipt: Taxibeleg, the receipt-based late-cancel rule and the expected amount, never 'Betrag einbehalten'", async () => {
    const r = await receiptRide(w, { riders: [1], stopAt: "booked" });
    const p = w.paymentOf(r.ride, r.riders[0]);
    expect(p.buffer_cents).toBeGreaterThan(0);
    const mails = w.mailsTo(r.riders[0]).filter((m) => m.subject.startsWith("Du bist dabei"));
    expect(mails).toHaveLength(1);
    const text = mails[0].text;
    expect(text).toContain("Taxibeleg");
    // AGB § 8 Abs. 1 (P10): a late cancel is settled like a seat that rode along,
    // the unused prepayment comes back. This sim ride runs on rules version 1
    // (no top-up), so no top-up sentence and the v1 promise stays.
    expect(text).toContain("rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren");
    expect(text).toContain("Was von deiner Vorauszahlung nicht gebraucht wird, bekommst du zurück.");
    expect(text).not.toMatch(/Nachzahlung|zahlst du wie alle deinen Teil nach/);
    expect(text).toContain("Voraussichtlich");
    expect(text).not.toContain("Betrag einbehalten");
    // today's amount (with buffer) and the expected amount (share + fee)
    const euro = (c: number) => (c / 100).toFixed(2).replace(".", ",");
    expect(text).toContain(euro(p.amount_cents));
    expect(text).toContain(euro(p.share_cents + p.fee_cents));
    // logged under the same label as on fixed rides
    expect(w.db.all("email_send_log", (x) => x.template_name === "join_confirmed" && x.status === "sent").length).toBe(1);
  });

  it("a fixed ride (switch off) keeps today's confirmation", async () => {
    const ina = w.user("Ina", { connect: "ready" });
    const created = await w.ok("create-ride", ina, {
      route_id: World.KIEL, direction: "to_hub", departure_at: "2026-12-16T06:00:00.000Z", seats_total: 4, num_persons: 1,
      rides_along: true,
    });
    expect(created.settlement_model ?? "fixed").toBe("fixed");
    const rider = w.user("Rider1");
    await w.joinAndPay(created.ride_group_id, rider, 1);
    const mail = w.mailsTo(rider).find((m) => m.subject.startsWith("Du bist dabei"))!;
    expect(mail.text).toContain("Danach wird der Betrag einbehalten.");
    expect(mail.text).not.toMatch(/Taxibeleg|Puffer/);
  });
});

describe("mail finding: settlement result and payout mails survive a failed enqueue", () => {
  it("one enqueue_email error on the settling run: both mails still go out exactly once, the ride settles", async () => {
    const r = await receiptRide(w, { riders: [1] });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    const failed = failEnqueue({ settlement_result_rider: 1, payout_sent_receipt: 1 });
    await settleFully(r);
    expect(failed.sort()).toEqual(["payout_sent_receipt", "settlement_result_rider"]);
    expect(w.settlement(r.ride).status).toBe("settled");
    await w.advanceWithCrons(48 * HOUR, 60);
    expect(resultMails(r)).toHaveLength(1);
    expect(payoutMails(r)).toHaveLength(1);
    const markers = markersOf(r.ride);
    expect(markers.filter((e) => e.startsWith("settlement_result_rider:"))).toHaveLength(1);
    expect(markers).toContain("payout_sent_receipt");
  });

  it("a queue that stays down holds completion only MAIL_RETRY_HOURS, then the ride completes with an error log", async () => {
    const r = await receiptRide(w, { riders: [1] });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    failEnqueue({ settlement_result_rider: Infinity });
    await settleFully(r);
    const s = w.settlement(r.ride);
    expect(s.status).toBe("settled");
    expect(Date.parse(s.settled_at)).toBeGreaterThanOrEqual(Date.parse(s.transfers_done_at) + MAIL_RETRY_HOURS * HOUR);
    expect(Date.parse(s.settled_at)).toBeLessThan(Date.parse(s.transfers_done_at) + 24 * HOUR);
    expect(w.logs.some((l) => l.level === "error" && /mails still not queued after the retry window/.test(l.text))).toBe(true);
    expect(resultMails(r)).toHaveLength(0);
    // the payout mail was not affected
    expect(payoutMails(r)).toHaveLength(1);
    expect(w.ride(r.ride).status).toBe("completed");
  });

  it("payout_blocked: a failed enqueue frees the marker and the next run sends it", async () => {
    const r = await receiptRide(w, { riders: [1] });
    const acct = w.db.one("profiles", (p) => p.user_id === r.initiator).stripe_connect_account_id;
    Object.assign(w.stripe.accounts_.get(acct)!, { payouts_enabled: false, capabilities: { transfers: "inactive" } });
    w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === r.initiator), { stripe_connect_onboarding_complete: false });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    const failed = failEnqueue({ payout_blocked: 1 });
    await settle(w, r, 100);
    expect(failed).toEqual(["payout_blocked"]);
    const blocked = w.mailsTo(r.initiator).filter((m) => m.subject.startsWith("Auszahlung wartet auf dich"));
    expect(blocked).toHaveLength(1);
    expect(markersOf(r.ride)).toContain("payout_blocked_notified");
  });
});

describe("mail finding: cron-settlement reminders survive a failed enqueue", () => {
  it("a failed receipt_reminder_1 frees its marker and a later run sends it once", async () => {
    const r = await receiptRide(w, { riders: [1] });
    const failed = failEnqueue({ receipt_reminder_1: 1 });
    await w.advanceWithCrons(30 * HOUR, 10, ["cron-settlement"]);
    expect(failed).toEqual(["receipt_reminder_1"]);
    expect(w.logs.some((l) => /marker released for the next run/.test(l.text))).toBe(true);
    const rem1 = w.mailsTo(r.initiator).filter((m) => m.subject === "Lade jetzt den Taxibeleg hoch");
    expect(rem1).toHaveLength(1);
    expect(markersOf(r.ride).filter((e) => e === "receipt_reminder_1")).toHaveLength(1);
  });

  it("an opted-out witness prompt is not a failure: its marker stays and nothing is retried", async () => {
    const r = await receiptRide(w, { riders: [1, 1], stopAt: "locked" });
    for (const u of r.riders) w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === u), { reminder_emails: false });
    w.setTime(Date.parse(r.departure) - 10 * MIN);
    await w.advanceWithCrons(30 * HOUR, 10, ["cron-settlement"]);
    expect(markersOf(r.ride).filter((e) => e === "witness_prompt")).toHaveLength(1);
    expect(w.logs.some((l) => /marker released for the next run/.test(l.text))).toBe(false);
    for (const u of r.riders) expect(w.mailsTo(u).filter((m) => m.subject === "Kurz vor dem Ziel?")).toHaveLength(0);
  });
});

describe("security finding: resolve-dispute conflict of interest on receipt rides", () => {
  it("an admin who rides along gets 403 conflict_of_interest; nothing is voided or refunded", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await w.ok("open-dispute", r.riders[1], { ride_group_id: r.ride, reason: "Ich war gar nicht im Taxi." });
    const dispute = w.db.one("disputes", (d) => d.ride_group_id === r.ride);
    w.db.all("profiles", (p) => p.user_id === r.riders[0])[0].is_admin = true;
    const before = w.settlement(r.ride);
    for (const resolution of ["resolved_dissolve", "resolved_refund", "resolved_payout"]) {
      const res = await w.call("resolve-dispute", r.riders[0], { dispute_id: dispute.id, resolution, note: "x" });
      expect([res.status, res.body.error]).toEqual([403, "conflict_of_interest"]);
    }
    expect(w.settlement(r.ride).status).toBe(before.status);
    expect(w.settlement(r.ride).version).toBe(before.version);
    expect(w.db.one("disputes", (d) => d.id === dispute.id).status).toBe("open");
    expect(w.stripe.refundList).toHaveLength(0);
    const refused = w.db.all("settlement_events", (e) => e.ride_group_id === r.ride && e.kind === "access_refused");
    expect(refused.map((e) => e.payload.action)).toEqual(["resolve_dispute", "resolve_dispute", "resolve_dispute"]);
    // The initiator-admin is refused as well.
    w.db.all("profiles", (p) => p.user_id === r.initiator)[0].is_admin = true;
    const ini = await w.call("resolve-dispute", r.initiator, { dispute_id: dispute.id, resolution: "resolved_payout", note: "x" });
    expect([ini.status, ini.body.error]).toEqual([403, "conflict_of_interest"]);
    // An uninvolved admin still decides.
    await w.ok("resolve-dispute", r.admin, { dispute_id: dispute.id, resolution: "resolved_refund", note: "Belegt." });
    expect(w.db.one("disputes", (d) => d.id === dispute.id).status).not.toBe("open");
  });
});

describe("security finding: informed_otherwise keeps no free text in settlement_events", () => {
  it("logs has_note, never the note", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    const s = w.settlement(r.ride);
    const note = "Rider Max Mustermann hat am Telefon (0171 2222222) bestaetigt";
    await w.ok("review-receipt", r.admin, { ride_group_id: r.ride, phase: "informed_otherwise", expected_version: s.version, note });
    const events = w.db.all("settlement_events", (e) => e.ride_group_id === r.ride && e.payload?.informed_otherwise === true);
    expect(events).toHaveLength(1);
    expect(events[0].payload.has_note).toBe(true);
    expect(events[0].payload).not.toHaveProperty("note");
    expect(JSON.stringify(w.db.all("settlement_events"))).not.toContain("0171");
  });
});

describe("security finding: account deletion and export on receipt rides", () => {
  it("a rider at T0+49h with the settlement still open cannot delete; after settling they can", async () => {
    const r = await receiptRide(w, { riders: [1] });
    w.setTime(Date.parse(r.departure) + 49 * HOUR);
    const check = await w.ok("account-delete", r.riders[0], { check: true });
    expect(check.can_delete).toBe(false);
    const codes = (check.blockers as Array<{ code: string }>).map((b) => b.code);
    expect(codes).toContain("settlement_pending");
    expect(codes).toContain("refund_pending");
    const confirm = await w.call("account-delete", r.riders[0], { confirm: true });
    expect([confirm.status, confirm.body.error]).toEqual([409, "deletion_blocked"]);
    expect(String(confirm.body.message)).toContain("nach dem Taxibeleg abgerechnet");
    expect(w.db.one("profiles", (p) => p.user_id === r.riders[0]).deleted_at ?? null).toBeNull();

    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settleFully(r);
    expect(w.settlement(r.ride).status).toBe("settled");
    await w.advanceWithCrons(2 * HOUR, 30);
    const after = await w.ok("account-delete", r.riders[0], { check: true });
    expect(after).toEqual({ can_delete: true, blockers: [] });
  });

  it("an open objection blocks the objector's deletion", async () => {
    const r = await receiptRide(w);
    await uploadAndSubmit(w, r, { total: 15000 });
    await w.ok("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong", note: "Der Betrag war 120 Euro." });
    expect(w.db.all("receipt_objections", (o) => o.user_id === r.riders[0] && o.status === "open")).toHaveLength(1);
    w.setTime(Date.parse(r.departure) + 49 * HOUR);
    const check = await w.ok("account-delete", r.riders[0], { check: true });
    expect((check.blockers as Array<{ code: string }>).map((b) => b.code)).toContain("settlement_pending");
  });

  // The mem-db returns whole rows, so the column lists themselves are checked
  // statically in account-export-columns.test.ts and against the real schema
  // in the PGlite harness; here the new export sections are filled end to end.
  it("the export carries the receipt-settlement sections for rider and initiator", async () => {
    const r = await receiptRide(w, { riders: [1, 1] });
    await uploadAndSubmit(w, r, { total: 15000 });
    await w.ok("object-receipt", r.riders[0], { ride_group_id: r.ride, reason_code: "amount_wrong", note: "Der Betrag war anders." });
    for (const u of [r.initiator, ...r.riders]) {
      w.db.updateRows("profiles", w.db.all("profiles", (p) => p.user_id === u), { stripe_customer_id: null });
    }

    const rider = await w.ok("account-export", r.riders[0], {});
    expect(rider.payments).toHaveLength(1);
    expect(rider.payments[0].buffer_cents).toBeGreaterThan(0);
    expect(rider.receipt_settlement.objections_raised).toHaveLength(1);
    expect(rider.receipt_settlement.objections_raised[0].note).toBe("Der Betrag war anders.");
    expect(rider.receipt_settlement.receipts_uploaded).toEqual([]);
    expect(rider.receipt_settlement.settlements_of_own_rides).toEqual([]);

    const ini = await w.ok("account-export", r.initiator, {});
    expect(ini.receipt_settlement.terms_accepted.map((t: { version: string }) => t.version)).toContain("receipt-1");
    expect(ini.receipt_settlement.receipts_uploaded).toHaveLength(1);
    expect(ini.receipt_settlement.receipts_uploaded[0].declared_total_cents).toBe(15000);
    expect(ini.receipt_settlement.settlements_of_own_rides).toHaveLength(1);
    expect(ini.receipt_settlement.objections_raised).toEqual([]);
    expect(ini.rides_created[0].settlement_model).toBe("receipt");
  });
});
