import { describe, expect, it } from "vitest";
import { riderCharge, seatPriceCents } from "@/lib/pricing";
import {
  SETTLEMENT_BUFFER_PCT,
  SETTLEMENT_FEE_PCT,
  allocateResoldPersons,
  countedFare,
  divRound,
  finalCharge,
  finalSeatShare,
  noReceiptAmount,
  noReceiptDecision,
  planRideSettlement,
  routeFareLow,
  routeRichtpreis,
  routeSeedRange,
  settlementTerms,
  sharedFare,
  upfrontCharge,
  vehicleClassFor,
  type HeldBookingKind,
  type SettlementBooking,
} from "@/lib/settlement";

// Deterministic PRNG for the property tests (mulberry32), so a failure is reproducible.
function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  return { next, int };
}

// Rules version 1 (cap, the initiator carries the excess) with the buffer of
// 10 % it was built with: rides created before the democratic settlement keep
// these terms (frozen per ride). Version 2 is in settlement-topup-math.test.ts.
const V1 = { rulesVersion: 1 as const };
const V1_BUFFER_PCT = 10;

// Kiel <-> Hamburg Airport (A.10): R = 150 €, 4 seats, initiator 1 seat.
const KIEL = settlementTerms(15000, 4, SETTLEMENT_FEE_PCT, V1_BUFFER_PCT, V1);

describe("divRound (A.1)", () => {
  it("equals Math.round on the domain a >= 0, b > 0", () => {
    const r = prng(1);
    for (let i = 0; i < 20000; i++) {
      const a = r.int(0, 50_000_000);
      const b = r.int(1, 1000);
      expect(divRound(a, b)).toBe(Math.round(a / b));
    }
    expect(divRound(56250, 100)).toBe(563); // half up
    expect(divRound(122250, 100)).toBe(1223);
  });

  it("rejects negative, fractional or zero inputs", () => {
    expect(() => divRound(-1, 2)).toThrow();
    expect(() => divRound(1.5, 2)).toThrow();
    expect(() => divRound(1, 0)).toThrow();
  });
});

describe("fixed-price model is unchanged", () => {
  it("riderCharge and seatPriceCents give today's Kiel numbers", () => {
    expect(seatPriceCents(15000, 4)).toBe(3750);
    expect(riderCharge(3750, 1)).toEqual({ share_cents: 3750, fee_cents: 563, amount_cents: 4313 });
    expect(riderCharge(3750, 2)).toEqual({ share_cents: 7500, fee_cents: 1125, amount_cents: 8625 });
  });

  it("the receipt model without buffer charges exactly the fixed-price amount", () => {
    const r = prng(2);
    for (let i = 0; i < 2000; i++) {
      const R = r.int(1000, 40000);
      const N = r.int(2, 8);
      const p = r.int(1, N - 1);
      const terms = settlementTerms(R, N, SETTLEMENT_FEE_PCT, 0, V1);
      expect(terms.seatShareCents).toBe(seatPriceCents(R, N));
      const up = upfrontCharge(terms, p);
      const fixed = riderCharge(seatPriceCents(R, N), p);
      expect(up).toEqual({ ...fixed, buffer_cents: 0 });
    }
  });
});

