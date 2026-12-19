// Receipt-based settlement ("Abrechnung nach Taxibeleg"): the pure core.
// Spec: settlement spec-final sections A (money), B (states and timers),
// G (checks, auto-approval, objections) and N (owner decisions 12.12.2026).
//
// Pure module (no Deno/Node APIs, no I/O). Imported by the edge functions and,
// through src/lib/settlement.ts, by the frontend and the Vitest suite.
// Money is integer cents everywhere; every division goes through divRound.
//
// Dark launch: nothing here is used unless a ride has
// ride_groups.settlement_model = 'receipt', which create-ride only sets while
// settlement_config.receipt_model_enabled = true. Fixed-price rides keep the
// math in ./pricing.ts.
//
// SQL mirrors (migration 20261215100000_receipt_settlement.sql) that must stay
// identical to this file: settlement_div_round, settlement_terms,
// settlement_upfront, settlement_final_charge, route_richtpreis,
// settlement_transition_allowed, settlement_refund_transition_allowed and the
// settlement_config defaults. The SQL harness compares them on random inputs.
//
// Rules version 2 ("demokratische Abrechnung", owner decisions 17.12.2026,
// design D2): 20 % buffer, seat amounts rounded UP to the cent, and a fare
// above the cap is split equally over all seats up to R_max = 1,5 x R; every
// booking pays its extra share as a top-up (Nachbelastung). SQL mirrors in
// migration 20261217100000_democratic_settlement.sql: settlement_ceil_div,
// settlement_terms_v2, settlement_fare_range, settlement_final_charge_v2,
// topup_transition_allowed. Version 1 (the capped model) stays for rides
// frozen with it.
import { PLATFORM_FEE_PERCENT } from "./pricing.ts";

// ===========================================================================
// Constants and config
// ===========================================================================

/** Platform fee on the share (frozen per ride as ride_groups.fee_pct). */
export const SETTLEMENT_FEE_PCT = PLATFORM_FEE_PERCENT;
/** Buffer on new receipt rides (frozen per ride as ride_groups.buffer_pct). */
export const SETTLEMENT_BUFFER_PCT = 20;
/**
 * Settlement rules of a ride (ride_groups.settlement_rules_version, frozen at
 * create-ride). 1 = capped model (the initiator carries a fare above the cap),
 * 2 = democratic model (Nachbelastung above the cap, D2.A).
 */
export type RulesVersion = 1 | 2;
/** Rules version of new receipt rides. */
export const SETTLEMENT_RULES_VERSION: RulesVersion = 2;
/** D2.A2: the highest fare split at all, in % of R (frozen as ride_groups.topup_max_pct). */
export const TOPUP_MAX_PCT = 150;
/** Upper bound of topup_max_pct (ride_groups_topup_terms). */
export const TOPUP_MAX_PCT_LIMIT = 300;
/** D2.A4: smaller top-ups are not charged; the platform carries them (Stripe minimum charge). */
export const TOPUP_MIN_CENTS = 50;
/** D2.C2: deadline of the payment link after a failed off-session charge. */
export const TOPUP_PAYMENT_DAYS = 7;
/** Version of the off-session consent text in Checkout (payment_mandates.consent_version). */
export const OFFSESSION_CONSENT_VERSION = "topup-1";

/** Rules version from a database value (column default 1). */
export function rulesVersionOf(value: unknown): RulesVersion {
  return Number(value) === 2 ? 2 : 1;
}
/** From this many offered seats a ride uses the large-vehicle Richtpreis (A.2). */
export const LARGE_VEHICLE_MIN_SEATS = 5;
/** G.2 initiator_velocity: this many receipts in 30 days is a soft signal. */
export const INITIATOR_VELOCITY_RECEIPTS_30D = 6;
/** G.5 rule 3: witnesses "agree" when their amounts lie within this range. */
export const WITNESS_AGREEMENT_CENTS = 200;
/** B.2: a from_hub ride waits for delayed flights at most this long. */
export const MAX_FLIGHT_WAIT_HOURS = 12;
/** B.2: admin gets an urgent alert when a deadline is closer than this. */
export const URGENT_ALERT_HOURS = 6;
/** Receipt amount bounds accepted by submit-receipt (E.1). */
export const RECEIPT_TOTAL_MIN_CENTS = 100;
export const RECEIPT_TOTAL_MAX_CENTS = 200_000;

export type ReviewMode = "manual" | "rules" | "rules_and_ai";
export const REVIEW_MODES: readonly ReviewMode[] = ["manual", "rules", "rules_and_ai"];

export type EvidenceKind =
  | "meter_print_tse_consistent"
  | "rider_meter_photo"
  | "meter_print"
  | "app_ereceipt"
  | "alt_proof"
  | "rider_statement"
  | "handwritten_or_stamped";

/**
 * Code defaults of settlement_config (D.4). They are also the fallback when the
 * config cannot be read, so they are the safest values: model off, manual
 * review, no AI, no auto-resolution. Must equal the seed rows of the migration
 * (checked by the SQL harness).
 */
export const SETTLEMENT_CONFIG_DEFAULTS = {
  receipt_model_enabled: false,
  review_mode: "manual" as ReviewMode,
  ai_shadow: false,
  ai_extraction_enabled: false,
  legal_gate_version: 0,
  required_legal_gate: { manual: 0, rules: 1, rules_and_ai: 2, ai_shadow: 2 } as Record<string, number>,
  blind_read_pct: 100,
  buffer_pct: SETTLEMENT_BUFFER_PCT,
  band_low_pct: 70,
  plausible_mad_factor: 3,
  plausible_min_n: 20,
  quote_tolerance_pct: 5,
  receipt_nudge_minutes: 30,
  receipt_reminder_hours: [2, 24] as number[],
  receipt_deadline_hours: 72,
  hold_backstop_hours: 120,
  objection_window_hours: 48,
  post_settlement_complaint_days: 30,
  resubmit_hours: 48,
  receipt_replace_max: 1,
  upload_after_arrival_factor: 0.6,
  receipt_time_tolerance_min: { before: 60, after: 360 },
  phash_max_distance: 6,
  phash_lookback_days: 365,
  rules_sample_pct: 10,
  ai_min_confidence: 0.9,
  amount_read_tolerance_cents: 100,
  drift_threshold_pct: 8,
  drift_min_rides: 3,
  no_receipt_repeat_pct: 80,
  objection_rejected_limit: 2,
  objection_auto_resolve: false,
  evidence_rank: [
    "meter_print_tse_consistent",
    "rider_meter_photo",
    "meter_print",
    "app_ereceipt",
    "alt_proof",
    "rider_statement",
    "handwritten_or_stamped",
  ] as EvidenceKind[],
  admin_digest_hours: [8, 13, 19] as number[],
  ai_provider: null as string | null,
  image_retention_days: 180,
  rule_set_version: "2026-12-r2",
  /** TERMS_VERSION_RECEIPT (H.3): the AGB version with § 5 Abrechnung nach Beleg (receipt-2: Nachbelastung). */
  terms_version_receipt: "receipt-2",
  /** D2: rules version of new receipt rides (frozen per ride). */
  settlement_rules_version: SETTLEMENT_RULES_VERSION as number,
  /** D2.A2: highest fare split, % of R (frozen per ride). */
  topup_max_pct: TOPUP_MAX_PCT,
  /** D2.A4: smaller top-ups are waived (frozen per ride as ride_groups.topup_min_cents). */
  topup_min_cents: TOPUP_MIN_CENTS,
  /** D2.C2: days to pay through the link after a failed off-session charge. */
  topup_payment_days: TOPUP_PAYMENT_DAYS,
  /** D2.D2: reminders this many days after the failed charge. */
  topup_reminder_days: [2, 6] as number[],
  /** D2.F Q1: after the deadline the platform advances the open share to the initiator (up to the ride's fees). */
  topup_default_advance_enabled: true,
  /** D2.F Q5: strike topup_unpaid after the deadline. */
  topup_default_strike: true,
  /** Version of the off-session consent text in Checkout. */
  offsession_consent_version: OFFSESSION_CONSENT_VERSION,
};

export type SettlementConfig = typeof SETTLEMENT_CONFIG_DEFAULTS;
export const TERMS_VERSION_RECEIPT = SETTLEMENT_CONFIG_DEFAULTS.terms_version_receipt;

/**
 * settlement_config rows -> typed config. Unknown keys are ignored; a value of
 * the wrong shape keeps the code default (never a crash, never a looser mode).
 */
export function parseSettlementConfig(rows: Array<{ key: string; value: unknown }> | null | undefined): SettlementConfig {
  const cfg: SettlementConfig = structuredCloneSafe(SETTLEMENT_CONFIG_DEFAULTS);
  const target = cfg as unknown as Record<string, unknown>;
  const defaults = SETTLEMENT_CONFIG_DEFAULTS as unknown as Record<string, unknown>;
  for (const row of rows ?? []) {
    if (!row || !(row.key in defaults)) continue;
    const fallback = defaults[row.key];
    const value = row.value;
    if (row.key === "review_mode") {
      if (typeof value === "string" && (REVIEW_MODES as readonly string[]).includes(value)) target[row.key] = value;
      continue;
    }
    if (fallback === null) {
      if (value === null || typeof value === "string") target[row.key] = value;
      continue;
    }
    if (Array.isArray(fallback)) {
      if (Array.isArray(value) && value.every((v) => typeof v === typeof fallback[0])) target[row.key] = value;
      continue;
    }
    if (typeof fallback === "object") {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const merged: Record<string, unknown> = { ...(fallback as Record<string, unknown>) };
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          if (typeof v === "number" && Number.isFinite(v)) merged[k] = v;
        }
        target[row.key] = merged;
      }
      continue;
    }
    if (typeof value === typeof fallback && (typeof value !== "number" || Number.isFinite(value))) {
      target[row.key] = value;
    }
  }
  return cfg;
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * B.4: a review mode whose legal gate is not met runs as 'manual' (and the
 * caller alerts the admin).
 */
export function effectiveReviewMode(
  mode: ReviewMode,
  legalGateVersion: number,
  requiredLegalGate: Record<string, number> = SETTLEMENT_CONFIG_DEFAULTS.required_legal_gate,
): { mode: ReviewMode; downgraded: boolean } {
  const required = requiredLegalGate[mode];
  if (!(REVIEW_MODES as readonly string[]).includes(mode)) return { mode: "manual", downgraded: true };
  if (typeof required !== "number" || legalGateVersion < required) {
    return { mode: "manual", downgraded: mode !== "manual" };
  }
  return { mode, downgraded: false };
}

// ===========================================================================
// A. Money math
// ===========================================================================

function assertInt(name: string, value: number, min = 0): void {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new Error(`${name} must be an integer >= ${min} (got ${value})`);
  }
}

/** a/b rounded half up, for a >= 0, b > 0. Identical to Math.round(a / b) on these inputs (A.1). */
export function divRound(a: number, b: number): number {
  assertInt("divRound numerator", a, 0);
  assertInt("divRound denominator", b, 1);
  return Math.floor((2 * a + b) / (2 * b));
}

export type RideDirection = "to_hub" | "from_hub";
export type VehicleClass = "standard" | "large";

export interface RoutePricing {
  fixed_price_cents: number;
  richtpreis_to_hub_cents?: number | null;
  richtpreis_from_hub_cents?: number | null;
  large_vehicle_surcharge_cents?: number | null;
  fare_low_to_hub_cents?: number | null;
  fare_low_from_hub_cents?: number | null;
  fare_high_to_hub_cents?: number | null;
  fare_high_from_hub_cents?: number | null;
}

export function vehicleClassFor(seats: number): VehicleClass {
  return seats >= LARGE_VEHICLE_MIN_SEATS ? "large" : "standard";
}

/**
 * A.2: the Richtpreis R of a new ride. Per direction (falls back to
 * fixed_price_cents), plus the large-vehicle surcharge for 5 to 8 seats. The
 * surcharge is part of R, so the cap R_cap = R + 10 % includes it as well
 * (München: 96 € + 10 € = 106 € -> cap 116,60 €, above the 106 € large-taxi fare).
 */
