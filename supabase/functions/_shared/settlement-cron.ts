// Pure timer rules of cron-settlement (spec B.2, B.3 #2/#9/#11, N.3, E.1).
// The cron function loads the rows, asks planTick() what is due and does it;
// once-only mails are guarded by ride_group_events markers. Shared with vitest.
import {
  effectiveDepartureAt,
  isNoReceiptHold,
  type RideDirection,
  type SettlementConfig,
  type SettlementStatus,
  settlementTimers,
  URGENT_ALERT_HOURS,
} from "./settlement.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** A nudge or witness prompt older than this is not sent any more (cron outage). */
export const PROMPT_STALE_HOURS = 2;
/** Notice not sent within this time after a submission: admin alert (E.5). */
export const NOTICE_ALERT_HOURS = 6;
/** executing for longer than this: admin alert. */
export const STUCK_EXECUTING_HOURS = 24;
/**
 * AGB § 6 Abs. 4 and 6, § 9 Abs. 2: a receipt, an objection or a report
 * without a decision for this long alerts the admins (once per item).
 */
export const REVIEW_ALERT_HOURS = 48;
/** AGB § 5 Abs. 7, § 7 Abs. 3: refunds and the payout are due at the latest this many days after departure. */
export const SETTLEMENT_LATEST_DAYS = 14;
/** Undecided this many days after departure: escalated with an urgent alert, well before SETTLEMENT_LATEST_DAYS. */
export const SETTLEMENT_ESCALATE_DAYS = 10;
const DAY = 24 * HOUR;

export interface TickRow {
  rideId: string;
  status: SettlementStatus;
  rideStatus: string;
  direction: RideDirection;
  departureAt: string;
  effectiveDepartureAt: string;
  durationMin: number;
  receiptDueAt: string;
  receiptsCount: number;
  escalationReasons: string[];
  decision: string | null;
  decidedAt: string | null;
  submittedAt: string | null;
  riderNotifiedAt: string | null;
  holdBackstopAt: string | null;
  settleDueAt: string | null;
  executionStartedAt: string | null;
  /** v2: end of the top-up window; execution may legitimately wait for it */
  topupsOpenUntil?: string | null;
  /** latest expected_at of the ride's open money_waits (items waiting for the platform balance) */
  moneyWaitUntil?: string | null;
  /** flight_estimated_at of active members (from_hub only) */
  flightEstimates?: Array<string | null>;
  /** riders with a held payment */
  heldRiders: number;
}

export type TickAction =
  | { kind: "update_departure"; effectiveDepartureAt: string; receiptDueAt: string }
  | { kind: "activate" }
  | { kind: "nudge" }
  | { kind: "witness_prompt" }
  | { kind: "reminder"; n: 1 | 2 }
  | { kind: "hold"; from: "awaiting_receipt" | "resubmit_requested" }
  | { kind: "backstop" }
  | { kind: "urgent"; deadline: string }
  | { kind: "notice_missing" }
  | { kind: "settle_due_missing" }
  | { kind: "stuck_executing" }
  | { kind: "review_overdue"; since: string }
  | { kind: "settlement_deadline"; deadline: string; escalate: boolean };

/** Flight polling (cron-flight-status) runs until departure_at + 2 h; T0' follows it until then. */
export const FLIGHT_POLL_AFTER_DEPARTURE_HOURS = 2;

/** Hold rules apply: no_receipt_hold, or "kein Beleg" declared and still no receipt (4b). */
export function inNoReceiptHold(row: Pick<TickRow, "status" | "escalationReasons" | "receiptsCount">): boolean {
  return isNoReceiptHold({
    status: row.status, receiptsCount: row.receiptsCount, noReceiptDeclared: row.escalationReasons.includes("no_receipt_declared"),
  });
}

