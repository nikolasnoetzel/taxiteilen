/**
 * Every price on the SEO pages comes from here. Receipt model (owner decisions
 * 17.12.2026): the Richtpreis per direction from the snapshot, split with the
 * shared settlement math (src/lib/settlement-v2.ts over _shared/settlement.ts,
 * the same code the edge functions use). The old fixed-price helpers
 * (seatPrice, seatPrices) remain only for legacy fixed rides in the app.
 * Never re-implement the rounding.
 */
import { PLATFORM_FEE_PERCENT, riderCharge, seatPriceCents } from "@/lib/pricing";
import { routeRichtpreis, vehicleClassFor } from "@/lib/settlement";
import {
  democraticTerms,
  maxTopupCents,
  maxTotalCents,
  outcomeAtFare,
  personRange,
  upfrontOf,
  aboveCapExampleFare,
  exampleFares,
  type DemocraticOutcome,
  type ReceiptTerms,
} from "@/lib/settlement-v2";
import type { RoutePricingSnap } from "./snapshot";

export const SEAT_COUNTS = [2, 3, 4] as const;
export type SeatCount = (typeof SEAT_COUNTS)[number];

export interface SeatPrice {
  seats: number;
  /** Fixed price ÷ seats (frozen when a ride is created). */
  seatCents: number;
  /** 15 % service fee a rider pays on top. */
  feeCents: number;
  /** What one rider pays: seat + fee. */
  riderCents: number;
  /** What the initiator carries when every seat is booked (no fee): fixed − seat × (seats − 1). */
  initiatorNetCents: number;
}

export function seatPrice(fixedPriceCents: number, seats: number): SeatPrice {
  const seatCents = seatPriceCents(fixedPriceCents, seats);
  const charge = riderCharge(seatCents, 1);
  return {
    seats,
    seatCents,
    feeCents: charge.fee_cents,
    riderCents: charge.amount_cents,
    initiatorNetCents: fixedPriceCents - seatCents * (seats - 1),
  };
}

export function seatPrices(fixedPriceCents: number): SeatPrice[] {
  return SEAT_COUNTS.map((n) => seatPrice(fixedPriceCents, n));
}

export const FEE_PERCENT = PLATFORM_FEE_PERCENT;

const NBSP = " ";

function groupThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * Deterministic German euro format (no Intl, so the server and every browser
 * print the same bytes): 17000 → "170 €", 4888 → "48,88 €", 2300 → "23,00 €"
 * with `decimals: "always"`. The space before € is a no-break space.
 */
export function formatEur(cents: number, decimals: "auto" | "always" = "auto"): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const euros = Math.floor(abs / 100);
  const rest = abs % 100;
  const body =
    decimals === "auto" && rest === 0 ? groupThousands(euros) : `${groupThousands(euros)},${String(rest).padStart(2, "0")}`;
  return `${neg ? "-" : ""}${body}${NBSP}€`;
}

