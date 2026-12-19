// Scenario steps for the settlement simulation: each step is what a person or
// a scheduled job does in production, through the real edge functions.
import { expect } from "vitest";
import { World } from "./world";
import type { Row } from "./mem-db";

export const HOUR = 3_600_000;
export const MIN = 60_000;

export interface RideSetup {
  ride: string;
  initiator: string;
  riders: string[];
  admin: string;
  departure: string;
  persons: number[];
}

export interface ReceiptRideOpts {
  /** persons per rider booking */
  riders?: number[];
  route?: string;
  direction?: "to_hub" | "from_hub";
  seats?: number;
  initiatorPersons?: number;
  departure?: string;
  /** stop before locking / departing */
  stopAt?: "booked" | "locked" | "departed";
  initiatorConnect?: "ready" | "pending";
  /** reuse people from an earlier ride of the same world */
  initiator?: string;
  admin?: string;
  /** card per rider booking (StripeSim: AVAILABLE_AT_ONCE_CARD is available at once) */
  cards?: Array<string | undefined>;
}

/** Flag on, initiator accepts the terms, creates the ride, riders book and pay, lock at T-24 h, departure. */
export async function receiptRide(w: World, o: ReceiptRideOpts = {}): Promise<RideSetup> {
  await w.enableReceiptModel();
  const admin = o.admin ?? w.user("Ada", { admin: true });
  const initiator = o.initiator ?? w.user("Ina", { connect: o.initiatorConnect ?? "ready" });
  if (!o.initiator) expect(await w.ok("accept-terms", initiator, { version: "receipt-1" })).toBeTruthy();
  const departure = o.departure ?? "2026-12-16T06:00:00.000Z";
  const created = await w.ok("create-ride", initiator, {
    route_id: o.route ?? World.KIEL, direction: o.direction ?? "to_hub", departure_at: departure, seats_total: o.seats ?? 4,
    num_persons: o.initiatorPersons ?? 1, receipt_duty_accepted: true, rides_along: true,
  });
  expect(created.settlement_model).toBe("receipt");
  const ride = created.ride_group_id as string;
  const persons = o.riders ?? [1, 1, 1];
  const riders: string[] = [];
  for (const [i, n] of persons.entries()) {
    const rider = w.user(`Rider${i + 1}${o.initiator ? "b" : ""}`, { terms: true });
    await w.joinAndPay(ride, rider, n, o.cards?.[i]);
    riders.push(rider);
  }
  const setup = { ride, initiator, riders, admin, departure, persons };
  if (o.stopAt === "booked") return setup;
  await lock(w, setup);
  if (o.stopAt === "locked") return setup;
  await depart(w, setup);
  return setup;
}

export async function lock(w: World, r: RideSetup) {
  w.setTime(Date.parse(r.departure) - 24 * HOUR + 5 * MIN);
  await w.runJobs(["cron-lock-rides"]);
  expect(w.ride(r.ride).status).toBe("locked");
}

/** 10 minutes after departure the settlement opens (pending_ride -> awaiting_receipt). */
export async function depart(w: World, r: RideSetup) {
  w.setTime(Date.parse(r.departure) + 10 * MIN);
  await w.runJobs(["cron-settlement"]);
  expect(w.settlement(r.ride).status).toBe("awaiting_receipt");
}

export interface ReceiptInput {
  total: number;
  tip?: number;
  privateExtra?: number;
  scene?: string;
  shot?: number;
  date?: string;
  kind?: string;
  taxi?: string;
  commonDestination?: boolean;
  /** second cab: total of the other receipt */
  secondTotal?: number;
}

export function receiptBody(w: World, r: RideSetup, rc: ReceiptInput): Row {
  const date = rc.date ?? r.departure.slice(0, 10);
  const first = w.uploadReceipt(r.ride, r.initiator, rc.scene ?? `receipt-${r.ride}`, rc.shot ?? 1);
  const receipts: Row[] = [{
    cab_index: 1, storage_path: first, kind: rc.kind ?? "meter_print", total_cents: rc.total, tip_cents: rc.tip ?? 0,
    receipt_date: date, taxi_number: rc.taxi ?? "17",
  }];
  if (rc.secondTotal != null) {
    const second = w.uploadReceipt(r.ride, r.initiator, `${rc.scene ?? `receipt-${r.ride}`}-cab2`);
    receipts.push({ cab_index: 2, storage_path: second, kind: "meter_print", total_cents: rc.secondTotal, tip_cents: 0, receipt_date: date, taxi_number: "23" });
  }
  return {
    ride_group_id: r.ride, receipts, trip_shape: rc.secondTotal != null ? "two_cabs" : "single_cab",
    common_destination: rc.commonDestination ?? (rc.privateExtra ? false : true), private_extra_cents: rc.privateExtra ?? 0,
    confirm_original: true, capture: { source: "camera", client_captured_at: w.iso() },
  };
}

/** The initiator photographs and submits the receipt (the riders' notice mails go out). */
export async function uploadAndSubmit(w: World, r: RideSetup, rc: ReceiptInput): Promise<any> {
  // after arrival (G.2 upload_after_arrival): departure + 75 min ride + margin
  if (Date.now() < Date.parse(r.departure) + 2 * HOUR) w.setTime(Date.parse(r.departure) + 2 * HOUR);
  const body = await w.ok("submit-receipt", r.initiator, receiptBody(w, r, rc));
  await w.processMail();
  return body;
}

