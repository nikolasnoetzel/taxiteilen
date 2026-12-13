// Pure helpers for "Mein Konto" (src/pages/Konto.tsx and src/components/konto/)
// and for the places that show a person to the rest of a ride (RideDetail,
// GroupChat). No React, no network: plain data in, plain data out.
import type { RouteWithPlaces } from "@/hooks/use-routes";
import type { MyAccountRow, MyPaymentRow } from "@/integrations/supabase/types";
import { EMAIL_CHANGE_CODE_LENGTH, normalizePhone, OPTIONAL_MAIL_LABELS, type OptionalMailLabel } from "@/lib/account";
import { formatPhoneDisplay } from "@/lib/format";
import { moneyOutcome, type MoneyOutcome } from "@/lib/money";
import { normalizeOtpInput } from "@/lib/otp";

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Same bounds as auth-signup (invalid_name below 2, cut at 80). */
export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 80;

/**
 * How a person appears to the others in a ride: first name and the initial
 * of the last name ("Anna Schmidt" → "Anna S.", "Anna-Lena von Berg" →
 * "Anna-Lena B."). A single word stays as it is; nothing → null.
 */
export function publicName(fullName: string | null | undefined): string | null {
  const words = String(fullName ?? "")
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return null;
  const first = words[0];
  if (words.length === 1) return first;
  const initial = Array.from(words[words.length - 1])[0]?.toLocaleUpperCase("de-DE");
  return initial && /\p{L}/u.test(initial) ? `${first} ${initial}.` : first;
}

/** The name as it will be saved (spaces tidied), and a German reason when it cannot be (error null: fine). */
export function checkName(raw: string): { name: string; error: string | null } {
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length < NAME_MIN_LENGTH) return { name, error: "Bitte gib deinen Vor- und Nachnamen ein." };
  if (name.length > NAME_MAX_LENGTH) {
    return { name, error: `Der Name darf höchstens ${NAME_MAX_LENGTH} Zeichen lang sein.` };
  }
  return { name, error: null };
}

// ---------------------------------------------------------------------------
// Phone numbers
// ---------------------------------------------------------------------------

/**
 * A stored number (E.164) for display: German mobile numbers as
 * "0171 1234567", German landlines split at the area code (formatPhoneDisplay),
 * foreign numbers as stored ("+436641234567").
 */
export function formatPersonalPhone(e164: string): string {
  const digits = e164.replace(/[^+\d]/g, "");
  if (!digits.startsWith("+49")) return e164;
  const national = digits.slice(3);
  // 015x, 016x, 017x: three digits after the 0 are the network prefix
  if (/^1[5-7]\d{7,}$/.test(national)) return `0${national.slice(0, 3)} ${national.slice(3)}`;
  return formatPhoneDisplay(digits);
}

export type PhoneInput =
  | { kind: "empty" }
  | { kind: "valid"; e164: string }
  | { kind: "invalid" };

/** What the phone field holds: nothing (remove the number), a usable number, or not a number. */
export function readPhoneInput(raw: string): PhoneInput {
  if (!raw.trim()) return { kind: "empty" };
  const e164 = normalizePhone(raw);
  return e164 ? { kind: "valid", e164 } : { kind: "invalid" };
}

// ---------------------------------------------------------------------------
// Profile updates (PostgREST)
// ---------------------------------------------------------------------------

export const INVALID_PHONE_TEXT =
  "Bitte gib eine gültige Handynummer ein, z. B. 0171 1234567 oder +49 171 1234567.";

/**
 * German text for a failed profile update. The phone trigger (migration
 * 20261213100000_account) raises 'invalid_phone' with SQLSTATE 22023.
 */
export function profileUpdateErrorText(error: { code?: string; message?: string } | null | undefined): string {
  if (error && (error.message?.includes("invalid_phone") || error.code === "22023")) return INVALID_PHONE_TEXT;
  return "Das hat gerade nicht geklappt. Bitte versuch es noch einmal.";
}

// ---------------------------------------------------------------------------
// Sign-in: e-mail change code, password change
// ---------------------------------------------------------------------------

/** Digits of the e-mail change code as typed or pasted ("Dein Code: 1234 5678"), at most 8. */
export function emailCodeDigits(raw: string): string {
  return normalizeOtpInput(raw).slice(0, EMAIL_CHANGE_CODE_LENGTH);
}

export const PASSWORD_MIN_LENGTH = 8;
/** bcrypt reads at most 72 bytes (account-password refuses longer ones). */
export const PASSWORD_MAX_BYTES = 72;