/** "63.25" for JSON-LD Offer.price. */
export function schemaPrice(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Share of the fixed price one rider pays with `seats` seats, incl. fee, as "28,75 %". */
export function riderSharePercent(seats: number): string {
  const pct = ((1 / seats) * (100 + PLATFORM_FEE_PERCENT)) / 100;
  return `${(pct * 100).toFixed(2).replace(".", ",").replace(/,00$/, "")}${NBSP}%`;
}

// ---------------------------------------------------------------------------
// Receipt model (D2.E.2, owner decisions 17.12.2026): every price on the SEO
// pages is a Richtpreis per direction, split with the same rules version 2
// math the app uses (src/lib/settlement-v2.ts on top of _shared/settlement.ts).
// ---------------------------------------------------------------------------

export type Direction = "to_hub" | "from_hub";
export const DIRECTIONS: readonly Direction[] = ["to_hub", "from_hub"];

/** Version-2 terms of a new ride on this route, direction and seat count. */
export function routeTerms(pricing: RoutePricingSnap, dir: Direction, seats: number): ReceiptTerms {
  const rp = routeRichtpreis(pricing, dir, seats);
  const add = vehicleClassFor(seats) === "large" ? pricing.large_vehicle_surcharge_cents ?? 0 : 0;
  const low = dir === "to_hub" ? pricing.fare_low_to_hub_cents : pricing.fare_low_from_hub_cents;
  const high = dir === "to_hub" ? pricing.fare_high_to_hub_cents : pricing.fare_high_from_hub_cents;
  return democraticTerms(rp.richtpreisCents, seats, {
    fareLowCents: low != null ? low + add : null,
    fareHighCents: high != null ? high + add : null,
  });
}

export interface ReceiptSeatPrice {
  seats: number;
  dir: Direction;
  /** R */
  richtpreisCents: number;
  /** R_cap: fare covered by today's payment */
  capCents: number;
  /** R_max: highest fare split among all */
  maxFareCents: number;
  /** research range of the taxi fare [L, H] */
  fareLowCents: number;
  fareHighCents: number;
  /** seat share at R and its fee */
  seatCents: number;
  feeCents: number;
  bufferCents: number;
  /** charged today: share + fee + buffer */
  todayCents: number;
  /** paid in the end if the taxi costs R */
  expectedCents: number;
  /** most ever paid (fare >= R_max) */
  maxCents: number;
  /** most ever charged later */
  maxTopupCents: number;
  /** per person at L and H */
  rangeLowCents: number;
  rangeHighCents: number;
  /** example fare above the cap and its top-up */
  aboveCapFareCents: number;
  aboveCapPayCents: number;
  aboveCapTopupCents: number;
}

export function receiptSeatPrice(pricing: RoutePricingSnap, dir: Direction, seats: number): ReceiptSeatPrice {
  const t = routeTerms(pricing, dir, seats);
  const up = upfrontOf(t, 1);
  const range = personRange(t, 1)!;
  const above = aboveCapExampleFare(t) ?? t.rMaxCents!;
  const o = outcomeAtFare(t, 1, above);
  return {
    seats,
    dir,
    richtpreisCents: t.richtpreisCents,
    capCents: t.rCapCents,
    maxFareCents: t.rMaxCents!,
    fareLowCents: t.fareRangeLowCents!,
    fareHighCents: t.fareRangeHighCents!,
    seatCents: up.shareCents,
    feeCents: up.feeCents,
    bufferCents: up.bufferCents,
    todayCents: up.todayCents,
    expectedCents: up.expectedCents,
    maxCents: maxTotalCents(t, 1)!,
    maxTopupCents: maxTopupCents(t, 1)!,
    rangeLowCents: range.lowCents,
    rangeHighCents: range.highCents,
    aboveCapFareCents: above,
    aboveCapPayCents: o.payCents,
    aboveCapTopupCents: o.topupCents,
  };
}

/** Every amount a receipt-model page may print for this route (check-content, tests). */
export function receiptAmounts(pricing: RoutePricingSnap): Set<number> {
  const out = new Set<number>();
  for (const dir of DIRECTIONS) {
    for (let n = 2; n <= 8; n++) {
      const p = receiptSeatPrice(pricing, dir, n);
      const t = routeTerms(pricing, dir, n);
      for (const v of [
        p.richtpreisCents, p.capCents, p.maxFareCents, p.fareLowCents, p.fareHighCents, p.seatCents, p.feeCents,
        p.bufferCents, p.todayCents, p.expectedCents, p.maxCents, p.maxTopupCents, p.rangeLowCents, p.rangeHighCents,
        p.aboveCapFareCents, p.aboveCapPayCents, p.aboveCapTopupCents,
      ]) out.add(v);
      for (const fare of [Math.round((t.richtpreisCents * 3) / 4), t.richtpreisCents, t.rCapCents, p.aboveCapFareCents, t.rMaxCents!]) {
        const o = outcomeAtFare(t, 1, fare);
        for (const v of [fare, o.payCents, o.refundCents, o.topupCents, o.topupShareCents, o.topupFeeCents, o.finalShareCents, o.finalFeeCents]) out.add(v);
        // the initiator's payout for the other seats when all are booked
        out.add(o.finalShareCents * (n - 1));
      }
    }
  }
  return out;
}

/** The rows of "So rechnen wir ab" for one rider (0,75 R, R, R_cap, above the cap). */
export function receiptExampleRows(pricing: RoutePricingSnap, dir: Direction, seats: number): DemocraticOutcome[] {
  const t = routeTerms(pricing, dir, seats);
  return exampleFares(t).map((fare) => outcomeAtFare(t, 1, fare));
}

/** "du zahlst 34,50 €, 20,70 € kommen zurück" / "… wir buchen 5,18 € nach". */
export function exampleOutcomeText(o: Pick<DemocraticOutcome, "payCents" | "refundCents" | "topupCents">): string {
  const pay = `du zahlst ${formatEur(o.payCents, "always")}`;
  if (o.topupCents > 0) return `${pay}, wir buchen ${formatEur(o.topupCents, "always")} nach`;
  if (o.refundCents > 0) return `${pay}, ${formatEur(o.refundCents, "always")} kommen zurück`;
  return `${pay}, nichts kommt zurück`;
}
