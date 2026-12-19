// Regression tests for the server-side defects of the live E2E of the
// democratic settlement (rules version 2), 2026-12-19: review
// recommendation above the plausible range, topup_capped on ordinary
// waivers, the payout mail, the top-up link mail and the hold mail.
import { describe, expect, it, vi } from "vitest";
import {
  finalCharge,
  plausibleFailedHigh,
  recommend,
  runChecks,
  settlementTerms,
  topupCapApplied,
  type CheckInput,
} from "../../supabase/functions/_shared/settlement";

vi.stubGlobal("Deno", { env: { get: () => undefined } });
vi.spyOn(console, "warn").mockImplementation(() => {});
const { settlementTemplates: s, departureLabel } = await import("../../supabase/functions/_shared/emails");

const plain = (x: string) => x.replace(/\u00a0/g, " ");

// Kiel -> Hamburg Airport, R 160 EUR, 4 seats, v2: cap 192 EUR, limit 240 EUR.
const V2 = settlementTerms(16000, 4, 15, 20, { rulesVersion: 2 });
const T0 = "2026-12-14T05:30:00Z";

function v2Input(totalCents: number, over: Partial<CheckInput> = {}): CheckInput {
  return {
    ride: {
      richtpreisCents: 16000, rCapCents: V2.rCapCents, rMaxCents: V2.rMaxCents ?? null, durationMin: 70,
      effectiveDepartureAt: T0, quotedFareCents: null,
    },
    upload: { uploadedAt: "2026-12-14T07:55:00Z", dueAt: "2026-12-17T05:30:00Z", statusAtUpload: "awaiting_receipt", receiptsCount: 1, parts: 1 },
    declared: {
      tripShape: "single_cab", commonDestination: true, totalCents, tipCents: 0, privateExtraCents: 0,
      kind: "meter_print", receiptDate: "2026-12-14",
    },
    read: { source: "blind_read", amountTotalCents: totalCents, receiptDatetime: "2026-12-14T06:40:00Z" },
    duplicates: { exactSha: false, content: false, nearDistance: null },
    stats: null,
    // fare_low .. fare_high of the route: plausible up to 160 * 1.1 = 176 EUR, below the cap of 192 EUR
    seed: { lowCents: 13500, highCents: 16000 },
    witnesses: { present: 3, denied: false, confirmedUnlinked: false },
    objectionsOpen: 0,
    initiator: { blocked: false, noReceipt180d: 0, upheldObjections180d: 0, fraudLabels180d: 0, receipts30d: 1, recentFares: [] },
    capacityOk: true,
    ...over,
  } as CheckInput;
}

const rec = (total: number, over: Partial<CheckInput> = {}) =>
  recommend({
    checks: runChecks(v2Input(total, over)),
    sharedFareCents: total,
    terms: { rCapCents: V2.rCapCents, rMaxCents: V2.rMaxCents, rulesVersion: 2 },
    declaredKind: "meter_print",
  });

describe("v2 recommendation above the cap (E2E: 6 of 6 receipts were 'escalate')", () => {
  it("the terms put the plausible range below the cap", () => {
    expect(V2.rCapCents).toBe(19200);
    expect(V2.rMaxCents).toBe(24000);
  });

  it("between the cap and the limit: approve with Nachbelastung, plausibility named", () => {
    for (const total of [20870, 20810, 20830, 22300]) {
      const checks = runChecks(v2Input(total));
      expect(checks.find((c) => c.code === "amount_plausible")!.result).toBe("fail");
      expect(plausibleFailedHigh(checks)).toBe(true);
      expect(rec(total)).toMatchObject({ decision: "approve", amount_cents: total, reasons: ["topup_required", "amount_above_plausible_range"] });
    }
  });

  it("above 1.5 x R: approve_at_limit", () => {
    expect(rec(27200)).toMatchObject({ decision: "approve_at_limit", amount_cents: 24000, reasons: ["topup_over_limit", "amount_above_plausible_range"] });
  });

  it("other hard findings still escalate", () => {
    const dup = rec(20870, { duplicates: { exactSha: true, content: false, nearDistance: null } });
    expect(dup.decision).toBe("escalate");
    const blocked = rec(20870, { initiator: { blocked: true, noReceipt180d: 0, upheldObjections180d: 0, fraudLabels180d: 0, receipts30d: 1, recentFares: [] } });
    expect(blocked.decision).toBe("escalate");
  });

  it("stats: above the median counts as high, below it does not", () => {
    const stats = { n: 30, medianCents: 16000, madCents: 500 };
    expect(plausibleFailedHigh(runChecks(v2Input(20870, { stats } as Partial<CheckInput>)))).toBe(true);
    expect(plausibleFailedHigh(runChecks(v2Input(9000, { stats } as Partial<CheckInput>)))).toBe(false);
    expect(plausibleFailedHigh(runChecks(v2Input(16000)))).toBe(false); // passed
  });
});

