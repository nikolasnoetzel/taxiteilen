import { describe, expect, it } from "vitest";
import {
  REFUND_STATUSES,
  REPLACE_STATUSES,
  SETTLEMENT_CONFIG_DEFAULTS,
  SETTLEMENT_STATUSES,
  SETTLEMENT_TRANSITIONS,
  STICKY_REFUND_STATUSES,
  TERMINAL_SETTLEMENT_STATUSES,
  UPLOAD_STATUSES,
  VOIDABLE_STATUSES,
  amountNoticePending,
  berlinDate,
  berlinDatesBetween,
  canTransition,
  effectiveDepartureAt,
  effectiveReviewMode,
  holdBackstopAt,
  isSampled,
  needsUrgentAlert,
  nextRefundStatus,
  objectionDeadline,
  parseSettlementConfig,
  resubmitDeadline,
  rideWindowDates,
  settleDueAt,
  settlementTimers,
  type SettlementRefundStatus,
  type SettlementStatus,
} from "@/lib/settlement";

const iso = (d: Date | null) => d?.toISOString() ?? null;

describe("settlement state machine (B.3)", () => {
  // B.3 rows #2 to #15, written out once more from the spec table.
  const allowed: Array<[SettlementStatus, SettlementStatus]> = [
    ["pending_ride", "awaiting_receipt"], // #2
    ...(["pending_ride", "awaiting_receipt", "in_review", "escalated", "resubmit_requested", "no_receipt_hold", "approved", "extracting"] as const)
      .map((s) => [s, "void"] as [SettlementStatus, SettlementStatus]), // #3, #12 (+ extracting, B.5)
    ...(["awaiting_receipt", "resubmit_requested"] as const).flatMap((s) =>
      (["in_review", "escalated", "approved", "extracting", "no_receipt_hold"] as const).map((t) => [s, t] as [SettlementStatus, SettlementStatus])), // #4, #4b, #9
    ["no_receipt_hold", "escalated"], // #5
    ["in_review", "escalated"], ["approved", "escalated"], // #6, #8, #8b
    ["extracting", "in_review"], ["extracting", "escalated"], ["extracting", "approved"], // #7
    ["in_review", "approved"], ["escalated", "approved"], ["no_receipt_hold", "approved"], // #10
    ["in_review", "resubmit_requested"], ["escalated", "resubmit_requested"], ["no_receipt_hold", "resubmit_requested"], // #11
    ["approved", "in_review"], // #13
    ["approved", "executing"], // #14
    ["executing", "settled"], // #15
  ];
  const key = (a: string, b: string) => `${a}>${b}`;
  const allowedSet = new Set(allowed.map(([a, b]) => key(a, b)));

  it("allows exactly the B.3 transitions (plus same-state patches of open states)", () => {
    for (const from of SETTLEMENT_STATUSES) {
      for (const to of SETTLEMENT_STATUSES) {
        const expected = from === to ? !TERMINAL_SETTLEMENT_STATUSES.includes(from) : allowedSet.has(key(from, to));
        expect(canTransition(from, to), key(from, to)).toBe(expected);
      }
    }
    const listed = Object.entries(SETTLEMENT_TRANSITIONS).flatMap(([f, ts]) => ts.map((t) => key(f, t)));
    expect(new Set(listed)).toEqual(allowedSet);
  });

  it("nothing leaves settled or void; executing only goes to settled", () => {
    for (const to of SETTLEMENT_STATUSES) {
      expect(canTransition("settled", to)).toBe(false);
      expect(canTransition("void", to)).toBe(false);
      if (to !== "settled" && to !== "executing") expect(canTransition("executing", to)).toBe(false);
    }
    expect(canTransition("executing", "void")).toBe(false);
    expect(canTransition("approved", "settled")).toBe(false);
  });

  it("every voidable state can be voided; upload and replacement states are consistent", () => {
    for (const s of VOIDABLE_STATUSES) expect(canTransition(s, "void")).toBe(true);
    expect(VOIDABLE_STATUSES).not.toContain("executing");
    for (const s of REPLACE_STATUSES) expect(canTransition(s, "escalated") || s === "escalated").toBe(true);
    expect(UPLOAD_STATUSES).toEqual(["pending_ride", "awaiting_receipt", "resubmit_requested", "no_receipt_hold"]);
  });
});