/** What is due for one settlement at `now`. Several actions can be due at once. */
export function planTick(row: TickRow, now: Date, config: SettlementConfig): TickAction[] {
  const actions: TickAction[] = [];
  const t = now.getTime();
  let status = row.status;
  let effective = new Date(row.effectiveDepartureAt);
  let receiptDue = new Date(row.receiptDueAt);

  // B.2: T0' follows the latest flight estimate while flights are polled
  // (until departure_at + 2 h) and no receipt is in. Before T0' it may move
  // either way; once T0' has passed it only moves later (a delay reported
  // after the scheduled time still counts, an anchor in the past never comes back).
  if (row.direction === "from_hub" && (status === "pending_ride" || status === "awaiting_receipt") &&
      row.receiptsCount === 0 && t < new Date(row.departureAt).getTime() + FLIGHT_POLL_AFTER_DEPARTURE_HOURS * HOUR) {
    const next = effectiveDepartureAt(row.direction, row.departureAt, row.flightEstimates ?? []);
    const passed = t >= effective.getTime();
    if (next.getTime() !== effective.getTime() && (!passed || next.getTime() > effective.getTime())) {
      effective = next;
      receiptDue = new Date(next.getTime() + config.receipt_deadline_hours * HOUR);
      actions.push({ kind: "update_departure", effectiveDepartureAt: next.toISOString(), receiptDueAt: receiptDue.toISOString() });
    }
  }

  const timers = settlementTimers({
    departureAt: row.departureAt,
    effectiveDepartureAt: effective,
    durationMin: row.durationMin,
    config,
  });

  // B.3 #2: open after departure (the RPC also requires the ride to be locked).
  if (status === "pending_ride" && t >= new Date(row.departureAt).getTime() && row.rideStatus === "locked") {
    actions.push({ kind: "activate" });
    status = "awaiting_receipt";
  }

  const waiting = status === "pending_ride" || status === "awaiting_receipt";
  if (waiting && row.receiptsCount === 0 && row.heldRiders > 0 && t >= timers.nudgeAt.getTime() &&
      t < new Date(row.departureAt).getTime() + PROMPT_STALE_HOURS * HOUR && ["locked", "open"].includes(row.rideStatus)) {
    actions.push({ kind: "nudge" });
  }

  const afterRide = !["pending_ride", "executing", "settled", "void"].includes(status);
  if (afterRide && row.heldRiders > 0 && t >= timers.witnessPromptAt.getTime() &&
      t < timers.witnessPromptAt.getTime() + PROMPT_STALE_HOURS * HOUR) {
    actions.push({ kind: "witness_prompt" });
  }

  if (status === "awaiting_receipt" && row.receiptsCount === 0 && t < receiptDue.getTime()) {
    const [r1, r2] = timers.reminderAt;
    if (r2 && t >= r2.getTime()) actions.push({ kind: "reminder", n: 2 });
    else if (r1 && t >= r1.getTime()) actions.push({ kind: "reminder", n: 1 });
  }

  // B.3 #9: deadline passed without a receipt.
  if (status === "awaiting_receipt" && t >= receiptDue.getTime()) {
    actions.push({ kind: "hold", from: "awaiting_receipt" });
  }
  // B.2 resubmit deadline: decided_at + resubmit_hours.
  if (status === "resubmit_requested" && row.decidedAt &&
      t >= new Date(row.decidedAt).getTime() + config.resubmit_hours * HOUR) {
    actions.push({ kind: "hold", from: "resubmit_requested" });
  }

  // N.3: the rule decides after hold_backstop_hours.
  if (inNoReceiptHold({ ...row, status }) && row.holdBackstopAt && t >= new Date(row.holdBackstopAt).getTime()) {
    actions.push({ kind: "backstop" });
  }

  // B.2 urgent alert: an undecided item close to its deadline.
  if (["in_review", "escalated", "no_receipt_hold", "extracting"].includes(status)) {
    const deadlines = [row.settleDueAt, row.holdBackstopAt].filter((d): d is string => !!d);
    const soon = deadlines.filter((d) => new Date(d).getTime() < t + URGENT_ALERT_HOURS * HOUR)
      .sort((a, b) => Date.parse(a) - Date.parse(b));
    if (soon.length && !actions.some((a) => a.kind === "backstop")) actions.push({ kind: "urgent", deadline: soon[0] });
  }

  // E.5: a receipt is in (or a no-receipt decision was made), riders hold
  // money, but no notice went out within 6 h.
  const noticeBase = row.submittedAt ?? (status === "approved" ? row.decidedAt : null);
  if (["in_review", "escalated", "approved", "extracting"].includes(status) && row.heldRiders > 0 &&
      noticeBase && !row.riderNotifiedAt && t >= new Date(noticeBase).getTime() + NOTICE_ALERT_HOURS * HOUR) {
    actions.push({ kind: "notice_missing" });
  }
  // Approved and notified, but settle_due_at never got a date (a raised
  // amount whose notice never went out): money would stay held silently.
  if (status === "approved" && row.heldRiders > 0 && row.riderNotifiedAt && !row.settleDueAt && row.decidedAt &&
      t >= new Date(row.decidedAt).getTime() + NOTICE_ALERT_HOURS * HOUR) {
    actions.push({ kind: "settle_due_missing" });
  }

  // AGB § 6 Abs. 4: a receipt in review for 48 hours without a decision
  // alerts the admins (once per submission).
  if (["in_review", "escalated", "extracting"].includes(status) && row.submittedAt &&
      t >= new Date(row.submittedAt).getTime() + REVIEW_ALERT_HOURS * HOUR) {
    actions.push({ kind: "review_overdue", since: row.submittedAt });
  }
  // AGB § 5 Abs. 7, § 7 Abs. 3: refunds and the payout are due at the latest
  // 14 days after departure. Still undecided after 10 days: escalated (from
  // review) and an urgent alert naming the date.
  if (!["pending_ride", "executing", "settled", "void"].includes(status) &&
      t >= new Date(row.departureAt).getTime() + SETTLEMENT_ESCALATE_DAYS * DAY) {
    actions.push({
      kind: "settlement_deadline",
      deadline: new Date(new Date(row.departureAt).getTime() + SETTLEMENT_LATEST_DAYS * DAY).toISOString(),
      escalate: status === "in_review" || status === "extracting",
    });
  }

  if (status === "executing" && row.executionStartedAt &&
      t >= Math.max(
          new Date(row.executionStartedAt).getTime(),
          row.topupsOpenUntil ? new Date(row.topupsOpenUntil).getTime() : 0,
          row.moneyWaitUntil ? new Date(row.moneyWaitUntil).getTime() : 0,
        ) + STUCK_EXECUTING_HOURS * HOUR) {
    actions.push({ kind: "stuck_executing" });
  }
  return actions;
}

