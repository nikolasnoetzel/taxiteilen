import { describe, expect, it } from "vitest";
import {
  CHECK_CODES,
  CHECK_DEFS,
  SETTLEMENT_CONFIG_DEFAULTS,
  autoCapEligible,
  autoEligible,
  failedChecks,
  isSampled,
  receiptEvidence,
  recommend,
  resolveObjection,
  routeReceipt,
  runChecks,
  settlementTerms,
  type CheckCode,
  type CheckInput,
  type CheckOutcome,
  type CheckResult,
  type ObjectionEvidence,
} from "@/lib/settlement";

// Kiel -> Hamburg Airport, Mo 14.12.2026 06:30 Berlin (05:30Z), 70 min, R 150 €, cap 165 €.
const T0 = "2026-12-14T05:30:00Z";
// Rules version 1 (cap at R_cap, 10 % buffer); version 2 below in "Nachbelastung".
const KIEL = settlementTerms(15000, 4, 15, 10, { rulesVersion: 1 });

type Overrides = {
  ride?: Partial<CheckInput["ride"]>;
  upload?: Partial<CheckInput["upload"]>;
  declared?: Partial<CheckInput["declared"]>;
} & Partial<Omit<CheckInput, "ride" | "upload" | "declared">>;

function input(o: Overrides = {}): CheckInput {
  const { ride, upload, declared, ...rest } = o;
  return {
    ride: { richtpreisCents: 15000, rCapCents: 16500, durationMin: 70, effectiveDepartureAt: T0, quotedFareCents: null, ...ride },
    upload: {
      uploadedAt: "2026-12-14T07:55:00Z", dueAt: "2026-12-17T05:30:00Z", statusAtUpload: "awaiting_receipt",
      receiptsCount: 1, parts: 1, ...upload,
    },
    declared: {
      tripShape: "single_cab", commonDestination: true, totalCents: 15000, tipCents: 0, privateExtraCents: 0,
      kind: "meter_print", receiptDate: "2026-12-14", ...declared,
    },
    read: { source: "blind_read", amountTotalCents: 15000, receiptDatetime: "2026-12-14T06:40:00Z" },
    duplicates: { exactSha: false, content: false, nearDistance: null },
    stats: null,
    seed: { lowCents: 13500, highCents: 16000 },
    witnesses: { present: 3, denied: false, confirmedUnlinked: false },
    objectionsOpen: 0,
    initiator: { blocked: false, noReceipt180d: 0, upheldObjections180d: 0, fraudLabels180d: 0, receipts30d: 1, recentFares: [] },
    capacityOk: true,
    ...rest,
  };
}

const result = (checks: CheckResult[], code: CheckCode): CheckOutcome | undefined => checks.find((c) => c.code === code)?.result;
const outcomeOf = (o: Overrides, code: CheckCode) => result(runChecks(input(o)), code);

// A ride id outside the 10 % sample, found deterministically.
const UNSAMPLED = Array.from({ length: 100 }, (_, i) => `11111111-2222-4333-8444-${String(i).padStart(12, "0")}`)
  .find((id) => !isSampled(id, SETTLEMENT_CONFIG_DEFAULTS.rules_sample_pct))!;