describe("settlement refund status (C.3)", () => {
  it("applies forward transitions and refuses the rest", () => {
    expect(nextRefundStatus("pending", "succeeded")).toBe("applied");
    expect(nextRefundStatus("pending", "failed")).toBe("applied");
    expect(nextRefundStatus("succeeded", "failed")).toBe("applied"); // late card failure
    expect(nextRefundStatus("failed", "manual_paid")).toBe("applied");
    expect(nextRefundStatus("canceled", "manual_paid")).toBe("applied");
    expect(nextRefundStatus("pending", "blocked_chargeback")).toBe("applied");
    expect(nextRefundStatus("blocked_chargeback", "pending")).toBe("applied");
    expect(nextRefundStatus("blocked_chargeback", "not_needed_chargeback")).toBe("applied");
    expect(nextRefundStatus("none", "pending")).toBe("not_allowed");
    expect(nextRefundStatus("manual_paid", "failed")).toBe("not_allowed");
    expect(nextRefundStatus("pending", "pending")).toBe("unchanged");
    expect(nextRefundStatus(null, "succeeded")).toBe("not_allowed");
  });

  it("sticky states are never overwritten by succeeded or pending", () => {
    for (const s of STICKY_REFUND_STATUSES) {
      expect(nextRefundStatus(s, "succeeded")).toBe("ignored_sticky");
      expect(nextRefundStatus(s, "pending")).toBe("ignored_sticky");
    }
  });

  it("ignores out-of-order events (older or equal to the last applied one)", () => {
    const last = "2026-12-16T09:00:00Z";
    expect(nextRefundStatus("pending", "succeeded", { eventCreatedAt: "2026-12-16T08:59:59Z", lastEventAt: last })).toBe("ignored_stale");
    expect(nextRefundStatus("pending", "succeeded", { eventCreatedAt: last, lastEventAt: last })).toBe("ignored_stale");
    expect(nextRefundStatus("pending", "succeeded", { eventCreatedAt: "2026-12-16T09:00:01Z", lastEventAt: last })).toBe("applied");
    // an event without a timestamp (manual action) is never stale
    expect(nextRefundStatus("failed", "manual_paid", { eventCreatedAt: null, lastEventAt: last })).toBe("applied");
  });

  it("the outcome table covers every pair", () => {
    for (const from of REFUND_STATUSES) {
      for (const to of REFUND_STATUSES) {
        const out = nextRefundStatus(from as SettlementRefundStatus, to as SettlementRefundStatus);
        expect(["applied", "unchanged", "ignored_sticky", "not_allowed"]).toContain(out);
      }
    }
  });
});

