// Thin frontend wrapper (D2.A, D2.E.2) over the democratic settlement math in
// supabase/functions/_shared/settlement.ts (rules version 2: 20 % buffer,
// seat amounts rounded up, Nachbelastung above the cap up to R_max).
//
// Every number comes from the shared module (settlementTerms, fareRange,
// outcomeAt, maxTotal, maxTopup, aboveCapExampleFare, exampleRows). This file
// only bundles the frozen fare range into the terms and renames a few fields
// for the SEO pages and the price blocks. Keep it pure (no React, no
// Supabase); src/test/receipt-democratic.test.ts pins the Kiel example.
import {
  aboveCapExampleFare as sharedAboveCapExampleFare,
  exampleRows as sharedExampleRows,
  fareRange as sharedFareRange,
  maxTopup,
  maxTotal,
  outcomeAt,
  settlementTerms,
  upfrontCharge,
  SETTLEMENT_BUFFER_PCT,
  SETTLEMENT_FEE_PCT,
  SETTLEMENT_RULES_VERSION,
  TOPUP_MAX_PCT,
  TOPUP_MIN_CENTS,
  type ExampleRowKind,
  type SettlementTerms,
} from "@/lib/settlement";

/** D2 defaults (settlement_config seeds; frozen per ride). */
export const DEMOCRATIC_BUFFER_PCT = SETTLEMENT_BUFFER_PCT;
export const DEMOCRATIC_TOPUP_MAX_PCT = TOPUP_MAX_PCT;
export const DEMOCRATIC_TOPUP_MIN_CENTS = TOPUP_MIN_CENTS;
export const DEMOCRATIC_RULES_VERSION = SETTLEMENT_RULES_VERSION;

/** Terms of a receipt ride plus its frozen fare range (null when unknown). */
export interface ReceiptTerms extends SettlementTerms {
  fareRangeLowCents: number | null;
  fareRangeHighCents: number | null;
}

/** Version-2 terms of a NEW ride; fareLow/High already include any surcharge. */
export function democraticTerms(
  richtpreisCents: number,
  seats: number,
  opts: {
    feePct?: number;
    bufferPct?: number;
    topupMaxPct?: number;
    topupMinCents?: number;
    fareLowCents?: number | null;
    fareHighCents?: number | null;
  } = {},
): ReceiptTerms {
  const t = settlementTerms(richtpreisCents, seats, opts.feePct ?? SETTLEMENT_FEE_PCT, opts.bufferPct ?? SETTLEMENT_BUFFER_PCT, {
    rulesVersion: 2,
    topupMaxPct: opts.topupMaxPct,
    topupMinCents: opts.topupMinCents,
  });
  const range = sharedFareRange(
    {
      fixed_price_cents: richtpreisCents,
      fare_low_to_hub_cents: opts.fareLowCents ?? null,
      fare_high_to_hub_cents: opts.fareHighCents ?? null,
    },
    "to_hub",
    // the surcharge is already in fareLow/High: compute as a standard taxi
    Math.min(seats, 4),
    t,
  );
  return { ...t, fareRangeLowCents: range.lowCents, fareRangeHighCents: range.highCents };
}

/** Upfront amount of a booking, with "expected" = share + fee at the Richtpreis. */
export function upfrontOf(terms: Pick<SettlementTerms, "seatShareCents" | "seatCapCents" | "feePct">, persons: number) {
  const u = upfrontCharge(terms, persons);
  return {
    shareCents: u.share_cents,
    feeCents: u.fee_cents,
    bufferCents: u.buffer_cents,
    todayCents: u.amount_cents,
    expectedCents: u.share_cents + u.fee_cents,
  };
}

export interface DemocraticOutcome {
  fareCents: number;
  /** f */
  seatShareCents: number;
  /** what the booking costs in the end (upfront + top-up - refund) */
  payCents: number;
  finalShareCents: number;
  finalFeeCents: number;
  refundCents: number;
  /** Nachbelastung (share + fee part), 0 when none or waived */
  topupCents: number;
  topupShareCents: number;
  topupFeeCents: number;
  /** top-up below the minimum, carried by the platform */
  waivedCents: number;
  /** the fare is above R_max: only R_max is split */
  aboveLimit: boolean;
}

/** What one booking pays at fare F (no resale, no prior refund). */
export function outcomeAtFare(terms: SettlementTerms, persons: number, fareCents: number): DemocraticOutcome {
  const o = outcomeAt(terms, persons, fareCents);
  return {
    fareCents,
    seatShareCents: o.seatShareCents,
    payCents: o.totalCents,
    finalShareCents: o.shareCents,
    finalFeeCents: o.feeCents,
    refundCents: o.refundCents,
    topupCents: o.topupCents,
    topupShareCents: o.topupShareCents,
    topupFeeCents: o.topupFeeCents,
    waivedCents: o.waivedCents,
    aboveLimit: o.aboveLimit,
  };
}

/** The most a booking ever pays (v2), shown as "Höchstens". null for v1 rides. */
export function maxTotalCents(terms: SettlementTerms, persons: number): number | null {
  return terms.rulesVersion === 2 && terms.rMaxCents != null ? maxTotal(terms, persons) : null;
}

/** Highest possible Nachbelastung of a booking (v2). null for v1 rides. */
export function maxTopupCents(terms: SettlementTerms, persons: number): number | null {
  return terms.rulesVersion === 2 && terms.rMaxCents != null ? maxTopup(terms, persons) : null;
}

/** What a booking costs in the end at the low and the high end of the fare range. */
export function personRange(terms: ReceiptTerms, persons: number): { lowCents: number; highCents: number } | null {
  if (terms.fareRangeLowCents == null || terms.fareRangeHighCents == null) return null;
  return {
    lowCents: outcomeAt(terms, persons, terms.fareRangeLowCents).totalCents,
    highCents: outcomeAt(terms, persons, terms.fareRangeHighCents).totalCents,
  };
}

/** Example fare above the cap (Kiel 160 EUR: 210 EUR); null for v1. */
export function aboveCapExampleFare(terms: SettlementTerms): number | null {
  return sharedAboveCapExampleFare(terms);
}

/** Fares of the "So rechnen wir ab" table: 0,75 R, R, R_cap and the above-cap case. */
export function exampleFares(terms: SettlementTerms): number[] {
  return sharedExampleRows(terms, 1).map((r) => r.fareCents);
}

export type { ExampleRowKind };
