// Package B1 (AGB § 11, § 12): warnings, bans and moderation, through the
// real edge functions (cancel-ride, resolve-dispute, review-receipt,
// cron-lock-rides, admin-moderation, report-chat-message) against the
// in-memory database and the Stripe simulator.
//   P4  only warnings of the last 12 months that are not revoked count; the
//       third bans; every warning comes with its own mail (reason, rule,
//       consequences, objection by e-mail); "Verwarnung zurücknehmen" and
//       "Sperre aufheben" in the admin area, each with a reason.
//   P15 no automatic objection lock; an admin locks only after the warning mail.
//   P19 a ban dissolves the initiator's future rides with full refunds (also
//       the cron sweep and the admin button).
//   Q2  members report chat messages, an admin removes or keeps them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { World } from "./settlement-sim/world";
import { blindRead, blindReadAndApprove, decide, HOUR, receiptRide, uploadAndSubmit } from "./settlement-sim/scenario";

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

const DAY = 24 * HOUR;
const WARNING = "Verwarnung zu deinem TaxiTeilen-Konto";
const BANNED = "Dein TaxiTeilen-Konto ist gesperrt";
const plain = (s: string) => s.replace(/\u00a0/g, " ").replace(/\s+/g, " ");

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

const ago = (days: number) => new Date(w.now() - days * DAY).toISOString();
const profile = (userId: string) => w.db.one("profiles", (p) => p.user_id === userId);
const subjects = (userId: string) => w.mailsTo(userId).map((m) => m.subject);
const mail = (userId: string, subject: string) => {
  const m = w.mailsTo(userId).find((x) => x.subject === subject);
  if (!m) throw new Error(`no mail "${subject}" to ${userId}: ${subjects(userId).join(" | ")}`);
  return { ...m, text: plain(m.text) };
};
const events = (userId: string, kind?: string) =>
  w.db.all("sanction_events", (e) => e.user_id === userId && (!kind || e.kind === kind));

function expectNoDashes(text: string) {
  expect(text).not.toMatch(/[\u2013\u2014]/);
}