describe("Kiel worked examples (A.10)", () => {
  it("ride terms: s 37,50 €, cap 165,00 €, seat cap 41,25 €", () => {
    expect(SETTLEMENT_FEE_PCT).toBe(15);
    expect(V1_BUFFER_PCT).toBe(10);
    expect(SETTLEMENT_BUFFER_PCT).toBe(20); // new rides (rules version 2)
    expect(KIEL).toMatchObject({ richtpreisCents: 15000, seats: 4, seatShareCents: 3750, rCapCents: 16500, seatCapCents: 4125 });
  });

  it("upfront: 47,44 € per person, 94,88 € for two", () => {
    expect(upfrontCharge(KIEL, 1)).toEqual({ share_cents: 3750, fee_cents: 563, buffer_cents: 431, amount_cents: 4744 });
    expect(upfrontCharge(KIEL, 2)).toEqual({ share_cents: 7500, fee_cents: 1125, buffer_cents: 863, amount_cents: 9488 });
  });

  // F, f, rider share + fee, refund, transfer (3 riders), initiator net cost, platform fees
  const table = [
    { F: 12000, f: 3000, fee: 450, refund: 1294, transfer: 9000, net: 3000, fees: 1350 },
    { F: 15000, f: 3750, fee: 563, refund: 431, transfer: 11250, net: 3750, fees: 1689 },
    { F: 16300, f: 4075, fee: 611, refund: 58, transfer: 12225, net: 4075, fees: 1833 },
    { F: 19000, f: 4125, fee: 619, refund: 0, transfer: 12375, net: 6625, fees: 1857 },
  ];

  it.each(table)("shared fare $F: refund $refund per rider", (row) => {
    const counted = countedFare(row.F, KIEL);
    const f = finalSeatShare(counted, KIEL.seats, 1);
    expect(f).toBe(row.f);
    const charge = finalCharge({ amountCents: 4744, seatShareCents: f, persons: 1, feePct: 15, rulesVersion: 1 });
    expect(charge).toEqual({ final_share_cents: row.f, final_fee_cents: row.fee, settlement_refund_cents: row.refund, platform_absorbed_cents: 0 });

    const plan = planRideSettlement({
      terms: KIEL,
      initiatorPersons: 1,
      sharedFareCents: row.F,
      bookings: ["a", "b", "c"].map((id) => ({ id, persons: 1, kind: "active" as const, amountCents: 4744 })),
    });
    expect(plan.transferTotalCents).toBe(row.transfer);
    expect(plan.feeTotalCents).toBe(row.fees);
    expect(plan.refundTotalCents).toBe(3 * row.refund);
    expect(row.F - plan.transferTotalCents).toBe(row.net);
    // Conservation: 3 x refund + transfer + fees = 3 x 47,44 €
    expect(plan.refundTotalCents + plan.transferTotalCents + plan.feeTotalCents).toBe(14232);
    expect(plan.capacityOk).toBe(true);
  });

  it("190 € is capped at 165 €: riders pay at most the upfront amount, the initiator carries the 25 € above the cap", () => {
    const plan = planRideSettlement({
      terms: KIEL,
      initiatorPersons: 1,
      sharedFareCents: 19000,
      bookings: ["a", "b", "c"].map((id) => ({ id, persons: 1, kind: "active" as const, amountCents: 4744 })),
    });
    expect(plan.countedFareCents).toBe(16500);
    for (const b of plan.bookings) expect(b.final_share_cents + b.final_fee_cents).toBe(4744);
    const initiatorNet = 19000 - plan.transferTotalCents;
    const ownSeat = plan.seatShareCents * (KIEL.seats - plan.payablePersons);
    expect(initiatorNet - ownSeat).toBe(2500);
  });

  it("two-person booking", () => {
    const at = (F: number) =>
      finalCharge({ amountCents: 9488, seatShareCents: finalSeatShare(countedFare(F, KIEL), 4, 1), persons: 2, feePct: 15, rulesVersion: 1 });
    expect(at(12000)).toEqual({ final_share_cents: 6000, final_fee_cents: 900, settlement_refund_cents: 2588, platform_absorbed_cents: 0 });
    expect(at(15000)).toEqual({ final_share_cents: 7500, final_fee_cents: 1125, settlement_refund_cents: 863, platform_absorbed_cents: 0 });
    expect(at(16300)).toEqual({ final_share_cents: 8150, final_fee_cents: 1223, settlement_refund_cents: 115, platform_absorbed_cents: 0 });
    expect(at(19000)).toEqual({ final_share_cents: 8250, final_fee_cents: 1238, settlement_refund_cents: 0, platform_absorbed_cents: 0 });
  });

  it("resale example: B cancels late, D takes the seat, B gets the share back", () => {
    const bookings: SettlementBooking[] = [
      { id: "A", persons: 1, kind: "active", amountCents: 4744, paymentId: "pa" },
      { id: "B", persons: 1, kind: "cancelled_late", cancelledAt: "2026-12-13T10:30:00Z", amountCents: 4744, paymentId: "pb" },
      { id: "C", persons: 1, kind: "active", amountCents: 4744, paymentId: "pc" },
      { id: "D", persons: 1, kind: "active", amountCents: 4744, paymentId: "pd" },
    ];
    const plan = planRideSettlement({ terms: KIEL, initiatorPersons: 1, sharedFareCents: 15000, bookings });
    const byId = Object.fromEntries(plan.bookings.map((b) => [b.id, b]));
    for (const id of ["A", "C", "D"]) {
      expect(byId[id]).toMatchObject({ resold_persons: 0, final_share_cents: 3750, final_fee_cents: 563, settlement_refund_cents: 431 });
    }
    expect(byId.B).toEqual({ id: "B", resold_persons: 1, final_share_cents: 0, final_fee_cents: 563, settlement_refund_cents: 4181, platform_absorbed_cents: 0 });
    expect(plan.transferTotalCents).toBe(11250);
    expect(15000 - plan.transferTotalCents).toBe(3750);
    expect(plan.unassignedExcess).toBe(0);
  });

  it("prior manual refund: X = 10 € > gap 4,31 € -> no settlement refund, platform absorbs 5,69 €", () => {
    const c = finalCharge({ amountCents: 4744, seatShareCents: 3750, persons: 1, feePct: 15, rulesVersion: 1, priorRefundedCents: 1000 });
    expect(c).toEqual({ final_share_cents: 3750, final_fee_cents: 563, settlement_refund_cents: 0, platform_absorbed_cents: 569 });
  });
});

