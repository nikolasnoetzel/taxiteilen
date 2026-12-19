// cron-settlement timer rules (spec B.2, B.3 #2/#9/#11, N.3, E.5) on the
// timeline of the spec: ride Mo 14.12.2026 06:30 to the airport, 70 min.
import { describe, expect, it } from "vitest";
import {
  digestSlot,
  inNoReceiptHold,
  nightlySlot,
  overdueReviewItems,
  planTick,
  type TickRow,
} from "../../supabase/functions/_shared/settlement-cron";
import { parseSettlementConfig, SETTLEMENT_CONFIG_DEFAULTS } from "../../supabase/functions/_shared/settlement";

const config = SETTLEMENT_CONFIG_DEFAULTS;
const DEP = "2026-12-14T05:30:00.000Z"; // 06:30 Europe/Berlin
const at = (iso: string) => new Date(iso);
const row = (over: Partial<TickRow> = {}): TickRow => ({
  rideId: "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10",
  status: "pending_ride",
  rideStatus: "locked",
  direction: "to_hub",
  departureAt: DEP,
  effectiveDepartureAt: DEP,
  durationMin: 70,
  receiptDueAt: "2026-12-17T05:30:00.000Z",
  receiptsCount: 0,
  escalationReasons: [],
  decision: null,
  decidedAt: null,
  submittedAt: null,
  riderNotifiedAt: null,
  holdBackstopAt: null,
  settleDueAt: null,
  executionStartedAt: null,
  flightEstimates: [],
  heldRiders: 2,
  ...over,
});
const kinds = (r: TickRow, now: string) => planTick(r, at(now), config).map((a) => a.kind);

describe("timeline without upload (B.2 example)", () => {
  it("nothing before the nudge", () => {
    expect(kinds(row(), "2026-12-14T04:59:00Z")).toEqual([]);
  });

  it("nudge at 06:00 (T0 - 30 min), only with paying riders", () => {
    expect(kinds(row(), "2026-12-14T05:00:00Z")).toEqual(["nudge"]);
    expect(kinds(row({ heldRiders: 0 }), "2026-12-14T05:00:00Z")).toEqual([]);
  });

  it("opens the settlement at departure, only for a locked ride", () => {
    expect(kinds(row(), "2026-12-14T05:30:00Z")).toContain("activate");
    expect(kinds(row({ rideStatus: "open" }), "2026-12-14T05:30:00Z")).not.toContain("activate");
    expect(kinds(row({ rideStatus: "cancelled" }), "2026-12-14T05:30:00Z")).toEqual([]);
  });

  it("witness prompt at 07:40 (T0 + duration), stale after 2 h", () => {
    const r = row({ status: "awaiting_receipt" });
    expect(kinds(r, "2026-12-14T06:39:00Z")).not.toContain("witness_prompt");
    expect(kinds(r, "2026-12-14T06:40:00Z")).toContain("witness_prompt");
    expect(kinds(r, "2026-12-14T08:41:00Z")).not.toContain("witness_prompt");
    expect(kinds(row({ status: "awaiting_receipt", heldRiders: 0 }), "2026-12-14T06:40:00Z")).not.toContain("witness_prompt");
  });

  it("reminder 1 at 08:30, reminder 2 on Tuesday 06:30", () => {
    const r = row({ status: "awaiting_receipt" });
    expect(planTick(r, at("2026-12-14T07:29:00Z"), config)).not.toContainEqual({ kind: "reminder", n: 1 });
    expect(planTick(r, at("2026-12-14T07:30:00Z"), config)).toContainEqual({ kind: "reminder", n: 1 });
    expect(planTick(r, at("2026-12-15T05:30:00Z"), config)).toContainEqual({ kind: "reminder", n: 2 });
    expect(planTick(row({ status: "awaiting_receipt", receiptsCount: 1 }), at("2026-12-15T05:30:00Z"), config)
      .some((a) => a.kind === "reminder")).toBe(false);
  });

  it("hold on Thursday 17.12. 06:30, no reminder any more", () => {
    const r = row({ status: "awaiting_receipt" });
    expect(planTick(r, at("2026-12-17T05:29:00Z"), config)).not.toContainEqual({ kind: "hold", from: "awaiting_receipt" });
    const due = planTick(r, at("2026-12-17T05:30:00Z"), config);
    expect(due).toContainEqual({ kind: "hold", from: "awaiting_receipt" });
    expect(due.some((a) => a.kind === "reminder")).toBe(false);
  });

  it("urgent alert 6 h before the backstop, rule decision on Tuesday 22.12. 06:30 (N.3)", () => {
    const hold = row({ status: "no_receipt_hold", holdBackstopAt: "2026-12-22T05:30:00.000Z" });
    expect(kinds(hold, "2026-12-21T23:00:00Z")).toEqual([]);
    expect(planTick(hold, at("2026-12-22T00:00:00Z"), config)).toContainEqual({ kind: "urgent", deadline: "2026-12-22T05:30:00.000Z" });
    expect(kinds(hold, "2026-12-22T05:30:00Z")).toEqual(["backstop"]);
  });

  it("a declared 'kein Beleg' follows the same hold rules (4b)", () => {
    const declared = row({ status: "escalated", escalationReasons: ["no_receipt_declared"], holdBackstopAt: "2026-12-20T10:00:00.000Z" });
    expect(inNoReceiptHold(declared)).toBe(true);
    expect(kinds(declared, "2026-12-20T10:00:00Z")).toContain("backstop");
    expect(inNoReceiptHold({ ...declared, receiptsCount: 1 })).toBe(false);
    expect(inNoReceiptHold({ ...declared, escalationReasons: ["objection_open"] })).toBe(false);
  });
});

