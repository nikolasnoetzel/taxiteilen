// Texts and numbers for receipt rides (settlement_model = 'receipt'), spec F.
// Pure: no React, no Supabase. Every money figure comes from the canonical
// math in src/lib/settlement.ts (re-export of _shared/settlement.ts); this file
// only picks the inputs and words. Fixed-price rides never call into it.
import { formatEuro } from "@/lib/pricing";
import { noShowMarkRule, seatRuleText, topupLimitsOf } from "@/lib/settlement-copy";
import {
  countedFare,
  divRound,
  exampleRows as sharedExampleRows,
  finalSeatShare,
  maxTopup,
  maxTotal,
  noReceiptAmount,
  outcomeAt as sharedOutcomeAt,
  rulesVersionOf,
  settlementTerms,
  upfrontCharge,
  RECEIPT_TOTAL_MAX_CENTS,
  RECEIPT_TOTAL_MIN_CENTS,
  type ExampleRowKind,
  type FareRange,
  type SettlementTerms,
} from "@/lib/settlement";
import type {
  InitiatorTopupSummary,
  MembershipStatus,
  MyTopupSummary,
  ObjectionReasonCode,
  PaymentRow,
  RideGroupRow,
  SettlementActionRow,
  SettlementStatus,
} from "@/integrations/supabase/types";

// ---------------------------------------------------------------------------
// Terms and upfront price (F.2)
// ---------------------------------------------------------------------------

export type ReceiptGroupFields = Pick<
  RideGroupRow,
  "settlement_model" | "richtpreis_cents" | "seat_price_cents" | "seat_cap_cents" | "fee_pct" | "buffer_pct" | "seats_total"
> &
  Partial<
    Pick<
      RideGroupRow,
      "settlement_rules_version" | "topup_max_pct" | "topup_min_cents" | "fare_range_low_cents" | "fare_range_high_cents"
    >
  >;

export function isReceiptRide(group: { settlement_model?: string | null } | null | undefined): boolean {
  return group?.settlement_model === "receipt";
}

/**
 * The frozen terms of a receipt ride. seat_price_cents and seat_cap_cents are
 * what the server charged with, so they win over a recomputation.
 */
export function receiptTermsOf(group: ReceiptGroupFields): SettlementTerms | null {
  if (!isReceiptRide(group) || !group.richtpreis_cents || !group.seat_cap_cents) return null;
  // Rides frozen before the democratic model have no rules version (column
  // default 1): they keep the v1 math. Never fall back to the code default.
  const rulesVersion = rulesVersionOf(group.settlement_rules_version ?? 1);
  const base = settlementTerms(
    group.richtpreis_cents,
    group.seats_total,
    group.fee_pct,
    group.buffer_pct,
    rulesVersion === 2
      ? { rulesVersion, topupMaxPct: group.topup_max_pct ?? undefined, topupMinCents: group.topup_min_cents ?? undefined }
      : { rulesVersion },
  );
  return { ...base, seatShareCents: group.seat_price_cents, seatCapCents: group.seat_cap_cents };
}

/** True for rides on the democratic rules (Nachbelastung above the cap). */
export function isDemocratic(terms: Pick<SettlementTerms, "rulesVersion"> | null | undefined): boolean {
  return terms?.rulesVersion === 2;
}

/**
 * The frozen fare range of a ride (ride_groups.fare_range_*), else derived
 * from the terms like settlement_fare_range without route data: L =
 * floor(R * (200 - buffer) / 200), H = R_cap.
 */
export function receiptFareRange(
  terms: SettlementTerms,
  frozen?: { lowCents?: number | null; highCents?: number | null } | null,
): FareRange {
  const low = frozen?.lowCents ?? null;
  const high = frozen?.highCents ?? null;
  if (low != null && high != null && low > 0 && high >= low) return { lowCents: low, highCents: high };
  return {
    lowCents: Math.max(1, Math.floor((terms.richtpreisCents * (200 - terms.bufferPct)) / 200)),
    highCents: terms.rCapCents,
  };
}

export interface ReceiptPrice {
  /** charged today: share + fee + buffer */
  todayCents: number;
  shareCents: number;
  feeCents: number;
  bufferCents: number;
  /** what the rider pays in the end if the taxi costs exactly the Richtpreis */
  expectedCents: number;
}

export function receiptPrice(terms: SettlementTerms, persons: number): ReceiptPrice {
  const c = upfrontCharge(terms, persons);
  return {
    todayCents: c.amount_cents,
    shareCents: c.share_cents,
    feeCents: c.fee_cents,
    bufferCents: c.buffer_cents,
    expectedCents: c.share_cents + c.fee_cents,
  };
}

/**
 * Final charge, refund and (v2) top-up of one booking for a taxi fare F
 * (shared part). payCents is what the booking costs in the end: the upfront
 * amount plus a top-up minus the refund.
 */
export function outcomeAt(terms: SettlementTerms, persons: number, fareCents: number) {
  const o = sharedOutcomeAt(terms, persons, fareCents);
  return {
    fareCents,
    seatShareCents: o.seatShareCents,
    payCents: o.totalCents,
    refundCents: o.refundCents,
    topupCents: o.topupCents,
    aboveLimit: o.aboveLimit,
  };
}

/** Whole euros for the example labels ("Taxi kostet 120 €"). */
export function wholeEuro(cents: number): string {
  return `${divRound(cents, 100)} €`;
}

/** Label amount: whole euros when exact ("120 €"), else cents ("190,30 €"), never rounded (PAngV). */
export function exactEuroLabel(cents: number): string {
  return cents % 100 === 0 ? `${cents / 100} €` : formatEuro(cents);
}

export interface ExampleRow {
  label: string;
  text: string;
  /** v2 rows only */
  kind?: ExampleRowKind;
}

/**
 * "So rechnen wir ab". v2 (D2.D7): 0,75 R, R, R_cap and the above-cap example
 * (Kiel: 120, 160, 192, 210 EUR). v1 rides keep their rows at 0.8·R, R, R_cap.
 */
export function exampleRows(terms: SettlementTerms, persons: number): ExampleRow[] {
  if (isDemocratic(terms)) {
    return sharedExampleRows(terms, persons).map((o) => {
      let text: string;
      if (o.topupCents > 0) text = `du zahlst ${formatEuro(o.totalCents)}, wir buchen ${formatEuro(o.topupCents)} nach`;
      else if (o.refundCents > 0) text = `du zahlst ${formatEuro(o.totalCents)}, ${formatEuro(o.refundCents)} kommen zurück`;
      else text = `du zahlst ${formatEuro(o.totalCents)}, nichts kommt zurück`;
      return { kind: o.kind, label: `Taxi kostet ${exactEuroLabel(o.fareCents)}`, text };
    });
  }
  return exampleRowsV1(terms, persons);
}

function exampleRowsV1(terms: SettlementTerms, persons: number): ExampleRow[] {
  const low = outcomeAt(terms, persons, divRound(terms.richtpreisCents * 8, 10));
  const mid = outcomeAt(terms, persons, terms.richtpreisCents);
  const cap = outcomeAt(terms, persons, terms.rCapCents);
  const back = (cents: number) => (cents > 0 ? `${formatEuro(cents)} kommen zurück` : "nichts kommt zurück");
  return [
    { label: `Taxi kostet ${exactEuroLabel(low.fareCents)}`, text: `du zahlst ${formatEuro(low.payCents)}, ${back(low.refundCents)}` },
    { label: `Taxi kostet ${exactEuroLabel(mid.fareCents)}`, text: `du zahlst ${formatEuro(mid.payCents)}, ${back(mid.refundCents)}` },
    {
      label: `Taxi kostet ab ${exactEuroLabel(cap.fareCents)}`,
      text: `du zahlst ${formatEuro(cap.payCents)}, ${back(cap.refundCents)}. Mehr zahlst du nie.`,
    },
  ];
}