export function routeRichtpreis(route: RoutePricing, direction: RideDirection, seats: number): {
  richtpreisCents: number;
  baseCents: number;
  surchargeCents: number;
  vehicleClass: VehicleClass;
} {
  const perDirection = direction === "to_hub" ? route.richtpreis_to_hub_cents : route.richtpreis_from_hub_cents;
  const baseCents = perDirection ?? route.fixed_price_cents;
  assertInt("Richtpreis", baseCents, 1);
  const vehicleClass = vehicleClassFor(seats);
  const surchargeCents = vehicleClass === "large" ? route.large_vehicle_surcharge_cents ?? 0 : 0;
  assertInt("large_vehicle_surcharge_cents", surchargeCents, 0);
  return { richtpreisCents: baseCents + surchargeCents, baseCents, surchargeCents, vehicleClass };
}

/** Lowest credible fare of the route in this direction (A.9), or null when not seeded. */
export function routeFareLow(route: RoutePricing, direction: RideDirection): number | null {
  return (direction === "to_hub" ? route.fare_low_to_hub_cents : route.fare_low_from_hub_cents) ?? null;
}

/**
 * Seed range of the plausibility check while a route has fewer than
 * plausible_min_n approved receipts (G.2 amount_plausible): fare_low * 0.9 ..
 * fare_high * 1.1. Large-vehicle rides add the surcharge to both ends.
 */
export function routeSeedRange(route: RoutePricing, direction: RideDirection, vehicleClass: VehicleClass): {
  lowCents: number;
  highCents: number;
} | null {
  const low = routeFareLow(route, direction);
  const high = (direction === "to_hub" ? route.fare_high_to_hub_cents : route.fare_high_from_hub_cents) ?? null;
  if (low == null || high == null) return null;
  const add = vehicleClass === "large" ? route.large_vehicle_surcharge_cents ?? 0 : 0;
  return { lowCents: low + add, highCents: high + add };
}

/** D2.A1: a/b rounded up, for a >= 0, b > 0 (v2 seat amounts). SQL: settlement_ceil_div. */
export function ceilDiv(a: number, b: number): number {
  assertInt("ceilDiv numerator", a, 0);
  assertInt("ceilDiv denominator", b, 1);
  return Math.floor((a + b - 1) / b);
}

export interface SettlementTerms {
  /** R, frozen on the ride */
  richtpreisCents: number;
  /** N, offered seats incl. the initiator's own and empty seats */
  seats: number;
  feePct: number;
  bufferPct: number;
  /** s: seat share at Richtpreis (= seat_price_cents); v1 divRound(R, N), v2 ceilDiv(R, N) */
  seatShareCents: number;
  /** R_cap = floor(R * (100 + buffer) / 100): the fare the upfront payment covers */
  rCapCents: number;
  /** c: seat cap (ride_groups.seat_cap_cents); v1 divRound(R_cap, N), v2 ceilDiv(R_cap, N) */
  seatCapCents: number;
  /** rules version (D2.0 #1) */
  rulesVersion: RulesVersion;
  /** v2: mu, % of R (>= 100 + buffer); null in v1 */
  topupMaxPct: number | null;
  /** v2: R_max = floor(R * mu / 100), the highest fare split at all; null in v1 */
  rMaxCents: number | null;
  /** v2: top-ups below this are waived (frozen per ride); 0 in v1 */
  topupMinCents: number;
}

export interface SettlementTermsOptions {
  rulesVersion?: RulesVersion;
  /** v2 only; raised to 100 + buffer when below (D2 amendment 23) */
  topupMaxPct?: number;
  /** v2 only */
  topupMinCents?: number;
}

/**
 * A.2 / D2.A2: ride-level terms, frozen at create-ride. Without options these
 * are the terms of a NEW ride (rules version 2, buffer 20 %, mu 150 %).
 */
export function settlementTerms(
  richtpreisCents: number,
  seats: number,
  feePct: number = SETTLEMENT_FEE_PCT,
  bufferPct: number = SETTLEMENT_BUFFER_PCT,
  opts: SettlementTermsOptions = {},
): SettlementTerms {
  assertInt("Richtpreis", richtpreisCents, 1);
  if (!Number.isInteger(seats) || seats < 2 || seats > 8) throw new Error("seats must be 2..8");
  assertInt("fee_pct", feePct, 0);
  assertInt("buffer_pct", bufferPct, 0);
  const rulesVersion = opts.rulesVersion ?? SETTLEMENT_RULES_VERSION;
  const rCapCents = Math.floor((richtpreisCents * (100 + bufferPct)) / 100);
  if (rulesVersion === 1) {
    return {
      richtpreisCents, seats, feePct, bufferPct,
      seatShareCents: divRound(richtpreisCents, seats),
      rCapCents,
      seatCapCents: divRound(rCapCents, seats),
      rulesVersion: 1, topupMaxPct: null, rMaxCents: null, topupMinCents: 0,
    };
  }
  const topupMaxPct = Math.max(opts.topupMaxPct ?? TOPUP_MAX_PCT, 100 + bufferPct);
  assertInt("topup_max_pct", topupMaxPct, 100);
  if (topupMaxPct > TOPUP_MAX_PCT_LIMIT) throw new Error(`topup_max_pct must be <= ${TOPUP_MAX_PCT_LIMIT}`);
  const topupMinCents = opts.topupMinCents ?? TOPUP_MIN_CENTS;
  assertInt("topup_min_cents", topupMinCents, 0);
  return {
    richtpreisCents, seats, feePct, bufferPct,
    seatShareCents: ceilDiv(richtpreisCents, seats),
    rCapCents,
    seatCapCents: ceilDiv(rCapCents, seats),
    rulesVersion: 2,
    topupMaxPct,
    rMaxCents: Math.floor((richtpreisCents * topupMaxPct) / 100),
    topupMinCents,
  };
}

export interface UpfrontCharge {
  /** s * p: indicative share at Richtpreis */
  share_cents: number;
  /** fee on the indicative share */
  fee_cents: number;
  /** cap_total - share - fee */
  buffer_cents: number;
  /** what the rider pays at checkout = cost of the booking at fare R_cap */
  amount_cents: number;
}

/**
 * A.3: upfront amount of a booking of p persons. amount = cap_total: the cost
 * of the booking at fare R_cap (v1: the highest final amount; v2: a higher
 * fare is charged as a top-up, D2.A4).
 */
export function upfrontCharge(terms: Pick<SettlementTerms, "seatShareCents" | "seatCapCents" | "feePct">, persons: number): UpfrontCharge {
  if (!Number.isInteger(persons) || persons < 1 || persons > 7) throw new Error("num_persons must be 1..7");
  const share_cents = terms.seatShareCents * persons;
  const fee_cents = divRound(share_cents * terms.feePct, 100);
  const capShare = terms.seatCapCents * persons;
  const amount_cents = capShare + divRound(capShare * terms.feePct, 100);
  const buffer_cents = amount_cents - share_cents - fee_cents;
  if (buffer_cents < 0) throw new Error("seat cap below seat share");
  return { share_cents, fee_cents, buffer_cents, amount_cents };
}

/** F = F_total - tip - private extra (A.1), validated like submit-receipt. */
export function sharedFare(totalCents: number, tipCents = 0, privateExtraCents = 0): number {
  assertInt("total", totalCents, 1);
  assertInt("tip", tipCents, 0);
  assertInt("private extra", privateExtraCents, 0);
  if (tipCents >= totalCents) throw new Error("tip must be below the total");
  if (privateExtraCents >= totalCents - tipCents) throw new Error("private extra must be below total minus tip");
  return totalCents - tipCents - privateExtraCents;
}

type CountTerms = Pick<SettlementTerms, "richtpreisCents" | "rCapCents"> &
  Partial<Pick<SettlementTerms, "rulesVersion" | "rMaxCents">>;

/** The highest fare split: v1 R_cap, v2 R_max. */
export function splitLimitCents(terms: CountTerms): number {
  return (terms.rulesVersion ?? SETTLEMENT_RULES_VERSION) === 2 && terms.rMaxCents != null
    ? terms.rMaxCents
    : terms.rCapCents;
}

/**
 * A.4 / D2.A4 F_eff: the counted fare. v1 min(F, R_cap), v2 min(F, R_max);
 * a late receipt approved out of no_receipt_hold counts at most R (A.9).
 */
export function countedFare(
  sharedFareCents: number,
  terms: CountTerms,
  opts: { lateFromHold?: boolean } = {},
): number {
  assertInt("shared fare", sharedFareCents, 1);
  const limit = splitLimitCents(terms);
  return Math.min(sharedFareCents, opts.lateFromHold ? Math.min(terms.richtpreisCents, limit) : limit);
}

/** A.4 f: final seat share; v1 divRound(F_eff, N), v2 ceilDiv(F_eff, N) (D2.0 #3). */
export function finalSeatShare(countedFareCents: number, seats: number, rulesVersion: RulesVersion = SETTLEMENT_RULES_VERSION): number {
  return rulesVersion === 2 ? ceilDiv(countedFareCents, seats) : divRound(countedFareCents, seats);
}

export interface FinalChargeInput {
  /** payments.amount_cents (the upfront amount) */
  amountCents: number;
  /** f */
  seatShareCents: number;
  /** p */
  persons: number;
  /** k: resold persons of this booking (A.6) */
  resoldPersons?: number;
  feePct: number;
  /** X: refunded by hand before the freeze (A.7) */
  priorRefundedCents?: number;
  /** rules version of the ride (default: the current one, 2) */
  rulesVersion?: RulesVersion;
  /** v2: c, the seat cap (needed when the fare is above the cap) */
  seatCapCents?: number;
  /** v2: top-ups below this are waived (ride_groups.topup_min_cents) */
  topupMinCents?: number;
  /**
   * v2 (D2 amendment 8): the most this booking may be charged as a top-up
   * (min of the amount in the rider's notice and the Checkout consent). The
   * rest is waived (absorbed by the platform). null/undefined: no cap.
   */
  topupCapCents?: number | null;
}

export interface FinalCharge {
  final_share_cents: number;
  final_fee_cents: number;
  settlement_refund_cents: number;
  platform_absorbed_cents: number;
  /** v2 only (undefined in v1): the top-up charged after the ride */
  topup_cents?: number;
  /** v2: share part of the top-up (goes to the initiator) */
  topup_share_cents?: number;
  /** v2: fee part of the top-up */
  topup_fee_cents?: number;
  /** v2: top-up not charged (below the minimum or above the consent cap), carried by the platform */
  topup_waived_cents?: number;
}

/**
 * A.4 / D2.A4 per booking.
 * v1: throws when the final amount would exceed the upfront amount.
 * v2: the difference is a top-up (Nachbelastung), split into a share part (to
 * the initiator) and a fee part; below topupMinCents (or above topupCapCents)
 * it is waived and absorbed by the platform.
 * Invariant: share + fee + refund + X = amount + absorbed + topup, all >= 0.
 */