/** An open objection or report (AGB § 6 Abs. 6, § 9) waiting for an admin. */
export interface OpenReviewItem {
  kind: "objection" | "report";
  id: string;
  rideId: string;
  createdAt: string;
}

/**
 * AGB § 6 Abs. 6, § 9 Abs. 2: open objections and reports without a decision
 * for REVIEW_ALERT_HOURS, oldest first (cron-settlement alerts once per item).
 */
export function overdueReviewItems(items: readonly OpenReviewItem[], now: Date): OpenReviewItem[] {
  const limit = now.getTime() - REVIEW_ALERT_HOURS * HOUR;
  return items.filter((i) => new Date(i.createdAt).getTime() <= limit)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Europe/Berlin wall clock parts of an instant. */
export function berlinParts(now: Date): { date: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), minute: Number(get("minute")) };
}

/**
 * B.2 admin digest: the slot ("2026-12-14T08") of the configured hour we are
 * in, within its first 50 minutes, else null. cron-settlement claims the
 * slot once (settlement_claim_slot), so one mail per slot.
 */
export function digestSlot(now: Date, hours: number[]): string | null {
  const { date, hour, minute } = berlinParts(now);
  if (!hours.includes(hour) || minute >= 50) return null;
  return `${date}T${String(hour).padStart(2, "0")}`;
}

/** The nightly slot (03:00 to 03:59 Europe/Berlin): route statistics and reconciliation sample. */
export function nightlySlot(now: Date): string | null {
  const { date, hour } = berlinParts(now);
  return hour === 3 ? date : null;
}