describe("timeline with upload", () => {
  it("alerts when the rider notice is not sent within 6 h (E.5)", () => {
    const r = row({ status: "in_review", receiptsCount: 1, submittedAt: "2026-12-14T07:55:00.000Z" });
    expect(kinds(r, "2026-12-14T13:54:00Z")).not.toContain("notice_missing");
    expect(kinds(r, "2026-12-14T13:55:00Z")).toContain("notice_missing");
    expect(kinds({ ...r, riderNotifiedAt: "2026-12-14T07:56:00.000Z" }, "2026-12-14T13:55:00Z")).not.toContain("notice_missing");
    expect(kinds({ ...r, heldRiders: 0 }, "2026-12-14T13:55:00Z")).not.toContain("notice_missing");
  });

  it("urgent alert for an undecided receipt 6 h before settle_due_at", () => {
    const r = row({ status: "escalated", receiptsCount: 1, submittedAt: "2026-12-14T07:55:00.000Z",
      riderNotifiedAt: "2026-12-14T07:56:00.000Z", settleDueAt: "2026-12-16T07:56:00.000Z" });
    expect(kinds(r, "2026-12-16T01:55:00Z")).toEqual([]);
    expect(planTick(r, at("2026-12-16T02:00:00Z"), config)).toEqual([{ kind: "urgent", deadline: "2026-12-16T07:56:00.000Z" }]);
    expect(kinds({ ...r, status: "approved" }, "2026-12-16T02:00:00Z")).toEqual([]);
  });

  it("no timers once settled or void", () => {
    for (const status of ["settled", "void"] as const) {
      expect(kinds(row({ status }), "2026-12-30T00:00:00Z")).toEqual([]);
    }
  });

  it("resubmit expires after 48 h into the hold", () => {
    const r = row({ status: "resubmit_requested", receiptsCount: 1, decidedAt: "2026-12-15T10:00:00.000Z" });
    expect(kinds(r, "2026-12-17T09:59:00Z")).not.toContain("hold");
    expect(planTick(r, at("2026-12-17T10:00:00Z"), config)).toContainEqual({ kind: "hold", from: "resubmit_requested" });
  });

  it("alerts on a run that hangs in executing for 24 h", () => {
    const r = row({ status: "executing", executionStartedAt: "2026-12-16T09:00:00.000Z" });
    expect(kinds(r, "2026-12-17T08:59:00Z")).toEqual([]);
    expect(kinds(r, "2026-12-17T09:00:00Z")).toEqual(["stuck_executing"]);
  });
});

