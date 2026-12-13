/**
 * Every price on the SEO pages comes from here: the route's fixed price from
 * the snapshot, split with seatPriceCents() and riderCharge() from
 * src/lib/pricing.ts (the same code the edge functions use). Never re-implement
 * the rounding: a naive version gives 31,62 € instead of 31,63 € for München.
 */
import { PLATFORM_FEE_PERCENT, riderCharge, seatPriceCents } from "@/lib/pricing";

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