export function finalCharge(input: FinalChargeInput): FinalCharge {
  const k = input.resoldPersons ?? 0;
  const x = input.priorRefundedCents ?? 0;
  const version = input.rulesVersion ?? SETTLEMENT_RULES_VERSION;
  assertInt("amount_cents", input.amountCents, 0);
  assertInt("final seat share", input.seatShareCents, 0);
  assertInt("persons", input.persons, 1);
  assertInt("resold persons", k, 0);
  assertInt("prior refunded", x, 0);
  assertInt("fee_pct", input.feePct, 0);
  if (k > input.persons) throw new Error("resold persons exceed the booking");
  const final_share_cents = input.seatShareCents * (input.persons - k);
  const final_fee_cents = divRound(input.seatShareCents * input.persons * input.feePct, 100);
  const gap = input.amountCents - final_share_cents - final_fee_cents;
  if (version === 1) {
    if (gap < 0) throw new Error("never_charge_more: final amount exceeds the upfront amount");
    return {
      final_share_cents, final_fee_cents,
      settlement_refund_cents: Math.max(0, gap - x),
      platform_absorbed_cents: Math.max(0, x - gap),
    };
  }
  if (gap >= 0) {
    return {
      final_share_cents, final_fee_cents,
      settlement_refund_cents: Math.max(0, gap - x),
      platform_absorbed_cents: Math.max(0, x - gap),
      topup_cents: 0, topup_share_cents: 0, topup_fee_cents: 0, topup_waived_cents: 0,
    };
  }
  if (input.seatCapCents == null) throw new Error("seatCapCents is required for a fare above the cap");
  assertInt("seat cap", input.seatCapCents, 0);
  const min = input.topupMinCents ?? TOPUP_MIN_CENTS;
  assertInt("topup_min_cents", min, 0);
  const due = -gap;
  const capFee = divRound(input.seatCapCents * input.persons * input.feePct, 100);
  const feeDue = Math.min(due, Math.max(0, final_fee_cents - capFee));
  const shareDue = due - feeDue;
  let topup = due < min ? 0 : due;
  const cap = input.topupCapCents;
  if (cap != null) {
    assertInt("topup cap", cap, 0);
    if (topup > cap) topup = cap < min ? 0 : cap;
  }
  // A reduced top-up gives up the platform fee first: the initiator's share
  // part is charged before the fee part.
  const topupShare = Math.min(topup, shareDue);
  const waived = due - topup;
  return {
    final_share_cents, final_fee_cents,
    settlement_refund_cents: 0,
    platform_absorbed_cents: x + waived,
    topup_cents: topup,
    topup_share_cents: topupShare,
    topup_fee_cents: topup - topupShare,
    topup_waived_cents: waived,
  };
}

/**
 * Amendment 8 alert topup_capped: true only when the notice or consent cap
 * lowered a top-up that would otherwise have been charged. A top-up below the
 * minimum is waived by the rule itself (topup_min_cents), with or without a
 * cap, and is no cap event (E2E S5: 29 cents with a notified 0).
 */
export function topupCapApplied(
  fc: Pick<FinalCharge, "topup_cents" | "topup_waived_cents">,
  topupMinCents: number,
  capCents: number | null | undefined,
): boolean {
  if (capCents == null) return false;
  const due = (fc.topup_cents ?? 0) + (fc.topup_waived_cents ?? 0);
  return due >= topupMinCents && due > capCents;
}

/** Booking kinds that hold a seat for the settlement (A.6). */
export type HeldBookingKind = "active" | "no_show" | "cancelled_late";

export interface HeldBooking {
  id: string;
  persons: number;
  kind: HeldBookingKind;
  /** memberships.cancelled_at (ISO); used to order late cancellations */
  cancelledAt?: string | null;
  /** tie-break of equal cancelled_at */
  paymentId?: string | null;
}

/**
 * A.6 resale rule. P_held = sum of persons over active, no_show and retained
 * cancelled_late bookings. If P_held > K = N - I, the excess goes to the late
 * cancellations, earliest cancelled_at first (tie-break payment id): each
 * takes k = min(E_left, p) resold persons. unassignedExcess > 0 is a
 * capacity_invariant violation.
 */
export function allocateResoldPersons(bookings: HeldBooking[], capacity: number): {
  resold: Record<string, number>;
  heldPersons: number;
  excess: number;
  unassignedExcess: number;
} {
  assertInt("capacity", capacity, 0);
  const resold: Record<string, number> = {};
  let heldPersons = 0;
  for (const b of bookings) {
    assertInt("persons", b.persons, 1);
    resold[b.id] = 0;
    heldPersons += b.persons;
  }
  const excess = Math.max(0, heldPersons - capacity);
  let left = excess;
  const late = bookings
    .filter((b) => b.kind === "cancelled_late")
    .sort((a, b) => {
      const ta = a.cancelledAt ? Date.parse(a.cancelledAt) : Number.POSITIVE_INFINITY;
      const tb = b.cancelledAt ? Date.parse(b.cancelledAt) : Number.POSITIVE_INFINITY;
      if (ta !== tb) return ta < tb ? -1 : 1;
      const pa = a.paymentId ?? a.id;
      const pb = b.paymentId ?? b.id;
      return pa < pb ? -1 : pa > pb ? 1 : 0;
    });
  for (const b of late) {
    if (left <= 0) break;
    const k = Math.min(left, b.persons);
    resold[b.id] = k;
    left -= k;
  }
  return { resold, heldPersons, excess, unassignedExcess: left };
}

export interface SettlementBooking extends HeldBooking {
  amountCents: number;
  priorRefundedCents?: number;
  /** v2 (amendment 8): top-up cap of this booking, see FinalChargeInput.topupCapCents */
  topupCapCents?: number | null;
}

export interface RideSettlementPlan {
  countedFareCents: number;
  seatShareCents: number;
  capacity: number;
  payablePersons: number;
  unassignedExcess: number;
  /** A.4 never-profit assertion: unassigned excess 0 and transfers <= f * K */
  capacityOk: boolean;
  bookings: Array<FinalCharge & { id: string; resold_persons: number }>;
  transferTotalCents: number;
  feeTotalCents: number;
  refundTotalCents: number;
  absorbedTotalCents: number;
  /** v2: sum of the top-ups charged after the ride (0 in v1) */
  topupTotalCents: number;
  /** v2: sum of the top-ups waived (0 in v1) */
  waivedTotalCents: number;
}

type PlanTerms = Pick<SettlementTerms, "richtpreisCents" | "rCapCents" | "seats" | "feePct"> &
  Partial<Pick<SettlementTerms, "rulesVersion" | "rMaxCents" | "seatCapCents" | "topupMinCents">>;

/**
 * A.4 to A.6 for a whole ride: freeze amounts for every held booking. Used by
 * cron-payout's freeze step and by the tests' conservation checks.
 */
export function planRideSettlement(input: {
  terms: PlanTerms;
  initiatorPersons: number;
  sharedFareCents: number;
  lateFromHold?: boolean;
  bookings: SettlementBooking[];
}): RideSettlementPlan {
  const { terms } = input;
  const version = terms.rulesVersion ?? SETTLEMENT_RULES_VERSION;
  assertInt("initiator persons", input.initiatorPersons, 1);
  if (input.initiatorPersons >= terms.seats) throw new Error("initiator persons must leave room for riders");
  const capacity = terms.seats - input.initiatorPersons;
  const countedFareCents = countedFare(input.sharedFareCents, { ...terms, rulesVersion: version }, { lateFromHold: input.lateFromHold });
  const seatShareCents = finalSeatShare(countedFareCents, terms.seats, version);
  const allocation = allocateResoldPersons(input.bookings, capacity);
  const bookings = input.bookings.map((b) => {
    const k = allocation.resold[b.id] ?? 0;
    const charge = finalCharge({
      amountCents: b.amountCents,
      seatShareCents,
      persons: b.persons,
      resoldPersons: k,
      feePct: terms.feePct,
      priorRefundedCents: b.priorRefundedCents ?? 0,
      rulesVersion: version,
      seatCapCents: terms.seatCapCents,
      topupMinCents: terms.topupMinCents,
      topupCapCents: b.topupCapCents,
    });
    return { id: b.id, resold_persons: k, ...charge };
  });
  const sum = (pick: (b: (typeof bookings)[number]) => number) => bookings.reduce((s, b) => s + pick(b), 0);
  const transferTotalCents = sum((b) => b.final_share_cents);
  const payablePersons = input.bookings.reduce((s, b) => s + b.persons - (allocation.resold[b.id] ?? 0), 0);
  return {
    countedFareCents,
    seatShareCents,
    capacity,
    payablePersons,
    unassignedExcess: allocation.unassignedExcess,
    capacityOk: allocation.unassignedExcess === 0 && transferTotalCents <= seatShareCents * capacity,
    bookings,
    transferTotalCents,
    feeTotalCents: sum((b) => b.final_fee_cents),
    refundTotalCents: sum((b) => b.settlement_refund_cents),
    absorbedTotalCents: sum((b) => b.platform_absorbed_cents),
    topupTotalCents: sum((b) => b.topup_cents ?? 0),
    waivedTotalCents: sum((b) => b.topup_waived_cents ?? 0),
  };
}

// ---------------------------------------------------------------------------
// D2.A Price display helpers (single source for checkout, UI, docs and tests)
// ---------------------------------------------------------------------------

/** The fare range of a ride (frozen as ride_groups.fare_range_low/high_cents). */
export interface FareRange {
  lowCents: number;
  highCents: number;
}

/**
 * D2.A2 price range: L = min(R, fare_low + surcharge), else
 * floor(R * (200 - buffer) / 200); H = clamp(fare_high + surcharge, R, R_max),
 * else R_cap. v1 rides clamp H to R_cap. SQL: settlement_fare_range.
 */
export function fareRange(
  route: RoutePricing,
  direction: RideDirection,
  seats: number,
  terms: Pick<SettlementTerms, "richtpreisCents" | "rCapCents" | "bufferPct"> & Partial<Pick<SettlementTerms, "rMaxCents">>,
): FareRange {
  const R = terms.richtpreisCents;
  const add = vehicleClassFor(seats) === "large" ? route.large_vehicle_surcharge_cents ?? 0 : 0;
  const low = routeFareLow(route, direction);
  const high = (direction === "to_hub" ? route.fare_high_to_hub_cents : route.fare_high_from_hub_cents) ?? null;
  const upper = terms.rMaxCents ?? terms.rCapCents;
  const lowCents = low != null ? Math.min(R, low + add) : Math.floor((R * (200 - terms.bufferPct)) / 200);
  const highCents = high != null ? Math.min(Math.max(high + add, R), upper) : terms.rCapCents;
  return { lowCents: Math.max(1, lowCents), highCents };
}

/** What one booking pays in the end at a given fare (X = 0, no resale). */
export interface FareOutcome {
  fareCents: number;
  countedCents: number;
  seatShareCents: number;
  shareCents: number;
  feeCents: number;
  /** share + fee: what the booking costs in the end */
  totalCents: number;
  /** the upfront amount ("Heute zahlst du") */
  amountCents: number;
  refundCents: number;
  topupCents: number;
  topupShareCents: number;
  topupFeeCents: number;
  waivedCents: number;
  /** v2: the fare is above R_max, only R_max is split */
  aboveLimit: boolean;
}

/** D2.A4: the outcome of a booking of `persons` at fare F (shown in examples and the checkout). */
export function outcomeAt(terms: SettlementTerms, persons: number, fareCents: number): FareOutcome {
  const amountCents = upfrontCharge(terms, persons).amount_cents;
  const countedCents = countedFare(fareCents, terms);
  const f = finalSeatShare(countedCents, terms.seats, terms.rulesVersion);
  const c = finalCharge({
    amountCents, seatShareCents: f, persons, feePct: terms.feePct,
    rulesVersion: terms.rulesVersion, seatCapCents: terms.seatCapCents, topupMinCents: terms.topupMinCents,
  });
  return {
    fareCents,
    countedCents,
    seatShareCents: f,
    shareCents: c.final_share_cents,
    feeCents: c.final_fee_cents,
    // What the rider is out of pocket: upfront + top-up - refund (a waived
    // top-up is not charged).
    totalCents: amountCents + (c.topup_cents ?? 0) - c.settlement_refund_cents,
    amountCents,
    refundCents: c.settlement_refund_cents,
    topupCents: c.topup_cents ?? 0,
    topupShareCents: c.topup_share_cents ?? 0,
    topupFeeCents: c.topup_fee_cents ?? 0,
    waivedCents: c.topup_waived_cents ?? 0,
    aboveLimit: terms.rMaxCents != null && fareCents > terms.rMaxCents,
  };
}