describe("runChecks (G.2)", () => {
  it("returns every check code exactly once with its severity", () => {
    const checks = runChecks(input());
    expect(checks.map((c) => c.code).sort()).toEqual([...CHECK_CODES].sort());
    for (const c of checks) expect(c.severity).toBe(CHECK_DEFS[c.code].severity);
    expect(CHECK_CODES).toHaveLength(33);
  });

  it("a clean receipt has no failure; values not read are unverified or skipped, never pass", () => {
    const checks = runChecks(input());
    expect(failedChecks(checks)).toEqual([]);
    expect(result(checks, "witness_confirmed_unlinked")).toBe("unverified");
    expect(result(checks, "amount_within_quote")).toBe("skipped");
    expect(result(checks, "tse_time_consistent")).toBe("skipped");
    expect(result(checks, "initiator_drift")).toBe("skipped");
    expect(result(checks, "exif_time_consistent")).toBe("unverified");

    const unread = runChecks(input({ read: null }));
    for (const code of ["receipt_time_read", "amount_read_matches", "receipt_readable"] as const) {
      expect(result(unread, code)).toBe("unverified");
    }
    expect(failedChecks(unread)).toEqual([]);
  });

  it("upload_after_arrival: T0' + 0,6 x 70 min = 07:12 Berlin", () => {
    expect(outcomeOf({ upload: { uploadedAt: "2026-12-14T06:12:00.000Z" } }, "upload_after_arrival")).toBe("pass");
    expect(outcomeOf({ upload: { uploadedAt: "2026-12-14T06:11:59.999Z" } }, "upload_after_arrival")).toBe("fail");
  });

  it("upload_window and late_upload", () => {
    expect(outcomeOf({ upload: { uploadedAt: "2026-12-17T05:30:00.000Z" } }, "upload_window")).toBe("pass");
    expect(outcomeOf({ upload: { uploadedAt: "2026-12-17T05:30:00.001Z" } }, "upload_window")).toBe("fail");
    expect(outcomeOf({ upload: { statusAtUpload: "no_receipt_hold" } }, "late_upload")).toBe("fail");
  });

  it("receipt_time_read: T0' − 60 min .. T0' + 360 min, or a window date", () => {
    const at = (receiptDatetime: string) => outcomeOf({ read: { source: "blind_read", amountTotalCents: 15000, receiptDatetime } }, "receipt_time_read");
    expect(at("2026-12-14T04:30:00Z")).toBe("pass");
    expect(at("2026-12-14T04:29:00Z")).toBe("fail");
    expect(at("2026-12-14T11:30:00Z")).toBe("pass");
    expect(at("2026-12-14T11:31:00Z")).toBe("fail");
    const date = (receiptDate: string) => outcomeOf({ read: { source: "ai", amountTotalCents: 15000, receiptDate } }, "receipt_time_read");
    expect(date("2026-12-14")).toBe("pass");
    expect(date("2026-12-13")).toBe("fail");
    expect(runChecks(input({ read: { source: "ai", amountTotalCents: 15000, receiptDate: "2026-12-14" } }))
      .find((c) => c.code === "receipt_time_read")?.source).toBe("ai");
  });

  it("window dates follow Europe/Berlin across the DST switch", () => {
    // T0' = 25.10.2026 00:00 CEST (24.10. 22:00Z); window starts 24.10. 23:00 CEST
    const o = { ride: { effectiveDepartureAt: "2026-10-24T22:00:00Z" }, upload: { uploadedAt: "2026-10-25T01:00:00Z", dueAt: "2026-10-28T00:00:00Z" } };
    expect(outcomeOf({ ...o, declared: { receiptDate: "2026-10-24" } }, "declared_date_matches")).toBe("pass");
    expect(outcomeOf({ ...o, declared: { receiptDate: "2026-10-25" } }, "declared_date_matches")).toBe("pass");
    expect(outcomeOf({ ...o, declared: { receiptDate: "2026-10-26" } }, "declared_date_matches")).toBe("fail");
    expect(outcomeOf({ declared: { receiptDate: null } }, "declared_date_matches")).toBe("unverified");
  });

  it("amount_read_matches within 1 € and receipt_readable", () => {
    const read = (amountTotalCents: number) => outcomeOf({ read: { source: "blind_read", amountTotalCents, receiptDatetime: "2026-12-14T06:40:00Z" } }, "amount_read_matches");
    expect(read(15100)).toBe("pass");
    expect(read(15101)).toBe("fail");
    expect(read(14900)).toBe("pass");
    const unreadable = runChecks(input({ read: { source: "blind_read", unreadable: true, amountTotalCents: 15000 } }));
    expect(result(unreadable, "receipt_readable")).toBe("fail");
    expect(result(unreadable, "amount_read_matches")).toBe("unverified");
  });

  it("duplicates: exact and content are hard, near (dHash <= 6) is a hint", () => {
    expect(outcomeOf({ duplicates: { exactSha: true } }, "duplicate_exact")).toBe("fail");
    expect(outcomeOf({ duplicates: { content: true } }, "duplicate_content")).toBe("fail");
    expect(outcomeOf({ duplicates: { content: null } }, "duplicate_content")).toBe("unverified");
    expect(outcomeOf({ duplicates: { nearDistance: 6 } }, "duplicate_near")).toBe("fail");
    expect(outcomeOf({ duplicates: { nearDistance: 7 } }, "duplicate_near")).toBe("pass");
  });

  it("amount_within_cap, amount_within_quote (+5 %), amount_low (70 %)", () => {
    expect(outcomeOf({ declared: { totalCents: 16500 } }, "amount_within_cap")).toBe("pass");
    expect(outcomeOf({ declared: { totalCents: 16501 } }, "amount_within_cap")).toBe("fail");
    // tip and private extra are not part of F
    expect(outcomeOf({ declared: { totalCents: 17500, tipCents: 500, privateExtraCents: 500 } }, "amount_within_cap")).toBe("pass");
    expect(outcomeOf({ ride: { quotedFareCents: 14000 }, declared: { totalCents: 14700 } }, "amount_within_quote")).toBe("pass");
    expect(outcomeOf({ ride: { quotedFareCents: 14000 }, declared: { totalCents: 14701 } }, "amount_within_quote")).toBe("fail");
    expect(outcomeOf({ declared: { totalCents: 10500 } }, "amount_low")).toBe("pass");
    expect(outcomeOf({ declared: { totalCents: 10499 } }, "amount_low")).toBe("fail");
  });

  it("amount_plausible: median ± 3·MAD from 20 receipts (MAD floor 2 %), seed range below", () => {
    const stats = { n: 20, medianCents: 15000, madCents: 0 };
    expect(outcomeOf({ stats, declared: { totalCents: 15900 } }, "amount_plausible")).toBe("pass");
    expect(outcomeOf({ stats, declared: { totalCents: 15901 } }, "amount_plausible")).toBe("fail");
    expect(outcomeOf({ stats: { n: 20, medianCents: 15000, madCents: 1000 }, declared: { totalCents: 12000 } }, "amount_plausible")).toBe("pass");
    // n < 20: seed range 13500 * 0,9 .. 16000 * 1,1 = 12150 .. 17600 (meter fare incl. private extra, without tip)
    const seeded = { stats: { n: 19, medianCents: 15000, madCents: 0 } };
    expect(outcomeOf({ ...seeded, declared: { totalCents: 12150 } }, "amount_plausible")).toBe("pass");
    expect(outcomeOf({ ...seeded, declared: { totalCents: 12149 } }, "amount_plausible")).toBe("fail");
    expect(outcomeOf({ ...seeded, declared: { totalCents: 18100, tipCents: 500 } }, "amount_plausible")).toBe("pass");
    expect(outcomeOf({ ...seeded, declared: { totalCents: 17601 } }, "amount_plausible")).toBe("fail");
    expect(outcomeOf({ stats: null, seed: null }, "amount_plausible")).toBe("unverified");
  });

  it("receipt kind, trip shape and destination", () => {
    expect(outcomeOf({ declared: { kind: "handwritten_or_stamped" } }, "kind_auto_ok")).toBe("fail");
    expect(outcomeOf({ declared: { kind: "alt_proof" } }, "kind_auto_ok")).toBe("fail");
    expect(outcomeOf({ declared: { kind: "app_ereceipt" } }, "kind_auto_ok")).toBe("pass");
    expect(outcomeOf({ declared: { tripShape: "two_cabs" } }, "trip_shape_single")).toBe("fail");
    expect(outcomeOf({ declared: { commonDestination: null } }, "common_destination")).toBe("unverified");
    expect(outcomeOf({ declared: { commonDestination: false } }, "common_destination")).toBe("fail");
  });

  it("witnesses, objections, no-shows, replaced receipts", () => {
    expect(outcomeOf({ witnesses: { present: 0, denied: false, confirmedUnlinked: false } }, "witness_present")).toBe("fail");
    expect(outcomeOf({ witnesses: { present: 2, denied: true, confirmedUnlinked: false } }, "witness_denied")).toBe("fail");
    expect(outcomeOf({ witnesses: { present: 2, denied: false, confirmedUnlinked: true } }, "witness_confirmed_unlinked")).toBe("pass");
    expect(outcomeOf({ objectionsOpen: 1 }, "objection_open")).toBe("fail");
    expect(outcomeOf({ noShowAfterReceipt: true }, "no_show_after_receipt")).toBe("fail");
    expect(outcomeOf({ upload: { receiptsCount: 2, parts: 1 } }, "replaced_receipt")).toBe("fail");
    expect(outcomeOf({ upload: { receiptsCount: 2, parts: 2 } }, "replaced_receipt")).toBe("pass");
  });

  it("initiator signals: blocked, history, drift (> +8 % on >= 3 rides), velocity (>= 6 in 30 days)", () => {
    expect(outcomeOf({ initiator: { blocked: true } }, "initiator_blocked")).toBe("fail");
    expect(outcomeOf({ initiator: { upheldObjections180d: 1 } }, "initiator_history")).toBe("fail");
    expect(outcomeOf({ initiator: { noReceipt180d: 1 } }, "initiator_history")).toBe("fail");
    const fares = (amount: number, n: number) => Array.from({ length: n }, () => ({ amountCents: amount, medianCents: 10000 }));
    expect(outcomeOf({ initiator: { recentFares: fares(10800, 3) } }, "initiator_drift")).toBe("pass");
    expect(outcomeOf({ initiator: { recentFares: fares(10900, 3) } }, "initiator_drift")).toBe("fail");
    expect(outcomeOf({ initiator: { recentFares: fares(13000, 2) } }, "initiator_drift")).toBe("skipped");
    // only the last 5 rides count
    expect(outcomeOf({ initiator: { recentFares: [...fares(10000, 5), ...fares(20000, 5)] } }, "initiator_drift")).toBe("pass");
    expect(outcomeOf({ initiator: { receipts30d: 5 } }, "initiator_velocity")).toBe("pass");
    expect(outcomeOf({ initiator: { receipts30d: 6 } }, "initiator_velocity")).toBe("fail");
  });

  it("TSE, provenance and the capacity invariant", () => {
    const tse = (start: string, end: string) => outcomeOf({
      read: { source: "ai", amountTotalCents: 15000, receiptDatetime: "2026-12-14T06:40:00Z", tse: { start, end } },
    }, "tse_time_consistent");
    expect(tse("2026-12-14T05:35:00Z", "2026-12-14T06:45:00Z")).toBe("pass");
    expect(tse("2026-12-14T05:35:00Z", "2026-12-14T05:45:00Z")).toBe("fail"); // 10 min for a 70 min ride
    expect(tse("2026-12-13T05:35:00Z", "2026-12-13T06:45:00Z")).toBe("fail"); // the day before
    expect(outcomeOf({ tse: { keySingleSource: true } }, "tse_key_single_source")).toBe("fail");
    expect(outcomeOf({ tse: { keySingleSource: false } }, "tse_key_single_source")).toBe("pass");
    expect(outcomeOf({ provenance: { exifTimeInWindow: false, gpsNearRouteEnd: true } }, "exif_time_consistent")).toBe("fail");
    expect(outcomeOf({ provenance: { gpsNearRouteEnd: true } }, "gps_near_route_end")).toBe("pass");
    expect(outcomeOf({ capacityOk: false }, "capacity_invariant")).toBe("fail");
    expect(outcomeOf({ capacityOk: null }, "capacity_invariant")).toBe("skipped");
  });
});