/** The initiator's expected payout if the taxi costs F (others' seats only). */
export function expectedPayoutAt(terms: SettlementTerms, otherPersons: number, fareCents: number): number {
  const f = finalSeatShare(countedFare(fareCents, terms), terms.seats, terms.rulesVersion);
  return f * Math.max(otherPersons, 0);
}

/**
 * v2 payout split (amendment 21): what the initiator gets with the upfront
 * payments (seat cap per seat at most) and what follows per rider seat once
 * the top-ups are paid. Never promises money that is not collected yet.
 */
export function payoutSplitAt(terms: SettlementTerms, otherPersons: number, fareCents: number): {
  nowCents: number;
  perSeatLaterCents: number;
  laterCents: number;
} {
  const persons = Math.max(otherPersons, 0);
  const f = finalSeatShare(countedFare(fareCents, terms), terms.seats, terms.rulesVersion);
  const now = Math.min(f, terms.seatCapCents);
  const later = isDemocratic(terms) ? Math.max(0, f - terms.seatCapCents) : 0;
  return { nowCents: now * persons, perSeatLaterCents: later, laterCents: later * persons };
}

// ---------------------------------------------------------------------------
// v2 price texts (D2.D7, amendment 21)
// ---------------------------------------------------------------------------

/** "Laut unserer Recherche kostet das Taxi ... etwa 149 € bis 170 €, für dich also etwa 42,84 € bis 48,88 €." */
export function rangeText(terms: SettlementTerms, range: FareRange, persons = 1): string {
  const low = outcomeAt(terms, persons, range.lowCents).payCents;
  const high = outcomeAt(terms, persons, range.highCents).payCents;
  const who = persons > 1 ? "für euch also zusammen etwa" : "für dich also etwa";
  return (
    `Laut unserer Recherche kostet das Taxi auf dieser Strecke etwa ${exactEuroLabel(range.lowCents)} bis ${exactEuroLabel(range.highCents)}, ` +
    `${who} ${formatEuro(low)} bis ${formatEuro(high)}.`
  );
}

/**
 * v2 closing line of the example table; null for v1 rides ("Mehr zahlst du
 * nie" stays in their rows). Every receipt is checked by staff (AGB § 6
 * Abs. 4), so the line names the Höchstgrenze instead (§ 5 Abs. 3 c).
 */
export function maxPriceText(terms: SettlementTerms, persons = 1): string | null {
  if (!isDemocratic(terms) || terms.rMaxCents == null) return null;
  return (
    `Kostet das Taxi mehr als ${exactEuroLabel(terms.rCapCents)}, teilen alle den Mehrbetrag zu gleichen Teilen, ` +
    `bis zur Höchstgrenze von ${exactEuroLabel(terms.rMaxCents)}. ` +
    `Höchstens zahlst du ${formatEuro(maxTotal(terms, persons))}.`
  );
}

/** "das 1,5-fache des Richtpreises" for topup_max_pct 150. */
export function topupLimitLabel(topupMaxPct: number | null | undefined): string {
  const pct = topupMaxPct ?? 150;
  return `das ${(pct / 100).toLocaleString("de-DE", { maximumFractionDigits: 2 })}-fache des Richtpreises`;
}

/** The highest possible Nachbelastung of a booking (named in the consent). */
export function maxTopupCents(terms: SettlementTerms, persons = 1): number {
  return isDemocratic(terms) ? maxTopup(terms, persons) : 0;
}

/**
 * Consent next to the pay button (C.1): the payment method is saved for this
 * ride and may be charged once more, at most maxTopup. Shown only on v2 rides.
 */
export function topupConsentText(terms: SettlementTerms, persons = 1): string | null {
  if (!isDemocratic(terms)) return null;
  return (
    "Mit der Buchung speichern wir deine Zahlungsart bei Stripe für diese Fahrt. " +
    `Kostet das Taxi laut Beleg mehr als ${exactEuroLabel(terms.rCapCents)}, buchen wir deinen gleichen Anteil am Mehrbetrag ` +
    `plus Servicegebühr einmal nach, höchstens ${formatEuro(maxTopupCents(terms, persons))}. ` +
    "Vorher zeigen wir dir den Beleg, und du kannst dich melden, wenn etwas nicht stimmt."
  );
}


/** Highest amount used without a receipt (A.9, "höchstens"). */
export function noReceiptCapCents(richtpreisCents: number, fareLowCents: number | null | undefined): number {
  return noReceiptAmount({ richtpreisCents, fareLowCents });
}

// ---------------------------------------------------------------------------
// Fixed copy (F.2, F.4, F.9)
// ---------------------------------------------------------------------------

export const REFUND_TIMING_TEXT =
  "Die Erstattung veranlassen wir meist 2 bis 3 Tage nach der Fahrt. Auf deiner Karte siehst du sie nach 5 bis 10 Werktagen.";

export function bufferExplainer(initiatorName: string, bufferCents: number, democratic = false): string {
  if (democratic) {
    return (
      `Der Richtpreis ist ein realistischer Taxipreis für diese Strecke. Nach der Fahrt lädt ${initiatorName} den Taxibeleg hoch, ` +
      `und der echte Preis wird gleichmäßig auf alle Plätze verteilt, auch auf den von ${initiatorName}. Heute buchen wir ${formatEuro(bufferCents)} Puffer mit ab. ` +
      "Was vom Puffer nicht gebraucht wird, erstatten wir automatisch. Wird das Taxi teurer, teilen sich alle den Mehrbetrag, auch der Initiator."
    );
  }
  return (
    `Der Richtpreis ist ein realistischer Taxipreis für diese Strecke. Nach der Fahrt lädt ${initiatorName} den Taxibeleg hoch, ` +
    `und der echte Preis wird gleichmäßig auf alle Plätze verteilt. Heute buchen wir ${formatEuro(bufferCents)} Puffer mit ab. ` +
    "Was vom Puffer nicht gebraucht wird, erstatten wir automatisch. Kostet das Taxi weniger als den Richtpreis, bekommst du sogar mehr zurück."
  );
}

/**
 * PolicyNote, P2 dialog (F.9): cancelling less than 24 h before departure
 * (AGB § 8 Abs. 1 and 3). The same wording as the e-mails; `terms` and
 * `persons` name the Puffergrenze and the Höchstbetrag der Nachzahlung of
 * this booking (rules version 2). Without terms the limits are named without
 * numbers.
 */
export function receiptLateCancelText(terms: SettlementTerms | null | undefined, persons = 1): string {
  return seatRuleText("cancelNow", terms ? topupLimitsOf(terms, Math.max(1, persons)) : undefined);
}

export const RECEIPT_DUTY_LABEL = "Ich lasse mir eine Taxameter-Quittung geben und lade sie nach der Fahrt hoch.";

/** AGB § 2 Abs. 5: required when creating or taking over a ride (create-ride, takeover-initiator check rides_along). */
export const RIDES_ALONG_LABEL = "Ich fahre selbst mit.";