/** Why the new password cannot be sent yet, or null when it can. */
export function passwordChangeProblem(current: string, next: string, repeat: string): string | null {
  if (!current) return "Bitte gib dein aktuelles Passwort ein.";
  if (next.length < PASSWORD_MIN_LENGTH) return `Dein neues Passwort braucht mindestens ${PASSWORD_MIN_LENGTH} Zeichen.`;
  if (new TextEncoder().encode(next).length > PASSWORD_MAX_BYTES) return "Dein neues Passwort ist zu lang.";
  if (next !== repeat) return "Die neuen Passwörter stimmen nicht überein.";
  if (next === current) return "Das neue Passwort muss sich vom aktuellen unterscheiden.";
  return null;
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export interface PaymentEntry {
  paymentId: string;
  rideId: string;
  /** "Kiel" / "Hamburg Flughafen", null when the route is not known (inactive). */
  from: string | null;
  to: string | null;
  departureAt: string;
  amountCents: number;
  outcome: Exclude<MoneyOutcome, "none">;
  /** When the card was charged (falls back to when the payment started). */
  paidAt: string;
  refundedAt: string | null;
}

export const PAYMENT_OUTCOME_LABELS: Record<PaymentEntry["outcome"], string> = {
  paid: "Bezahlt",
  refunded: "Erstattet",
  kept: "Einbehalten",
  processing: "In Bearbeitung",
};

/** Rows per page of "Deine Zahlungen" (usePaymentHistory, "Mehr laden"). */
export const PAYMENTS_PAGE_SIZE = 20;

/**
 * The own payments (charged at least once) as list entries, in the order the
 * query returns them (newest charge first). Same money rule as the Dashboard
 * and RideDetail (moneyOutcome): nothing charged → no entry.
 */
export function paymentEntries(rows: readonly MyPaymentRow[], routes: ReadonlyMap<string, RouteWithPlaces>): PaymentEntry[] {
  const entries: PaymentEntry[] = [];
  for (const p of rows) {
    const group = p.ride_groups;
    if (!group || !p.memberships) continue;
    const outcome = moneyOutcome(p.memberships.status, p);
    if (outcome === "none") continue;
    const route = routes.get(group.route_id);
    const city = route?.city.name ?? null;
    const hub = route?.hub.name ?? null;
    entries.push({
      paymentId: p.id,
      rideId: group.id,
      from: group.direction === "to_hub" ? city : hub,
      to: group.direction === "to_hub" ? hub : city,
      departureAt: group.departure_at,
      amountCents: p.amount_cents,
      outcome,
      paidAt: p.paid_at ?? p.created_at,
      refundedAt: outcome === "refunded" ? p.refunded_at : null,
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// E-mail settings
// ---------------------------------------------------------------------------

/**
 * What each mail that can be switched off is, in the words of the
 * "Benachrichtigungen" section (one entry per OPTIONAL_MAIL_LABELS label).
 * No promise that flight mails come: they depend on flight data.
 */
export const OPTIONAL_MAIL_DESCRIPTIONS: Record<OptionalMailLabel, string> = {
  reminder_48h: "die Erinnerung zwei Tage vor der Abfahrt",
  unfilled_choice: "der Hinweis, wenn bei deiner angebotenen Fahrt noch niemand dabei ist",
  flight_delayed: "Hinweise zum Flug von Mitfahrenden, falls uns dazu Flugdaten vorliegen",
  flight_cancelled: "Hinweise zum Flug von Mitfahrenden, falls uns dazu Flugdaten vorliegen",
  witness_prompt: "die Bitte, kurz vor dem Ziel ein Foto vom Taxameter zu machen (Fahrten mit Abrechnung nach Beleg)",
};

/** Optional mails that exist only for receipt rides (listed once the receipt model is on). */
export const RECEIPT_ONLY_OPTIONAL_MAILS: readonly OptionalMailLabel[] = ["witness_prompt"];

/**
 * The descriptions above without repeats, in label order (the two flight mails
 * read the same). Receipt-ride mails only while the receipt model is on, so
 * the list never names a feature that is not there yet.
 */
export function optionalMailList(opts: { receiptRides?: boolean } = {}): string[] {
  const labels = OPTIONAL_MAIL_LABELS.filter((label) => opts.receiptRides || !RECEIPT_ONLY_OPTIONAL_MAILS.includes(label));
  return [...new Set(labels.map((label) => OPTIONAL_MAIL_DESCRIPTIONS[label]))];
}

/**
 * Whether the receipt-ride mails belong on the page: while the receipt model
 * is on, and also after it is switched off while one of the user's receipt
 * rides is still running (switching off only affects new rides; cron-settlement
 * keeps sending witness_prompt to those).
 */
export function receiptMailsApply(
  receiptModelEnabled: boolean,
  rides: ReadonlyArray<{ group: { settlement_model?: string | null; status: string } | null }> = [],
): boolean {
  return receiptModelEnabled || rides.some((r) =>
    r.group?.settlement_model === "receipt" && !["completed", "cancelled"].includes(r.group.status));
}

/**
 * The sentence under the list: what always comes. With receipt rides it names
 * the receipt mails too, including the initiator's reminder two days before the
 * ride (reminder_initiator_receipt, transactional: it reads like the
 * switchable reminder_48h but carries the receipt duty).
 */
export function alwaysSentMailText(opts: { receiptRides?: boolean } = {}): string {
  const base = "E-Mails zu Zahlung, Stornierung, Erstattung, Auszahlung und Änderungen an deiner Fahrt bekommst du immer, " +
    "weil du sie für deine Buchung brauchst.";
  if (!opts.receiptRides) return base;
  return `${base} Bietest du eine Fahrt mit Abrechnung nach Beleg an, bekommst du außerdem immer alle E-Mails zum Taxibeleg, ` +
    "auch die Erinnerung zwei Tage vor der Abfahrt.";
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

/** "Auszahlungen" only for people with a Connect account or a ride they offered. */
export function showPayoutSection(account: Pick<MyAccountRow, "has_connect_account" | "initiated_rides"> | null | undefined): boolean {
  return Boolean(account && (account.has_connect_account || account.initiated_rides > 0));
}

/** File name of "Meine Daten herunterladen", dated in German time. */
export function exportFileName(at: Date = new Date()): string {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
  return `taxiteilen-daten-${day}.json`;
}