describe("autoEligible (G.3)", () => {
  const ctx = (F: number, extra: { sampled?: boolean; legalGateMet?: boolean } = {}) => ({ sharedFareCents: F, richtpreisCents: 15000, ...extra });

  it("clean receipt with an independent read", () => {
    expect(autoEligible(runChecks(input()), ctx(15000))).toEqual({ eligible: true, blockers: [] });
  });

  it("matrix: missing witness, F > R without unlinked confirmation, handwritten, sample, legal gate, hard fail", () => {
    const noWitness = runChecks(input({ witnesses: { present: 0, denied: false, confirmedUnlinked: false } }));
    expect(autoEligible(noWitness, ctx(15000)).blockers).toEqual(["witness_present"]);

    // F > R with a matching read but only linked witnesses
    const aboveR = runChecks(input({ declared: { totalCents: 16300 }, read: { source: "ai", amountTotalCents: 16300, receiptDatetime: "2026-12-14T06:40:00Z" } }));
    expect(autoEligible(aboveR, ctx(16300)).blockers).toEqual(["above_richtpreis_needs_witness"]);
    const aboveRConfirmed = runChecks(input({
      declared: { totalCents: 16300 }, read: { source: "ai", amountTotalCents: 16300, receiptDatetime: "2026-12-14T06:40:00Z" },
      witnesses: { present: 2, denied: false, confirmedUnlinked: true },
    }));
    expect(autoEligible(aboveRConfirmed, ctx(16300)).eligible).toBe(true);

    const handwritten = runChecks(input({ declared: { kind: "handwritten_or_stamped" } }));
    expect(autoEligible(handwritten, ctx(15000)).blockers).toEqual(["kind_auto_ok"]);
    expect(autoEligible(runChecks(input()), ctx(15000, { sampled: true })).blockers).toEqual(["sampled"]);
    expect(autoEligible(runChecks(input()), ctx(15000, { legalGateMet: false })).blockers).toEqual(["legal_gate"]);
    const hard = runChecks(input({ objectionsOpen: 1 }));
    expect(autoEligible(hard, ctx(15000)).blockers).toEqual(["hard:objection_open"]);
  });

  it("without a read only an unlinked witness confirmation stands in", () => {
    expect(autoEligible(runChecks(input({ read: null })), ctx(15000)).blockers).toEqual(["no_independent_read"]);
    const confirmed = runChecks(input({ read: null, witnesses: { present: 1, denied: false, confirmedUnlinked: true } }));
    expect(autoEligible(confirmed, ctx(15000)).eligible).toBe(true);
  });
});