/** D2.A4 invariant 8: the most a booking can cost in the end (v2: at R_max; v1: the upfront amount). */
export function maxTotal(terms: SettlementTerms, persons: number): number {
  if (terms.rulesVersion !== 2 || terms.rMaxCents == null) return upfrontCharge(terms, persons).amount_cents;
  const share = ceilDiv(terms.rMaxCents, terms.seats) * persons;
  return share + divRound(share * terms.feePct, 100);
}

/** D2.A4 invariant 8: the highest possible top-up of a booking (named in the Checkout consent). */
export function maxTopup(terms: SettlementTerms, persons: number): number {
  return Math.max(0, maxTotal(terms, persons) - upfrontCharge(terms, persons).amount_cents);
}

/** Per-person cost range for a fare range: what one person pays in the end at L and at H. */
export function priceRange(terms: SettlementTerms, range: FareRange, persons = 1): FareRange {
  return {
    lowCents: outcomeAt(terms, persons, range.lowCents).totalCents,
    highCents: outcomeAt(terms, persons, range.highCents).totalCents,
  };
}

/**
 * D2.E1: the above-cap example fare: 1,3 x R rounded up to 10 EUR (R >= 100 EUR),
 * 5 EUR (R >= 30 EUR) or 1 EUR steps, kept inside (R_cap, R_max]. null in v1.
 * Kiel (R 160 EUR): 210 EUR.
 */
export function aboveCapExampleFare(terms: SettlementTerms): number | null {
  if (terms.rulesVersion !== 2 || terms.rMaxCents == null || terms.rMaxCents <= terms.rCapCents) return null;
  const R = terms.richtpreisCents;
  const step = R >= 10_000 ? 1_000 : R >= 3_000 ? 500 : 100;
  let fare = Math.ceil(Math.ceil((R * 13) / 10) / step) * step;
  if (fare <= terms.rCapCents) fare = Math.ceil((terms.rCapCents + 1) / step) * step;
  return Math.min(fare, terms.rMaxCents);
}

export type ExampleRowKind = "below" | "richtpreis" | "cap" | "above_cap";

/**
 * D2.D7 example table "So rechnen wir ab": fares 0,75 R, R, R_cap and (v2)
 * the above-cap example. Labels stay in the frontend.
 */
export function exampleRows(terms: SettlementTerms, persons = 1): Array<FareOutcome & { kind: ExampleRowKind }> {
  const R = terms.richtpreisCents;
  const rows: Array<FareOutcome & { kind: ExampleRowKind }> = [
    { kind: "below", ...outcomeAt(terms, persons, Math.max(1, Math.floor((R * 75) / 100))) },
    { kind: "richtpreis", ...outcomeAt(terms, persons, R) },
    { kind: "cap", ...outcomeAt(terms, persons, terms.rCapCents) },
  ];
  const above = aboveCapExampleFare(terms);
  if (above != null) rows.push({ kind: "above_cap", ...outcomeAt(terms, persons, above) });
  return rows;
}

/**
 * A.9 F_nr: what a ride without any proof settles at. min(R, fare_low);
 * a second no-receipt case of the initiator within 180 days gets
 * no_receipt_repeat_pct of that. Never above R.
 */
export function noReceiptAmount(input: {
  richtpreisCents: number;
  fareLowCents: number | null | undefined;
  repeatWithin180d?: boolean;
  repeatPct?: number;
}): number {
  assertInt("Richtpreis", input.richtpreisCents, 1);
  const low = input.fareLowCents ?? input.richtpreisCents;
  assertInt("fare_low", low, 1);
  const base = Math.min(input.richtpreisCents, low);
  if (!input.repeatWithin180d) return base;
  const pct = input.repeatPct ?? SETTLEMENT_CONFIG_DEFAULTS.no_receipt_repeat_pct;
  assertInt("repeat pct", pct, 0);
  return Math.floor((base * Math.min(pct, 100)) / 100);
}

export interface RiderAttestationInput {
  /** membership active at departure (G.4) */
  witness: boolean;
  rideHappened: "yes" | "no" | "not_there" | null;
}

/**
 * N.3: the hold backstop decision (also the admin's "Ohne Beleg abrechnen"
 * precondition). Settle at F_nr only if a rider with an active membership
 * attested that the ride took place; otherwise dissolve with full refunds.
 * A witness who says the ride did NOT take place makes the rule dissolve
 * (the rider-safe outcome of a conflict; the admin can still decide otherwise
 * before the backstop).
 */
export function noReceiptDecision(input: {
  richtpreisCents: number;
  fareLowCents: number | null | undefined;
  repeatWithin180d?: boolean;
  repeatPct?: number;
  attestations: RiderAttestationInput[];
}): { decision: "settle_no_receipt"; amountCents: number } | { decision: "dissolve"; reason: "no_attestation" | "witness_denied" } {
  const witnesses = input.attestations.filter((a) => a.witness);
  if (witnesses.some((a) => a.rideHappened === "no")) return { decision: "dissolve", reason: "witness_denied" };
  if (!witnesses.some((a) => a.rideHappened === "yes")) return { decision: "dissolve", reason: "no_attestation" };
  return { decision: "settle_no_receipt", amountCents: noReceiptAmount(input) };
}

// ===========================================================================
// B. State machine and timers
// ===========================================================================

export const SETTLEMENT_STATUSES = [
  "pending_ride",
  "awaiting_receipt",
  "extracting",
  "in_review",
  "escalated",
  "resubmit_requested",
  "no_receipt_hold",
  "approved",
  "executing",
  "settled",
  "void",
] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const TERMINAL_SETTLEMENT_STATUSES: readonly SettlementStatus[] = ["settled", "void"];
/** States in which the initiator may upload (B.1 "Upload" column, incl. the lazy open of pending_ride). */
export const UPLOAD_STATUSES: readonly SettlementStatus[] = [
  "pending_ride", "awaiting_receipt", "resubmit_requested", "no_receipt_hold",
];
/** States in which a replacement receipt is possible (B.3 #6, max receipt_replace_max). */
export const REPLACE_STATUSES: readonly SettlementStatus[] = ["in_review", "escalated", "approved"];
/** States from which the settlement can still be voided (B.3 #3/#12, B.5). */
export const VOIDABLE_STATUSES: readonly SettlementStatus[] = [
  "pending_ride", "awaiting_receipt", "extracting", "in_review", "escalated",
  "resubmit_requested", "no_receipt_hold", "approved",
];

/**
 * B.3 transitions (from -> allowed targets), excluding same-state patches.
 * #1 is the insert by create_ride_with_settlement. extracting -> void is
 * added to #3: a dissolve must be possible in every state before executing (B.5).
 */
export const SETTLEMENT_TRANSITIONS: Readonly<Record<SettlementStatus, readonly SettlementStatus[]>> = {
  pending_ride: ["awaiting_receipt", "void"], // #2, #3
  awaiting_receipt: ["in_review", "escalated", "approved", "extracting", "no_receipt_hold", "void"], // #4, #4b, #9, #3
  extracting: ["in_review", "escalated", "approved", "void"], // #7, #3
  in_review: ["escalated", "approved", "resubmit_requested", "void"], // #6/#8, #10, #11, #12
  escalated: ["approved", "resubmit_requested", "void"], // #10, #11, #12 (escalated -> escalated is a patch)
  resubmit_requested: ["in_review", "escalated", "approved", "extracting", "no_receipt_hold", "void"], // #4, #9, #3
  no_receipt_hold: ["escalated", "approved", "resubmit_requested", "void"], // #5, #10, #11, #12
  approved: ["escalated", "in_review", "executing", "void"], // #6/#8/#8b, #13, #14, #12
  executing: ["settled"], // #15
  settled: [],
  void: [],
};

/** True if from -> to is a B.3 transition, or a same-state patch of a non-terminal state. */
/**
 * The no-receipt rules apply (B.4 4b): no_receipt_hold, or the initiator
 * declared "kein Beleg" (escalated with no_receipt_declared) and there is still
 * no receipt. One predicate for the cron (backstop, hold), the rider question
 * "Hat die Fahrt stattgefunden?" and the status texts.
 */
export function isNoReceiptHold(input: {
  status: SettlementStatus | null | undefined;
  receiptsCount: number;
  noReceiptDeclared: boolean;
}): boolean {
  if (input.status === "no_receipt_hold") return true;
  return input.status === "escalated" && input.receiptsCount === 0 && input.noReceiptDeclared;
}

