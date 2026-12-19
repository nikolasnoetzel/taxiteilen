// Receipt settlement mails (spec E.4): settlementTemplates in
// supabase/functions/_shared/emails.ts. Copy rules: informal "du", no em
// dash, brand TaxiTeilen, every "Schreib uns" names the support address,
// user text escaped, amounts in euro. The fixed-price templates are covered
// by emails.test.ts and stay untouched.
import { describe, expect, it, vi } from "vitest";
import type { Rendered } from "../../supabase/functions/_shared/emails";

// siteUrl()/supportEmail() read Deno.env and fall back to their defaults.
// The templates are needed while the tests are collected (it.each), so the
// module is loaded at the top level.
vi.stubGlobal("Deno", { env: { get: () => undefined } });
vi.spyOn(console, "warn").mockImplementation(() => {});
const { settlementTemplates: s, templates: fixed } = await import("../../supabase/functions/_shared/emails");

const ID = "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10";
const ctx = { routeName: "Kiel → Hamburg Airport", departureLabel: "Mo., 14. Dez. um 06:30 Uhr", rideUrl: `https://taxi-teilen.de/fahrt/${ID}` };
const amounts = { totalCents: 15000, sharedCents: 15000, countedCents: 15000, rCapCents: 17600, shareCents: 3750, feeCents: 563, refundCents: 431 };

