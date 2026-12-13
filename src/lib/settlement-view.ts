// Texts and numbers for receipt rides (settlement_model = 'receipt'), spec F.
// Pure: no React, no Supabase. Every money figure comes from the canonical
// math in src/lib/settlement.ts (re-export of _shared/settlement.ts); this file
// only picks the inputs and words. Fixed-price rides never call into it.
import { formatEuro } from "@/lib/pricing";
import {
  countedFare,
  divRound,
  finalCharge,
  finalSeatShare,
  noReceiptAmount,
  settlementTerms,
  upfrontCharge,
  RECEIPT_TOTAL_MAX_CENTS,
  RECEIPT_TOTAL_MIN_CENTS,
  type SettlementTerms,
} from "@/lib/settlement";
import type {
  MembershipStatus,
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
  const base = settlementTerms(group.richtpreis_cents, group.seats_total, group.fee_pct, group.buffer_pct);
  return { ...base, seatShareCents: group.seat_price_cents, seatCapCents: group.seat_cap_cents };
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

/** Final charge and refund of one booking for a taxi fare F (shared part). */
export function outcomeAt(terms: SettlementTerms, persons: number, fareCents: number) {
  const today = upfrontCharge(terms, persons).amount_cents;
  const f = finalSeatShare(countedFare(fareCents, terms), terms.seats);
  const c = finalCharge({ amountCents: today, seatShareCents: f, persons, feePct: terms.feePct });
  return {
    fareCents,
    seatShareCents: f,
    payCents: c.final_share_cents + c.final_fee_cents,
    refundCents: c.settlement_refund_cents,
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
}

/** "So rechnen wir ab": rows at 0.8·R, R and R_cap (F.2). */
export function exampleRows(terms: SettlementTerms, persons: number): ExampleRow[] {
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
  const f = finalSeatShare(countedFare(fareCents, terms), terms.seats);
  return f * Math.max(otherPersons, 0);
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

export function bufferExplainer(initiatorName: string, bufferCents: number): string {
  return (
    `Der Richtpreis ist ein realistischer Taxipreis für diese Strecke. Nach der Fahrt lädt ${initiatorName} den Taxibeleg hoch, ` +
    `und der echte Preis wird gleichmäßig auf alle Plätze verteilt. Heute buchen wir ${formatEuro(bufferCents)} Puffer mit ab. ` +
    "Was vom Puffer nicht gebraucht wird, erstatten wir automatisch. Kostet das Taxi weniger als den Richtpreis, bekommst du sogar mehr zurück."
  );
}

/** PolicyNote, P2 dialog (F.9): cancelling less than 24 h before departure. */
export const RECEIPT_LATE_CANCEL_TEXT =
  "Weniger als 24 Stunden vor Abfahrt: Stornierst du jetzt, zahlst du deinen Anteil nach dem Taxibeleg plus Gebühr. " +
  "Den Puffer und was nicht gebraucht wird, bekommst du zurück. Wird dein Platz neu gebucht, bekommst du auch deinen Anteil zurück.";

export const RECEIPT_DUTY_LABEL = "Ich lasse mir eine Taxameter-Quittung geben und lade sie nach der Fahrt hoch.";

export const RECEIPT_MASKING_HINT =
  "Adressen, Kartennummer und Fahrername darfst du abdecken. Betrag, Datum, Uhrzeit und Taxi-Nummer müssen lesbar bleiben.";

export function noShowDialogText(name: string): string {
  return `${name} zahlt den Anteil nach dem Beleg.`;
}

export function createRideSummary(input: {
  from: string;
  to: string;
  richtpreisCents: number;
  seatShareCents: number;
  rCapCents: number;
}): string {
  return (
    `Richtpreis ${input.from} → ${input.to}: ${formatEuro(input.richtpreisCents)}. Anteil pro Platz: ${formatEuro(input.seatShareCents)}. ` +
    "So läuft die Abrechnung: Lass dir im Taxi eine Quittung vom Taxameter geben und fotografiere sie direkt nach der Fahrt in der App. " +
    "Wir verteilen den echten Preis auf alle Plätze. " +
    `Bis 10 % über dem Richtpreis (hier ${formatEuro(input.rCapCents)}) tragen die Mitfahrer ihren Teil mit. Darüber trägst du den Rest selbst. ` +
    "Tipp: Lass dir bei der Bestellung einen Festpreis nennen und trag ihn ein."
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
  /** persons of one typical rider booking for "bekommen je" (usually 1) */
  riderPersons?: number;
}): UploadPreview | null {
  const { terms, totalCents, tipCents, privateExtraCents } = input;
  if (totalCents <= 0 || tipCents < 0 || tipCents >= totalCents) return null;
  if (privateExtraCents < 0 || privateExtraCents >= totalCents - tipCents) return null;
  const shared = totalCents - tipCents - privateExtraCents;
  const counted = countedFare(shared, terms);
  const f = finalSeatShare(counted, terms.seats);
  const persons = input.riderPersons ?? 1;
  const rider = outcomeAt(terms, persons, shared);
  return {
    sharedCents: shared,
    countedCents: counted,
    seatShareCents: f,
    payoutCents: f * Math.max(input.otherPersons, 0),
    riderRefundCents: rider.refundCents,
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
}

export function uploadPreviewText(p: UploadPreview): string {
  const distributed = p.countedCents < p.sharedCents
    ? `Verteilt werden ${formatEuro(p.countedCents)} (Beleg ${formatEuro(p.sharedCents)}, den Rest trägst du). `
    : `Verteilt werden ${formatEuro(p.sharedCents)}. `;
  return (
    distributed +
    `Pro Platz ${formatEuro(p.seatShareCents)}. ` +
    `Du bekommst voraussichtlich ${formatEuro(p.payoutCents)}. Deine Mitfahrer bekommen je ${formatEuro(p.riderRefundCents)} zurück.`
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
}): string[] {
  const out: string[] = [];
  if (input.fareLowCents && input.sharedCents < divRound(input.fareLowCents * 8, 10)) {
    out.push("Das ist deutlich weniger als sonst auf dieser Strecke. Stimmt der Betrag?");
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
  return `${weekday}, ${day}, ${time}`;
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
  open_objections: { id: string; reason_code: ObjectionReasonCode; created_at: string; respond_until: string; responded: boolean }[];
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
        (input.backstopAt ? ` Was dir zusteht, kommt spätestens nach dem ${formatDay(input.backstopAt).replace(/^[^,]+, /, "")} automatisch zurück.` : "")
      );
    case "executing":
      return "Wird gerade abgerechnet.";
    case "settled": {
      const cents = input.refundedCents ?? 0;
      if (cents <= 0) return "Abgerechnet. Vom Puffer wurde alles gebraucht, es kommt nichts zurück.";
      // Only a refund Stripe confirmed (or one we paid by hand) is "zurück".
      if (input.refundStatus === "succeeded" || input.refundStatus === "manual_paid") {
        return `Abgerechnet. ${formatEuro(cents)} sind zurück auf deiner Karte (5 bis 10 Werktage).`;
      }
      if (input.refundStatus === "failed" || input.refundStatus === "canceled" || input.refundStatus === "blocked_chargeback") {
        return `Abgerechnet. Deine Erstattung über ${formatEuro(cents)} verzögert sich. Wir kümmern uns darum und melden uns bei dir.`;
      }
      return `Abgerechnet. ${formatEuro(cents)} sind auf dem Weg zurück auf deine Karte (5 bis 10 Werktage).`;
    }
    default:
      return null;
  }
}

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
}): string | null {
  const euro = (c: number | null | undefined) => (c == null ? "" : formatEuro(c));
  const capped = input.countedCents != null && input.sharedCents != null && input.countedCents < input.sharedCents;
  const status = input.noReceiptHold ? "no_receipt_hold" : input.status;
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
        (capped ? " Über der Obergrenze trägst du den Rest." : "") +
        " Wir prüfen ihn." +
        (input.expectedPayoutCents != null ? ` Voraussichtliche Auszahlung: ${euro(input.expectedPayoutCents)}` : "") +
        // formatDay already ends with a dot ("Mi, 16.12.")
        (input.expectedPayoutCents != null && input.settleDueAt ? `, frühestens am ${formatDay(input.settleDueAt)}` : input.expectedPayoutCents != null ? "." : "")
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
          ? `Freigegeben: ${euro(input.countedCents)} (Beleg ${euro(input.sharedCents)}, über der Obergrenze trägst du den Rest).`
          : `Freigegeben: ${euro(input.sharedCents)}.`) +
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

/** Settled when the payment carries final amounts and the refund is through (or nothing to refund). */
export function isSettledPayment(p: ReceiptPaymentFields | null | undefined): boolean {
  if (!p || p.final_share_cents == null) return false;
  const st = p.settlement_refund_status;
  return st === "succeeded" || st === "manual_paid" || st === "not_needed_chargeback" || st === "not_needed_refunded" ||
    (p.settlement_refund_cents ?? 0) === 0;
}

/** "47,44 € gezahlt, 12,94 € zurück" */
export function settledMoneyText(p: ReceiptPaymentFields): string {
  const back = p.settlement_refund_cents ?? 0;
  return back > 0
    ? `${formatEuro(p.amount_cents)} gezahlt, ${formatEuro(back)} zurück`
    : `${formatEuro(p.amount_cents)} gezahlt`;
}

/** "Deine letzte Buchung" for a late cancel or no-show on a receipt ride (F.9). */
export function receiptPastBookingText(membership: MembershipStatus, p: ReceiptPaymentFields | null): string | null {
  if (membership !== "cancelled_late" && membership !== "no_show") return null;
  if (p && p.final_share_cents != null) {
    const paid = (p.final_share_cents ?? 0) + (p.final_fee_cents ?? 0);
    return `Gezahlt ${formatEuro(paid)}, ${formatEuro(p.settlement_refund_cents ?? 0)} erstattet.`;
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
    default:
      return null;
  }
}

/** Departed rides with an open settlement stay in "Bevorstehend" (F.8). */
export function settlementStillOpen(status: SettlementStatus | null | undefined): boolean {
  return !!status && ACTIVE_SETTLEMENT_STATUSES.includes(status);
}
