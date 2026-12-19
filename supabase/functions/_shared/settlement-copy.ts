// Rider-facing wording of the receipt rules that the app, the e-mails and the
// Stripe Checkout share, so every place says the same thing (AGB receipt-2:
// § 5 Abs. 3 and 8, § 8 Abs. 1, 3 and 6). Pure module (no Deno/Node APIs),
// unit-tested from src/test/settlement-copy.test.ts. Every number comes from
// the frozen terms of the ride or from policy.ts, never from the copy. A
// number and its unit are joined by a no-break space, like formatEuro does.
import { formatEuro } from "./pricing.ts";
import { CANCEL_CUTOFF_HOURS, NO_SHOW_WAIT_MAX_MINUTES, NO_SHOW_WAIT_MINUTES } from "./policy.ts";
import { maxTopup, type SettlementTerms } from "./settlement.ts";

/**
 * The limits a rules version 2 booking names (AGB § 4 Abs. 5, § 5 Abs. 3 and 8):
 * the Puffergrenze (up to this fare the upfront payment covers everything) and
 * the Höchstbetrag der Nachzahlung of this booking. Version 1 rides have no
 * top-up and therefore no limits (null).
 */
export interface TopupLimits {
  /** R_cap of the ride: the Puffergrenze */
  capFareCents: number;
  /** maxTopup(terms, persons): the most this booking is charged later */
  maxTopupCents: number;
}

/** The limits of a booking of `persons` from the frozen terms; null for version 1 rides. */
export function topupLimitsOf(terms: SettlementTerms, persons: number): TopupLimits | null {
  if (terms.rulesVersion !== 2 || terms.rMaxCents == null) return null;
  return { capFareCents: terms.rCapCents, maxTopupCents: maxTopup(terms, persons) };
}

/**
 * What a text knows about the top-up of a booking: the limits (rules version
 * 2), null when the ride has no top-up (rules version 1), undefined when the
 * limits could not be worked out. Then the copy names the limits without
 * numbers and never promises that nothing is charged later.
 */
export type TopupInfo = TopupLimits | null | undefined;

/** "Kostet das Taxi mehr als 192,00 €, zahlst du wie alle deinen Teil nach, höchstens 13,80 €." null without a possible top-up. */
export function topupSentence(limits: TopupInfo): string | null {
  if (limits === null) return null;
  if (limits === undefined) {
    return "Kostet das Taxi mehr als die Puffergrenze, zahlst du wie alle deinen Teil nach, " +
      "höchstens den Höchstbetrag der Nachzahlung, den wir dir bei der Buchung genannt haben.";
  }
  if (limits.maxTopupCents <= 0) return null;
  return (
    `Kostet das Taxi mehr als ${formatEuro(limits.capFareCents)}, zahlst du wie alle deinen Teil nach, ` +
    `höchstens ${formatEuro(limits.maxTopupCents)}.`
  );
}

/** "Kostet das Taxi mehr als 192,00 €, buchen wir höchstens 13,80 € nach." (booking confirmation) null without a possible top-up. */
export function topupLimitSentence(limits: TopupInfo): string | null {
  if (limits === null) return null;
  if (limits === undefined) {
    return "Kostet das Taxi mehr als die Puffergrenze, buchen wir höchstens den Höchstbetrag der Nachzahlung nach, " +
      "den wir dir bei der Buchung genannt haben.";
  }
  if (limits.maxTopupCents <= 0) return null;
  return `Kostet das Taxi mehr als ${formatEuro(limits.capFareCents)}, buchen wir höchstens ${formatEuro(limits.maxTopupCents)} nach.`;
}

/**
 * How a late cancellation or a no-show is introduced. Each lead ends where the
 * rule continues with "rechnen wir deinen Platz ...".
 */
export const SEAT_RULE_LEADS = {
  /** the rider can still cancel, but no longer for free (app, booking mail) */
  cancelNow: `Weniger als ${CANCEL_CUTOFF_HOURS} Stunden vor Abfahrt: Stornierst du jetzt,`,
  /** the free cancellation still runs (booking mail) */
  cancelLater: `Kostenlos stornieren kannst du bis ${CANCEL_CUTOFF_HOURS} Stunden vor Abfahrt. Stornierst du später,`,
  /** the late cancellation happened (mail) */
  cancelled: `Du hast weniger als ${CANCEL_CUTOFF_HOURS} Stunden vor Abfahrt storniert. Deshalb`,
  /** before the ride (mail when the ride is fixed) */
  noShowIf: "Erscheinst du nicht,",
  /** after the initiator marked the rider (mail) */
  noShowMarked: "Deshalb",
} as const;

export type SeatRuleLead = keyof typeof SEAT_RULE_LEADS;

/**
 * AGB § 8 Abs. 1 and 3: a seat cancelled less than 24 hours before departure,
 * and a no-show, is settled by the taxi receipt like a seat that rode along.
 * What the upfront payment does not need comes back; above the Puffergrenze a
 * top-up is possible up to the Höchstbetrag. Only a late cancellation gets the
 * resale sentence (§ 8 Abs. 3 does not apply to a no-show).
 */
export function seatRuleText(lead: SeatRuleLead, limits: TopupInfo): string {
  const noShow = lead === "noShowIf" || lead === "noShowMarked";
  const parts = [
    `${SEAT_RULE_LEADS[lead]} rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren.`,
    "Was von deiner Vorauszahlung nicht gebraucht wird, bekommst du zurück.",
  ];
  const topup = topupSentence(limits);
  if (topup) parts.push(topup);
  if (!noShow) parts.push("Wird dein Platz neu gebucht, bekommst du deinen Fahrtanteil zurück; die Servicegebühr bleibt bei uns.");
  return parts.join(" ");
}

/** AGB § 8 Abs. 6 for the rider: how long the group waits at the meeting point. */
export function riderWaitingText(): string {
  return (
    `Am Treffpunkt wartet die Gruppe ${NO_SHOW_WAIT_MINUTES} Minuten nach der Abfahrtszeit auf dich. ` +
    "Hast du bei einer Fahrt vom Flughafen deine Flugnummer eingetragen und landet dein Flug später, " +
    `endet die Wartezeit ${NO_SHOW_WAIT_MINUTES} Minuten nach der Landung, spätestens ${NO_SHOW_WAIT_MAX_MINUTES} Minuten nach der Abfahrtszeit.`
  );
}

/** AGB § 8 Abs. 6 for the initiator: when a rider may be marked as not shown up. */
export function noShowMarkRule(): string {
  return (
    `Als nicht erschienen gilt, wer nicht innerhalb von ${NO_SHOW_WAIT_MINUTES} Minuten nach der Abfahrtszeit am Treffpunkt ist. ` +
    "Hat die Person bei einer Fahrt vom Flughafen ihre Flugnummer eingetragen und landet ihr Flug später, " +
    `endet die Wartezeit ${NO_SHOW_WAIT_MINUTES} Minuten nach der Landung, spätestens ${NO_SHOW_WAIT_MAX_MINUTES} Minuten nach der Abfahrtszeit.`
  );
}