describe("effective departure from the airport (B.2)", () => {
  const from = (estimates: Array<string | null>, over: Partial<TickRow> = {}) =>
    row({ direction: "from_hub", flightEstimates: estimates, ...over });

  it("follows the latest flight estimate and moves the receipt deadline", () => {
    const actions = planTick(from(["2026-12-14T07:00:00.000Z", null]), at("2026-12-14T04:00:00Z"), config);
    expect(actions[0]).toEqual({
      kind: "update_departure",
      effectiveDepartureAt: "2026-12-14T07:00:00.000Z",
      receiptDueAt: "2026-12-17T07:00:00.000Z",
    });
  });

  it("never more than 12 h after the booked departure, never before it", () => {
    const late = planTick(from(["2026-12-15T05:30:00.000Z"]), at("2026-12-14T04:00:00Z"), config)[0];
    expect(late).toMatchObject({ kind: "update_departure", effectiveDepartureAt: "2026-12-14T17:30:00.000Z" });
    expect(planTick(from(["2026-12-14T04:00:00.000Z"]), at("2026-12-14T04:00:00Z"), config)
      .some((a) => a.kind === "update_departure")).toBe(false);
  });

  it("stops following once the ride has departed or a receipt is in", () => {
    expect(planTick(from(["2026-12-14T09:00:00.000Z"], { effectiveDepartureAt: "2026-12-14T07:00:00.000Z" }), at("2026-12-14T07:30:00Z"), config)
      .some((a) => a.kind === "update_departure")).toBe(false);
    expect(planTick(from(["2026-12-14T09:00:00.000Z"], { receiptsCount: 1 }), at("2026-12-14T04:00:00Z"), config)
      .some((a) => a.kind === "update_departure")).toBe(false);
  });

  it("to the airport the booked departure counts", () => {
    expect(planTick(row({ flightEstimates: ["2026-12-14T09:00:00.000Z"] }), at("2026-12-14T04:00:00Z"), config)
      .some((a) => a.kind === "update_departure")).toBe(false);
  });
});

describe("digest and nightly slots (Europe/Berlin)", () => {
  it("digest at 08:00, 13:00 and 19:00, within the first 50 minutes", () => {
    expect(digestSlot(at("2026-12-14T07:10:00Z"), config.admin_digest_hours)).toBe("2026-12-14T08");
    expect(digestSlot(at("2026-12-14T07:55:00Z"), config.admin_digest_hours)).toBeNull();
    expect(digestSlot(at("2026-12-14T12:03:00Z"), config.admin_digest_hours)).toBe("2026-12-14T13");
    expect(digestSlot(at("2026-12-14T18:13:00Z"), config.admin_digest_hours)).toBe("2026-12-14T19");
    expect(digestSlot(at("2026-12-14T10:03:00Z"), config.admin_digest_hours)).toBeNull();
    expect(digestSlot(at("2026-07-14T06:03:00Z"), config.admin_digest_hours)).toBe("2026-07-14T08");
  });

  it("nightly between 03:00 and 03:59", () => {
    expect(nightlySlot(at("2026-12-14T02:13:00Z"))).toBe("2026-12-14");
    expect(nightlySlot(at("2026-12-14T03:13:00Z"))).toBeNull();
    expect(nightlySlot(at("2026-07-14T01:13:00Z"))).toBe("2026-07-14");
  });
});

describe("review fixes: timers that never fired", () => {
  const from = (estimates: Array<string | null>, over: Partial<TickRow> = {}) =>
    row({ direction: "from_hub", flightEstimates: estimates, ...over });

  it("S7: a delay first reported after the scheduled time still moves T0' later", () => {
    // departure 05:30, flight on time until then; at 05:35 the estimate says 07:00
    const r = from(["2026-12-14T07:00:00.000Z"], { status: "awaiting_receipt" });
    const actions = planTick(r, at("2026-12-14T05:43:00Z"), config);
    expect(actions).toContainEqual({
      kind: "update_departure", effectiveDepartureAt: "2026-12-14T07:00:00.000Z", receiptDueAt: "2026-12-17T07:00:00.000Z",
    });
  });

  it("S7: after T0' passed it never moves earlier, and polling ends at departure + 2 h", () => {
    const r = from(["2026-12-14T05:40:00.000Z"], { status: "awaiting_receipt", effectiveDepartureAt: "2026-12-14T06:00:00.000Z" });
    expect(planTick(r, at("2026-12-14T06:10:00Z"), config).some((a) => a.kind === "update_departure")).toBe(false);
    const later = from(["2026-12-14T08:00:00.000Z"], { status: "awaiting_receipt", effectiveDepartureAt: "2026-12-14T06:00:00.000Z" });
    expect(planTick(later, at("2026-12-14T06:10:00Z"), config).some((a) => a.kind === "update_departure")).toBe(true);
    expect(planTick(later, at("2026-12-14T07:31:00Z"), config).some((a) => a.kind === "update_departure")).toBe(false);
  });

  it("S3: an approved no-receipt decision whose notice never went out alerts after 6 h", () => {
    const r = row({ status: "approved", decision: "settle_no_receipt", decidedAt: "2026-12-19T10:00:00.000Z", submittedAt: null });
    expect(kinds(r, "2026-12-19T15:59:00Z")).not.toContain("notice_missing");
    expect(kinds(r, "2026-12-19T16:00:00Z")).toContain("notice_missing");
    expect(kinds({ ...r, heldRiders: 0 }, "2026-12-19T16:00:00Z")).toEqual([]);
  });

  it("S3: approved and notified but without settle_due_at (a raised amount notice lost) alerts after 6 h", () => {
    const r = row({
      status: "approved", decision: "approve", decidedAt: "2026-12-15T10:00:00.000Z", submittedAt: "2026-12-14T09:00:00.000Z",
      riderNotifiedAt: "2026-12-14T09:05:00.000Z", settleDueAt: null,
    });
    expect(kinds(r, "2026-12-15T15:59:00Z")).not.toContain("settle_due_missing");
    expect(kinds(r, "2026-12-15T16:00:00Z")).toContain("settle_due_missing");
    expect(kinds({ ...r, settleDueAt: "2026-12-17T10:00:00.000Z" }, "2026-12-15T16:00:00Z")).not.toContain("settle_due_missing");
  });
});