const all = (): [string, Rendered][] => [
  ["receipt_nudge", s.receipt_nudge(ctx, ID)],
  ["witness_prompt", s.witness_prompt(ctx, ID)],
  ["receipt_reminder_1", s.receipt_reminder(ctx, ID, 1, 14900, "Do., 17. Dez. um 06:30 Uhr")],
  ["receipt_reminder_2", s.receipt_reminder(ctx, ID, 2, 14900, "Do., 17. Dez. um 06:30 Uhr")],
  ["receipt_submitted_initiator", s.receipt_submitted_initiator(ctx, ID, { totalCents: 15000, countedCents: 15000, payoutCents: 11250, settleDateLabel: "Mi., 16. Dez." })],
  ["receipt_in_check_initiator", s.receipt_in_check_initiator(ctx, ID)],
  ["receipt_submitted_rider", s.receipt_submitted_rider(ctx, ID, { ...amounts, deadlineLabel: "Mi., 16. Dez. um 08:56 Uhr", witness: true })],
  ["receipt_submitted_rider_capped", s.receipt_submitted_rider(ctx, ID, { ...amounts, totalCents: 19000, sharedCents: 19000, countedCents: 17600, refundCents: 0, deadlineLabel: null, witness: false })],
  ["receipt_present_rider", s.receipt_present_rider(ctx, ID, "Lena", true)],
  ["objection_received", s.objection_received(ctx, ID)],
  ["objection_initiator", s.objection_initiator(ctx, ID, "Di., 15. Dez. um 10:00 Uhr")],
  ["objection_decided_upheld", s.objection_decided(ctx, ID, true, "Der Beleg gehört zu einer anderen Fahrt.")],
  ["objection_decided_rejected", s.objection_decided(ctx, ID, false, "Der Beleg passt zur Fahrt.")],
  ["receipt_resubmit", s.receipt_resubmit(ctx, ID, "unreadable", "Mi., 16. Dez. um 10:00 Uhr")],
  ["receipt_hold_initiator", s.receipt_hold_initiator(ctx, ID, "Di., 22. Dez. um 06:30 Uhr", 14900)],
  ["settlement_delayed_rider", s.settlement_delayed_rider(ctx, ID, "Di., 22. Dez. um 06:30 Uhr")],
  ["settlement_result_rider", s.settlement_result_rider(ctx, ID, amounts)],
  ["settlement_result_rider_resold", s.settlement_result_rider(ctx, ID, { ...amounts, resold: true })],
  // payout decoupling: the refund waits for the charge to settle at Stripe (with and without a date)
  ["settlement_result_rider_waiting", s.settlement_result_rider(ctx, ID, { ...amounts, refundState: "waiting", refundExpectedOn: "2026-12-25" })],
  ["settlement_result_rider_pending", s.settlement_result_rider(ctx, ID, { ...amounts, refundState: "waiting", refundExpectedOn: null })],
  ["payout_sent_receipt", s.payout_sent_receipt(ctx, 11250, { totalCents: 15000, countedCents: 15000, seatShareCents: 3750, paidSeats: 3 })],
  ["payout_sent_receipt_available", s.payout_sent_receipt(ctx, 11250, { totalCents: 15000, countedCents: 15000, seatShareCents: 3750, paidSeats: 3, availableOn: "2026-12-25" })],
  ["settlement_capped_initiator", s.settlement_capped_initiator(ctx, ID, 17600)],
  ["join_confirmed_receipt", s.join_confirmed_receipt(ctx, 4744, 4313)],
  ["cancelled_late_receipt", s.cancelled_late_receipt(ctx, 4744)],
  ["ride_locked_rider_receipt", s.ride_locked_rider_receipt(ctx, "Kiel Hbf, Taxistand")],
  ["ride_locked_initiator_receipt", s.ride_locked_initiator_receipt(ctx, ID, 3, 11250, 16000)],
  ["reminder_initiator_receipt", s.reminder_initiator_receipt(ctx, ID)],
  ["no_show_marked_receipt", s.no_show_marked_receipt(ctx, ID, 4744)],
  // rules version 2 with the limits of the booking (AGB § 5 Abs. 8, § 8 Abs. 1): Kiel 160 EUR, 4 seats, 1 person
  ["join_confirmed_receipt_v2", s.join_confirmed_receipt(ctx, 5520, 4600, true, { capFareCents: 19200, maxTopupCents: 1380 })],
  ["cancelled_late_receipt_v2", s.cancelled_late_receipt(ctx, 5520, { capFareCents: 19200, maxTopupCents: 1380 })],
  ["ride_locked_rider_receipt_v2", s.ride_locked_rider_receipt(ctx, "Kiel Hbf, Taxistand", { capFareCents: 19200, maxTopupCents: 1380 })],
  ["no_show_marked_receipt_v2", s.no_show_marked_receipt(ctx, ID, 5520, { capFareCents: 19200, maxTopupCents: 1380 })],
  ["settlement_correction_rider", s.settlement_correction_rider(ctx, ID, 500)],
  // Nachbelastung (rules version 2): Kiel, Richtpreis 160 EUR, 4 seats, buffer 20 %, receipt 210 EUR
  ["receipt_submitted_rider_topup", s.receipt_submitted_rider(ctx, ID, {
    totalCents: 21000, sharedCents: 21000, countedCents: 21000, rCapCents: 19200, shareCents: 5250, feeCents: 788,
    refundCents: 0, rulesVersion: 2, bufferPct: 20, topupCents: 518, topupShareCents: 450, topupFeeCents: 68,
    upfrontCents: 5520, rMaxCents: 24000, chargeDateLabel: "Mi., 16. Dez.", deadlineLabel: "Mi., 16. Dez. um 08:56 Uhr", witness: false,
  })],
  ["settlement_topup_initiator", s.settlement_topup_initiator(ctx, ID, {
    collectedNowCents: 14400, topupShareCents: 450, riders: 3, atLimit: false, rMaxCents: 24000, advanceEnabled: true,
  })],
  ["topup_payment_required", s.topup_payment_required(ctx, ID, 518, "Mi., 23. Dez.")],
  ["topup_reminder_1", s.topup_reminder(ctx, ID, 1, 518, "Mi., 23. Dez.")],
  ["topup_reminder_2", s.topup_reminder(ctx, ID, 2, 518, "Mi., 23. Dez.")],
  ["topup_deadline_restarted", s.topup_deadline_restarted(ctx, ID, 518, "Mi., 30. Dez.")],
  ["topup_paid_rider", s.topup_paid_rider(ctx, ID, 518)],
  ["topup_defaulted_rider", s.topup_defaulted_rider(ctx, ID, 518, true)],
  ["topup_payout_initiator", s.topup_payout_initiator(ctx, ID, 1350)],
  ["admin_settlement_digest", s.admin_settlement_digest({ escalated: 2, in_review: 1 }, [{ label: "Fahrt 6f1c2a9e", status: "escalated", due: "Mi., 16. Dez." }], "https://taxi-teilen.de/admin?tab=belege")],
  ["admin_settlement_urgent", s.admin_settlement_urgent("deadline_soon", ["Frist bald"], "https://taxi-teilen.de/admin?tab=belege")],
];