describe("caps and guards", () => {
  it("never charges more than the upfront amount", () => {
    expect(() => finalCharge({ amountCents: 4744, seatShareCents: 4200, persons: 1, feePct: 15, rulesVersion: 1 })).toThrow(/never_charge_more/);
    expect(() => finalCharge({ amountCents: 4744, seatShareCents: 3750, persons: 1, resoldPersons: 2, feePct: 15, rulesVersion: 1 })).toThrow();
  });

  it("countedFare: min(F, R_cap); a late receipt from the hold counts at most R", () => {
    expect(countedFare(19000, KIEL)).toBe(16500);
    expect(countedFare(16000, KIEL)).toBe(16000);
    expect(countedFare(16000, KIEL, { lateFromHold: true })).toBe(15000);
    expect(countedFare(12000, KIEL, { lateFromHold: true })).toBe(12000);
  });

  it("sharedFare removes tip and private extra and validates them", () => {
    expect(sharedFare(16300, 800, 500)).toBe(15000);
    expect(() => sharedFare(1000, 1000)).toThrow();
    expect(() => sharedFare(1000, 0, 1000)).toThrow();
    expect(() => sharedFare(0)).toThrow();
  });

  it("settlementTerms and upfrontCharge validate their inputs", () => {
    expect(() => settlementTerms(15000, 1)).toThrow();
    expect(() => settlementTerms(15000, 9)).toThrow();
    expect(() => settlementTerms(0, 4)).toThrow();
    expect(() => upfrontCharge(KIEL, 0)).toThrow();
    expect(() => upfrontCharge(KIEL, 8)).toThrow();
  });
});