export const RECEIPT_MASKING_HINT =
  "Adressen, Kartennummer und Fahrername darfst du abdecken. Betrag, Datum, Uhrzeit und Taxi-Nummer müssen lesbar bleiben.";

/** Initiator's no-show dialog (AGB § 8 Abs. 1 and 6): how the seat is settled and when someone counts as not shown up. */
export function noShowDialogText(name: string | null | undefined): string {
  const seat = name ? `Der Platz von ${name}` : "Der Platz dieser Person";
  return `${seat} wird nach dem Taxibeleg abgerechnet wie ein Platz, der mitgefahren ist. ${noShowMarkRule()}`;
}

/** AGB § 4 Abs. 3: a fixed price only where the taxi tariff offers one. */
export const FIXED_PRICE_TIP =
  "Tipp: Bietet die Taxizentrale für deine Strecke einen Festpreis an, lass ihn dir bei der Bestellung nennen und trag ihn ein.";

export function createRideSummary(input: {
  from: string;
  to: string;
  richtpreisCents: number;
  seatShareCents: number;
  rCapCents: number;
  /** v2: R_max (null or missing: v1 text) */
  rMaxCents?: number | null;
}): string {
  if (input.rMaxCents != null) {
    return (
      `Richtpreis ${input.from} → ${input.to}: ${formatEuro(input.richtpreisCents)}. Anteil pro Platz: ${formatEuro(input.seatShareCents)}. ` +
      "So läuft die Abrechnung: Lass dir im Taxi eine Quittung vom Taxameter geben und fotografiere sie direkt nach der Fahrt in der App. " +
      "Wir verteilen den echten Preis gleichmäßig auf alle Plätze, auch auf deinen. " +
      `Kostet das Taxi mehr als ${formatEuro(input.rCapCents)}, zahlen alle den Mehrbetrag zu gleichen Teilen, ` +
      `bis zur Höchstgrenze von ${formatEuro(input.rMaxCents)}. ` +
      "Du trägst den Anteil deiner eigenen und der frei gebliebenen Plätze, das Trinkgeld, Kosten nur für dich " +
      `und was über ${formatEuro(input.rMaxCents)} liegt. ` +
      FIXED_PRICE_TIP
    );
  }
  return (
    `Richtpreis ${input.from} → ${input.to}: ${formatEuro(input.richtpreisCents)}. Anteil pro Platz: ${formatEuro(input.seatShareCents)}. ` +
    "So läuft die Abrechnung: Lass dir im Taxi eine Quittung vom Taxameter geben und fotografiere sie direkt nach der Fahrt in der App. " +
    "Wir verteilen den echten Preis auf alle Plätze. " +
    `Bis 10 % über dem Richtpreis (hier ${formatEuro(input.rCapCents)}) tragen die Mitfahrer ihren Teil mit. Darüber trägst du den Rest selbst. ` +
    FIXED_PRICE_TIP
  );
}

// ---------------------------------------------------------------------------
// Amount input (F.4): "150", "150,00", "150.50", "1.234,50" are euros
// ---------------------------------------------------------------------------

export function parseEuroInput(raw: string): number | null {
  const s = raw.replace(/[\s\u00a0€]/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let intPart = s;
  let frac = "";
  let thousands: "," | "." | null = null;
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? "," : ".";
    thousands = decimal === "," ? "." : ",";
    intPart = s.slice(0, s.lastIndexOf(decimal));
    frac = s.slice(s.lastIndexOf(decimal) + 1);
  } else if (lastComma >= 0) {
    if (s.indexOf(",") !== lastComma) return null;
    intPart = s.slice(0, lastComma);
    frac = s.slice(lastComma + 1);
  } else if (lastDot >= 0) {
    const groups = s.split(".");
    // "1.500" / "1.234.567": German grouping; "150.5" / "150.50": decimal point
    if (groups.length > 1 && groups.slice(1).every((g) => g.length === 3)) {
      thousands = ".";
    } else if (groups.length === 2 && groups[1].length <= 2) {
      intPart = groups[0];
      frac = groups[1];
    } else {
      return null;
    }
  }
  if (thousands) {
    const parts = intPart.split(thousands);
    if (parts.slice(1).some((g) => g.length !== 3)) return null;
    intPart = parts.join("");
  }
  if (!/^\d+$/.test(intPart) || !/^\d{0,2}$/.test(frac)) return null;
  const value = Number(intPart) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(value) ? value : null;
}

export function isValidReceiptTotal(cents: number | null): cents is number {
  return cents !== null && cents >= RECEIPT_TOTAL_MIN_CENTS && cents <= RECEIPT_TOTAL_MAX_CENTS;
}

/** Live preview while the initiator types the amount (F.4 step 4). */
export function uploadPreview(input: {
  terms: SettlementTerms;
  totalCents: number;
  tipCents: number;
  privateExtraCents: number;
  /** persons of every other held booking (riders), for the payout estimate */
  otherPersons: number;
  /** persons the rider amounts are computed for (default 1: the texts say "pro Platz") */
  riderPersons?: number;
}): UploadPreview | null {
  const { terms, totalCents, tipCents, privateExtraCents } = input;
  if (totalCents <= 0 || tipCents < 0 || tipCents >= totalCents) return null;
  if (privateExtraCents < 0 || privateExtraCents >= totalCents - tipCents) return null;
  const shared = totalCents - tipCents - privateExtraCents;
  const counted = countedFare(shared, terms);
  const f = finalSeatShare(counted, terms.seats, terms.rulesVersion);
  const persons = input.riderPersons ?? 1;
  const rider = outcomeAt(terms, persons, shared);
  const split = payoutSplitAt(terms, input.otherPersons, shared);
  return {
    sharedCents: shared,
    countedCents: counted,
    seatShareCents: f,
    payoutCents: f * Math.max(input.otherPersons, 0),
    riderRefundCents: rider.refundCents,
    democratic: isDemocratic(terms),
    riderTopupCents: rider.topupCents,
    payoutNowCents: split.nowCents,
    payoutPerSeatLaterCents: split.perSeatLaterCents,
    rCapCents: terms.rCapCents,
  };
}

export interface UploadPreview {
  /** fare after tip and private extra (F) */
  sharedCents: number;
  /** what is actually distributed: min(F, R_cap) */
  countedCents: number;
  seatShareCents: number;
  payoutCents: number;
  riderRefundCents: number;
  /** v2 fields (absent on older previews) */
  democratic?: boolean;
  riderTopupCents?: number;
  payoutNowCents?: number;
  payoutPerSeatLaterCents?: number;
  rCapCents?: number;
}