describe("timers (B.2): ride Mo 14.12.2026 06:30 Europe/Berlin, to_hub, 70 min", () => {
  const departure = "2026-12-14T05:30:00Z"; // 06:30 CET
  const payoutDue = "2026-12-16T05:30:00Z"; // Mi 06:30
  const t = settlementTimers({ departureAt: departure, durationMin: 70 });

  it("nudge 06:00, upload opens 06:30, earliest upload 07:12, witness prompt 07:40", () => {
    expect(iso(t.nudgeAt)).toBe("2026-12-14T05:00:00.000Z");
    expect(iso(t.uploadOpensAt)).toBe("2026-12-14T05:30:00.000Z");
    expect(iso(t.earliestUploadAt)).toBe("2026-12-14T06:12:00.000Z");
    expect(iso(t.witnessPromptAt)).toBe("2026-12-14T06:40:00.000Z");
  });

  it("reminders 08:30 and Di 06:30, hold Do 17.12. 06:30, backstop Di 22.12. 06:30", () => {
    expect(t.reminderAt.map(iso)).toEqual(["2026-12-14T07:30:00.000Z", "2026-12-15T05:30:00.000Z"]);
    expect(iso(t.receiptDueAt)).toBe("2026-12-17T05:30:00.000Z");
    expect(iso(holdBackstopAt(t.receiptDueAt))).toBe("2026-12-22T05:30:00.000Z");
  });

  it("rider mail 08:56 -> objection until Mi 08:56 -> settle_due_at Mi 08:56", () => {
    const riderNotifiedAt = "2026-12-14T07:56:00Z";
    expect(iso(objectionDeadline({ riderNotifiedAt, payoutDueAt: payoutDue }))).toBe("2026-12-16T07:56:00.000Z");
    expect(iso(settleDueAt({ riderNotifiedAt, payoutDueAt: payoutDue, heldRiderPayments: 3 }))).toBe("2026-12-16T07:56:00.000Z");
  });

  it("payout_due_at wins when the notice went out early; no notice means not due", () => {
    const early = "2026-12-13T07:00:00Z";
    expect(iso(objectionDeadline({ riderNotifiedAt: early, payoutDueAt: payoutDue }))).toBe("2026-12-16T05:30:00.000Z");
    expect(objectionDeadline({ riderNotifiedAt: null, payoutDueAt: payoutDue })).toBeNull();
    expect(settleDueAt({ riderNotifiedAt: null, payoutDueAt: payoutDue, heldRiderPayments: 2 })).toBeNull();
    // nobody holds a payment: no notice needed
    expect(iso(settleDueAt({ riderNotifiedAt: null, payoutDueAt: payoutDue, heldRiderPayments: 0 }))).toBe("2026-12-16T05:30:00.000Z");
  });

  it("an amount notice after an escalation restarts the window; a pending amount notice blocks", () => {
    const deadline = objectionDeadline({
      riderNotifiedAt: "2026-12-14T07:56:00Z", amountNotifiedAt: "2026-12-16T12:00:00Z", payoutDueAt: payoutDue,
    });
    expect(iso(deadline)).toBe("2026-12-18T12:00:00.000Z");
    expect(settleDueAt({ riderNotifiedAt: "2026-12-14T07:56:00Z", payoutDueAt: payoutDue, heldRiderPayments: 1, amountNoticePending: true })).toBeNull();
    expect(amountNoticePending(null, 12000)).toBe(true);
    expect(amountNoticePending(12000, 12000)).toBe(false);
    expect(amountNoticePending(12000, 11000)).toBe(false); // lowering never restarts
    expect(amountNoticePending(12000, 12500)).toBe(true);
  });

  it("resubmit deadline 48 h after the decision; urgent alert below 6 h", () => {
    expect(iso(resubmitDeadline("2026-12-15T10:00:00Z"))).toBe("2026-12-17T10:00:00.000Z");
    const now = new Date("2026-12-16T00:00:00Z");
    expect(needsUrgentAlert(["2026-12-16T05:59:00Z"], now)).toBe(true);
    expect(needsUrgentAlert(["2026-12-16T06:01:00Z", null], now)).toBe(false);
  });
});

describe("effective departure with flight delays (B.2)", () => {
  const dep = "2026-12-14T20:00:00Z";
  it("to_hub ignores flights", () => {
    expect(iso(effectiveDepartureAt("to_hub", dep, ["2026-12-14T23:00:00Z"]))).toBe("2026-12-14T20:00:00.000Z");
  });
  it("from_hub follows the latest estimated landing, not earlier than departure, at most 12 h later", () => {
    expect(iso(effectiveDepartureAt("from_hub", dep, []))).toBe("2026-12-14T20:00:00.000Z");
    expect(iso(effectiveDepartureAt("from_hub", dep, ["2026-12-14T19:10:00Z"]))).toBe("2026-12-14T20:00:00.000Z");
    expect(iso(effectiveDepartureAt("from_hub", dep, ["2026-12-14T21:00:00Z", "2026-12-14T23:00:00Z", null]))).toBe("2026-12-14T23:00:00.000Z");
    expect(iso(effectiveDepartureAt("from_hub", dep, ["2026-12-15T16:00:00Z"]))).toBe("2026-12-15T08:00:00.000Z");
  });
  it("timers then run from the effective departure", () => {
    const t0 = effectiveDepartureAt("from_hub", dep, ["2026-12-14T23:00:00Z"]);
    const t = settlementTimers({ departureAt: dep, effectiveDepartureAt: t0, durationMin: 60 });
    expect(iso(t.nudgeAt)).toBe("2026-12-14T19:30:00.000Z"); // nudge stays on the booked departure
    expect(iso(t.receiptDueAt)).toBe("2026-12-17T23:00:00.000Z");
  });
});