describe("Richtpreis per direction and large vehicles (A.2)", () => {
  const muenchen = {
    fixed_price_cents: 9600,
    richtpreis_to_hub_cents: 9600,
    richtpreis_from_hub_cents: 9600,
    large_vehicle_surcharge_cents: 1000,
    fare_low_to_hub_cents: 8600,
    fare_low_from_hub_cents: 8600,
    fare_high_to_hub_cents: 10600,
    fare_high_from_hub_cents: 10600,
  };

  it("adds the surcharge to R (and so to the cap) from 5 seats", () => {
    expect(vehicleClassFor(4)).toBe("standard");
    expect(vehicleClassFor(5)).toBe("large");
    expect(routeRichtpreis(muenchen, "to_hub", 4)).toEqual({ richtpreisCents: 9600, baseCents: 9600, surchargeCents: 0, vehicleClass: "standard" });
    const large = routeRichtpreis(muenchen, "from_hub", 6);
    expect(large).toEqual({ richtpreisCents: 10600, baseCents: 9600, surchargeCents: 1000, vehicleClass: "large" });
    // 96 € + 10 € = 106 €: the cap 116,60 € covers the 106 € large-taxi fare (a cap of 105,60 € would not).
    expect(settlementTerms(large.richtpreisCents, 6, SETTLEMENT_FEE_PCT, V1_BUFFER_PCT, V1).rCapCents).toBe(11660);
    expect(Math.floor((9600 * 110) / 100)).toBeLessThan(10600);
  });

  it("uses the direction's Richtpreis and falls back to fixed_price_cents", () => {
    const route = { fixed_price_cents: 5000, richtpreis_to_hub_cents: 5200, richtpreis_from_hub_cents: null };
    expect(routeRichtpreis(route, "to_hub", 3).richtpreisCents).toBe(5200);
    expect(routeRichtpreis(route, "from_hub", 3).richtpreisCents).toBe(5000);
    expect(routeFareLow(route, "to_hub")).toBeNull();
    expect(routeFareLow(muenchen, "to_hub")).toBe(8600);
  });

  it("seed range: fare_low..fare_high, plus the surcharge for large vehicles", () => {
    expect(routeSeedRange(muenchen, "to_hub", "standard")).toEqual({ lowCents: 8600, highCents: 10600 });
    expect(routeSeedRange(muenchen, "to_hub", "large")).toEqual({ lowCents: 9600, highCents: 11600 });
    expect(routeSeedRange({ fixed_price_cents: 5000 }, "to_hub", "standard")).toBeNull();
  });
});

describe("resale allocation (A.6)", () => {
  it("assigns the excess to late cancellations, earliest first, tie-break payment id", () => {
    const res = allocateResoldPersons([
      { id: "r1", persons: 2, kind: "cancelled_late", cancelledAt: "2026-12-14T11:00:00Z", paymentId: "p1" },
      { id: "r2", persons: 1, kind: "cancelled_late", cancelledAt: "2026-12-14T10:00:00Z", paymentId: "p2" },
      { id: "r3", persons: 1, kind: "active", paymentId: "p3" },
      { id: "r4", persons: 2, kind: "active", paymentId: "p4" },
    ], 3);
    expect(res).toEqual({ resold: { r1: 2, r2: 1, r3: 0, r4: 0 }, heldPersons: 6, excess: 3, unassignedExcess: 0 });

    const tie = allocateResoldPersons([
      { id: "x", persons: 1, kind: "cancelled_late", cancelledAt: "2026-12-14T10:00:00Z", paymentId: "pb" },
      { id: "y", persons: 1, kind: "cancelled_late", cancelledAt: "2026-12-14T10:00:00Z", paymentId: "pa" },
      { id: "z", persons: 2, kind: "active", paymentId: "pc" },
    ], 3);
    expect(tie.resold).toEqual({ x: 0, y: 1, z: 0 });
  });

  it("reports an unassignable excess (capacity_invariant)", () => {
    const res = allocateResoldPersons([
      { id: "a", persons: 2, kind: "active" },
      { id: "b", persons: 2, kind: "no_show" },
    ], 3);
    expect(res.unassignedExcess).toBe(1);
  });
});