describe("routeReceipt (B.4) and the above-cap rule (N.2)", () => {
  // 190 € with everything else clean: the read matches, no seed/stats yet.
  const aboveCap = (o: Overrides = {}) => runChecks(input({
    declared: { totalCents: 19000 }, read: { source: "blind_read", amountTotalCents: 19000, receiptDatetime: "2026-12-14T06:40:00Z" },
    seed: null, ...o,
  }));

  it("manual mode: clean -> in_review, hard fail -> escalated", () => {
    expect(routeReceipt({ mode: "manual", checks: runChecks(input()), sharedFareCents: 15000, terms: KIEL, rideId: UNSAMPLED }))
      .toEqual({ status: "in_review", escalationReasons: [] });
    expect(routeReceipt({ mode: "manual", checks: runChecks(input({ witnesses: { present: 2, denied: true, confirmedUnlinked: false } })), sharedFareCents: 15000, terms: KIEL, rideId: UNSAMPLED }))
      .toEqual({ status: "escalated", escalationReasons: ["witness_denied"] });
  });

  it("N.2: above the cap but otherwise clean settles at the cap automatically, also in manual mode", () => {
    const checks = aboveCap();
    expect(failedChecks(checks)).toEqual(["amount_within_cap"]);
    expect(autoCapEligible(checks)).toBe(true);
    for (const mode of ["manual", "rules", "rules_and_ai"] as const) {
      expect(routeReceipt({ mode, checks, sharedFareCents: 19000, terms: KIEL, rideId: UNSAMPLED })).toEqual({
        status: "approved", escalationReasons: [], decision: "approve_capped", decidedByKind: "rules",
        approvedAmountCents: 19000, countedAmountCents: 16500,
      });
    }
  });

  it("N.2 does not apply when anything else fails, hints included", () => {
    const withObjection = aboveCap({ objectionsOpen: 1 });
    expect(routeReceipt({ mode: "manual", checks: withObjection, sharedFareCents: 19000, terms: KIEL, rideId: UNSAMPLED }))
      .toEqual({ status: "escalated", escalationReasons: ["amount_within_cap", "objection_open"] });
    const withHint = aboveCap({ duplicates: { nearDistance: 3 } });
    expect(autoCapEligible(withHint)).toBe(false);
    expect(routeReceipt({ mode: "manual", checks: withHint, sharedFareCents: 19000, terms: KIEL, rideId: UNSAMPLED }).status).toBe("escalated");
    // the usual seed range (fare_high 160 € + 10 %) also flags 190 € as implausible
    const implausible = runChecks(input({ declared: { totalCents: 19000 }, read: { source: "blind_read", amountTotalCents: 19000, receiptDatetime: "2026-12-14T06:40:00Z" } }));
    expect(routeReceipt({ mode: "manual", checks: implausible, sharedFareCents: 19000, terms: KIEL, rideId: UNSAMPLED }).escalationReasons)
      .toEqual(["amount_within_cap", "amount_plausible"]);
  });

  it("rules modes approve eligible receipts and name who decided", () => {
    const checks = runChecks(input());
    expect(routeReceipt({ mode: "rules", checks, sharedFareCents: 15000, terms: KIEL, rideId: UNSAMPLED, legalGateMet: true })).toEqual({
      status: "approved", escalationReasons: [], decision: "approve", decidedByKind: "rules", approvedAmountCents: 15000, countedAmountCents: 15000,
    });
    expect(routeReceipt({ mode: "rules_and_ai", checks, sharedFareCents: 15000, terms: KIEL, rideId: UNSAMPLED, legalGateMet: true, readSource: "ai" }).decidedByKind).toBe("ai");
    expect(routeReceipt({ mode: "rules", checks, sharedFareCents: 15000, terms: KIEL, rideId: UNSAMPLED, legalGateMet: false }))
      .toEqual({ status: "in_review", escalationReasons: [], autoBlockers: ["legal_gate"] });
    expect(routeReceipt({ mode: "rules", checks, sharedFareCents: 15000, terms: KIEL, rideId: UNSAMPLED, sampledPct: 100 }).autoBlockers).toEqual(["sampled"]);
  });
});