describe("AGB receipt-2: fallback for items stuck in review (P20)", () => {
  it("a receipt in review for 48 hours without a decision alerts the admins", () => {
    const r = row({ status: "in_review", receiptsCount: 1, submittedAt: "2026-12-14T09:00:00.000Z" });
    expect(kinds(r, "2026-12-16T08:59:00Z")).not.toContain("review_overdue");
    expect(planTick(r, at("2026-12-16T09:00:00Z"), config)).toContainEqual({ kind: "review_overdue", since: "2026-12-14T09:00:00.000Z" });
    for (const status of ["escalated", "extracting"] as const) {
      expect(kinds({ ...r, status }, "2026-12-16T09:00:00Z")).toContain("review_overdue");
    }
    for (const status of ["approved", "executing", "settled", "void"] as const) {
      expect(kinds({ ...r, status }, "2026-12-16T09:00:00Z")).not.toContain("review_overdue");
    }
  });

  it("undecided 10 days after departure: escalated with an alert naming the 14-day date", () => {
    const r = row({ status: "in_review", receiptsCount: 1, submittedAt: "2026-12-14T09:00:00.000Z" });
    expect(kinds(r, "2026-12-24T05:29:00Z")).not.toContain("settlement_deadline");
    const due = { kind: "settlement_deadline", deadline: "2026-12-28T05:30:00.000Z" };
    expect(planTick(r, at("2026-12-24T05:30:00Z"), config)).toContainEqual({ ...due, escalate: true });
    expect(planTick({ ...r, status: "extracting" }, at("2026-12-24T05:30:00Z"), config)).toContainEqual({ ...due, escalate: true });
    // already with a person, or blocked: alert only
    for (const status of ["escalated", "approved", "no_receipt_hold", "resubmit_requested"] as const) {
      expect(planTick({ ...r, status }, at("2026-12-24T05:30:00Z"), config)).toContainEqual({ ...due, escalate: false });
    }
    for (const status of ["executing", "settled", "void"] as const) {
      expect(kinds({ ...r, status }, "2026-12-27T00:00:00Z")).not.toContain("settlement_deadline");
    }
  });

  it("open objections and reports older than 48 hours, oldest first", () => {
    const items = [
      { kind: "report" as const, id: "d1", rideId: "r1", createdAt: "2026-12-14T10:00:00.000Z" },
      { kind: "objection" as const, id: "o1", rideId: "r1", createdAt: "2026-12-14T08:00:00.000Z" },
      { kind: "objection" as const, id: "o2", rideId: "r2", createdAt: "2026-12-15T09:00:00.000Z" },
    ];
    expect(overdueReviewItems(items, at("2026-12-16T09:59:00Z")).map((i) => i.id)).toEqual(["o1"]);
    expect(overdueReviewItems(items, at("2026-12-16T10:00:00Z")).map((i) => i.id)).toEqual(["o1", "d1"]);
    expect(overdueReviewItems(items, at("2026-12-16T07:59:00Z"))).toEqual([]);
  });
});

describe("P23: receipts are reviewed by a person unless the owner switches it", () => {
  it("review_mode is manual by default and without a stored value", () => {
    expect(SETTLEMENT_CONFIG_DEFAULTS.review_mode).toBe("manual");
    expect(parseSettlementConfig([]).review_mode).toBe("manual");
    expect(parseSettlementConfig(null).review_mode).toBe("manual");
    expect(parseSettlementConfig([{ key: "review_mode", value: "something" }]).review_mode).toBe("manual");
  });
});