describe("P4 every warning comes with its own mail (§ 12 Abs. 2)", () => {
  it("late cancellation: reason, rule, automated decision, count and expiry, objection by e-mail", async () => {
    const r = await receiptRide(w, { stopAt: "locked" });
    const res = await w.ok("cancel-ride", r.initiator, { ride_group_id: r.ride });
    expect(res.strike).toBe(true);
    await w.deliverWebhooks();
    await w.processMail();
    const m = mail(r.initiator, WARNING);
    expect(m.text).toContain("Grund: Absage weniger als 24 Stunden vor der Abfahrt");
    expect(m.text).toContain("§ 12 Abs. 1 Buchstabe a");
    expect(m.text).toContain("ohne vorherige Prüfung durch einen Mitarbeiter");
    expect(m.text).toContain("Du hast jetzt 1 von 3 Verwarnungen.");
    expect(m.text).toContain("verfällt 12 Monate");
    expect(m.text).toContain("support@taxi-teilen.de");
    expect(m.text).toContain("§ 11 Abs. 8");
    expectNoDashes(m.text);
    expect(profile(r.initiator).blocked_at).toBeNull();
  });

  it("initiator no-show decided by staff: its own warning mail, the decision mail points to it", async () => {
    const r = await receiptRide(w);
    await w.ok("open-dispute", r.riders[0], { ride_group_id: r.ride, reason: "Der Initiator ist nicht gekommen." });
    const dispute = w.db.one("disputes", (d) => d.ride_group_id === r.ride);
    await w.ok("resolve-dispute", r.admin, {
      dispute_id: dispute.id, resolution: "resolved_dissolve", note: "Initiator nicht erschienen.", strike_initiator: true,
    });
    await w.deliverWebhooks();
    await w.processMail();
    expect(w.db.all("strikes", (s) => s.user_id === r.initiator).map((s) => s.reason)).toEqual(["no_show_initiator"]);
    const m = mail(r.initiator, WARNING);
    expect(m.text).toContain("Grund: Nicht zur Fahrt erschienen");
    expect(m.text).toContain("Diese Entscheidung hat ein Mitarbeiter von TaxiTeilen getroffen.");
    expect(m.text).toContain("support@taxi-teilen.de");
    expect(w.mailsTo(r.initiator).map((x) => plain(x.text)).join(" ")).toContain("in einer eigenen E-Mail");
  });

  it("§ 9 Abs. 3: a report decision needs a reason, and both parties get it with the rule and the objection", async () => {
    const r = await receiptRide(w);
    await w.ok("open-dispute", r.riders[0], { ride_group_id: r.ride, reason: "Der Initiator ist nicht gekommen." });
    const dispute = w.db.one("disputes", (d) => d.ride_group_id === r.ride);
    const bare = await w.call("resolve-dispute", r.admin, { dispute_id: dispute.id, resolution: "resolved_dissolve" });
    expect([bare.status, bare.body.error]).toEqual([400, "resolution_note_required"]);
    const short = await w.call("resolve-dispute", r.admin, { dispute_id: dispute.id, resolution: "resolved_dissolve", note: "  ok  " });
    expect([short.status, short.body.error]).toEqual([400, "resolution_note_required"]);
    // nothing moved
    expect(w.ride(r.ride).status).not.toBe("cancelled");
    expect(w.db.one("disputes", (d) => d.id === dispute.id).status).toBe("open");

    await w.ok("resolve-dispute", r.admin, {
      dispute_id: dispute.id, resolution: "resolved_dissolve", note: "Der Initiator war laut Fahrer nicht am Treffpunkt.",
    });
    await w.deliverWebhooks();
    await w.processMail();
    const reporter = mail(r.riders[0], "Entscheidung zu deiner Meldung: Kiel → Hamburg Airport");
    const initiator = w.mailsTo(r.initiator).map((x) => plain(x.text)).find((x) => x.includes("Entscheidung zur Meldung"));
    for (const text of [reporter.text, initiator ?? ""]) {
      expect(text).toContain("Begründung: Der Initiator war laut Fahrer nicht am Treffpunkt.");
      expect(text).toContain("Grundlage ist § 9 Abs. 3 Buchstabe a der AGB");
      expect(text).toContain("(§ 11 Abs. 8 der AGB)");
    }
  });

  it("receipt fraud: immediate ban, mail with the right to be heard, future rides dissolved with full refunds", async () => {
    const r1 = await receiptRide(w);
    const r2 = await receiptRide(w, { initiator: r1.initiator, admin: r1.admin, departure: "2026-12-22T06:00:00.000Z", stopAt: "booked" });
    await uploadAndSubmit(w, r1, { total: 15000 });
    await blindRead(w, r1, { amount: 9000 });
    await decide(w, r1, "dissolve", { reason_code: "fraud", fraud_label: "inflated", strike_initiator: "receipt_fraud" });
    await w.deliverWebhooks();
    await w.processMail();
    expect(profile(r1.initiator).blocked_at).toBeTruthy();
    const m = mail(r1.initiator, BANNED);
    expect(m.text).toContain("Grund: Belegfälschung");
    expect(m.text).toContain("Du kannst dich dazu äußern");
    expect(m.text).toContain("support@taxi-teilen.de");
    expect(w.ride(r2.ride).status).toBe("cancelled");
    expect(w.settlement(r2.ride).status).toBe("void");
    for (const x of r2.riders) expect(w.paymentOf(r2.ride, x).status).toBe("refunded");
    expect(events(r1.initiator, "ban_started")).toEqual([expect.objectContaining({ payload: expect.objectContaining({ cause: "receipt_fraud" }) })]);
    expect(events(r1.initiator, "rides_dissolved").map((e) => e.ride_group_id)).toEqual([r2.ride]);
    expect(w.adminMails().some((x) => x.subject.includes("Konto gesperrt"))).toBe(true);
  });
});