export function uploadPreviewText(p: UploadPreview): string {
  if (p.democratic) {
    const distributed = p.countedCents < p.sharedCents
      ? `Verteilt werden höchstens ${formatEuro(p.countedCents)} (Beleg ${formatEuro(p.sharedCents)}). Den Teil darüber trägst du. `
      : `Verteilt werden ${formatEuro(p.countedCents)}. `;
    if ((p.riderTopupCents ?? 0) > 0 || (p.payoutPerSeatLaterCents ?? 0) > 0) {
      return (
        distributed +
        `Pro Platz ${formatEuro(p.seatShareCents)}, auch für deinen. ` +
        `Du bekommst jetzt voraussichtlich ${formatEuro(p.payoutNowCents ?? 0)} und pro Platz ${formatEuro(p.payoutPerSeatLaterCents ?? 0)} mehr, sobald die Nachzahlungen da sind. ` +
        `Deine Mitfahrer zahlen pro Platz ${formatEuro(p.riderTopupCents ?? 0)} nach. Wir prüfen den Beleg vorher von Hand.`
      );
    }
    return (
      distributed +
      `Pro Platz ${formatEuro(p.seatShareCents)}, auch für deinen. ` +
      `Du bekommst voraussichtlich ${formatEuro(p.payoutCents)}. Deine Mitfahrer bekommen pro Platz ${formatEuro(p.riderRefundCents)} zurück.`
    );
  }
  const distributed = p.countedCents < p.sharedCents
    ? `Verteilt werden ${formatEuro(p.countedCents)} (Beleg ${formatEuro(p.sharedCents)}, den Rest trägst du). `
    : `Verteilt werden ${formatEuro(p.sharedCents)}. `;
  return (
    distributed +
    `Pro Platz ${formatEuro(p.seatShareCents)}. ` +
    `Du bekommst voraussichtlich ${formatEuro(p.payoutCents)}. Deine Mitfahrer bekommen pro Platz ${formatEuro(p.riderRefundCents)} zurück.`
  );
}

/** Per-field problems of the amount inputs (F.4 step 4), so the submit button never stays disabled silently. */
export function receiptAmountProblems(input: {
  totalCents: number | null;
  tipCents: number | null;
  privateExtraCents: number | null;
}): { tip: string | null; privateExtra: string | null } {
  const { totalCents, tipCents, privateExtraCents } = input;
  const tip = tipCents != null && totalCents != null && tipCents >= totalCents
    ? "Das Trinkgeld kann nicht höher sein als der Betrag."
    : null;
  const shared = totalCents != null && tipCents != null && tip === null ? totalCents - tipCents : null;
  const privateExtra = privateExtraCents != null && privateExtraCents > 0 && shared != null && privateExtraCents >= shared
    ? "Dein privater Teil kann nicht höher sein als der Fahrpreis."
    : null;
  return { tip, privateExtra };
}

/** Soft warnings under the amount field (F.4 step 4). */
export function amountWarnings(input: {
  sharedCents: number;
  rCapCents: number;
  fareLowCents: number | null | undefined;
  /** v2: R_max; set for rides on the democratic rules */
  rMaxCents?: number | null;
}): string[] {
  const out: string[] = [];
  if (input.fareLowCents && input.sharedCents < divRound(input.fareLowCents * 8, 10)) {
    out.push("Das ist deutlich weniger als sonst auf dieser Strecke. Stimmt der Betrag?");
  }
  if (input.rMaxCents != null) {
    if (input.sharedCents > input.rMaxCents) {
      out.push(
        `Mehr als die Höchstgrenze von ${formatEuro(input.rMaxCents)} verteilen wir nicht, den Teil darüber trägst du. ` +
          `Den Mehrbetrag über ${formatEuro(input.rCapCents)} teilen alle zu gleichen Teilen, auch du. Wir prüfen den Beleg vorher von Hand.`,
      );
    } else if (input.sharedCents > input.rCapCents) {
      out.push(
        `Das ist mehr als ${formatEuro(input.rCapCents)}. Den Mehrbetrag teilen alle zu gleichen Teilen, auch du. Wir prüfen den Beleg vorher von Hand.`,
      );
    }
    return out;
  }
  if (input.sharedCents > input.rCapCents) {
    out.push(`Über ${formatEuro(input.rCapCents)} können wir nicht verteilen. Den Rest trägst du. Wir prüfen den Beleg kurz.`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** "Mi, 16.12., 08:56" */
export function formatDeadline(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const weekday = new Intl.DateTimeFormat("de-DE", { weekday: "short", timeZone: "Europe/Berlin" }).format(d).replace(".", "");
  const day = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Berlin" }).format(d);
  const time = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(d);
  return `${weekday}, ${day}, ${time} Uhr`;
}

/** "Mi, 16.12." */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const weekday = new Intl.DateTimeFormat("de-DE", { weekday: "short", timeZone: "Europe/Berlin" }).format(d).replace(".", "");
  const day = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Berlin" }).format(d);
  return `${weekday}, ${day}`;
}

/** "2026-12-14" → "14.12." (date chips, F.4 step 5) */
export function chipDate(isoDate: string): string {
  const [, m, d] = isoDate.split("-");
  return `${d}.${m}.`;
}

export function hoursLeft(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 3_600_000));
}

// ---------------------------------------------------------------------------
// Status texts (F.5, F.6)
// ---------------------------------------------------------------------------

export interface SettlementExtra {
  hold_backstop_at: string | null;
  resubmit_due_at: string | null;
  resubmit_reason: string | null;
  no_receipt_declared: boolean;
  settled_at: string | null;
  receipt_total_cents: number | null;
  /** min(F, R_cap) once approved (what is distributed) */
  counted_amount_cents?: number | null;
  /** approved/settled without a receipt (decision settle_no_receipt); missing before 20261218120000 */
  settled_without_receipt?: boolean;
  open_objections: { id: string; reason_code: ObjectionReasonCode; created_at: string; respond_until: string; responded: boolean }[];
  /** rider only (payout decoupling): state of the own settlement refund; missing keys (old DB) read as null */
  my_refund?: { created: boolean; waiting: boolean; expected_on: string | null } | null;
  /** initiator only: day (YYYY-MM-DD) Stripe frees the transferred money, when it lies ahead */
  payout_available_on?: string | null;
  /** initiator only: base transfers already paid to the Connect account (cents) */
  payout_transferred_cents?: number | null;
  /**
   * Lowest fare frozen when the ride was created (large rides: with the
   * surcharge), the basis of a settlement without receipt (§ 6 Abs. 9
   * Buchstabe a); missing before 20261220110000
   */
  fare_low_cents?: number | null;
}

/**
 * Lowest fare for the no-receipt cap: the value frozen on the settlement
 * (get_ride_settlement_extra) when known, else the route's value for the
 * direction plus the large-vehicle surcharge, as create_ride_with_settlement
 * freezes it for new rides.
 */
export function frozenFareLowCents(
  extra: Pick<SettlementExtra, "fare_low_cents"> | null | undefined,
  route: { fare_low_to_hub_cents: number | null; fare_low_from_hub_cents: number | null; large_vehicle_surcharge_cents?: number | null },
  group: { direction: string; vehicle_class?: string | null },
): number | null {
  if (extra?.fare_low_cents != null) return extra.fare_low_cents;
  const low = group.direction === "to_hub" ? route.fare_low_to_hub_cents : route.fare_low_from_hub_cents;
  if (low == null) return null;
  return low + (group.vehicle_class === "large" ? route.large_vehicle_surcharge_cents ?? 0 : 0);
}