describe("no receipt (A.9, N.3)", () => {
  it("F_nr = min(R, fare_low), repeat factor 80 %, never above R", () => {
    expect(noReceiptAmount({ richtpreisCents: 15000, fareLowCents: 13500 })).toBe(13500);
    expect(noReceiptAmount({ richtpreisCents: 15000, fareLowCents: 16000 })).toBe(15000);
    expect(noReceiptAmount({ richtpreisCents: 15000, fareLowCents: null })).toBe(15000);
    expect(noReceiptAmount({ richtpreisCents: 15000, fareLowCents: 13500, repeatWithin180d: true })).toBe(10800);
    expect(noReceiptAmount({ richtpreisCents: 15001, fareLowCents: null, repeatWithin180d: true })).toBe(12000);
    const r = prng(3);
    for (let i = 0; i < 2000; i++) {
      const R = r.int(1000, 40000);
      const low = r.next() < 0.2 ? null : r.int(500, 50000);
      const v = noReceiptAmount({ richtpreisCents: R, fareLowCents: low, repeatWithin180d: r.next() < 0.5 });
      expect(v).toBeLessThanOrEqual(R);
      expect(v).toBeGreaterThan(0);
    }
  });

  it("settles only with an attestation of a witness, else dissolves", () => {
    const base = { richtpreisCents: 15000, fareLowCents: 13500 };
    expect(noReceiptDecision({ ...base, attestations: [] })).toEqual({ decision: "dissolve", reason: "no_attestation" });
    expect(noReceiptDecision({ ...base, attestations: [{ witness: false, rideHappened: "yes" }] }))
      .toEqual({ decision: "dissolve", reason: "no_attestation" });
    expect(noReceiptDecision({ ...base, attestations: [{ witness: true, rideHappened: "yes" }, { witness: true, rideHappened: null }] }))
      .toEqual({ decision: "settle_no_receipt", amountCents: 13500 });
    expect(noReceiptDecision({ ...base, attestations: [{ witness: true, rideHappened: "yes" }, { witness: true, rideHappened: "no" }] }))
      .toEqual({ decision: "dissolve", reason: "witness_denied" });
    expect(noReceiptDecision({ ...base, repeatWithin180d: true, attestations: [{ witness: true, rideHappened: "yes" }] }))
      .toEqual({ decision: "settle_no_receipt", amountCents: 10800 });
  });
});