describe("P4 counting: 12 months, revoked ones do not count (§ 12 Abs. 3, 4)", () => {
  it("an expired and a revoked warning do not count: the late cancellation is warning 2 of 3", async () => {
    const r = await receiptRide(w, { stopAt: "locked" });
    w.db.insertRow("strikes", { user_id: r.initiator, reason: "late_cancel_initiator", created_at: ago(400) });
    w.db.insertRow("strikes", { user_id: r.initiator, reason: "topup_unpaid", created_at: ago(200) });
    w.db.insertRow("strikes", {
      user_id: r.initiator, reason: "late_cancel_initiator", created_at: ago(30),
      revoked_at: ago(20), revoked_by: r.admin, revoke_reason: "Krankheit, Attest liegt vor.",
    });
    await w.ok("cancel-ride", r.initiator, { ride_group_id: r.ride });
    await w.deliverWebhooks();
    await w.processMail();
    expect(profile(r.initiator).blocked_at).toBeNull();
    expect(mail(r.initiator, WARNING).text).toContain("Du hast jetzt 2 von 3 Verwarnungen.");
  });

  it("the third active warning bans and dissolves every future ride of the initiator with full refunds", async () => {
    const r1 = await receiptRide(w, { stopAt: "locked" });
    const r2 = await receiptRide(w, { initiator: r1.initiator, admin: r1.admin, departure: "2026-12-22T06:00:00.000Z", stopAt: "booked" });
    w.db.insertRow("strikes", { user_id: r1.initiator, reason: "topup_unpaid", created_at: ago(300) });
    w.db.insertRow("strikes", { user_id: r1.initiator, reason: "late_cancel_initiator", created_at: ago(60) });
    w.db.insertRow("strikes", { user_id: r1.initiator, reason: "late_cancel_initiator", created_at: ago(500) }); // expired
    expect(profile(r1.initiator).blocked_at).toBeNull();

    await w.ok("cancel-ride", r1.initiator, { ride_group_id: r1.ride });
    await w.deliverWebhooks();
    await w.processMail();
    expect(profile(r1.initiator).blocked_at).toBeTruthy();
    const m = mail(r1.initiator, BANNED);
    expect(m.text).toContain("dritte Verwarnung innerhalb von 12 Monaten");
    expect(m.text).toContain("keine Fahrten anlegen, buchen oder übernehmen");
    expect(w.ride(r2.ride).status).toBe("cancelled");
    expect(w.settlement(r2.ride).status).toBe("void");
    for (const x of r2.riders) {
      const p = w.paymentOf(r2.ride, x);
      expect(p.status).toBe("refunded");
      expect(w.stripe.charges_.get(p.stripe_charge_id)!.amount_refunded).toBe(p.amount_cents);
    }
    expect(events(r1.initiator, "ban_started")).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ cause: "warnings", active_count: 3 }) }),
    ]);
  });
});

describe("P4 two warnings at the same moment", () => {
  it("only the warning whose strike started the ban reports it: one ban mail, one sweep", async () => {
    const { recordWarning } = await import("../../supabase/functions/_shared/sanctions");
    const { fakeSupabaseClient } = await import("./settlement-sim/world");
    const user = w.user("Uwe");
    for (const days of [90, 40]) w.db.insertRow("strikes", { user_id: user, reason: "late_cancel_initiator", created_at: ago(days) });
    const admin = fakeSupabaseClient() as never;
    const [a, b] = await Promise.all([
      recordWarning(admin, { userId: user, rideGroupId: null, reason: "late_cancel_initiator", automated: true }),
      recordWarning(admin, { userId: user, rideGroupId: null, reason: "topup_unpaid", automated: true }),
    ]);
    expect([a.recorded, b.recorded]).toEqual([true, true]);
    expect([a.bannedNow, b.bannedNow].filter(Boolean)).toHaveLength(1);
    expect(events(user, "ban_started")).toHaveLength(1);
    await w.processMail();
    expect(subjects(user).filter((x) => x === BANNED)).toHaveLength(1);
    expect(subjects(user).filter((x) => x === WARNING)).toHaveLength(1);
  });
});