export function canTransition(from: SettlementStatus, to: SettlementStatus): boolean {
  if (from === to) return !TERMINAL_SETTLEMENT_STATUSES.includes(from);
  return SETTLEMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

export const REFUND_STATUSES = [
  "none", "pending", "succeeded", "failed", "canceled", "manual_paid", "blocked_chargeback", "not_needed_chargeback",
  "not_needed_refunded",
] as const;
export type SettlementRefundStatus = (typeof REFUND_STATUSES)[number];
/** C.3: never overwritten by a succeeded/pending event; stale events are ignored. */
export const STICKY_REFUND_STATUSES: readonly SettlementRefundStatus[] = [
  "failed", "canceled", "manual_paid", "not_needed_chargeback", "not_needed_refunded",
];

export const REFUND_TRANSITIONS: Readonly<Record<SettlementRefundStatus, readonly SettlementRefundStatus[]>> = {
  none: [],
  // not_needed_refunded: the whole charge was refunded outside the settlement
  // (dashboard) before our refund was created; nothing is left to refund.
  pending: ["succeeded", "failed", "canceled", "blocked_chargeback", "not_needed_refunded"],
  succeeded: ["failed", "canceled"],
  failed: ["manual_paid"],
  canceled: ["manual_paid"],
  manual_paid: [],
  blocked_chargeback: ["pending", "not_needed_chargeback"],
  not_needed_chargeback: [],
  not_needed_refunded: [],
};

export type RefundStatusOutcome = "applied" | "unchanged" | "ignored_stale" | "ignored_sticky" | "not_allowed";

/**
 * C.3 refund status machine (mirror of set_settlement_refund_status). An event
 * older than or as old as the last applied event is ignored; sticky states are
 * never overwritten by a succeeded/pending event.
 */
export function nextRefundStatus(
  current: SettlementRefundStatus | null,
  to: SettlementRefundStatus,
  opts: { eventCreatedAt?: string | Date | null; lastEventAt?: string | Date | null } = {},
): RefundStatusOutcome {
  if (current === null) return "not_allowed";
  const created = toMs(opts.eventCreatedAt);
  const last = toMs(opts.lastEventAt);
  if (created !== null && last !== null && created <= last) return "ignored_stale";
  if (current === to) return "unchanged";
  if (STICKY_REFUND_STATUSES.includes(current) && (to === "succeeded" || to === "pending")) return "ignored_sticky";
  return REFUND_TRANSITIONS[current].includes(to) ? "applied" : "not_allowed";
}

// ---------------------------------------------------------------------------
// D2.D1 Top-up (Nachbelastung) states. SQL mirror: topup_transition_allowed,
// set_topup_status (migration 20261217100000).
// ---------------------------------------------------------------------------

export const TOPUP_STATUSES = [
  "scheduled", "processing", "succeeded", "action_required", "defaulted", "waived", "canceled",
] as const;
export type TopupStatus = (typeof TOPUP_STATUSES)[number];
/** Open claims: block account deletion (all) and bookings (action_required, defaulted; amendment 14). */
export const OPEN_TOPUP_STATUSES: readonly TopupStatus[] = ["scheduled", "processing", "action_required", "defaulted"];
/** The rider must act (link payment): these block new bookings, rides and takeovers. */
export const RIDER_OWED_TOPUP_STATUSES: readonly TopupStatus[] = ["action_required", "defaulted"];
/** Never left on a stale or late event. */
export const TERMINAL_TOPUP_STATUSES: readonly TopupStatus[] = ["succeeded", "waived", "canceled"];

export const TOPUP_TRANSITIONS: Readonly<Record<TopupStatus, readonly TopupStatus[]>> = {
  scheduled: ["processing", "succeeded", "action_required", "canceled"],
  processing: ["succeeded", "action_required"],
  // -> scheduled: only an admin (retry_off_session, D2.D4)
  action_required: ["succeeded", "defaulted", "waived", "canceled", "scheduled"],
  defaulted: ["succeeded", "waived"],
  succeeded: [],
  waived: [],
  canceled: [],
};
/** Edges only an admin may take. */
export const ADMIN_ONLY_TOPUP_TRANSITIONS: ReadonlyArray<readonly [TopupStatus, TopupStatus]> = [["action_required", "scheduled"]];

export type TopupActorKind = "admin" | "cron" | "system" | "webhook";

export function canTopupTransition(from: TopupStatus, to: TopupStatus, actorKind: TopupActorKind = "system"): boolean {
  if (!TOPUP_TRANSITIONS[from]?.includes(to)) return false;
  if (ADMIN_ONLY_TOPUP_TRANSITIONS.some(([a, b]) => a === from && b === to)) return actorKind === "admin";
  return true;
}

export type TopupStatusOutcome = "applied" | "unchanged" | "ignored_stale" | "ignored_sticky" | "not_allowed";

/**
 * D2.D1 / amendment 7: the top-up status machine (mirror of set_topup_status).
 * Terminal states never move. An event older than the last applied one is
 * ignored, except a transition into 'succeeded' (money arrived: stickiness is
 * enough). Cron and admin calls pass no event time.
 */
export function nextTopupStatus(
  current: TopupStatus,
  to: TopupStatus,
  opts: { actorKind?: TopupActorKind; eventCreatedAt?: string | Date | null; lastEventAt?: string | Date | null } = {},
): TopupStatusOutcome {
  if (current === to) return "unchanged";
  if (TERMINAL_TOPUP_STATUSES.includes(current)) return "ignored_sticky";
  const created = toMs(opts.eventCreatedAt);
  const last = toMs(opts.lastEventAt);
  if (to !== "succeeded" && created !== null && last !== null && created <= last) return "ignored_stale";
  return canTopupTransition(current, to, opts.actorKind ?? "system") ? "applied" : "not_allowed";
}

export type TopupTransferKind = "share" | "advance" | "waive";

export interface TopupTransferRow {
  kind: TopupTransferKind;
  amount_cents: number;
  status: "pending" | "paid" | "failed" | "reversed";
}

/** Cents of the top-up share already with the initiator, or reserved for a transfer in flight (amendment 3). */
export function topupTransferredCents(rows: readonly TopupTransferRow[], opts: { includePending?: boolean } = {}): number {
  return rows
    .filter((r) => r.status === "paid" || (opts.includePending !== false && r.status === "pending"))
    .reduce((s, r) => s + r.amount_cents, 0);
}

/**
 * D2.D1 "resolved for the initiator": the top-up no longer holds up the
 * settlement. succeeded (no open dispute) or waived: the share is fully
 * transferred; defaulted (or a lost dispute): the advance was made, the
 * advance is switched off, or the ride's advance budget was used up and the
 * shortfall is recorded (advance_shortfall_cents set); canceled: always.
 */
export function topupResolvedForInitiator(
  topup: {
    status: TopupStatus;
    share_cents: number;
    dispute_status?: string | null;
    /** set by reserve_topup_transfer('advance'): what stayed open for lack of budget */
    advance_shortfall_cents?: number | null;
  },
  transfers: readonly TopupTransferRow[],
  opts: { advanceEnabled?: boolean } = {},
): boolean {
  const paid = topupTransferredCents(transfers, { includePending: false });
  const advanceDone = transfers.some((t) => t.kind === "advance" && t.status === "paid");
  const advancePending = transfers.some((t) => t.kind === "advance" && t.status === "pending");
  const advanceEnabled = opts.advanceEnabled ?? true;
  // budget used up: nothing more will be advanced (a pending advance still has to land)
  const shortfallRecorded = topup.advance_shortfall_cents != null && !advancePending;
  switch (topup.status) {
    case "canceled":
      return true;
    case "succeeded":
      if (topup.dispute_status === "open") return false;
      if (paid >= topup.share_cents) return true;
      return topup.dispute_status === "lost" && (advanceDone || !advanceEnabled || shortfallRecorded);
    case "waived":
      return paid >= topup.share_cents;
    case "defaulted":
      return paid >= topup.share_cents || advanceDone || !advanceEnabled || shortfallRecorded;
    default:
      return false;
  }
}

/**
 * D2.A5 advance budget of a ride: the platform fees it keeps (final fees minus
 * fees of top-ups not collected, absorbed amounts and earlier advances).
 * SQL: topup_advance_budget.
 */
export function advanceBudget(input: {
  finalFeesCents: number;
  uncollectedTopupFeesCents: number;
  absorbedCents: number;
  advancesCents: number;
  /** share parts of top-ups with a lost dispute that already went to the initiator (a platform loss) */
  lostShareTransferredCents?: number;
}): number {
  return Math.max(0, input.finalFeesCents - input.uncollectedTopupFeesCents - input.absorbedCents - input.advancesCents
    - (input.lostShareTransferredCents ?? 0));
}

/** D2.C5: the advance of one defaulted top-up: min(share still owed, budget). */
export function advanceAmount(shareOwedCents: number, budgetCents: number): number {
  return Math.max(0, Math.min(shareOwedCents, budgetCents));
}

function toMs(value: string | Date | null | undefined): number | null {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

const MINUTE = 60_000;
const HOUR = 3_600_000;

function toDate(value: string | Date): Date {
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid date: ${String(value)}`);
  return d;
}

/**
 * B.2 effective departure T0'. to_hub: departure_at. from_hub: the latest
 * estimated landing of an active member, but not before departure_at and at
 * most MAX_FLIGHT_WAIT_HOURS after it.
 */
export function effectiveDepartureAt(
  direction: RideDirection,
  departureAt: string | Date,
  flightEstimates: Array<string | Date | null | undefined> = [],
): Date {
  const dep = toDate(departureAt);
  if (direction !== "from_hub") return dep;
  const estimates = flightEstimates.map(toMs).filter((v): v is number => v !== null);
  if (estimates.length === 0) return dep;
  const latest = Math.max(...estimates);
  const bounded = Math.min(dep.getTime() + MAX_FLIGHT_WAIT_HOURS * HOUR, latest);
  return new Date(Math.max(dep.getTime(), bounded));
}

export interface SettlementTimers {
  effectiveDepartureAt: Date;
  /** T0 - receipt_nudge_minutes: banner and mail to the initiator */
  nudgeAt: Date;
  /** departure_at: the upload card opens (lazy open of pending_ride) */
  uploadOpensAt: Date;
  /** T0' + factor * duration: an upload before this fails upload_after_arrival */
  earliestUploadAt: Date;
  /** T0' + duration: witness meter photo prompt */
  witnessPromptAt: Date;
  /** T0' + receipt_reminder_hours[i] */
  reminderAt: Date[];
  /** T0' + receipt_deadline_hours: -> no_receipt_hold */
  receiptDueAt: Date;
}

/** B.2 timers that depend only on the ride. */
export function settlementTimers(input: {
  departureAt: string | Date;
  effectiveDepartureAt?: string | Date | null;
  durationMin: number;
  config?: Pick<SettlementConfig, "receipt_nudge_minutes" | "upload_after_arrival_factor" | "receipt_reminder_hours" | "receipt_deadline_hours">;
}): SettlementTimers {
  const cfg = input.config ?? SETTLEMENT_CONFIG_DEFAULTS;
  const dep = toDate(input.departureAt);
  const t0 = input.effectiveDepartureAt ? toDate(input.effectiveDepartureAt) : dep;
  assertInt("duration_min", input.durationMin, 0);
  return {
    effectiveDepartureAt: t0,
    nudgeAt: new Date(dep.getTime() - cfg.receipt_nudge_minutes * MINUTE),
    uploadOpensAt: dep,
    earliestUploadAt: new Date(t0.getTime() + Math.round(cfg.upload_after_arrival_factor * input.durationMin * MINUTE)),
    witnessPromptAt: new Date(t0.getTime() + input.durationMin * MINUTE),
    reminderAt: cfg.receipt_reminder_hours.map((h) => new Date(t0.getTime() + h * HOUR)),
    receiptDueAt: new Date(t0.getTime() + cfg.receipt_deadline_hours * HOUR),
  };
}

/**
 * B.2 objection deadline: max(notice + window, payout_due_at), from the
 * latest notice that was actually sent (receipt notice, or amount notice after
 * an escalation). null while no rider notice went out.
 */
export function objectionDeadline(input: {
  riderNotifiedAt: string | Date | null | undefined;
  amountNotifiedAt?: string | Date | null;
  payoutDueAt: string | Date;
  windowHours?: number;
}): Date | null {
  const rider = toMs(input.riderNotifiedAt);
  if (rider === null) return null;
  const amount = toMs(input.amountNotifiedAt);
  const windowMs = (input.windowHours ?? SETTLEMENT_CONFIG_DEFAULTS.objection_window_hours) * HOUR;
  const latestNotice = amount !== null ? Math.max(rider, amount) : rider;
  return new Date(Math.max(latestNotice + windowMs, toDate(input.payoutDueAt).getTime()));
}

/**
 * B.2 settle_due_at = max(payout_due_at, objection deadline). Needs a sent
 * rider notice (and, when riders have not seen the amount being settled, a
 * sent amount notice) unless no rider holds a payment.
 */
export function settleDueAt(input: {
  riderNotifiedAt: string | Date | null | undefined;
  amountNotifiedAt?: string | Date | null;
  payoutDueAt: string | Date;
  windowHours?: number;
  heldRiderPayments: number;
  amountNoticePending?: boolean;
}): Date | null {
  const payoutDue = toDate(input.payoutDueAt);
  if (input.heldRiderPayments <= 0) return payoutDue;
  if (input.amountNoticePending) return null;
  const deadline = objectionDeadline(input);
  if (!deadline) return null;
  return new Date(Math.max(deadline.getTime(), payoutDue.getTime()));
}

/**
 * Riders must be told the amount again when they never saw a figure, or when
 * the counted amount is above the one they were shown (B.2: raising restarts
 * the window, lowering never does).
 */
export function amountNoticePending(shownAmountCents: number | null | undefined, countedAmountCents: number | null | undefined): boolean {
  if (shownAmountCents == null) return true;
  return countedAmountCents != null && countedAmountCents > shownAmountCents;
}

export function resubmitDeadline(decidedAt: string | Date, hours = SETTLEMENT_CONFIG_DEFAULTS.resubmit_hours): Date {
  return new Date(toDate(decidedAt).getTime() + hours * HOUR);
}

export function holdBackstopAt(holdStartedAt: string | Date, hours = SETTLEMENT_CONFIG_DEFAULTS.hold_backstop_hours): Date {
  return new Date(toDate(holdStartedAt).getTime() + hours * HOUR);
}

/** B.2 urgent admin alert: an undecided item whose settle_due_at or backstop is less than 6 h away. */
export function needsUrgentAlert(
  deadlines: Array<string | Date | null | undefined>,
  now: Date = new Date(),
): boolean {
  return deadlines.some((d) => {
    const ms = toMs(d);
    return ms !== null && ms < now.getTime() + URGENT_ALERT_HOURS * HOUR;
  });
}

// --- Europe/Berlin calendar dates (receipt dates are local dates) ----------

let berlinFormatter: Intl.DateTimeFormat | null = null;

/** YYYY-MM-DD of an instant in Europe/Berlin (DST-safe). */
export function berlinDate(value: string | Date): string {
  berlinFormatter ??= new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
  });
  const parts = berlinFormatter.formatToParts(toDate(value));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Every Europe/Berlin calendar date the interval [from, to] touches. */
export function berlinDatesBetween(from: string | Date, to: string | Date): string[] {
  const start = toDate(from).getTime();
  const end = toDate(to).getTime();
  const dates: string[] = [];
  for (let t = start; ; t = Math.min(t + HOUR, end)) {
    const d = berlinDate(new Date(t));
    if (!dates.includes(d)) dates.push(d);
    if (t >= end) break;
  }
  return dates;
}

/** F.4 date chips: the dates the ride itself touches (T0' .. T0' + duration). */
export function rideWindowDates(effectiveDeparture: string | Date, durationMin: number): string[] {
  const t0 = toDate(effectiveDeparture);
  return berlinDatesBetween(t0, new Date(t0.getTime() + durationMin * MINUTE));
}

// ===========================================================================
// G. Checks, auto-approval, recommendation, objections
// ===========================================================================

/** hard: escalates on fail. soft: hint only. auto: blocks automatic approval only. */
export type CheckSeverity = "hard" | "soft" | "auto";
export type CheckOutcome = "pass" | "fail" | "unverified" | "skipped";
export type CheckSource = "server" | "declared" | "blind_read" | "ai" | "witness" | "stats";

export interface CheckDef {
  severity: CheckSeverity;
  label: string;
}

/** G.2 check codes with the admin labels (German, shown in the review card). */
export const CHECK_DEFS = {
  upload_after_arrival: { severity: "hard", label: "Nach Ankunft hochgeladen" },
  upload_window: { severity: "hard", label: "Innerhalb der Frist" },
  late_upload: { severity: "hard", label: "Verspätet hochgeladen" },
  receipt_time_read: { severity: "hard", label: "Datum/Uhrzeit auf dem Beleg passen" },
  declared_date_matches: { severity: "soft", label: "Datum laut Initiator passt" },
  amount_read_matches: { severity: "hard", label: "Betrag auf dem Beleg = angegebener Betrag" },
  receipt_readable: { severity: "hard", label: "Beleg lesbar" },
  duplicate_exact: { severity: "hard", label: "Gleiche Datei schon bei anderer Fahrt" },
  duplicate_content: { severity: "hard", label: "Gleicher Beleg schon bei anderer Fahrt" },
  duplicate_near: { severity: "soft", label: "Ähnliches Bild bei anderer Fahrt (Hinweis)" },
  amount_within_cap: { severity: "hard", label: "Höchstens Puffergrenze (Richtpreis + Puffer), darüber nur mit Admin" },
  amount_within_topup_limit: { severity: "hard", label: "Höchstens 1,5-facher Richtpreis" },
  amount_within_quote: { severity: "hard", label: "Höchstens zugesagter Preis + 5 %" },
  amount_plausible: { severity: "hard", label: "Passt zu echten Fahrten dieser Strecke" },
  amount_low: { severity: "soft", label: "Deutlich unter dem Richtpreis" },
  kind_auto_ok: { severity: "auto", label: "Taxameter- oder App-Beleg" },
  trip_shape_single: { severity: "hard", label: "Ein Taxi" },
  common_destination: { severity: "soft", label: "Fahrt endete am gemeinsamen Ziel" },
  witness_present: { severity: "auto", label: "Mitfahrer saßen im Taxi" },
  witness_denied: { severity: "hard", label: "Mitfahrer widerspricht" },
  witness_confirmed_unlinked: { severity: "auto", label: "Unabhängige Bestätigung" },
  objection_open: { severity: "hard", label: "Meldung offen" },
  no_show_after_receipt: { severity: "hard", label: "No-Show nach Beleg markiert" },
  replaced_receipt: { severity: "hard", label: "Beleg wurde ersetzt" },
  initiator_blocked: { severity: "hard", label: "Initiator gesperrt" },
  initiator_history: { severity: "hard", label: "Vorgeschichte" },
  initiator_drift: { severity: "hard", label: "Belege regelmäßig über dem Üblichen" },
  initiator_velocity: { severity: "soft", label: "Viele Belege" },
  tse_time_consistent: { severity: "soft", label: "TSE-Zeiten passen" },
  tse_key_single_source: { severity: "hard", label: "TSE-Schlüssel nur bei diesem Initiator" },
  exif_time_consistent: { severity: "soft", label: "Foto-Zeit passt" },
  gps_near_route_end: { severity: "soft", label: "Foto am Ziel aufgenommen" },
  capacity_invariant: { severity: "hard", label: "Platzzahl stimmt nicht" },
} as const satisfies Record<string, CheckDef>;

export type CheckCode = keyof typeof CHECK_DEFS;
export const CHECK_CODES = Object.keys(CHECK_DEFS) as CheckCode[];

export interface CheckResult {
  code: CheckCode;
  result: CheckOutcome;
  severity: CheckSeverity;
  source: CheckSource;
  observed?: unknown;
  expected?: unknown;
}

export type DeclaredReceiptKind = "meter_print_tse" | "meter_print" | "handwritten_or_stamped" | "app_ereceipt" | "alt_proof";

/** What a blind read (admin) or an AI extraction read from the image. Never copied from declared values. */
export interface ReceiptRead {
  source: "blind_read" | "ai";
  unreadable?: boolean;
  amountTotalCents?: number | null;
  tipCents?: number | null;
  /** full instant, if date and time were read */
  receiptDatetime?: string | null;
  /** Europe/Berlin date (YYYY-MM-DD), if only the date was read */
  receiptDate?: string | null;
  tse?: { start?: string | null; end?: string | null } | null;
}

export interface CheckInput {
  ride: {
    richtpreisCents: number;
    rCapCents: number;
    /** v2: R_max (amount_within_topup_limit); null/absent in v1 */
    rMaxCents?: number | null;
    durationMin: number;
    effectiveDepartureAt: string | Date;
    quotedFareCents?: number | null;
  };
  upload: {
    uploadedAt: string | Date;
    /** receipt_due_at, or the resubmit deadline after resubmit_requested */
    dueAt: string | Date;
    /** settlement status when the receipt came in */
    statusAtUpload: SettlementStatus;
    /** receipts submitted so far for this ride, incl. this submission */
    receiptsCount: number;
    /** receipts that make up one submission (1, or 2 for two cabs) */
    parts: number;
  };
  declared: {
    tripShape: "single_cab" | "two_cabs";
    commonDestination: boolean | null;
    /** sum over the submitted receipts as printed */
    totalCents: number;
    tipCents: number;
    privateExtraCents: number;
    kind: DeclaredReceiptKind;
    receiptDate: string | null;
  };
  read?: ReceiptRead | null;
  duplicates?: { exactSha?: boolean; content?: boolean | null; nearDistance?: number | null };
  /** route_fare_stats of route x direction x tariff period x vehicle class */
  stats?: { n: number; medianCents: number | null; madCents: number | null } | null;
  /** routeSeedRange() */
  seed?: { lowCents: number; highCents: number } | null;
  witnesses?: {
    /** riders active at departure with a held payment */
    present: number;
    /** any witness answered deny or ride_happened = no */
    denied: boolean;
    /** an unlinked witness confirmed the shown amount */
    confirmedUnlinked: boolean;
  };
  objectionsOpen?: number;
  noShowAfterReceipt?: boolean;
  initiator?: {
    blocked?: boolean;
    noReceipt180d?: number;
    upheldObjections180d?: number;
    fraudLabels180d?: number;
    receipts30d?: number;
    /** last receipt rides, newest first: shared fare vs route median */
    recentFares?: Array<{ amountCents: number; medianCents: number }>;
  };
  tse?: { keySingleSource?: boolean | null };
  provenance?: { exifTimeInWindow?: boolean | null; gpsNearRouteEnd?: boolean | null };
  /** result of the never-profit assertion, if computed */
  capacityOk?: boolean | null;
}

type CheckConfig = Pick<SettlementConfig,
  | "upload_after_arrival_factor" | "receipt_time_tolerance_min" | "amount_read_tolerance_cents"
  | "quote_tolerance_pct" | "band_low_pct" | "plausible_mad_factor" | "plausible_min_n"
  | "phash_max_distance" | "drift_threshold_pct" | "drift_min_rides">;

function check(code: CheckCode, result: CheckOutcome, source: CheckSource, observed?: unknown, expected?: unknown): CheckResult {
  const r: CheckResult = { code, result, severity: CHECK_DEFS[code].severity, source };
  if (observed !== undefined) r.observed = observed;
  if (expected !== undefined) r.expected = expected;
  return r;
}

const passFail = (ok: boolean): CheckOutcome => (ok ? "pass" : "fail");
const tri = (value: boolean | null | undefined, passWhen: boolean): CheckOutcome =>
  value == null ? "unverified" : value === passWhen ? "pass" : "fail";

/** Shared fare F of a submission (declared values). */
export function declaredSharedFare(declared: CheckInput["declared"]): number {
  return declared.totalCents - declared.tipCents - declared.privateExtraCents;
}

/**
 * G.2: every check, every mode. Pure; values that were not read from the
 * image yet are 'unverified' (shown as "nicht geprüft"), never 'pass'.
 */
export function runChecks(input: CheckInput, config: CheckConfig = SETTLEMENT_CONFIG_DEFAULTS): CheckResult[] {
  const { ride, upload, declared } = input;
  const t0 = toDate(ride.effectiveDepartureAt).getTime();
  const uploadedAt = toDate(upload.uploadedAt).getTime();
  const F = declaredSharedFare(declared);
  const meterFare = declared.totalCents - declared.tipCents;
  const read = input.read ?? null;
  const readUsable = read && !read.unreadable ? read : null;
  const readSource: CheckSource = read?.source ?? "blind_read";
  const tol = config.receipt_time_tolerance_min;
  const windowStart = t0 - tol.before * MINUTE;
  const windowEnd = t0 + tol.after * MINUTE;
  const windowDates = berlinDatesBetween(new Date(windowStart), new Date(windowEnd));
  const results: CheckResult[] = [];

  // Time binding (layer 3)
  const earliest = t0 + Math.round(config.upload_after_arrival_factor * ride.durationMin * MINUTE);
  results.push(check("upload_after_arrival", passFail(uploadedAt >= earliest), "server", new Date(uploadedAt).toISOString(), new Date(earliest).toISOString()));
  results.push(check("upload_window", passFail(uploadedAt <= toDate(upload.dueAt).getTime()), "server"));
  results.push(check("late_upload", passFail(upload.statusAtUpload !== "no_receipt_hold"), "server"));

  let timeRead: CheckOutcome = "unverified";
  if (readUsable?.receiptDatetime) {
    const at = toDate(readUsable.receiptDatetime).getTime();
    timeRead = passFail(at >= windowStart && at <= windowEnd);
  } else if (readUsable?.receiptDate) {
    timeRead = passFail(windowDates.includes(readUsable.receiptDate));
  }
  results.push(check("receipt_time_read", timeRead, readSource, readUsable?.receiptDatetime ?? readUsable?.receiptDate ?? null, windowDates));
  results.push(check("declared_date_matches",
    declared.receiptDate ? passFail(windowDates.includes(declared.receiptDate)) : "unverified",
    "declared", declared.receiptDate, windowDates));

  // Read vs declared
  const readAmount = readUsable?.amountTotalCents;
  results.push(check("amount_read_matches",
    readAmount == null ? "unverified" : passFail(Math.abs(readAmount - declared.totalCents) <= config.amount_read_tolerance_cents),
    readSource, readAmount ?? null, declared.totalCents));
  results.push(check("receipt_readable", read ? passFail(!read.unreadable) : "unverified", readSource));

  // Dedup (layer 4)
  const dup = input.duplicates ?? {};
  results.push(check("duplicate_exact", passFail(!dup.exactSha), "server"));
  results.push(check("duplicate_content", dup.content == null ? "unverified" : passFail(!dup.content), readSource));
  results.push(check("duplicate_near",
    dup.nearDistance == null ? "pass" : passFail(dup.nearDistance > config.phash_max_distance),
    "server", dup.nearDistance ?? null, config.phash_max_distance));

  // Amount (layers 1, 2, 5)
  results.push(check("amount_within_cap", passFail(F <= ride.rCapCents), "declared", F, ride.rCapCents));
  results.push(check("amount_within_topup_limit",
    ride.rMaxCents == null ? "skipped" : passFail(F <= ride.rMaxCents), "declared", F, ride.rMaxCents ?? null));
  const quote = ride.quotedFareCents ?? null;
  results.push(check("amount_within_quote",
    quote == null ? "skipped" : passFail(F * 100 <= quote * (100 + config.quote_tolerance_pct)),
    "declared", F, quote));
  results.push(amountPlausible(meterFare, input.stats ?? null, input.seed ?? null, config));
  results.push(check("amount_low", passFail(F * 100 >= ride.richtpreisCents * config.band_low_pct), "declared", F, ride.richtpreisCents));

  // Receipt kind and trip (layers 7, P4)
  results.push(check("kind_auto_ok", passFail(declared.kind !== "handwritten_or_stamped" && declared.kind !== "alt_proof"), "declared", declared.kind));
  results.push(check("trip_shape_single", passFail(declared.tripShape === "single_cab"), "declared", declared.tripShape));
  results.push(check("common_destination", tri(declared.commonDestination, true), "declared"));

  // Witnesses and objections (layer 6)
  const w = input.witnesses ?? { present: 0, denied: false, confirmedUnlinked: false };
  results.push(check("witness_present", passFail(w.present > 0), "witness", w.present));
  results.push(check("witness_denied", passFail(!w.denied), "witness"));
  results.push(check("witness_confirmed_unlinked", w.confirmedUnlinked ? "pass" : "unverified", "witness"));
  results.push(check("objection_open", passFail((input.objectionsOpen ?? 0) === 0), "witness", input.objectionsOpen ?? 0));
  results.push(check("no_show_after_receipt", passFail(!input.noShowAfterReceipt), "server"));
  results.push(check("replaced_receipt", passFail(upload.receiptsCount <= upload.parts), "server", upload.receiptsCount, upload.parts));

  // Initiator (layers 5, 10)
  const ini = input.initiator ?? {};
  results.push(check("initiator_blocked", passFail(!ini.blocked), "server"));
  const history = (ini.noReceipt180d ?? 0) + (ini.upheldObjections180d ?? 0) + (ini.fraudLabels180d ?? 0);
  results.push(check("initiator_history", passFail(history === 0), "stats", history));
  results.push(initiatorDrift(ini.recentFares ?? [], config));
  results.push(check("initiator_velocity", passFail((ini.receipts30d ?? 0) < INITIATOR_VELOCITY_RECEIPTS_30D), "stats", ini.receipts30d ?? 0));

  // TSE (layer 8)
  const tse = readUsable?.tse;
  if (tse?.start && tse?.end) {
    const start = toDate(tse.start).getTime();
    const end = toDate(tse.end).getTime();
    const minutes = (end - start) / MINUTE;
    const inWindow = start >= windowStart && end <= windowEnd + ride.durationMin * MINUTE;
    const plausible = minutes >= Math.max(5, ride.durationMin * 0.5) && minutes <= ride.durationMin * 3 + 30;
    results.push(check("tse_time_consistent", passFail(inWindow && plausible), readSource, { start: tse.start, end: tse.end }));
  } else {
    results.push(check("tse_time_consistent", "skipped", readSource));
  }
  const single = input.tse?.keySingleSource;
  results.push(check("tse_key_single_source", single == null ? "skipped" : passFail(!single), "server"));

  // Provenance (layer 9): positive signals only, absent is 'unverified'
  const prov = input.provenance ?? {};
  results.push(check("exif_time_consistent", tri(prov.exifTimeInWindow, true), "server"));
  results.push(check("gps_near_route_end", tri(prov.gpsNearRouteEnd, true), "server"));

  results.push(check("capacity_invariant", input.capacityOk == null ? "skipped" : passFail(input.capacityOk), "server"));
  return results;
}

function amountPlausible(
  meterFareCents: number,
  stats: CheckInput["stats"],
  seed: CheckInput["seed"],
  config: CheckConfig,
): CheckResult {
  if (stats && stats.n >= config.plausible_min_n && stats.medianCents != null) {
    // MAD floor of 2 % of the median: a fixed-price route has MAD 0, and a
    // cent of difference must not escalate on its own.
    const mad = Math.max(stats.madCents ?? 0, divRound(stats.medianCents * 2, 100));
    const delta = Math.abs(meterFareCents - stats.medianCents);
    return check("amount_plausible", passFail(delta <= config.plausible_mad_factor * mad), "stats", meterFareCents,
      { median: stats.medianCents, mad, factor: config.plausible_mad_factor });
  }
  if (seed) {
    const low = Math.floor((seed.lowCents * 90) / 100);
    const high = Math.floor((seed.highCents * 110) / 100);
    return check("amount_plausible", passFail(meterFareCents >= low && meterFareCents <= high), "stats", meterFareCents, { low, high });
  }
  return check("amount_plausible", "unverified", "stats", meterFareCents);
}

function initiatorDrift(recent: Array<{ amountCents: number; medianCents: number }>, config: CheckConfig): CheckResult {
  const rides = recent.filter((r) => r.medianCents > 0 && r.amountCents > 0).slice(0, 5);
  if (rides.length < config.drift_min_rides) return check("initiator_drift", "skipped", "stats", rides.length);
  // mean(F / median) > 1 + threshold, in basis points (integers only)
  const sumBp = rides.reduce((s, r) => s + divRound(r.amountCents * 10_000, r.medianCents), 0);
  const limitBp = rides.length * (10_000 + config.drift_threshold_pct * 100);
  return check("initiator_drift", passFail(sumBp <= limitBp), "stats", divRound(sumBp, rides.length), 10_000 + config.drift_threshold_pct * 100);
}

export function failedChecks(checks: CheckResult[], severity?: CheckSeverity): CheckCode[] {
  return checks.filter((c) => c.result === "fail" && (!severity || c.severity === severity)).map((c) => c.code);
}

function outcome(checks: CheckResult[], code: CheckCode): CheckOutcome | undefined {
  return checks.find((c) => c.code === code)?.result;
}

/** Deterministic sample (rules_sample_pct), seeded by the ride id (FNV-1a). */
export function isSampled(rideId: string, pct: number): boolean {
  if (pct <= 0) return false;
  if (pct >= 100) return true;
  let h = 0x811c9dc5;
  for (let i = 0; i < rideId.length; i++) {
    h ^= rideId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100 < pct;
}

/**
 * G.3 auto-approval (modes rules and rules_and_ai). Independent read: both
 * receipt_time_read and amount_read_matches passed (AI or blind read), or an
 * unlinked witness confirmed the shown amount, which then stands in for both.
 * F > R always needs the unlinked witness confirmation.
 */
export function autoEligible(
  checks: CheckResult[],
  ctx: { sharedFareCents: number; richtpreisCents: number; sampled?: boolean; legalGateMet?: boolean },
): { eligible: boolean; blockers: string[] } {
  const blockers: string[] = [];
  const hard = failedChecks(checks, "hard");
  if (hard.length) blockers.push(...hard.map((c) => `hard:${c}`));
  const witnessConfirmed = outcome(checks, "witness_confirmed_unlinked") === "pass";
  const independentRead = outcome(checks, "receipt_time_read") === "pass" && outcome(checks, "amount_read_matches") === "pass";
  if (!independentRead && !witnessConfirmed) blockers.push("no_independent_read");
  if (ctx.sharedFareCents > ctx.richtpreisCents && !witnessConfirmed) blockers.push("above_richtpreis_needs_witness");
  if (outcome(checks, "kind_auto_ok") !== "pass") blockers.push("kind_auto_ok");
  if (outcome(checks, "witness_present") !== "pass") blockers.push("witness_present");
  if (ctx.sampled) blockers.push("sampled");
  if (ctx.legalGateMet === false) blockers.push("legal_gate");
  return { eligible: blockers.length === 0, blockers };
}

/**
 * N.2: above the cap but otherwise clean -> settle automatically up to the
 * cap, in every review mode (including manual), reopenable until execution.
 * "Otherwise clean": amount_within_cap is the only failed check of any
 * severity (no other hard fail, no auto-blocking fail, no soft hint).
 * 'unverified' does not count as a failure, so this works without a read.
 */
export function autoCapEligible(checks: CheckResult[], rulesVersion: RulesVersion = 1): boolean {
  // D2.0 #5: in rules version 2 a receipt above the cap always goes to an admin.
  if (rulesVersion === 2) return false;
  const failed = failedChecks(checks);
  return failed.length === 1 && failed[0] === "amount_within_cap";
}

/**
 * amount_plausible failed on the HIGH side: the fare is above the plausible
 * range (seed: fare_high * 1.1; stats: above the median). On most routes that
 * range ends below R_cap = 1.2 * R, so every v2 receipt above the cap fails
 * it as well; it is then an amount limit, not a sign of a wrong receipt.
 */
export function plausibleFailedHigh(checks: CheckResult[]): boolean {
  const c = checks.find((x) => x.code === "amount_plausible");
  if (!c || c.result !== "fail" || typeof c.observed !== "number") return false;
  const e = (c.expected ?? {}) as { high?: unknown; median?: unknown };
  if (typeof e.high === "number") return c.observed > e.high;
  if (typeof e.median === "number") return c.observed > e.median;
  return false;
}

/**
 * D2: the only hard failures are the amount limits (v2 above-cap receipts
 * that are otherwise clean). amount_plausible counts as an amount limit when
 * it failed on the high side (plausibleFailedHigh).
 */
function onlyAmountLimitsFailed(checks: CheckResult[]): boolean {
  const hard = failedChecks(checks, "hard");
  const high = plausibleFailedHigh(checks);
  return hard.length > 0 && hard.every((c) =>
    c === "amount_within_cap" || c === "amount_within_topup_limit" || (high && c === "amount_plausible"));
}

export interface ReceiptRouting {
  status: Extract<SettlementStatus, "in_review" | "escalated" | "approved">;
  escalationReasons: CheckCode[];
  decision?: "approve" | "approve_capped";
  decidedByKind?: "rules" | "ai";
  /** shared fare F that was approved (approve: F; approve_capped: F as declared) */
  approvedAmountCents?: number;
  /** F_eff (approve_capped: R_cap) */
  countedAmountCents?: number;
  autoBlockers?: string[];
}

/**
 * B.4 routing of a submitted receipt (after runChecks), including N.2.
 * The caller resolves the effective mode first (effectiveReviewMode) and
 * handles 'extracting' for rules_and_ai before the AI read exists.
 */
export function routeReceipt(input: {
  mode: ReviewMode;
  checks: CheckResult[];
  sharedFareCents: number;
  terms: Pick<SettlementTerms, "richtpreisCents" | "rCapCents"> & Partial<Pick<SettlementTerms, "rulesVersion">>;
  rideId: string;
  sampledPct?: number;
  legalGateMet?: boolean;
  readSource?: "blind_read" | "ai" | null;
}): ReceiptRouting {
  const { checks, sharedFareCents: F, terms } = input;
  const version = terms.rulesVersion ?? SETTLEMENT_RULES_VERSION;
  if (autoCapEligible(checks, version) && F > terms.rCapCents) {
    return {
      status: "approved",
      escalationReasons: [],
      decision: "approve_capped",
      decidedByKind: "rules",
      approvedAmountCents: F,
      countedAmountCents: terms.rCapCents,
    };
  }
  const hard = failedChecks(checks, "hard");
  if (hard.length) return { status: "escalated", escalationReasons: hard };
  if (input.mode === "manual") return { status: "in_review", escalationReasons: [] };
  const sampled = isSampled(input.rideId, input.sampledPct ?? SETTLEMENT_CONFIG_DEFAULTS.rules_sample_pct);
  const auto = autoEligible(checks, {
    sharedFareCents: F, richtpreisCents: terms.richtpreisCents, sampled, legalGateMet: input.legalGateMet,
  });
  if (!auto.eligible) return { status: "in_review", escalationReasons: [], autoBlockers: auto.blockers };
  // D2.0 #5 belt and braces: rules and AI never approve a fare above the cap in v2.
  if (version === 2 && F > terms.rCapCents) {
    return { status: "in_review", escalationReasons: [], autoBlockers: ["topup_needs_admin"] };
  }
  return {
    status: "approved",
    escalationReasons: [],
    decision: "approve",
    decidedByKind: input.mode === "rules_and_ai" && input.readSource === "ai" ? "ai" : "rules",
    approvedAmountCents: F,
    countedAmountCents: Math.min(F, terms.rCapCents),
  };
}

/**
 * AGB § 6 Abs. 4: TaxiTeilen bases the fare on the printed amount and departs
 * from it only for these reasons (letters a to i). An "adjust" names one.
 */
export const ADJUST_REASON_CODES = [
  "declared_mismatch", // a) der gedruckte Betrag weicht von der Angabe des Initiators ab
  "tip_removed", // b) im Betrag ist Trinkgeld enthalten
  "detour", // c) ein Teil der Strecke oder ein Halt diente nur dem Initiator
  "typo", // d) der Initiator hat sich offensichtlich vertippt
  "duplicate", // e) der Beleg wurde schon für eine andere Fahrt verwendet
  "objection_upheld", // f) ein Einspruch ist berechtigt
  "alt_proof", // g) ein anderer Nachweis liegt vor
  "above_limit", // h) der Betrag liegt über der Höchstgrenze
  "fraud", // i) der Beleg ist verändert, erfunden oder gehört zu einer anderen Fahrt
] as const;

export type RecommendedDecision =
  | "approve" | "adjust" | "approve_capped" | "approve_at_limit" | "settle_no_receipt" | "resubmit" | "dissolve" | "escalate";

export interface Recommendation {
  decision: RecommendedDecision;
  amount_cents: number | null;
  reasons: string[];
  rule_set_version: string;
}

/**
 * Recommendation stored on the settlement and the review card (B.4, G.1
 * layer 7). Advisory only at launch: a human decides.
 */
export function recommend(input: {
  checks: CheckResult[];
  sharedFareCents: number;
  terms: Pick<SettlementTerms, "rCapCents"> & Partial<Pick<SettlementTerms, "rulesVersion" | "rMaxCents">>;
  declaredKind: DeclaredReceiptKind;
  routeMedianCents?: number | null;
  ruleSetVersion?: string;
}): Recommendation {
  const rsv = input.ruleSetVersion ?? SETTLEMENT_CONFIG_DEFAULTS.rule_set_version;
  const F = input.sharedFareCents;
  const failed = failedChecks(input.checks);
  const hard = failedChecks(input.checks, "hard");
  const make = (decision: RecommendedDecision, amount: number | null, reasons: string[]): Recommendation =>
    ({ decision, amount_cents: amount, reasons, rule_set_version: rsv });

  if (failed.includes("receipt_readable")) return make("resubmit", null, ["receipt_readable"]);
  if (failed.includes("duplicate_exact") || failed.includes("duplicate_content")) {
    return make("escalate", null, hard);
  }
  const version = input.terms.rulesVersion ?? SETTLEMENT_RULES_VERSION;
  if (autoCapEligible(input.checks, version) && F > input.terms.rCapCents) {
    return make("approve_capped", input.terms.rCapCents, ["amount_within_cap"]);
  }
  const witnessConfirmed = outcome(input.checks, "witness_confirmed_unlinked") === "pass";
  const handwrittenHigh = input.declaredKind === "handwritten_or_stamped" && !witnessConfirmed &&
    input.routeMedianCents != null && input.routeMedianCents < F;
  // AGB § 6 Abs. 4: TaxiTeilen does not estimate a fare. An unconfirmed
  // handwritten receipt above the route median is escalated for a closer
  // look, never adjusted to the median.
  if (version === 2 && F > input.terms.rCapCents && onlyAmountLimitsFailed(input.checks)) {
    // D2.D3: an admin decides; the recommendation names the Nachbelastung.
    if (handwrittenHigh) return make("escalate", null, ["handwritten_unconfirmed_above_median"]);
    // Above the plausible range as well: named, so the admin looks twice.
    const extra = plausibleFailedHigh(input.checks) ? ["amount_above_plausible_range"] : [];
    const rMax = input.terms.rMaxCents;
    if (rMax != null && F > rMax) return make("approve_at_limit", rMax, ["topup_over_limit", ...extra]);
    return make("approve", F, ["topup_required", ...extra]);
  }
  if (hard.length) return make("escalate", null, hard);
  if (handwrittenHigh) return make("escalate", null, ["handwritten_unconfirmed_above_median"]);
  return make("approve", Math.min(F, version === 2 && input.terms.rMaxCents != null ? input.terms.rMaxCents : input.terms.rCapCents), []);
}

/** Evidence of the receipt itself, for G.5. */
export function receiptEvidence(kind: DeclaredReceiptKind, tseConsistent: boolean | null | undefined): EvidenceKind {
  switch (kind) {
    case "meter_print_tse":
      return tseConsistent ? "meter_print_tse_consistent" : "meter_print";
    case "meter_print":
      return "meter_print";
    case "app_ereceipt":
      return "app_ereceipt";
    case "alt_proof":
      return "alt_proof";
    case "handwritten_or_stamped":
      return "handwritten_or_stamped";
  }
}

export interface ObjectionEvidence {
  id: string;
  reasonCode: "amount_wrong" | "date_wrong" | "not_our_taxi" | "detour" | "other_taxi" | "other";
  witness: boolean;
  linkedToInitiator: boolean;
  /** amount the rider saw (on the meter or the photo) */
  seenAmountCents?: number | null;
  hasMeterPhoto?: boolean;
}

export interface ObjectionRecommendation {
  recommendation: "reject" | "uphold" | null;
  adjustAmountCents: number | null;
  rule: 1 | 2 | 3 | 4 | null;
  objectionIds: string[];
}

/**
 * G.5 objection recommender (structured data; a human confirms at launch,
 * objection_auto_resolve = false). Lower index in evidence_rank = stronger.
 */
export function resolveObjection(input: {
  receiptKind: DeclaredReceiptKind;
  tseConsistent?: boolean | null;
  /** read total equals declared total (blind read or AI) */
  readMatchesDeclared: boolean;
  declaredTotalCents: number;
  objections: ObjectionEvidence[];
  /** a witness attested ride_happened = 'no' */
  rideNotHappenedByWitness?: boolean;
  evidenceRank?: EvidenceKind[];
}): ObjectionRecommendation {
  const rank = input.evidenceRank ?? SETTLEMENT_CONFIG_DEFAULTS.evidence_rank;
  const rankOf = (e: EvidenceKind) => {
    const i = rank.indexOf(e);
    return i < 0 ? rank.length : i;
  };
  const ids = input.objections.map((o) => o.id);
  const none = (rule: ObjectionRecommendation["rule"]): ObjectionRecommendation =>
    ({ recommendation: null, adjustAmountCents: null, rule, objectionIds: ids });

  // Rule 4: "the ride did not take place" from a witness is always a human call.
  if (input.rideNotHappenedByWitness) return none(4);
  if (input.objections.length === 0) return none(null);

  const receiptRank = rankOf(receiptEvidence(input.receiptKind, input.tseConsistent));
  const objectorRank = (o: ObjectionEvidence) => rankOf(o.hasMeterPhoto ? "rider_meter_photo" : "rider_statement");

  // Rule 2: an unlinked witness's meter photo with a lower amount that outranks the receipt.
  const photos = input.objections
    .filter((o) => o.witness && !o.linkedToInitiator && o.hasMeterPhoto && o.seenAmountCents != null)
    .filter((o) => (o.seenAmountCents as number) < input.declaredTotalCents && objectorRank(o) < receiptRank)
    .sort((a, b) => (a.seenAmountCents as number) - (b.seenAmountCents as number));
  if (photos.length) {
    return { recommendation: "uphold", adjustAmountCents: photos[0].seenAmountCents as number, rule: 2, objectionIds: ids };
  }

  // Rule 1: the receipt outranks every objector and the read amount equals the declared one.
  if (input.readMatchesDeclared && input.objections.every((o) => receiptRank < objectorRank(o))) {
    return { recommendation: "reject", adjustAmountCents: null, rule: 1, objectionIds: ids };
  }

  // Rule 3: statements only; two or more unlinked witnesses agreeing (within 2 €)
  // on a lower amount, against a receipt without TSE.
  if (input.receiptKind !== "meter_print_tse") {
    const statements = input.objections
      .filter((o) => o.witness && !o.linkedToInitiator && o.seenAmountCents != null)
      .map((o) => o.seenAmountCents as number)
      .filter((a) => a < input.declaredTotalCents);
    if (statements.length >= 2) {
      const lo = Math.min(...statements);
      const hi = Math.max(...statements);
      if (hi - lo <= WITNESS_AGREEMENT_CENTS) {
        return { recommendation: "uphold", adjustAmountCents: hi, rule: 3, objectionIds: ids };
      }
    }
  }
  return none(null);
}

// ---------------------------------------------------------------------------
// Payout decoupling (19.12.2026): reserved platform balance
// ---------------------------------------------------------------------------

/** Rows the reserved-balance mirror reads (columns of the SQL function). */
export interface ReservedInput {
  payments: ReadonlyArray<{
    id: string;
    status: string;
    amount_cents: number;
    charge_available_on?: string | null;
    settlement_refund_status?: string | null;
    settlement_refund_cents?: number | null;
    final_share_cents?: number | null;
    topup_share_cents?: number | null;
    prior_refunded_cents?: number | null;
  }>;
  topups?: ReadonlyArray<{ id: string; status: string; dispute_status?: string | null; paid_via?: string | null; share_cents: number }>;
  topupTransfers?: ReadonlyArray<{ id: string; topup_id: string; amount_cents: number; status: string; source_charge_id?: string | null }>;
  corrections?: ReadonlyArray<{ amount_cents: number; status: string }>;
}

/**
 * Pure mirror of the SQL function platform_funds_reserved_cents
 * (20261219100000_payout_decoupling.sql): third-party money (riders' and
 * initiators') that already sits in the AVAILABLE platform balance and still
 * has to leave it. Unknown availability counts as available (conservative).
 * excludePaymentId drops only that payment's base share (its refund stays).
 */
export function reservedPlatformCentsOf(
  rows: ReservedInput,
  now: Date,
  opts: { excludePaymentId?: string | null; excludeTopupTransferId?: string | null } = {},
): number {
  const t = now.getTime();
  let sum = 0;
  for (const p of rows.payments) {
    if (!["paid", "retained", "transfer_failed", "transferred"].includes(p.status)) continue;
    const on = p.charge_available_on ? Date.parse(p.charge_available_on) : null;
    if (on != null && Number.isFinite(on) && on > t) continue;
    if (p.status === "transferred" && p.settlement_refund_status !== "pending") continue;
    if (p.settlement_refund_status === "pending") sum += p.settlement_refund_cents ?? 0;
    if (p.status === "transferred" || p.id === opts.excludePaymentId) continue;
    sum += p.final_share_cents == null
      ? Math.max(0, p.amount_cents - (p.prior_refunded_cents ?? 0))
      : Math.max(0, p.final_share_cents - (p.topup_share_cents ?? 0));
  }
  const transfers = rows.topupTransfers ?? [];
  for (const topup of rows.topups ?? []) {
    if (topup.status !== "succeeded" || ["open", "lost"].includes(topup.dispute_status ?? "none")) continue;
    if (topup.paid_via !== "off_session" && topup.paid_via !== "checkout") continue;
    const sent = transfers.filter((x) => x.topup_id === topup.id && (x.status === "pending" || x.status === "paid"))
      .reduce((s, x) => s + x.amount_cents, 0);
    sum += Math.max(0, topup.share_cents - sent);
  }
  for (const x of transfers) {
    if (x.status === "pending" && !x.source_charge_id && x.id !== opts.excludeTopupTransferId) sum += x.amount_cents;
  }
  for (const c of rows.corrections ?? []) if (c.status === "pending") sum += c.amount_cents;
  return sum;
}