describe("recommend", () => {
  const rec = (checks: CheckResult[], F = 15000, kind: CheckInput["declared"]["kind"] = "meter_print", median: number | null = null) =>
    recommend({ checks, sharedFareCents: F, terms: KIEL, declaredKind: kind, routeMedianCents: median });

  it("unreadable -> resubmit, duplicate -> escalate, above cap -> approve_capped, clean -> approve", () => {
    expect(rec(runChecks(input({ read: { source: "blind_read", unreadable: true } }))).decision).toBe("resubmit");
    expect(rec(runChecks(input({ duplicates: { exactSha: true } }))).decision).toBe("escalate");
    const capped = rec(runChecks(input({ declared: { totalCents: 19000 }, read: { source: "blind_read", amountTotalCents: 19000, receiptDatetime: "2026-12-14T06:40:00Z" }, seed: null })), 19000);
    expect(capped).toEqual({ decision: "approve_capped", amount_cents: 16500, reasons: ["amount_within_cap"], rule_set_version: "2026-12-r2" });
    expect(rec(runChecks(input()))).toEqual({ decision: "approve", amount_cents: 15000, reasons: [], rule_set_version: "2026-12-r2" });
    expect(rec(runChecks(input({ objectionsOpen: 1 }))).decision).toBe("escalate");
  });

  // AGB § 6 Abs. 4: TaxiTeilen does not estimate a fare. A handwritten
  // receipt above the route median is escalated, never adjusted to it.
  it("handwritten above the route median without unlinked confirmation -> escalate, no amount", () => {
    const checks = runChecks(input({ declared: { kind: "handwritten_or_stamped" } }));
    expect(rec(checks, 15000, "handwritten_or_stamped", 14000))
      .toEqual({ decision: "escalate", amount_cents: null, reasons: ["handwritten_unconfirmed_above_median"], rule_set_version: "2026-12-r2" });
    expect(rec(checks, 15000, "handwritten_or_stamped", 15500).decision).toBe("approve");
  });

  it("v2 above the cap: a handwritten receipt above the median is escalated, never adjusted", () => {
    const V2 = { rCapCents: 19200, rMaxCents: 24000, rulesVersion: 2 as const };
    const checks = runChecks(input({
      declared: { kind: "handwritten_or_stamped", totalCents: 21000 },
      read: { source: "blind_read", amountTotalCents: 21000, receiptDatetime: "2026-12-14T06:40:00Z" },
      seed: null,
    }));
    for (const median of [16000, 20000]) {
      const r = recommend({ checks, sharedFareCents: 21000, terms: V2, declaredKind: "handwritten_or_stamped", routeMedianCents: median });
      expect(r.decision).not.toBe("adjust");
      expect(r.decision).toBe("escalate");
      expect(r.amount_cents).toBeNull();
    }
  });
});