describe("P19 future rides of a blocked initiator", () => {
  it("cron-lock-rides dissolves them when the warning trigger started the ban (no Stripe at hand when it was recorded)", async () => {
    const r = await receiptRide(w, { departure: "2026-12-22T06:00:00.000Z", stopAt: "booked" });
    for (const days of [90, 40, 5]) w.db.insertRow("strikes", { user_id: r.initiator, reason: "late_cancel_initiator", created_at: ago(days) });
    expect(profile(r.initiator).blocked_at).toBeTruthy();
    expect(events(r.initiator, "ban_started")).toHaveLength(1);
    await w.runJobs(["cron-lock-rides"]);
    expect(w.ride(r.ride).status).toBe("cancelled");
    expect(w.settlement(r.ride).status).toBe("void");
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).status).toBe("refunded");
    expect(events(r.initiator, "rides_dissolved")).toHaveLength(1);
  });

  it("cron-lock-rides leaves a ban set by hand or from before the 12-month rule to an admin (§ 12 Abs. 3)", async () => {
    const r = await receiptRide(w, { departure: "2026-12-22T06:00:00.000Z", stopAt: "booked" });
    // legacy ban: the old all-time count blocked the account, no 'ban_started' row
    for (const days of [500, 60, 20]) w.db.insertRow("strikes", { user_id: r.initiator, reason: "late_cancel_initiator", created_at: ago(days) });
    w.db.updateRow("profiles", profile(r.initiator), { blocked_at: ago(10) });
    await w.runJobs(["cron-lock-rides"]);
    expect(w.ride(r.ride).status).not.toBe("cancelled");
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).status).not.toBe("refunded");
    expect(events(r.initiator, "rides_dissolved")).toHaveLength(0);
    // the admin reviews the ban and dissolves by hand
    const res = await w.ok("admin-moderation", r.admin, { action: "dissolve_rides", user_id: r.initiator });
    expect(res).toMatchObject({ ok: true, dissolved: 1, failed: 0 });
    await w.deliverWebhooks();
    expect(w.ride(r.ride).status).toBe("cancelled");
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).status).toBe("refunded");
  });

  it("admin: only for a blocked account, one ride at a time, never the own ride", async () => {
    const r = await receiptRide(w, { departure: "2026-12-22T06:00:00.000Z", stopAt: "booked" });
    const refused = await w.call("admin-moderation", r.admin, { action: "dissolve_rides", user_id: r.initiator, ride_group_id: r.ride });
    expect([refused.status, refused.body.error]).toEqual([409, "account_not_blocked"]);
    // blocked_at set directly: no cron run in between, the admin button does it
    w.db.updateRows("profiles", [profile(r.initiator)], { blocked_at: w.iso() });
    const res = await w.ok("admin-moderation", r.admin, { action: "dissolve_rides", user_id: r.initiator, ride_group_id: r.ride });
    expect(res).toMatchObject({ ok: true, dissolved: 1, failed: 0 });
    await w.deliverWebhooks();
    expect(w.ride(r.ride).status).toBe("cancelled");
    for (const x of r.riders) expect(w.paymentOf(r.ride, x).status).toBe("refunded");
  });
});