describe("Europe/Berlin dates (DST)", () => {
  it("converts instants to Berlin calendar dates across both DST switches", () => {
    expect(berlinDate("2026-12-14T23:30:00Z")).toBe("2026-12-15"); // CET +1
    expect(berlinDate("2026-07-01T22:30:00Z")).toBe("2026-07-02"); // CEST +2
    expect(berlinDate("2026-03-29T00:30:00Z")).toBe("2026-03-29"); // 01:30 CET, before the switch
    expect(berlinDate("2026-10-24T22:30:00Z")).toBe("2026-10-25"); // 00:30 CEST
    expect(berlinDate("2026-10-24T21:30:00Z")).toBe("2026-10-24"); // 23:30 CEST
  });
  it("lists the dates a ride touches", () => {
    expect(rideWindowDates("2026-12-14T22:30:00Z", 90)).toEqual(["2026-12-14", "2026-12-15"]);
    expect(rideWindowDates("2026-12-14T05:30:00Z", 70)).toEqual(["2026-12-14"]);
    expect(berlinDatesBetween("2026-10-24T21:00:00Z", "2026-10-25T23:30:00Z")).toEqual(["2026-10-24", "2026-10-25", "2026-10-26"]);
  });
});

describe("config and review mode (D.4, B.4, N)", () => {
  it("launch defaults: switched off, manual review, no AI, fee 15 %, buffer 20 %, top-up rules", () => {
    expect(SETTLEMENT_CONFIG_DEFAULTS).toMatchObject({
      receipt_model_enabled: false, review_mode: "manual", ai_shadow: false, ai_extraction_enabled: false,
      buffer_pct: 20, objection_auto_resolve: false, blind_read_pct: 100,
      // owner decisions 17.12.2026 (democratic settlement)
      terms_version_receipt: "receipt-2", settlement_rules_version: 2, topup_max_pct: 150, topup_min_cents: 50,
      topup_payment_days: 7, topup_reminder_days: [2, 6],
    });
    expect(parseSettlementConfig(null)).toEqual(SETTLEMENT_CONFIG_DEFAULTS);
  });

  it("reads rows and keeps the default for values of the wrong shape", () => {
    const cfg = parseSettlementConfig([
      { key: "receipt_model_enabled", value: true },
      { key: "review_mode", value: "yolo" },
      { key: "buffer_pct", value: "12" },
      { key: "receipt_reminder_hours", value: [3, 30] },
      { key: "receipt_time_tolerance_min", value: { before: 30 } },
      { key: "ai_provider", value: "provider-x" },
      { key: "unknown_key", value: 1 },
    ]);
    expect(cfg.receipt_model_enabled).toBe(true);
    expect(cfg.review_mode).toBe("manual");
    expect(cfg.buffer_pct).toBe(20);
    expect(cfg.receipt_reminder_hours).toEqual([3, 30]);
    expect(cfg.receipt_time_tolerance_min).toEqual({ before: 30, after: 360 });
    expect(cfg.ai_provider).toBe("provider-x");
    expect("unknown_key" in cfg).toBe(false);
    // the defaults object itself is not mutated
    expect(SETTLEMENT_CONFIG_DEFAULTS.receipt_reminder_hours).toEqual([2, 24]);
  });

  it("a mode whose legal gate is not met runs as manual", () => {
    expect(effectiveReviewMode("manual", 0)).toEqual({ mode: "manual", downgraded: false });
    expect(effectiveReviewMode("rules", 0)).toEqual({ mode: "manual", downgraded: true });
    expect(effectiveReviewMode("rules", 1)).toEqual({ mode: "rules", downgraded: false });
    expect(effectiveReviewMode("rules_and_ai", 1)).toEqual({ mode: "manual", downgraded: true });
    expect(effectiveReviewMode("rules_and_ai", 2)).toEqual({ mode: "rules_and_ai", downgraded: false });
  });

  it("samples deterministically by ride id", () => {
    const ids = Array.from({ length: 4000 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const hits = ids.filter((id) => isSampled(id, 10)).length;
    expect(hits).toBeGreaterThan(250);
    expect(hits).toBeLessThan(550);
    expect(ids.map((id) => isSampled(id, 10))).toEqual(ids.map((id) => isSampled(id, 10)));
    expect(isSampled(ids[0], 0)).toBe(false);
    expect(isSampled(ids[0], 100)).toBe(true);
  });
});