const RIDER_AND_INITIATOR = (name: string) => !name.startsWith("admin_");

describe("settlement templates", () => {
  it("cover every settlement template", () => {
    const names = new Set(all().map(([n]) => n.replace(/_(1|2|capped|resold|topup|waiting|pending|available|v2|upheld|rejected)$/, "")));
    expect([...names].sort()).toEqual(Object.keys(s).sort());
  });

  it("keep the fixed-price templates as they are (no new keys there)", () => {
    // 24 templates before the receipt model plus the 5 "Mein Konto" templates
    // the live branch added (merge onto the live branch)
    const account = ["email_change_code", "email_change_code_old", "email_changed", "password_changed", "account_deleted"];
    for (const key of account) expect(Object.keys(fixed)).toContain(key);
    expect(Object.keys(fixed)).toHaveLength(24 + account.length);
    for (const key of Object.keys(s)) expect(Object.keys(fixed)).not.toContain(key);
  });

  it.each(all().map(([n, m]) => [n, m] as const))("%s: layout, no em dash, du-form", (name, mail) => {
    expect(mail.html.startsWith("<!doctype html>")).toBe(true);
    expect(mail.html).not.toMatch(/<(img|script|link|iframe)\b/i);
    // The shared plain-text footer starts with a "-- " signature delimiter
    // line (email-layout.ts, used by every mail); no em dash anywhere.
    expect(mail.text).not.toContain("\u2014");
    const copy = mail.text.replace(/\n\n-- \n/, "\n\n");
    expect(mail.html.replace(/<[^>]+>/g, " ")).not.toContain("\u2014");
    for (const part of [mail.subject, copy]) {
      expect(part).not.toContain("—");
      expect(part).not.toMatch(/\b(Sie|Ihnen|Ihr|Ihre)\b/);
      expect(part).not.toMatch(/bis zu 75/i);
      expect(part).not.toMatch(/BlaBlaCar|Uber|FREE NOW|Bolt/i);
    }
    expect(mail.text).not.toMatch(/&(#\d+|#x[0-9a-f]+|[a-z]+);/i);
    if (RIDER_AND_INITIATOR(name)) expect(mail.text).toContain("Du bekommst diese E-Mail, weil");
  });

  it.each(all().map(([n, m]) => [n, m] as const))("%s: every 'Schreib uns' names the support address", (_name, mail) => {
    if (/Schreib uns/.test(mail.text)) expect(mail.text).toContain("support@taxi-teilen.de");
  });

  it("uses the same site default as _shared/config.ts (www since the domain move)", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(__dirname, "../../supabase/functions");
    const files = (d: string): string[] => readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
    });
    const config = readFileSync(join(dir, "_shared/config.ts"), "utf8");
    const def = /SITE_URL: "([^"]+)"/.exec(config)?.[1];
    expect(def).toBe("https://www.taxi-teilen.de");
    for (const f of files(dir)) {
      for (const m of readFileSync(f, "utf8").matchAll(/"(https:\/\/[a-z.-]*taxi-teilen\.de)[/"]/g)) {
        expect(m[1], f).toBe(def);
      }
    }
  });

  it("tells the initiator why the receipt reminder comes despite switched-off reminders", () => {
    const m = s.reminder_initiator_receipt(ctx, ID);
    expect(m.text).toContain("Diese E-Mail bekommst du auch, wenn du Erinnerungen in Mein Konto abgeschaltet hast");
    expect(m.text).toMatch(/Taxibeleg/);
    // transactional: no opt-out line pointing to /konto
    expect(m.text).not.toMatch(/wie diese kannst du unter Mein Konto abschalten/);
  });

  it("puts the figures riders need into the receipt notice (E.4)", () => {
    const mail = s.receipt_submitted_rider(ctx, ID, { ...amounts, deadlineLabel: "Mi., 16. Dez. um 08:56 Uhr", witness: true });
    expect(mail.text).toContain("150,00 €");
    expect(mail.text).toContain("37,50 €");
    expect(mail.text).toContain("5,63 €");
    expect(mail.text).toContain("4,31 €");
    expect(mail.text).toContain("Mi., 16. Dez. um 08:56 Uhr");
  });

  it("names the cap when the receipt was above it", () => {
    const mail = s.receipt_submitted_rider(ctx, ID, { ...amounts, totalCents: 19000, sharedCents: 19000, countedCents: 17600, refundCents: 0, deadlineLabel: null, witness: false });
    expect(mail.text).toContain("176,00 €");
    expect(mail.text).toMatch(/Richtpreis plus 10\s?%/);
  });

  it("states the no-receipt amount and the deadline in the reminder", () => {
    const mail = s.receipt_reminder(ctx, ID, 1, 14900, "Do., 17. Dez. um 06:30 Uhr");
    expect(mail.text).toContain("149,00 €");
    expect(mail.text).toContain("Do., 17. Dez. um 06:30 Uhr");
    expect(s.receipt_reminder(ctx, ID, 2, 14900, "x").subject).not.toBe(mail.subject);
  });

  it("links to the receipt card of the ride through the login (E.4)", () => {
    expect(s.receipt_nudge(ctx, ID).html).toContain(`/auth?redirect=${encodeURIComponent(`/fahrt/${ID}?beleg=1`)}`);
  });

  it("escapes the initiator's name", () => {
    const mail = s.receipt_present_rider(ctx, ID, `<img src=x onerror=alert(1)>"Lena"`, false);
    expect(mail.html).not.toContain("<img");
    expect(mail.html).toMatch(/&lt;img/);
  });

  it("payout decoupling: a waiting refund is not labelled as refunded, with or without a date", () => {
    const label = (m: Rendered) => m.text.match(/Erstatt\w+/g) ?? [];
    const sent = s.settlement_result_rider(ctx, ID, amounts);
    expect(sent.text).toContain("Erstattet");
    for (const expectedOn of ["2026-12-25", null]) {
      const m = s.settlement_result_rider(ctx, ID, { ...amounts, refundState: "waiting", refundExpectedOn: expectedOn });
      expect(m.text).not.toContain("Erstattet");
      expect(m.html).not.toContain("Erstattet");
      expect(label(m)).toContain("Erstattung");
      expect(m.text).toContain("4,31 €");
      expect(m.text).not.toContain("auf deine Karte erstattet");
      if (expectedOn) expect(m.text).toContain("voraussichtlich am 25.12.2026");
      else expect(m.text).toContain("in den nächsten Tagen");
    }
  });

  it("payout decoupling: payout_sent_receipt names Stripe's release date when it is ahead", () => {
    const m = s.payout_sent_receipt(ctx, 11250, { totalCents: 15000, countedCents: 15000, seatShareCents: 3750, paidSeats: 3, availableOn: "2026-12-25" });
    expect(m.text).toContain("Stripe gibt das Geld voraussichtlich am 25.12.2026 für dich frei");
    const now = s.payout_sent_receipt(ctx, 11250, { totalCents: 15000, countedCents: 15000, seatShareCents: 3750, paidSeats: 3 });
    expect(now.text).not.toContain("voraussichtlich am");
    expect(now.text).toContain("Stripe zahlt das Geld automatisch auf dein Bankkonto aus.");
  });

  it("review fix: the top-up payout mail does not promise 1 to 3 business days for money Stripe still holds", () => {
    const m = s.topup_payout_initiator(ctx, ID, 1350);
    expect(m.text).not.toMatch(/1 bis 3 Werktage/);
    expect(m.text).toContain("Stripe gibt das Geld frei, sobald die Zahlungen dafür dort verbucht sind (bis zu 7 Tage nach der Zahlung)");
  });

  it("review fix: the fixed-ride card uses the sentence of the payout_sent mail", async () => {
    const { FIXED_PAYOUT_RELEASE_TEXT } = await import("@/lib/settlement-view");
    const mail = fixed.payout_sent(ctx, 11250);
    expect(mail.text.replace(/\s+/g, " ")).toContain(FIXED_PAYOUT_RELEASE_TEXT);
    expect(FIXED_PAYOUT_RELEASE_TEXT).not.toMatch(/1 bis 3 Werktage|[—–]/);
  });

  it("escapes admin alert lines", () => {
    const mail = s.admin_settlement_urgent("objection", ["<b>x</b>"], "https://taxi-teilen.de/admin?tab=belege");
    expect(mail.html).not.toContain("<b>x</b>");
    expect(mail.subject).toContain("[TaxiTeilen Admin]");
  });
});