describe("P4 admin tools: Verwarnung zurücknehmen, Sperre aufheben", () => {
  async function bannedByWarnings() {
    const admin = w.user("Ada", { admin: true });
    const user = w.user("Uwe");
    const ids = [ago(90), ago(40), ago(5)].map((created_at, i) =>
      w.db.insertRow("strikes", { user_id: user, reason: i === 1 ? "topup_unpaid" : "late_cancel_initiator", created_at }).id as string);
    expect(profile(user).blocked_at).toBeTruthy();
    return { admin, user, ids };
  }

  it("lookup shows the warnings that count; revoking one lifts a ban the warnings made, with a mail", async () => {
    const { admin, user, ids } = await bannedByWarnings();
    const look = await w.ok("admin-moderation", admin, { action: "lookup", email: w.emailOf(user) });
    expect(look.active_count).toBe(3);
    expect(look.user.blocked_at).toBeTruthy();
    expect(look.warnings.map((x: { id: string }) => x.id).sort()).toEqual([...ids].sort());

    const short = await w.call("admin-moderation", admin, { action: "revoke_warning", strike_id: ids[2], reason: "ok" });
    expect([short.status, short.body.error]).toEqual([400, "reason_required"]);

    const res = await w.ok("admin-moderation", admin, { action: "revoke_warning", strike_id: ids[2], reason: "Flug annulliert, Nachweis liegt vor." });
    expect(res).toMatchObject({ ok: true, active_count: 2, ban_lifted: true, blocked: false });
    expect(profile(user).blocked_at).toBeNull();
    await w.processMail();
    const m = mail(user, "Wir haben eine Verwarnung zurückgenommen");
    expect(m.text).toContain("Flug annulliert, Nachweis liegt vor.");
    expect(m.text).toContain("Sperre aufgehoben");
    expect(events(user).map((e) => e.kind)).toEqual(expect.arrayContaining(["ban_started", "warning_revoked", "ban_lifted"]));

    const again = await w.call("admin-moderation", admin, { action: "revoke_warning", strike_id: ids[2], reason: "Noch einmal zurücknehmen." });
    expect([again.status, again.body.error]).toEqual([409, "warning_already_revoked"]);
  });

  it("a manual ban is not lifted by a revocation; Sperre aufheben lifts it with a reason and a mail", async () => {
    const admin = w.user("Ada", { admin: true });
    const user = w.user("Uwe");
    const strike = w.db.insertRow("strikes", { user_id: user, reason: "late_cancel_initiator", created_at: ago(10) });
    w.db.updateRow("profiles", profile(user), { blocked_at: w.iso() });
    const rev = await w.ok("admin-moderation", admin, { action: "revoke_warning", strike_id: strike.id, reason: "Krankheit belegt." });
    expect(rev).toMatchObject({ ban_lifted: false, blocked: true });
    expect(profile(user).blocked_at).toBeTruthy();

    const lift = await w.ok("admin-moderation", admin, { action: "lift_ban", user_id: user, reason: "Stellungnahme überzeugt, Sperre aufgehoben." });
    expect(lift.ok).toBe(true);
    expect(profile(user).blocked_at).toBeNull();
    await w.processMail();
    expect(mail(user, "Dein TaxiTeilen-Konto ist wieder freigeschaltet").text).toContain("Stellungnahme überzeugt");
    const twice = await w.call("admin-moderation", admin, { action: "lift_ban", user_id: user, reason: "Noch einmal aufheben." });
    expect([twice.status, twice.body.error]).toEqual([409, "account_not_blocked"]);
  });

  it("a ban from before the 12-month rule shows that its basis is gone (§ 12 Abs. 3)", async () => {
    const admin = w.user("Ada", { admin: true });
    const user = w.user("Uwe");
    // three warnings, the oldest already expired when the (old, all-time) count blocked the account
    for (const days of [500, 60, 20]) w.db.insertRow("strikes", { user_id: user, reason: "late_cancel_initiator", created_at: ago(days) });
    expect(profile(user).blocked_at).toBeNull();
    w.db.updateRow("profiles", profile(user), { blocked_at: ago(10) });
    const look = await w.ok("admin-moderation", admin, { action: "lookup", user_id: user });
    expect(look).toMatchObject({ active_count: 2, ban_basis_gone: true });
    w.db.insertRow("strikes", { user_id: user, reason: "topup_unpaid", created_at: ago(15) });
    expect((await w.ok("admin-moderation", admin, { action: "lookup", user_id: user })).ban_basis_gone).toBe(false);
  });

  it("an admin who was on the ride of a warning or objection does not decide about it (conflict of interest)", async () => {
    const r = await receiptRide(w, { departure: "2026-12-22T06:00:00.000Z", stopAt: "booked" });
    const riderAdmin = r.riders[0];
    w.db.updateRow("profiles", profile(riderAdmin), { is_admin: true });
    const strike = w.db.insertRow("strikes", { user_id: r.initiator, ride_group_id: r.ride, reason: "late_cancel_initiator", created_at: ago(1) });
    const refused = await w.call("admin-moderation", riderAdmin, { action: "revoke_warning", strike_id: strike.id, reason: "Ich nehme sie zurück." });
    expect([refused.status, refused.body.error]).toEqual([403, "conflict_of_interest"]);
    expect(w.db.one("strikes", (x) => x.id === strike.id).revoked_at ?? null).toBeNull();

    w.db.updateRow("profiles", profile(r.initiator), { blocked_at: w.iso() });
    const lift = await w.call("admin-moderation", riderAdmin, { action: "lift_ban", user_id: r.initiator, reason: "Ich hebe die Sperre auf." });
    expect([lift.status, lift.body.error]).toEqual([403, "conflict_of_interest"]);
    expect(profile(r.initiator).blocked_at).toBeTruthy();

    w.db.insertRow("receipt_objections", { ride_group_id: r.ride, user_id: r.riders[1], reason_code: "amount_wrong", status: "rejected", created_at: ago(2) });
    for (const body of [
      { action: "objection_warning", user_id: r.riders[1] },
      { action: "objection_lock", user_id: r.riders[1], days: 30, reason: "Wiederholt unbegründet." },
      { action: "objection_unlock", user_id: r.riders[1], reason: "Vorzeitig beenden." },
    ]) {
      const res = await w.call("admin-moderation", riderAdmin, body);
      expect([body.action, res.status, res.body.error]).toEqual([body.action, 403, "conflict_of_interest"]);
    }
    expect(w.db.all("settlement_events", (e) => e.ride_group_id === r.ride && e.kind === "access_refused")).toHaveLength(5);

    // an admin who was not on the ride decides
    const ok = await w.ok("admin-moderation", r.admin, { action: "revoke_warning", strike_id: strike.id, reason: "Flug annulliert, Nachweis liegt vor." });
    expect(ok.ok).toBe(true);
  });

  it("only admins, never on the own account", async () => {
    const admin = w.user("Ada", { admin: true });
    const other = w.user("Uwe");
    const notAdmin = await w.call("admin-moderation", other, { action: "lookup", user_id: admin });
    expect(notAdmin.status).toBe(403);
    w.db.updateRow("profiles", profile(admin), { blocked_at: w.iso() });
    const own = await w.call("admin-moderation", admin, { action: "lift_ban", user_id: admin, reason: "Ich hebe meine Sperre auf." });
    expect([own.status, own.body.error]).toEqual([409, "own_account"]);
  });
});