export interface BlindRead { amount: number; tip?: number; company?: string; taxi?: string; at?: string; tse?: Row; kind?: string }

/** Admin reads every active receipt blind (G.1 layer 7). */
export async function blindRead(w: World, r: RideSetup, read: BlindRead): Promise<any> {
  const receipts = w.db.all("receipts", (x) => x.ride_group_id === r.ride && x.status === "active").sort((a, b) => a.cab_index - b.cab_index);
  let card: any = null;
  for (const rc of receipts) {
    card = await w.ok("review-receipt", r.admin, {
      ride_group_id: r.ride, phase: "blind_read",
      blind_read: {
        receipt_id: rc.id, amount_total_cents: rc.cab_index === 1 ? read.amount : rc.declared_total_cents, tip_cents: rc.cab_index === 1 ? read.tip ?? 0 : 0,
        receipt_datetime: read.at ?? new Date(Date.parse(r.departure) + 70 * MIN).toISOString(), company: read.company ?? "Taxi Kiel",
        taxi_number: read.taxi ?? rc.declared_taxi_number ?? "17", receipt_kind: read.kind ?? rc.declared_kind, tse: read.tse ?? null,
      },
    });
  }
  return card;
}

export async function decide(w: World, r: RideSetup, decision: string, extra: Row = {}): Promise<any> {
  const s = w.settlement(r.ride);
  const res = await w.call("review-receipt", r.admin, { ride_group_id: r.ride, phase: "decide", decision, expected_version: s.version, ...extra });
  if (res.status >= 300) throw new Error(`review-receipt ${decision} answered ${res.status}: ${JSON.stringify(res.body)}`);
  await w.processMail();
  return res.body;
}

export async function blindReadAndApprove(w: World, r: RideSetup, read: BlindRead, decision = "approve", extra: Row = {}) {
  await blindRead(w, r, read);
  return decide(w, r, decision, extra);
}

/** Time runs (cron every 10 min) until the settlement is terminal or `maxHours` passed. */
export async function settle(w: World, r: RideSetup, maxHours = 120) {
  const end = Date.now() + maxHours * HOUR;
  while (Date.now() < end && !["settled", "void"].includes(w.settlement(r.ride).status)) {
    await w.advanceWithCrons(HOUR, 30);
  }
}

/**
 * The money identities (A.4, C.7) for every payment of the ride, checked
 * against Stripe's own records, plus the ride-level invariants.
 */
export function checkMoney(w: World, r: RideSetup) {
  const s = w.settlement(r.ride);
  const g = w.ride(r.ride);
  const payments = w.db.all("payments", (p) => p.ride_group_id === r.ride && p.stripe_charge_id);
  let transferredTotal = 0;
  for (const p of payments) {
    const ch = w.stripe.charges_.get(p.stripe_charge_id)!;
    const refunds = w.stripe.refundList.filter((x) => x.charge === ch.id && x.status !== "failed" && x.status !== "canceled");
    const refunded = refunds.reduce((a, x) => a + x.amount, 0);
    const transfers = w.stripe.transferList.filter((t) => t.metadata.payment_id === p.id && !t.reversed);
    const transferred = transfers.reduce((a, t) => a + t.amount, 0);
    transferredTotal += transferred;
    // Stripe: the rider is never charged more than the upfront amount, and kept money covers the transfers.
    expect(ch.amount).toBe(p.amount_cents);
    expect(refunded).toBeLessThanOrEqual(ch.amount);
    // one settlement refund per payment (C.2)
    expect(refunds.filter((x) => x.metadata.kind === "settlement").length).toBeLessThanOrEqual(1);
    if (p.final_share_cents != null) {
      // A.4 identity, as stored
      expect(p.final_share_cents + p.final_fee_cents + p.settlement_refund_cents + p.prior_refunded_cents)
        .toBe(p.amount_cents + p.platform_absorbed_cents);
      if (s.status === "settled" && p.status !== "refunded") {
        const settlementRefund = refunds.filter((x) => x.metadata.kind === "settlement").reduce((a, x) => a + x.amount, 0);
        if (p.settlement_refund_status === "succeeded") expect(settlementRefund).toBe(p.settlement_refund_cents);
        // G.6: receivables netted on this transfer (receivable_recoveries)
        const netted = w.db.all("receivable_recoveries", (x) => x.payment_id === p.id).reduce((a, x) => a + x.amount_cents, 0);
        if (p.status === "transferred") expect(transferred).toBe(p.final_share_cents - netted);
      }
    }
    if (p.status === "refunded") expect(refunded).toBe(ch.amount);
  }
  // capacity: the initiator never receives more than f * K (sum of transfers <= seat share * seats sold)
  if (g.settlement_model === "receipt" && s.final_seat_share_cents != null) {
    const ownPersons = w.membershipOf(r.ride, r.initiator)?.num_persons ?? 1;
    expect(transferredTotal).toBeLessThanOrEqual(s.final_seat_share_cents * (g.seats_total - ownPersons));
  }
  // the initiator never profits: transfers <= the riders' part of the counted fare
  if (s.counted_amount_cents != null) {
    expect(transferredTotal).toBeLessThanOrEqual(s.counted_amount_cents);
  }
}