describe("resolveObjection (G.5)", () => {
  const statement = (id: string, seen: number | null, o: Partial<ObjectionEvidence> = {}): ObjectionEvidence =>
    ({ id, reasonCode: "amount_wrong", witness: true, linkedToInitiator: false, seenAmountCents: seen, hasMeterPhoto: false, ...o });
  const photo = (id: string, seen: number, o: Partial<ObjectionEvidence> = {}) => statement(id, seen, { hasMeterPhoto: true, ...o });

  it("evidence of the receipt", () => {
    expect(receiptEvidence("meter_print_tse", true)).toBe("meter_print_tse_consistent");
    expect(receiptEvidence("meter_print_tse", false)).toBe("meter_print");
    expect(receiptEvidence("app_ereceipt", null)).toBe("app_ereceipt");
    expect(receiptEvidence("handwritten_or_stamped", null)).toBe("handwritten_or_stamped");
  });

  it("rule 4: a witness says the ride did not happen -> always a human", () => {
    expect(resolveObjection({ receiptKind: "meter_print_tse", tseConsistent: true, readMatchesDeclared: true, declaredTotalCents: 15000, objections: [statement("o1", 14000)], rideNotHappenedByWitness: true }))
      .toEqual({ recommendation: null, adjustAmountCents: null, rule: 4, objectionIds: ["o1"] });
  });

  it("rule 1: the receipt outranks every objector and the read matches -> reject", () => {
    expect(resolveObjection({ receiptKind: "meter_print_tse", tseConsistent: true, readMatchesDeclared: true, declaredTotalCents: 15000, objections: [photo("o1", 14000), statement("o2", 14100)] }))
      .toMatchObject({ recommendation: "reject", rule: 1, objectionIds: ["o1", "o2"] });
    expect(resolveObjection({ receiptKind: "meter_print", readMatchesDeclared: true, declaredTotalCents: 15000, objections: [statement("o1", 14000)] }))
      .toMatchObject({ recommendation: "reject", rule: 1 });
    // read does not match: no rejection
    expect(resolveObjection({ receiptKind: "meter_print", readMatchesDeclared: false, declaredTotalCents: 15000, objections: [statement("o1", 14000)] }).recommendation).toBeNull();
  });

  it("rule 2: an unlinked witness meter photo with a lower amount that outranks the receipt -> uphold at the photo amount", () => {
    expect(resolveObjection({ receiptKind: "meter_print", readMatchesDeclared: true, declaredTotalCents: 15000, objections: [photo("o1", 14000), photo("o2", 13800)] }))
      .toEqual({ recommendation: "uphold", adjustAmountCents: 13800, rule: 2, objectionIds: ["o1", "o2"] });
    // a linked witness's photo does not count
    expect(resolveObjection({ receiptKind: "meter_print", readMatchesDeclared: true, declaredTotalCents: 15000, objections: [photo("o1", 14000, { linkedToInitiator: true })] }).recommendation).toBeNull();
    // a photo does not outrank a meter print with consistent TSE
    expect(resolveObjection({ receiptKind: "meter_print_tse", tseConsistent: true, readMatchesDeclared: true, declaredTotalCents: 15000, objections: [photo("o1", 14000)] }).recommendation).toBe("reject");
  });

  it("rule 3: two unlinked statements within 2 € against a receipt without TSE -> uphold", () => {
    const base = { receiptKind: "handwritten_or_stamped" as const, readMatchesDeclared: true, declaredTotalCents: 15000 };
    expect(resolveObjection({ ...base, objections: [statement("o1", 14000), statement("o2", 14200)] }))
      .toEqual({ recommendation: "uphold", adjustAmountCents: 14200, rule: 3, objectionIds: ["o1", "o2"] });
    expect(resolveObjection({ ...base, objections: [statement("o1", 14000), statement("o2", 14201)] }).recommendation).toBeNull();
    expect(resolveObjection({ ...base, objections: [statement("o1", 14000), statement("o2", 14100, { linkedToInitiator: true })] }).recommendation).toBeNull();
    expect(resolveObjection({ ...base, receiptKind: "meter_print_tse", tseConsistent: false, readMatchesDeclared: false, objections: [statement("o1", 14000), statement("o2", 14100)] }).recommendation).toBeNull();
  });

  it("no objections -> nothing to recommend", () => {
    expect(resolveObjection({ receiptKind: "meter_print", readMatchesDeclared: true, declaredTotalCents: 15000, objections: [] }))
      .toEqual({ recommendation: null, adjustAmountCents: null, rule: null, objectionIds: [] });
  });
});