describe("topup_capped only when a cap lowered a chargeable top-up (E2E 46321593)", () => {
  const base = {
    amountCents: 5520, seatShareCents: 4800, persons: 1, resoldPersons: 0, feePct: 15, priorRefundedCents: 0,
    rulesVersion: 2 as const, seatCapCents: 4000, topupMinCents: 50,
  };

  it("29 cents below the minimum with a notified 0: waived by the rule, no cap alert", () => {
    const fc = finalCharge({ ...base, seatShareCents: 4825, topupCapCents: 0 });
    expect([fc.topup_cents, fc.topup_waived_cents]).toEqual([0, 29]);
    expect(topupCapApplied(fc, 50, 0)).toBe(false);
  });

  it("a cap below the due top-up is a cap event", () => {
    const fc = finalCharge({ ...base, seatShareCents: 5300, topupCapCents: 300 }); // due 575
    expect(fc.topup_cents).toBe(300);
    expect(fc.topup_waived_cents).toBeGreaterThan(0);
    expect(topupCapApplied(fc, 50, 300)).toBe(true);
    // a cap under the minimum turns the whole top-up into a waiver: still capped
    const tiny = finalCharge({ ...base, seatShareCents: 5300, topupCapCents: 20 });
    expect(tiny.topup_cents).toBe(0);
    expect(topupCapApplied(tiny, 50, 20)).toBe(true);
  });

  it("no cap or nothing above it: no alert", () => {
    const fc = finalCharge({ ...base, seatShareCents: 5300, topupCapCents: null });
    expect(fc.topup_cents).toBe(575);
    expect(topupCapApplied(fc, 50, null)).toBe(false);
    const enough = finalCharge({ ...base, seatShareCents: 5300, topupCapCents: 10_000 });
    expect(enough.topup_waived_cents).toBe(0);
    expect(topupCapApplied(enough, 50, 10_000)).toBe(false);
  });
});

const ID = "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10";
const ctx = { routeName: "Kiel → Hamburg Airport", departureLabel: "Sa., 19. Dez., 06:30 Uhr", rideUrl: `https://taxi-teilen.de/fahrt/${ID}` };

describe("mails (E2E S2, S3, S4, S6)", () => {
  it("payout mail explains the top-up part that comes separately", () => {
    const m = s.payout_sent_receipt(ctx, 12800, { totalCents: 20870, countedCents: 20870, seatShareCents: 6957, paidSeats: 2, topupShareCents: 1114 });
    const text = plain(m.text);
    expect(text).toContain("pro Platz 69,57 €, 2 Plätze bezahlt");
    expect(text).toContain("11,14 € davon kommen aus den Nachzahlungen deiner Mitfahrer");
    expect(text).toContain("eigene E-Mail");
    const none = plain(s.payout_sent_receipt(ctx, 12800, { totalCents: 15000, countedCents: 15000, seatShareCents: 3750, paidSeats: 3 }).text);
    expect(none).not.toContain("Nachzahlungen");
  });

  it("top-up link mails: subject names the ride, deadline with time", () => {
    const due = departureLabel("2026-12-26T10:19:00Z");
    expect(due).toMatch(/^Sa\., 26\. Dezember.* 11:19 Uhr$/); // with the time, not only the date
    const failed = s.topup_payment_required(ctx, ID, 463, due);
    expect(failed.subject).toBe("Bitte zahl 4,63 € nach (Kiel → Hamburg Airport)".replace(/ €/, "\u00a0€"));
    expect(plain(failed.text)).toContain(`bis ${due}`);
    expect(plain(failed.text)).toContain("11:19 Uhr");
    const overdue = s.topup_payment_required(ctx, ID, 463, "", "overdue");
    expect(plain(overdue.subject)).toBe("Deine Nachzahlung über 4,63 € ist noch offen (Kiel → Hamburg Airport)");
    for (const m of [failed, overdue]) expect(m.subject).not.toMatch(/nach$/);
  });

  it("hold mail: 'Spätestens am … rechnen wir ab'", () => {
    const text = plain(s.settlement_delayed_rider(ctx, ID, "Do., 24. Dezember, 06:30 Uhr").text);
    expect(text).toContain("Spätestens am Do., 24. Dezember, 06:30 Uhr rechnen wir ab. Was dir zusteht, kommt danach automatisch zurück.");
    expect(text).not.toMatch(/spätestens nach dem/);
  });
});

describe("NACHZAHLUNG on the card statement (E2E: the suffix was never sent)", async () => {
  const { readFileSync } = await import("node:fs");
  const { descriptorSuffix } = await import("../../supabase/functions/_shared/stripe-topup");
  const src = (p: string) => readFileSync(`supabase/functions/${p}`, "utf8");

  it("both top-up charges carry the suffix", () => {
    expect(descriptorSuffix("card")).toBe("NACHZAHLUNG");
    // off-session: the suffix of the mandate's method type, no account prefix needed
    expect(src("_shared/stripe-topup.ts")).toMatch(/const suffix = descriptorSuffix\(pmType\);[\s\S]{0,600}statement_descriptor_suffix: suffix/);
    // the payment link (Checkout, card only)
    expect(src("topup-checkout/index.ts")).toMatch(/payment_intent_data: \{[\s\S]*statement_descriptor_suffix: descriptorSuffix\("card"\)/);
    // no caller passes an account prefix any more
    expect(src("admin-topup-action/index.ts")).not.toMatch(/descriptorPrefix/);
    expect(src("_shared/stripe-settlement.ts")).not.toMatch(/descriptorPrefix/);
  });
});