describe("P15 objection lock only by an admin after the warning mail (§ 6 Abs. 7)", () => {
  it("the second rejected objection only alerts the admin, nothing is locked", async () => {
    const r = await receiptRide(w);
    const rider = r.riders[2];
    w.db.insertRow("receipt_objections", {
      ride_group_id: r.ride, user_id: rider, reason_code: "amount_wrong", status: "rejected", created_at: ago(40), resolved_at: ago(39),
    });
    await uploadAndSubmit(w, r, { total: 15000 });
    await blindReadAndApprove(w, r, { amount: 15000 });
    await w.ok("object-receipt", rider, { ride_group_id: r.ride, reason_code: "amount_wrong", seen_amount_cents: 14000 });
    const objection = w.db.one("receipt_objections", (o) => o.ride_group_id === r.ride && o.status === "open");
    await decide(w, r, "approve", { objections: [{ id: objection.id, outcome: "rejected" }] });
    await w.processMail();
    expect(w.db.find("profile_settlement_private", (p) => p.user_id === rider)?.objections_suspended_until ?? null).toBeNull();
    const alert = w.adminMails().find((m) => m.subject.includes("Wiederholt abgelehnte Einsprüche"));
    expect(plain(alert?.text ?? "")).toContain("Keine automatische Sperre");
  });

  it("rejected objections never lock automatically; the admin warns, then locks, the app names the e-mail path", async () => {
    const r = await receiptRide(w);
    const rider = r.riders[0];
    // two rejected objections in the last 180 days
    for (const days of [30, 60]) {
      w.db.insertRow("receipt_objections", {
        ride_group_id: r.ride, user_id: rider, reason_code: "amount_wrong", status: "rejected", created_at: ago(days), resolved_at: ago(days - 1),
      });
    }
    expect(w.db.find("profile_settlement_private", (p) => p.user_id === rider)?.objections_suspended_until ?? null).toBeNull();

    const early = await w.call("admin-moderation", r.admin, { action: "objection_lock", user_id: rider, days: 30, reason: "Wiederholt unbegründet." });
    expect([early.status, early.body.error]).toEqual([409, "objection_warning_required"]);

    await w.ok("admin-moderation", r.admin, { action: "objection_warning", user_id: rider });
    const lock = await w.ok("admin-moderation", r.admin, { action: "objection_lock", user_id: rider, days: 30, reason: "Wiederholt unbegründet." });
    expect(Date.parse(lock.suspended_until)).toBeGreaterThan(w.now() + 29 * DAY);
    await w.processMail();
    expect(subjects(rider)).toEqual(expect.arrayContaining(["Hinweis zu deinen Einsprüchen"]));
    expect(subjects(rider).some((s) => s.startsWith("Einsprüche über die App sind für dich bis"))).toBe(true);

    await uploadAndSubmit(w, r, { total: 15000 });
    const res = await w.call("object-receipt", rider, { ride_group_id: r.ride, reason_code: "amount_wrong" });
    expect([res.status, res.body.error]).toEqual([409, "objections_suspended"]);
    expect(String(res.body.message)).toContain("support@taxi-teilen.de");

    await w.ok("admin-moderation", r.admin, { action: "objection_unlock", user_id: rider, reason: "Sperre vorzeitig beendet." });
    const ok = await w.call("object-receipt", rider, { ride_group_id: r.ride, reason_code: "amount_wrong" });
    expect(ok.status).toBe(200);
  });
});