/** Ends a sentence after a name without doubling the period ("Ina I." stays "Ina I."). */
export function endSentence(text: string): string {
  return /[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
}

/**
 * Settled or approved without a receipt: from get_ride_settlement_extra, or,
 * before that field exists, when the ride has no active receipt at all.
 */
export function settledWithoutReceipt(
  extra: Pick<SettlementExtra, "settled_without_receipt"> | null | undefined,
  receipts: unknown[] | null | undefined,
): boolean {
  if (typeof extra?.settled_without_receipt === "boolean") return extra.settled_without_receipt;
  return (receipts ?? []).length === 0;
}

/** Price line of the rider card once the amount is known (F.5). */
export function riderPriceLine(input: {
  withoutReceipt: boolean;
  receiptTotalCents: number | null | undefined;
  sharedCents: number;
  countedCents: number | null | undefined;
  capped: boolean;
}): string {
  const distributed = input.capped && input.countedCents != null ? input.countedCents : input.sharedCents;
  if (input.withoutReceipt) return `Abgerechnet ohne Beleg: verteilt ${formatEuro(distributed)}`;
  if (input.capped || (input.receiptTotalCents != null && input.receiptTotalCents !== input.sharedCents)) {
    return `Taxipreis laut Beleg: ${formatEuro(input.receiptTotalCents ?? input.sharedCents)}, verteilt: ${formatEuro(distributed)}`;
  }
  return `Taxipreis laut Beleg: ${formatEuro(input.sharedCents)}`;
}

/** Expected refund line of the rider card; no "0,00 € zurück". */
export function riderRefundLine(expectedRefundCents: number): string {
  return expectedRefundCents > 0
    ? `Du bekommst voraussichtlich ${formatEuro(expectedRefundCents)} zurück`
    : "Vom Puffer wird voraussichtlich alles gebraucht, es kommt nichts zurück";
}

export const ACTIVE_SETTLEMENT_STATUSES: SettlementStatus[] = [
  "awaiting_receipt",
  "extracting",
  "in_review",
  "escalated",
  "resubmit_requested",
  "no_receipt_hold",
  "approved",
  "executing",
];

/** Badge in the RideDetail header after departure (F.9). */
export function settlementBadge(status: SettlementStatus | null | undefined): string | null {
  if (!status || status === "pending_ride" || status === "void") return null;
  return status === "settled" ? "Abgerechnet" : "Abrechnung läuft";
}

export function riderStatusText(input: {
  status: SettlementStatus | null;
  initiatorName: string;
  amountFinal: boolean;
  backstopAt?: string | null;
  refundedCents?: number | null;
  /** payments.settlement_refund_status of the rider's booking */
  refundStatus?: string | null;
  /** escalated after "kein Beleg": the no-receipt rules apply (isNoReceiptHold) */
  noReceiptHold?: boolean;
  /** settled: what the ride costs this booking in the end (final share + fee, top-up included) */
  finalCents?: number | null;
  /** settled: the booking's top-up, if there is one */
  topup?: Pick<MyTopupSummary, "status" | "amount_cents"> | null;
  /** payout decoupling: the refund waits until the rider's payment is settled at Stripe (or for platform balance) */
  refundWaiting?: boolean;
  /** YYYY-MM-DD: when the rider's payment is settled at Stripe (only while waiting) */
  refundExpectedOn?: string | null;
  /** the refund was created at Stripe (or paid by hand) */
  refundCreated?: boolean;
  /** the expected refund (my.expected_refund_cents) */
  refundCents?: number | null;
}): string | null {
  const name = input.initiatorName;
  const status = input.noReceiptHold ? "no_receipt_hold" : input.status;
  switch (status) {
    case "awaiting_receipt":
      return `Warten auf den Taxibeleg. ${name} lädt ihn nach der Fahrt hoch.`;
    case "extracting":
    case "in_review":
    case "approved":
      return input.amountFinal ? null : "Der Beleg ist da, den Betrag prüfen wir noch.";
    case "escalated":
      return "Der Beleg ist da, den Betrag prüfen wir noch.";
    case "resubmit_requested":
      return `Wir haben ${name} um ein besseres Foto gebeten.`;
    case "no_receipt_hold":
      return (
        "Der Beleg fehlt noch. Deine Zahlung liegt bis zur Abrechnung bei uns." +
        (input.backstopAt
          ? ` Spätestens am ${formatDay(input.backstopAt).replace(/^[^,]+, /, "")} rechnen wir ab. Was dir zusteht, kommt danach automatisch zurück.`
          : "")
      );
    case "executing": {
      const cents = input.refundCents ?? 0;
      if (cents > 0 && input.refundWaiting) return `Wird abgerechnet. ${refundWaitingText(cents, input.refundExpectedOn)}`;
      if (cents > 0 && input.refundCreated) {
        return `Wird abgerechnet. ${formatEuro(cents)} sind auf dem Weg zurück auf deine Karte (5 bis 10 Werktage).`;
      }
      return "Wird gerade abgerechnet.";
    }
    case "settled": {
      const cents = input.refundedCents ?? 0;
      const cost = input.finalCents != null && input.finalCents > 0
        ? ` Insgesamt kostet dich die Fahrt ${formatEuro(input.finalCents)}.`
        : "";
      const t = input.topup;
      if (t && t.amount_cents > 0 && t.status !== "canceled") {
        // Above the cap: the buffer was used up, the top-up decides the rest.
        const amount = formatEuro(t.amount_cents);
        if (t.status === "succeeded") return `Abgerechnet.${cost} Darin ist deine Nachzahlung über ${amount} enthalten.`;
        if (t.status === "waived") return `Abgerechnet. Vom Puffer wurde alles gebraucht. Die Nachzahlung über ${amount} musst du nicht zahlen.`;
        if (t.status === "scheduled" || t.status === "processing") {
          return `Abgerechnet.${cost} Deine Nachzahlung über ${amount} buchen wir noch nach.`;
        }
        return `Abgerechnet.${cost} Deine Nachzahlung über ${amount} ist noch offen.`;
      }
      if (cents <= 0) return `Abgerechnet.${cost} Vom Puffer wurde alles gebraucht, es kommt nichts zurück.`;
      if (input.refundWaiting) return `Abgerechnet.${cost} ${refundWaitingText(cents, input.refundExpectedOn)}`;
      // Only a refund Stripe confirmed (or one we paid by hand) is "zurück".
      if (input.refundStatus === "succeeded" || input.refundStatus === "manual_paid") {
        return `Abgerechnet.${cost} ${formatEuro(cents)} sind zurück auf deiner Karte (5 bis 10 Werktage).`;
      }
      if (input.refundStatus === "failed" || input.refundStatus === "canceled" || input.refundStatus === "blocked_chargeback") {
        return `Abgerechnet.${cost} Deine Erstattung über ${formatEuro(cents)} verzögert sich. Wir kümmern uns darum und melden uns bei dir.`;
      }
      return `Abgerechnet.${cost} ${formatEuro(cents)} sind auf dem Weg zurück auf deine Karte (5 bis 10 Werktage).`;
    }
    default:
      return null;
  }
}

/**
 * A refund that waits until the rider's payment is settled at Stripe (payout
 * decoupling, copy of section 7). formatDay already ends with a dot.
 */
export function refundWaitingText(cents: number, expectedOn?: string | null): string {
  const amount = formatEuro(cents);
  return expectedOn
    ? `Deine Erstattung über ${amount} ist unterwegs. Sie geht raus, sobald deine Zahlung bei Stripe verbucht ist, ` +
      `voraussichtlich am ${formatDay(expectedOn)} Danach siehst du sie nach 5 bis 10 Werktagen auf deiner Karte.`
    : `Deine Erstattung über ${amount} ist unterwegs und geht in den nächsten Tagen raus. ` +
      "Danach siehst du sie nach 5 bis 10 Werktagen auf deiner Karte.";
}

/**
 * The initiator's money after the transfer (payout decoupling, amendment 9):
 * Stripe frees it on the day the riders' payments are settled (availableOn,
 * YYYY-MM-DD, only when ahead) and then pays it out to the bank account.
 */
export function initiatorPayoutLine(input: {
  amountCents: number;
  availableOn?: string | null;
  /** review fix: the amount covers the bookings only, the ride has top-ups (transferred separately) */
  bookingsOnly?: boolean;
}): string | null {
  if (!(input.amountCents > 0)) return null;
  const amount = formatEuro(input.amountCents);
  const head = input.bookingsOnly
    ? `${amount} aus den Buchungen deiner Mitfahrer sind an dein Auszahlungskonto bei Stripe überwiesen.`
    : `${amount} sind an dein Auszahlungskonto bei Stripe überwiesen.`;
  const release = input.availableOn
    ? ` Stripe gibt das Geld voraussichtlich am ${formatDay(input.availableOn)} frei und zahlt es dann automatisch ` +
      "auf dein Bankkonto aus. Die Gutschrift dauert danach meist 1 bis 3 Werktage."
    : " Stripe zahlt das Geld automatisch auf dein Bankkonto aus. Die Gutschrift dauert meist 1 bis 3 Werktage.";
  const tail = input.bookingsOnly
    ? " Den Anteil aus den Nachzahlungen überweisen wir getrennt, dazu bekommst du eine eigene E-Mail."
    : "";
  return head + release + tail;
}

/**
 * Fixed rides, payout done (review fix): same sentence as the payout_sent
 * mail. The transfer goes 48 h after the ride on the booking charges, which
 * Stripe frees up to 7 days after the booking.
 */
export const FIXED_PAYOUT_RELEASE_TEXT =
  "Stripe gibt das Geld frei, sobald die Zahlungen deiner Mitfahrer dort verbucht sind (bis zu 7 Tage nach der Buchung), " +
  "und zahlt es dann automatisch auf dein Bankkonto aus.";

export function initiatorStatusText(input: {
  status: SettlementStatus | null;
  richtpreisCents: number;
  expectedAtRichtpreisCents: number;
  receiptTotalCents?: number | null;
  sharedCents?: number | null;
  expectedPayoutCents?: number | null;
  settleDueAt?: string | null;
  backstopAt?: string | null;
  noReceiptCapCents?: number | null;
  connectReady?: boolean;
  /** min(F, R_cap): what is distributed (less than sharedCents above the cap) */
  countedCents?: number | null;
  /** escalated after "kein Beleg": the no-receipt rules apply (isNoReceiptHold) */
  noReceiptHold?: boolean;
  /** v2: R_max (set on democratic rides); counted is then min(F, R_max) */
  rMaxCents?: number | null;
  /** v2: payout split when the counted fare is above R_cap (payoutSplitAt) */
  payoutSplit?: { nowCents: number; perSeatLaterCents: number } | null;
}): string | null {
  const euro = (c: number | null | undefined) => (c == null ? "" : formatEuro(c));
  const capped = input.countedCents != null && input.sharedCents != null && input.countedCents < input.sharedCents;
  const status = input.noReceiptHold ? "no_receipt_hold" : input.status;
  const v2 = input.rMaxCents != null;
  const split = v2 && input.payoutSplit && input.payoutSplit.perSeatLaterCents > 0 ? input.payoutSplit : null;
  const cappedNote = v2
    ? ` Den Teil über ${euro(input.rMaxCents)} trägst du.`
    : " Über der Puffergrenze trägst du den Rest.";
  const payoutText = (cents: number | null | undefined) =>
    split
      ? ` Du bekommst jetzt voraussichtlich ${euro(split.nowCents)} und pro Platz ${euro(split.perSeatLaterCents)} mehr, sobald die Nachzahlungen da sind`
      : cents != null
        ? ` Voraussichtliche Auszahlung: ${euro(cents)}`
        : "";
  switch (status) {
    case "pending_ride":
      return (
        "Nach der Fahrt lädst du hier den Beleg hoch. " +
        `Voraussichtliche Auszahlung bei ${euro(input.richtpreisCents)}: ${euro(input.expectedAtRichtpreisCents)}.`
      );
    case "extracting":
    case "in_review": {
      if (input.sharedCents == null) return "Beleg eingereicht. Wir prüfen ihn.";
      const total = input.receiptTotalCents ?? input.sharedCents;
      return (
        `Beleg eingereicht: ${euro(total)}, verteilt ${euro(capped ? input.countedCents : input.sharedCents)}.` +
        (capped ? cappedNote : "") +
        (split ? " Den Mehrbetrag über der Puffergrenze zahlen alle zu gleichen Teilen nach." : "") +
        " Wir prüfen ihn." +
        payoutText(input.expectedPayoutCents) +
        // formatDay already ends with a dot ("Mi, 16.12.")
        ((split || input.expectedPayoutCents != null) && input.settleDueAt
          ? `, frühestens am ${formatDay(input.settleDueAt)}`
          : split || input.expectedPayoutCents != null ? "." : "")
      );
    }
    case "escalated":
      return "Wir prüfen deinen Beleg kurz. Die Auszahlung kann sich etwas verschieben.";
    case "resubmit_requested":
      return "Wir brauchen ein besseres Foto vom Beleg.";
    case "no_receipt_hold":
      return (
        "Dein Beleg fehlt." +
        (input.backstopAt ? ` Bis ${formatDeadline(input.backstopAt)} kannst du ihn noch hochladen.` : "") +
        (input.noReceiptCapCents ? ` Danach rechnen wir ohne Beleg mit höchstens ${euro(input.noReceiptCapCents)} ab.` : "")
      );
    case "approved":
      return (
        (capped
          ? v2
            ? `Freigegeben: ${euro(input.countedCents)} (Beleg ${euro(input.sharedCents)}, den Teil über ${euro(input.rMaxCents)} trägst du).`
            : `Freigegeben: ${euro(input.countedCents)} (Beleg ${euro(input.sharedCents)}, über der Puffergrenze trägst du den Rest).`
          : `Freigegeben: ${euro(input.sharedCents)}.`) +
        (split ? `${payoutText(null)}.` : "") +
        (input.settleDueAt ? ` Auszahlung voraussichtlich ${formatDay(input.settleDueAt)}` : "")
      );
    case "executing":
      return input.connectReady === false ? "Wartet auf dein Auszahlungskonto." : "Die Auszahlung läuft.";
    default:
      return null;
  }
}

export const RESUBMIT_REASON_TEXT: Record<string, string> = {
  unreadable: "Der Beleg war nicht gut lesbar.",
  wrong_date: "Das Datum auf dem Beleg passt nicht zur Fahrt.",
};

// ---------------------------------------------------------------------------
// Problem reasons (F.5)
// ---------------------------------------------------------------------------

export const RECEIPT_PROBLEM_REASONS: { code: ObjectionReasonCode; label: string }[] = [
  { code: "amount_wrong", label: "Der Betrag stimmt nicht" },
  { code: "date_wrong", label: "Das Datum stimmt nicht" },
  { code: "not_our_taxi", label: "Das ist nicht unser Taxi" },
  { code: "detour", label: "Umweg oder anderes Ziel" },
  { code: "other_taxi", label: "Wir waren in einem anderen Taxi" },
];

export const RIDE_PROBLEM_REASONS: { code: "ride_not_happened" | "wrong_no_show"; label: string }[] = [
  { code: "ride_not_happened", label: "Die Fahrt hat nicht stattgefunden" },
  { code: "wrong_no_show", label: "Ich wurde zu Unrecht als nicht erschienen markiert" },
];

export const NO_RECEIPT_REASONS: { code: NoReceiptReasonCode; label: string }[] = [
  { code: "forgot", label: "Vergessen" },
  { code: "driver_no_receipt", label: "Fahrer hatte keinen Beleg" },
  { code: "app_receipt_pending", label: "Beleg kommt per App" },
  { code: "other", label: "Anderes" },
];
export type NoReceiptReasonCode = "forgot" | "driver_no_receipt" | "app_receipt_pending" | "other";

export const RECEIPT_KIND_CHIPS: { code: "meter_print" | "handwritten_or_stamped" | "app_ereceipt"; label: string }[] = [
  { code: "meter_print", label: "Ausdruck vom Taxameter" },
  { code: "handwritten_or_stamped", label: "Handschriftliche Quittung oder Stempel" },
  { code: "app_ereceipt", label: "Beleg aus einer App" },
];

// ---------------------------------------------------------------------------
// Money outcome of a booking (F.1 'settled', F.9)
// ---------------------------------------------------------------------------

export type ReceiptPaymentFields = Pick<
  PaymentRow,
  "status" | "amount_cents" | "final_share_cents" | "final_fee_cents" | "settlement_refund_cents" | "settlement_refund_status"
>;

/** Top-up states in which money is still owed (the booking is not done). */
export const OPEN_TOPUP_STATUSES = ["scheduled", "processing", "action_required", "defaulted"] as const;

type TopupBrief = { status: string; amount_cents?: number | null } | null | undefined;

function topupOpen(topup: TopupBrief): boolean {
  return !!topup && (OPEN_TOPUP_STATUSES as readonly string[]).includes(topup.status);
}

/**
 * Settled when the payment carries final amounts, the refund is through (or
 * nothing to refund) and no top-up of it is still open.
 */
export function isSettledPayment(p: ReceiptPaymentFields | null | undefined, topup?: TopupBrief): boolean {
  if (!p || p.final_share_cents == null) return false;
  if (topupOpen(topup)) return false;
  const st = p.settlement_refund_status;
  return st === "succeeded" || st === "manual_paid" || st === "not_needed_chargeback" || st === "not_needed_refunded" ||
    (p.settlement_refund_cents ?? 0) === 0;
}

/** "47,44 € gezahlt, 12,94 € zurück" (plus ", 5,18 € nachgezahlt" after a paid top-up) */
export function settledMoneyText(p: ReceiptPaymentFields, topup?: TopupBrief): string {
  const back = p.settlement_refund_cents ?? 0;
  const base = back > 0
    ? `${formatEuro(p.amount_cents)} gezahlt, ${formatEuro(back)} zurück`
    : `${formatEuro(p.amount_cents)} gezahlt`;
  return topup?.status === "succeeded" && (topup.amount_cents ?? 0) > 0
    ? `${base}, ${formatEuro(topup.amount_cents!)} nachgezahlt`
    : base;
}

/**
 * "Deine letzte Buchung" for a late cancel or no-show on a receipt ride (F.9):
 * what was charged, what comes back, and the net cost of the booking, e.g.
 * "Gezahlt 55,20 €, 12,36 € erstattet. Deine Kosten: 42,84 €."
 */
export function receiptPastBookingText(
  membership: MembershipStatus,
  p: ReceiptPaymentFields | null,
  topup?: TopupBrief,
): string | null {
  if (membership !== "cancelled_late" && membership !== "no_show") return null;
  if (p && p.final_share_cents != null) {
    const cost = (p.final_share_cents ?? 0) + (p.final_fee_cents ?? 0);
    const back = p.settlement_refund_cents ?? 0;
    const refundDone = p.settlement_refund_status === "succeeded" || p.settlement_refund_status === "manual_paid";
    const parts = [`Gezahlt ${formatEuro(p.amount_cents)}`];
    if (back > 0) parts.push(refundDone ? `${formatEuro(back)} erstattet` : `${formatEuro(back)} kommen zurück`);
    const topupCents = topup?.amount_cents ?? 0;
    if (topup?.status === "succeeded" && topupCents > 0) parts.push(`${formatEuro(topupCents)} nachgezahlt`);
    const open = topupOpen(topup) && topupCents > 0 ? ` Nachzahlung offen: ${formatEuro(topupCents)}.` : "";
    return `${parts.join(", ")}. Deine Kosten: ${formatEuro(cost)}.${open}`;
  }
  return "Abgerechnet wird nach dem Beleg.";
}

// ---------------------------------------------------------------------------
// Dashboard (F.8)
// ---------------------------------------------------------------------------

export function actionLabel(action: SettlementActionRow["action"]): string | null {
  switch (action) {
    case "upload_receipt":
      return "Beleg hochladen";
    case "check_receipt":
      return "Passt der Beleg?";
    case "attest_ride":
      return "Fahrt bestätigen";
    case "respond_objection":
      return "Auf Meldung antworten";
    case "topup_payment":
      return "Nachzahlung bezahlen";
    default:
      return null;
  }
}

export type ChipTone = "amber" | "red" | "neutral" | "success";

export function chipOf(row: Pick<SettlementActionRow, "chip" | "due_at" | "amount_cents">):
  | { label: string; tone: ChipTone }
  | null {
  const amount = row.amount_cents;
  switch (row.chip) {
    case "receipt_missing":
      return { label: "Beleg fehlt", tone: "amber" };
    case "resubmit_needed":
      return { label: "Neues Foto nötig", tone: "red" };
    case "receipt_in_review":
      return { label: "Beleg in Prüfung", tone: "neutral" };
    case "payout_expected":
      return {
        label: row.due_at ? `Auszahlung voraussichtlich ${formatDay(row.due_at)}` : "Auszahlung voraussichtlich",
        tone: "neutral",
      };
    case "paid_out":
      return { label: amount != null ? `Ausgezahlt ${formatEuro(amount)}` : "Ausgezahlt", tone: "success" };
    case "waiting_for_receipt":
      return { label: "Wartet auf Beleg", tone: "neutral" };
    case "in_review":
      return { label: "In Prüfung", tone: "neutral" };
    case "refund_expected":
      return {
        label: amount != null ? `Beleg da: ${formatEuro(amount)} zurück erwartet` : "Beleg da",
        tone: "neutral",
      };
    case "refund_delayed":
      return { label: amount != null ? `Erstattung verzögert (${formatEuro(amount)})` : "Erstattung verzögert", tone: "amber" };
    case "refunded":
      return { label: amount != null ? `Erstattet ${formatEuro(amount)}` : "Erstattet", tone: "success" };
    // Top-up chips (amount_cents is the top-up amount here, never a refund)
    case "topup_scheduled":
      return {
        label: amount != null ? `Nachbelastung angekündigt: ${formatEuro(amount)}` : "Nachbelastung angekündigt",
        tone: "neutral",
      };
    case "topup_open":
      return { label: amount != null ? `Nachzahlung offen: ${formatEuro(amount)}` : "Nachzahlung offen", tone: "amber" };
    case "topup_paid":
      return { label: amount != null ? `Nachgezahlt ${formatEuro(amount)}` : "Nachgezahlt", tone: "success" };
    case "topup_waived":
      return { label: "Keine Nachzahlung", tone: "success" };
    default:
      return null;
  }
}

/** Departed rides with an open settlement stay in "Bevorstehend" (F.8). */
export function settlementStillOpen(status: SettlementStatus | null | undefined): boolean {
  return !!status && ACTIVE_SETTLEMENT_STATUSES.includes(status);
}

// ---------------------------------------------------------------------------
// Nachbelastung (D2.D7): rider and initiator texts. No names of other riders.
// ---------------------------------------------------------------------------

/** Path of the pay page of one top-up. */
export function topupPath(topupId: string): string {
  return `/nachzahlung/${encodeURIComponent(topupId)}`;
}

export type TopupTone = "neutral" | "amber" | "red" | "success";

export interface RiderTopupState {
  title: string;
  text: string;
  tone: TopupTone;
  /** show the "{amount} bezahlen" button (link to /nachzahlung/:id) */
  payable: boolean;
  topupId: string | null;
}

/** Badge next to the amount on /nachzahlung/:id. */
export function topupStatusLabel(status: MyTopupSummary["status"]): string {
  switch (status) {
    case "succeeded":
      return "Bezahlt";
    case "waived":
    case "canceled":
      return "Entfällt";
    case "scheduled":
    case "processing":
      return "Wird nachgebucht";
    default:
      return "Offen";
  }
}

/**
 * The rider's top-up state. Before the freeze only the announcement exists
 * (expected_topup_cents); after it, the settlement_topups row.
 */
export function riderTopupState(input: {
  topup: MyTopupSummary | null | undefined;
  expectedTopupCents?: number | null;
  /** earliest charge date (settle_due_at) for the announcement */
  chargeFromAt?: string | null;
}): RiderTopupState | null {
  const t = input.topup;
  if (!t) {
    const cents = input.expectedTopupCents ?? 0;
    if (cents <= 0) return null;
    return {
      title: "Nachbelastung angekündigt",
      text:
        "Das Taxi war teurer als die Puffergrenze. Den Mehrbetrag teilen sich alle Plätze gleich, auch der Initiator. " +
        `Wir buchen ${formatEuro(cents)} von deiner hinterlegten Zahlungsart nach` +
        (input.chargeFromAt ? `, frühestens am ${formatDay(input.chargeFromAt)}` : "") +
        (input.chargeFromAt ? " Stimmt etwas nicht? Dann melde dich vorher." : ". Stimmt etwas nicht? Dann melde dich vorher."),
      tone: "neutral",
      payable: false,
      topupId: null,
    };
  }
  const amount = formatEuro(t.amount_cents);
  switch (t.status) {
    case "scheduled":
    case "processing":
      return {
        title: "Nachbelastung",
        text: `Wir buchen ${amount} von deiner hinterlegten Zahlungsart nach. Das ist dein gleicher Anteil am Mehrbetrag plus Servicegebühr.`,
        tone: "neutral",
        payable: false,
        topupId: t.id,
      };
    case "succeeded":
      return {
        // "Nachgebucht" means "we charged your card": only for off-session.
        title: t.paid_via === "off_session" ? "Nachgebucht" : "Nachzahlung bezahlt",
        text:
          t.paid_via === "off_session"
            ? `Wir haben ${amount} von deiner hinterlegten Zahlungsart nachgebucht.`
            : `Danke, deine Nachzahlung über ${amount} ist da.`,
        tone: "success",
        payable: false,
        topupId: t.id,
      };
    case "action_required":
      if (t.failure_code === "not_notified") {
        // The amount notice never went out: nothing was charged, no failed
        // charge to talk about. The receipt and the objection come first.
        return {
          title: "Bitte nachzahlen",
          text:
            "Das Taxi war teurer als die Puffergrenze, den Mehrbetrag teilen sich alle Plätze gleich. " +
            `Von deiner Zahlungsart haben wir dafür nichts abgebucht. Bitte zahl ${amount}` +
            (t.due_at ? ` bis ${formatDeadline(t.due_at)}.` : ".") +
            " Schau dir vorher den Beleg an. Stimmt etwas nicht, melde dich bei uns.",
          tone: "amber",
          payable: t.payable,
          topupId: t.id,
        };
      }
      return {
        title: "Bitte nachzahlen",
        text:
          `Die Nachbuchung von deiner Zahlungsart hat nicht geklappt. Bitte zahl ${amount}` +
          (t.due_at ? ` bis ${formatDeadline(t.due_at)}.` : "."),
        tone: "amber",
        payable: t.payable,
        topupId: t.id,
      };
    case "defaulted":
      return {
        title: "Nachzahlung offen",
        text: `Deine Nachzahlung über ${amount} ist noch offen. Bis sie bezahlt ist, kannst du keine Fahrten buchen oder anlegen.`,
        tone: "red",
        payable: t.payable,
        topupId: t.id,
      };
    case "waived":
      return {
        title: "Keine Nachzahlung",
        text: `Die Nachbelastung über ${amount} musst du nicht zahlen.`,
        tone: "success",
        payable: false,
        topupId: t.id,
      };
    default:
      return null;
  }
}

/**
 * The initiator's view of the riders' top-ups, as sums (amendment 21): what
 * is paid out now, what follows once the top-ups are in, and the advance
 * only when the config says so, phrased "bis zu".
 */
export function initiatorTopupText(
  topups: InitiatorTopupSummary | null | undefined,
  opts: { advanceEnabled?: boolean; now?: Date } = {},
): string | null {
  if (!topups || topups.count <= 0) return null;
  // Only succeeded top-ups count as paid; waived/canceled and defaulted are
  // listed on their own (older rows without the counts: open vs. not open).
  const paid = topups.paid_count ?? Math.max(0, topups.count - topups.open_count);
  const waived = topups.waived_count ?? 0;
  const defaulted = topups.defaulted_count ?? 0;
  const riders = topups.count === 1 ? "Mitfahrer" : "Mitfahrern";
  const verb = paid === 1 ? "hat" : "haben";
  const parts = [`Für die Mehrkosten laut Beleg: ${paid} von ${topups.count} ${riders} ${verb} nachgezahlt.`];
  if (waived > 0) parts.push(waived === 1 ? "Eine Nachzahlung haben wir erlassen." : `${waived} Nachzahlungen haben wir erlassen.`);
  if (defaulted > 0) {
    parts.push(defaulted === 1 ? "Eine Nachzahlung ist nach der Frist noch offen." : `${defaulted} Nachzahlungen sind nach der Frist noch offen.`);
  }
  const now = (opts.now ?? new Date()).getTime();
  const deadlineAhead = !!topups.open_until && Date.parse(topups.open_until) > now;
  if (topups.open_count > 0) {
    if (topups.owed_cents > 0) {
      parts.push(
        `${formatEuro(topups.owed_cents)} bekommst du, sobald die Nachzahlungen da sind` +
          (deadlineAhead ? ` (Frist bis ${formatDeadline(topups.open_until!)}).` : "."),
      );
    }
    if (opts.advanceEnabled && topups.advanced_cents <= 0 && (deadlineAhead || !topups.open_until)) {
      parts.push("Zahlt jemand bis zur Frist nicht, zahlen wir dir den fehlenden Betrag bis zu unserer Servicegebühr für diese Fahrt vor.");
    }
  } else if (topups.owed_cents > 0) {
    parts.push(`${formatEuro(topups.owed_cents)} sind noch offen. Wir kümmern uns darum und melden uns bei dir.`);
  }
  if (topups.advanced_cents > 0) parts.push(`${formatEuro(topups.advanced_cents)} davon haben wir dir vorgestreckt.`);
  if (topups.transferred_cents > 0) parts.push(`Für die Mehrkosten ausgezahlt: ${formatEuro(topups.transferred_cents)}.`);
  return parts.join(" ");
}

/** Blocking notice in "Mein Konto" and before booking (D2.D5). */
export const TOPUP_OPEN_BOOKING_TEXT =
  "Für eine frühere Fahrt ist noch eine Nachzahlung offen. Bitte bezahl sie zuerst.";