describe("properties over random rides (J.1)", () => {
  type Sim = SettlementBooking & { persons: number };

  // Bookings that respect reserve_membership: it counts only live seats
  // (pending_payment/active incl. the initiator), so a late-cancelled seat can
  // be sold again. No-shows are marked after departure (no rebooking then).
  function simulateRide(r: ReturnType<typeof prng>, N: number, I: number, amountFor: (p: number) => number): Sim[] {
    const K = N - I;
    const bookings: Sim[] = [];
    let live = 0;
    let clock = Date.parse("2026-12-13T08:00:00Z");
    const steps = r.int(1, 14);
    for (let step = 0; step < steps; step++) {
      clock += r.int(1, 120) * 60_000;
      const actives = bookings.filter((b) => b.kind === "active");
      if (live < K && (actives.length === 0 || r.next() < 0.65)) {
        const p = r.int(1, Math.min(K - live, 7));
        bookings.push({ id: `m${bookings.length}`, paymentId: `p${r.int(0, 9)}${bookings.length}`, persons: p, kind: "active", amountCents: amountFor(p) });
        live += p;
      } else if (actives.length) {
        const b = actives[r.int(0, actives.length - 1)];
        b.kind = "cancelled_late";
        // same minute for some cancellations, to exercise the payment id tie-break
        b.cancelledAt = new Date(r.next() < 0.2 ? clock - (clock % 3_600_000) : clock).toISOString();
        live -= b.persons;
      }
    }
    for (const b of bookings) if (b.kind === "active" && r.next() < 0.15) b.kind = "no_show" as HeldBookingKind;
    return bookings;
  }

  it("conservation, non-negativity, final <= upfront, never profit, initiator net cost", () => {
    const r = prng(20261215);
    let rides = 0;
    for (let i = 0; i < 4000; i++) {
      const R = r.int(1000, 40000);
      const N = r.int(2, 8);
      const I = r.int(1, N - 1);
      const terms = settlementTerms(R, N, SETTLEMENT_FEE_PCT, V1_BUFFER_PCT, V1);
      const bookings = simulateRide(r, N, I, (p) => upfrontCharge(terms, p).amount_cents);
      if (bookings.length === 0) continue;
      const F = r.int(1, 2 * R);
      const tip = r.next() < 0.3 ? r.int(0, 2000) : 0;
      const privateExtra = r.next() < 0.2 ? r.int(0, 3000) : 0;
      const FTotal = F + tip + privateExtra;
      for (const b of bookings) b.priorRefundedCents = r.next() < 0.1 ? r.int(0, b.amountCents) : 0;

      const plan = planRideSettlement({ terms, initiatorPersons: I, sharedFareCents: F, bookings });
      rides++;
      const f = plan.seatShareCents;
      const K = N - I;
      expect(plan.unassignedExcess).toBe(0);
      expect(plan.capacityOk).toBe(true);
      expect(plan.payablePersons).toBeLessThanOrEqual(K);

      for (const b of plan.bookings) {
        const src = bookings.find((x) => x.id === b.id)!;
        const X = src.priorRefundedCents ?? 0;
        for (const v of [b.final_share_cents, b.final_fee_cents, b.settlement_refund_cents, b.platform_absorbed_cents]) {
          expect(Number.isSafeInteger(v) && v >= 0).toBe(true);
        }
        // share + fee + refund + X = amount + absorbed
        expect(b.final_share_cents + b.final_fee_cents + b.settlement_refund_cents + X).toBe(src.amountCents + b.platform_absorbed_cents);
        // never more than the upfront amount
        expect(b.final_share_cents + b.final_fee_cents).toBeLessThanOrEqual(src.amountCents);
        expect(b.resold_persons).toBeLessThanOrEqual(src.persons);
        if (src.kind !== "cancelled_late") expect(b.resold_persons).toBe(0);
        // F = R, nobody resold, no prior refund => refund = buffer
        if (F === R && b.resold_persons === 0 && X === 0) {
          expect(b.settlement_refund_cents).toBe(upfrontCharge(terms, src.persons).buffer_cents);
        }
      }

      // Σ final_share <= f·K, and the initiator never profits
      expect(plan.transferTotalCents).toBeLessThanOrEqual(f * K);
      if (F > (N * (N - 1)) / 2) expect(plan.transferTotalCents).toBeLessThan(FTotal);
      // net cost = f·(N − P) + T + E_priv ± N/2 (F <= R_cap) and + (F − F_eff) above the cap
      const expectedNet = f * (N - plan.payablePersons) + tip + privateExtra + (F - plan.countedFareCents);
      expect(Math.abs(FTotal - plan.transferTotalCents - expectedNet)).toBeLessThanOrEqual(N / 2);
      // whole ride: what came in = what goes out
      const charged = bookings.reduce((s, b) => s + b.amountCents, 0);
      const priors = bookings.reduce((s, b) => s + (b.priorRefundedCents ?? 0), 0);
      expect(plan.transferTotalCents + plan.feeTotalCents + plan.refundTotalCents + priors).toBe(charged + plan.absorbedTotalCents);
    }
    expect(rides).toBeGreaterThan(3500);
  });

  it("the upfront amount is never below the fixed-price amount and is the most a rider can pay", () => {
    const r = prng(7);
    for (let i = 0; i < 3000; i++) {
      const R = r.int(1000, 40000);
      const N = r.int(2, 8);
      const p = r.int(1, N - 1);
      const terms = settlementTerms(R, N, SETTLEMENT_FEE_PCT, V1_BUFFER_PCT, V1);
      const up = upfrontCharge(terms, p);
      expect(up.amount_cents).toBe(up.share_cents + up.fee_cents + up.buffer_cents);
      expect(up.amount_cents).toBeGreaterThanOrEqual(riderCharge(terms.seatShareCents, p).amount_cents);
      // the highest possible final amount (fare at or above the cap, nothing resold) equals the upfront amount
      const atCap = finalCharge({ amountCents: up.amount_cents, seatShareCents: finalSeatShare(countedFare(2 * R, terms), N, 1), persons: p, feePct: 15, rulesVersion: 1 });
      expect(atCap.settlement_refund_cents).toBe(0);
    }
  });
});