describe("Q2 group chat: report, remove, keep (§ 11 Abs. 4 to 7)", () => {
  function chat(r: { ride: string }, userId: string, message: string) {
    return w.db.insertRow("chat_messages", { ride_group_id: r.ride, user_id: userId, message }).id as string;
  }

  it("a member reports, the admin queue and alert get it, the admin removes it; author and reporter get mails", async () => {
    const r = await receiptRide(w, { stopAt: "booked" });
    const msg = chat(r, r.riders[1], "Du Idiot, ich komme nicht.");
    const own = await w.call("report-chat-message", r.riders[1], { message_id: msg, reason_code: "insult" });
    expect([own.status, own.body.error]).toEqual([409, "cannot_report_own"]);
    const outsider = w.user("Otto");
    const foreign = await w.call("report-chat-message", outsider, { message_id: msg, reason_code: "insult" });
    expect([foreign.status, foreign.body.error]).toEqual([404, "message_not_found"]);
    const noNote = await w.call("report-chat-message", r.riders[0], { message_id: msg, reason_code: "other" });
    expect([noNote.status, noNote.body.error]).toEqual([400, "report_note_required"]);

    await w.ok("report-chat-message", r.riders[0], { message_id: msg, reason_code: "insult", note: "Beleidigt mich." });
    const dup = await w.call("report-chat-message", r.riders[0], { message_id: msg, reason_code: "insult" });
    expect([dup.status, dup.body.error]).toEqual([409, "already_reported"]);
    await w.processMail();
    const alert = w.adminMails().find((m) => m.subject.includes("Chat-Nachricht gemeldet"));
    expect(alert).toBeTruthy();
    expect(alert!.text).not.toContain("Idiot"); // no message text in the alert mail
    expect(subjects(r.riders[0])).toContain("Wir haben deine Meldung erhalten");

    const queue = await w.ok("admin-moderation", r.admin, { action: "list_reports" });
    expect(queue.messages).toEqual([expect.objectContaining({ message_id: msg, text: "Du Idiot, ich komme nicht.", removed: false })]);

    await w.ok("admin-moderation", r.admin, { action: "remove_message", message_id: msg, reason: "Beleidigung (§ 11 Abs. 2)." });
    const row = w.db.one("chat_messages", (m) => m.id === msg);
    expect(row.message).toBe("Diese Nachricht wurde von TaxiTeilen entfernt.");
    expect(row.removed_at).toBeTruthy();
    expect(w.db.one("chat_message_removals", (x) => x.message_id === msg).original_message).toBe("Du Idiot, ich komme nicht.");
    expect((await w.ok("admin-moderation", r.admin, { action: "list_reports" })).messages).toEqual([]);
    await w.processMail();
    const removed = mail(r.riders[1], "Wir haben eine deiner Nachrichten entfernt");
    expect(removed.text).toContain("Beleidigung (§ 11 Abs. 2).");
    expect(removed.text).toContain("support@taxi-teilen.de");
    expect(subjects(r.riders[0])).toContain("Wir haben die gemeldete Nachricht entfernt");
    const again = await w.call("report-chat-message", r.riders[2], { message_id: msg, reason_code: "spam" });
    expect([again.status, again.body.error]).toEqual([409, "message_removed"]);
  });

  it("the admin keeps a reported message; the reporter learns the decision with the reason", async () => {
    const r = await receiptRide(w, { stopAt: "booked" });
    const msg = chat(r, r.riders[1], "Ich bin 5 Minuten später da.");
    await w.ok("report-chat-message", r.riders[0], { message_id: msg, reason_code: "spam" });
    const keep = await w.ok("admin-moderation", r.admin, { action: "keep_message", message_id: msg, reason: "Kein Verstoß gegen die AGB." });
    expect(keep.reports_closed).toBe(1);
    expect(w.db.one("chat_messages", (m) => m.id === msg).message).toBe("Ich bin 5 Minuten später da.");
    await w.processMail();
    expect(mail(r.riders[0], "Entscheidung zu deiner Meldung").text).toContain("Kein Verstoß gegen die AGB.");
    expect(subjects(r.riders[1])).not.toContain("Wir haben eine deiner Nachrichten entfernt");
  });

  it("the server refuses messages over 1000 characters and empty ones", () => {
    const r = { ride: "00000000-0000-4000-8000-00000000c001" };
    const u = w.user("Uwe");
    expect(() => chat(r, u, "x".repeat(1001))).toThrow(/chat_messages_message_length/);
    expect(() => chat(r, u, "   ")).toThrow(/chat_messages_message_length/);
    expect(chat(r, u, "x".repeat(1000))).toBeTruthy();
  });
});
