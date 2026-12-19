// Transactional ride emails, delivered through the pgmq queue
// (process-email-queue drains 'transactional_emails' via Resend; the sender
// address is server config — EMAIL_FROM — never part of the payload).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { fareShareLineName, formatEuro, serviceFeeLineName } from "./pricing.ts";
import { termsLabel, termsUrl } from "./terms-pages.ts";
import { siteUrl, supportEmail } from "./config.ts";
import { PAYOUT_DELAY_HOURS, STRIKES_UNTIL_BLOCKED } from "./policy.ts";
import { EMAIL_CHANGE_CODE_TTL_MINUTES, isOptionalMail, maskEmail, shouldSendMail } from "./account.ts";
import { riderWaitingText, seatRuleText, type TopupInfo, topupLimitSentence } from "./settlement-copy.ts";
import {
  type Block,
  both,
  button,
  codeBox,
  type Fact,
  fine,
  link as inlineLink,
  linkLine,
  note,
  para,
  type Rendered,
  renderMail,
  type Rich,
  strong,
  t,
  type Tone,
  tripCard,
} from "./email-layout.ts";

export { esc, type Rendered } from "./email-layout.ts";

/**
 * Plain-text form of a user-chosen name (profiles.full_name is free text) for
 * subjects and text bodies: no control/format characters (line breaks, bidi
 * overrides), whitespace collapsed, bounded length. HTML still needs esc().
 */
export function cleanName(value: string | null | undefined, max = 40): string {
  const flat = String(value ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : flat;
}

/**
 * How long the signup/recovery links stay valid, as German text. GoTrue checks
 * both link types against the same setting (Auth → Email → "Email OTP
 * Expiration", mailer.otp_exp, default 3600 s). If the project setting is
 * changed, set the function secret AUTH_LINK_TTL_SECONDS to the same value.
 */
export function authLinkValidity(): string {
  const seconds = Number(Deno.env.get("AUTH_LINK_TTL_SECONDS")) || 3600;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes % 60 === 0) return minutes === 60 ? "eine Stunde" : `${minutes / 60} Stunden`;
  return `${minutes} Minuten`;
}

/**
 * The one-time code of an account mail (generateLink's email_otp), or null
 * when it is missing or not 6–10 digits — the mail then carries the link only.
 */
function authCode(code: string | null | undefined): string | null {
  return typeof code === "string" && /^\d{6,10}$/.test(code) ? code : null;
}

// Footer lines: why the person gets the mail.
const WHY = {
  rider: "Du bekommst diese E-Mail, weil du diese Fahrt bei TaxiTeilen gebucht hast.",
  initiator: "Du bekommst diese E-Mail, weil du diese Fahrt bei TaxiTeilen anbietest.",
  payout: "Du bekommst diese E-Mail, weil du bei TaxiTeilen Fahrten anbietest.",
  member: "Du bekommst diese E-Mail, weil du an dieser Fahrt bei TaxiTeilen beteiligt bist.",
  reporter: "Du bekommst diese E-Mail, weil du zu dieser Fahrt ein Problem gemeldet hast.",
  signup: "Du bekommst diese E-Mail, weil diese Adresse bei TaxiTeilen für eine Registrierung angegeben wurde.",
  reset: "Du bekommst diese E-Mail, weil für diese Adresse bei TaxiTeilen ein neues Passwort angefordert wurde.",
  emailChange: "Du bekommst diese E-Mail, weil diese Adresse bei TaxiTeilen als neue E-Mail-Adresse für ein Konto angegeben wurde.",
  account: "Du bekommst diese E-Mail, weil du ein Konto bei TaxiTeilen hast.",
} as const;

/** Under optional mails (OPTIONAL_MAIL_LABELS): where to switch them off. */
function optOutLine(): Block {
  const url = `${siteUrl()}/konto`;
  return linkLine(both(
    t`Erinnerungen und Hinweise wie diese kannst du unter ${inlineLink("Mein Konto", url)} abschalten.`,
    t`Erinnerungen und Hinweise wie diese kannst du unter Mein Konto abschalten:\n${url}`,
  ));
}

export interface RideEmailContext {
  routeName: string;      // "Kiel → Hamburg Airport"
  departureLabel: string; // "Mo., 14. Juli, 06:30 Uhr"
  rideUrl: string;
}

export function rideUrl(groupId: string): string {
  return `${siteUrl()}/fahrt/${groupId}`;
}

/** Admin decisions on a dispute (resolve-dispute, P7/P8). */
export type DisputeResolution = "resolved_refund" | "resolved_payout" | "resolved_dissolve";

/**
 * Where the initiator's payout stands after a refund/payout decision
 * (resolve-dispute). Deliberately without an amount: before departure riders
 * can still join or cancel, and cron-payout skips shares that must be
 * refunded. payout_sent names the amount that was actually transferred.
 * - paused: another report on the ride is still open
 * - before_departure: the ride has not departed yet, the normal payout applies
 * - none: departed, no shares left to pay out
 * - scheduled: departed, the payout date (48 h after departure) is still ahead
 * - due: the payout date has passed, cron-payout transfers on its next run
 * - receipt: a ride settled by taxi receipt; the payout comes with the
 *   execution of the settlement after the receipt review (§ 6 Abs. 10,
 *   § 7 Abs. 3), not 48 hours after departure
 */
export type DisputePayoutState = "paused" | "before_departure" | "none" | "scheduled" | "due" | "receipt";

/** The rule of § 9 Abs. 3 a decision applies: a dissolve, b refund to the reporter, c the settlement continues. */
export type DisputeRule = "a" | "b" | "c";

/** The staff decision behind a decision on a report (§ 9 Abs. 3, § 11 Abs. 7). */
export interface DisputeDecisionInfo {
  /** the staff member's written reason; required for reports by a person */
  note?: string | null;
  /** the rule of § 9 Abs. 3; null when § 9 does not apply (a card chargeback) */
  rule?: DisputeRule | null;
}

/** What a dispute decision means for the initiator (resolve-dispute). */
export interface DisputeInitiatorInfo extends DisputeDecisionInfo {
  /** resolved_refund: the reporter's share that is refunded instead of paid out. */
  withheldCents: number;
  /** resolved_refund / resolved_payout: where the payout stands now. */
  payout: DisputePayoutState;
  /** resolved_dissolve: a warning (§ 12 Abs. 1 Buchstabe b) was recorded for the initiator; its own mail (warning_issued) has the details. */
  strike: boolean;
}

const DISPUTE_RULE_TEXT: Record<DisputeRule, string> = {
  a: "Hat die Fahrt nicht stattgefunden oder ist der Initiator nicht erschienen, wird die Fahrt aufgelöst. Alle Mitfahrenden erhalten ihre Zahlung vollständig zurück.",
  b: "Wurde ein Mitfahrender zu Unrecht als nicht erschienen markiert, wird die Markierung aufgehoben. Wurde er ohne eigenes Verschulden nicht mitgenommen, erhält er seine Zahlung vollständig zurück.",
  c: "In allen anderen Fällen wird die Abrechnung nach § 5 und § 6 der AGB fortgesetzt.",
};

/** Reason, rule, who decided and the objection (§ 9 Abs. 3, § 11 Abs. 7 and 8) for both decision mails. */
function disputeDecisionBlocks(info: DisputeDecisionInfo): Block[] {
  const blocks: Block[] = [];
  const reason = cleanName(info.note ?? "", 1000);
  if (reason) blocks.push(para(t`Begründung: ${reason}`));
  if (info.rule) blocks.push(para(t`Grundlage ist § 9 Abs. 3 Buchstabe ${info.rule} der AGB: ${DISPUTE_RULE_TEXT[info.rule]}`));
  blocks.push(para(t`Diese Entscheidung hat ein Mitarbeiter von TaxiTeilen getroffen.`));
  blocks.push(fine(objectionRight()));
  return blocks;
}

/** The ride card of a mail: route, date and time, plus the facts the mail is about. */
function trip(ctx: RideEmailContext, extra: Fact[] = []): Block {
  return tripCard(ctx.routeName, ctx.departureLabel, extra);
}

/** A free-text field (meeting point) on one line; HTML escaping still happens on output. */
function oneLine(value: string): string {
  return cleanName(value, 300);
}

export const templates = {
  /**
   * `freeCancel`: whether cancelling is still free now (policy.ts
   * isFreeCancellation). Joining is open until 1 h before departure, so a
   * late booking gets the same under-24-hours line as the ride page
   * (PolicyNote) instead of a free window it never had.
   */
  join_confirmed(ctx: RideEmailContext, amountCents: number, freeCancel = true): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Du bist dabei: ${ctx.routeName}`,
      preheader: `Deine Zahlung über ${amount} ist eingegangen, dein Platz ist reserviert.`,
      kicker: { label: "Platz reserviert", tone: "success" },
      headline: "Du bist dabei!",
      blocks: [
        para(t`Deine Zahlung über ${strong(amount)} ist eingegangen. Dein Platz für diese Fahrt ist reserviert.`),
        trip(ctx, [{ label: "Bezahlt", value: amount }]),
        freeCancel
          ? note(t`Kostenlos stornieren kannst du bis 24\u00A0Stunden vor Abfahrt. Danach wird der Betrag einbehalten.`)
          : note(t`Weniger als 24\u00A0Stunden bis zur Abfahrt. Bei Stornierung wird der Betrag einbehalten.`),
        button("Zur Fahrt", ctx.rideUrl),
      ],
      reason: WHY.rider,
    });
  },

  new_rider(ctx: RideEmailContext, rawRiderName: string, seatsLeft: number): Rendered {
    const riderName = cleanName(rawRiderName) || "Ein Mitfahrer";
    const seats = seatsLeft > 0
      ? `Es ${seatsLeft === 1 ? "ist noch 1 Platz" : `sind noch ${seatsLeft} Plätze`} frei.`
      : `Die Fahrt ist damit voll besetzt.`;
    return renderMail({
      subject: `${riderName} fährt mit (${ctx.routeName})`,
      preheader: `${riderName} hat sich deiner Fahrt angeschlossen. ${seats}`,
      kicker: { label: "Neue Buchung", tone: "success" },
      headline: `${riderName} fährt mit`,
      blocks: [
        para(t`${strong(riderName)} hat sich deiner Fahrt angeschlossen. ${seats}`),
        trip(ctx, [{ label: "Plätze", value: seatsLeft > 0 ? `${seatsLeft} frei` : "Voll besetzt" }]),
        button("Zur Fahrt", ctx.rideUrl),
      ],
      reason: WHY.initiator,
    });
  },

  ride_locked_rider(ctx: RideEmailContext, meetingPoint: string | null): Rendered {
    const meeting = meetingPoint ? oneLine(meetingPoint) : "";
    return renderMail({
      subject: `Fahrt ist fix: ${ctx.routeName}`,
      preheader: `Deine Fahrt am ${ctx.departureLabel} ist jetzt verbindlich. Bitte sei pünktlich.`,
      kicker: { label: "Fahrt bestätigt", tone: "success" },
      headline: "Deine Fahrt ist fix",
      blocks: [
        para(t`Deine Fahrt ist jetzt verbindlich.`),
        trip(ctx, meeting ? [{ label: "Treffpunkt", value: meeting, wide: true }] : []),
        note(t`Bitte sei pünktlich. Bei Nichterscheinen wird dein Beitrag einbehalten.`),
        button("Details & Gruppenchat", ctx.rideUrl),
      ],
      reason: WHY.rider,
    });
  },

  ride_locked_initiator(ctx: RideEmailContext, riders: number, expectedPayoutCents: number): Rendered {
    const payout = formatEuro(expectedPayoutCents);
    const verb = riders === 1 ? "ist" : "sind";
    return renderMail({
      subject: `Fahrt ist fix: ${ctx.routeName} (${riders} Mitfahrer)`,
      preheader: `${riders} Mitfahrer ${verb} verbindlich dabei. Denk daran, das Taxi vorzubestellen.`,
      kicker: { label: "Fahrt bestätigt", tone: "success" },
      headline: "Deine Fahrt ist fix",
      blocks: [
        para(t`${strong(`${riders} Mitfahrer`)} ${verb} verbindlich dabei. Nach der Fahrt erhältst du voraussichtlich ${strong(payout)} (Auszahlung ca. 48\u00A0Stunden nach Abfahrt).`),
        trip(ctx, [{ label: "Mitfahrer", value: riders }, { label: "Voraussichtliche Auszahlung", value: payout, wide: true }]),
        note(t`Denk daran, das Taxi telefonisch vorzubestellen. Empfehlungen findest du auf der Fahrtseite.`, { label: "Nächster Schritt" }),
        button("Zur Fahrt", ctx.rideUrl),
      ],
      reason: WHY.initiator,
    });
  },

  reminder(ctx: RideEmailContext): Rendered {
    return renderMail({
      subject: `Bald geht's los: ${ctx.routeName}`,
      preheader: `Deine Fahrt startet am ${ctx.departureLabel}.`,
      kicker: { label: "Erinnerung", tone: "neutral" },
      headline: "Bald geht’s los",
      blocks: [
        para(t`Deine Fahrt startet am ${strong(ctx.departureLabel)}.`),
        trip(ctx),
        note(t`Kostenlos stornieren kannst du nur noch bis 24\u00A0Stunden vor Abfahrt.`),
        button("Zur Fahrt", ctx.rideUrl),
        optOutLine(),
      ],
      reason: WHY.member,
    });
  },

  cancelled_free(ctx: RideEmailContext, amountCents: number): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Storno bestätigt: ${ctx.routeName}`,
      preheader: `Deine Rückerstattung über ${amount} ist unterwegs.`,
      kicker: { label: "Kostenlos storniert", tone: "success" },
      headline: "Storno bestätigt",
      blocks: [
        para(t`Deine Teilnahme an dieser Fahrt wurde storniert.`),
        trip(ctx, [{ label: "Rückerstattung", value: amount }]),
        para(t`Die Rückerstattung über ${strong(amount)} ist unterwegs und erscheint je nach Bank innerhalb von 5–10\u00A0Werktagen.`),
      ],
      reason: WHY.rider,
    });
  },

  cancelled_late(ctx: RideEmailContext, amountCents: number): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Storno erhalten: ${ctx.routeName}`,
      preheader: `Weniger als 24 Stunden vor Abfahrt storniert: Der Betrag von ${amount} wird einbehalten.`,
      kicker: { label: "Storniert", tone: "warning" },
      headline: "Storno erhalten",
      blocks: [
        para(t`Deine Teilnahme an dieser Fahrt wurde storniert.`),
        trip(ctx, [{ label: "Einbehalten", value: amount }]),
        para(t`Da die Stornierung weniger als 24\u00A0Stunden vor Abfahrt erfolgt ist, wird der Betrag von ${strong(amount)} gemäß unserer Stornoregeln einbehalten.`),
      ],
      reason: WHY.rider,
    });
  },

  seat_freed(ctx: RideEmailContext, rawRiderName: string): Rendered {
    const riderName = cleanName(rawRiderName) || "Ein Mitfahrer";
    return renderMail({
      subject: `Platz frei geworden: ${ctx.routeName}`,
      preheader: `${riderName} hat die Fahrt verlassen. Der Platz ist wieder frei.`,
      kicker: { label: "Platz frei", tone: "neutral" },
      headline: "Ein Platz ist wieder frei",
      blocks: [
        para(t`${strong(riderName)} hat die Fahrt verlassen. Der Platz ist wieder frei.`),
        trip(ctx),
        button("Zur Fahrt", ctx.rideUrl),
      ],
      reason: WHY.initiator,
    });
  },

  ride_dissolved(ctx: RideEmailContext, amountCents: number | null): Rendered {
    const amount = amountCents ? formatEuro(amountCents) : null;
    return renderMail({
      subject: `Fahrt abgesagt: ${ctx.routeName}`,
      preheader: amount
        ? `Dein Beitrag von ${amount} wird vollständig zurückerstattet.`
        : `Schau gern nach einer anderen Fahrt auf derselben Strecke.`,
      kicker: { label: "Abgesagt", tone: "danger" },
      headline: "Fahrt abgesagt",
      blocks: [
        para(t`Die Fahrt wurde leider abgesagt.`),
        trip(ctx, amount ? [{ label: "Rückerstattung", value: amount }] : []),
        ...(amount ? [para(t`Dein Beitrag von ${strong(amount)} wird vollständig zurückerstattet (5–10\u00A0Werktage).`)] : []),
        para(t`Schau gern nach einer anderen Fahrt auf derselben Strecke.`),
        button("Fahrten ansehen", siteUrl()),
      ],
      reason: WHY.member,
    });
  },

  takeover_offer(ctx: RideEmailContext, deadlineLabel: string): Rendered {
    return renderMail({
      subject: `Initiator gesucht: ${ctx.routeName}`,
      preheader: `Der Initiator hat abgesagt. Du kannst die Fahrt bis ${deadlineLabel} übernehmen.`,
      kicker: { label: "Initiator gesucht", tone: "warning" },
      headline: "Übernimmst du die Fahrt?",
      blocks: [
        para(t`Der Initiator deiner Fahrt hat abgesagt.`),
        trip(ctx, [{ label: "Übernahme möglich bis", value: deadlineLabel, wide: true }]),
        para(t`Du kannst die Fahrt als neue:r Initiator:in übernehmen (du bestellst das Taxi, zahlst den Fahrer und erhältst die Anteile der Mitfahrer). Dein eigener Beitrag wird dir dafür zurückerstattet.`),
        note(t`Übernimmt bis ${strong(deadlineLabel)} niemand, wird die Fahrt aufgelöst und alle Beiträge werden vollständig erstattet.`),
        button("Fahrt übernehmen", ctx.rideUrl),
      ],
      reason: WHY.rider,
    });
  },

  payout_sent(ctx: RideEmailContext, amountCents: number): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Auszahlung unterwegs: ${amount}`,
      preheader: `Wir haben ${amount} an dein Konto überwiesen.`,
      kicker: { label: "Auszahlung", tone: "success" },
      headline: "Deine Auszahlung ist unterwegs",
      blocks: [
        para(t`Für deine Fahrt haben wir ${strong(amount)} an dein Konto überwiesen.`),
        trip(ctx, [{ label: "Überwiesen", value: amount, wide: true, big: true }]),
        para(t`Stripe gibt das Geld frei, sobald die Zahlungen deiner Mitfahrer dort verbucht sind (bis zu 7 Tage nach der Buchung), und zahlt es dann automatisch auf dein Bankkonto aus.`),
      ],
      reason: WHY.payout,
    });
  },

  no_show_marked(ctx: RideEmailContext, amountCents: number): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Nichterscheinen vermerkt: ${ctx.routeName}`,
      preheader: `Stimmt das nicht? Melde dich innerhalb von 48 Stunden nach Abfahrt.`,
      kicker: { label: "Beitrag einbehalten", tone: "warning" },
      headline: "Nichterscheinen vermerkt",
      blocks: [
        para(t`Der Initiator hat vermerkt, dass du bei dieser Fahrt nicht erschienen bist. Dein Beitrag von ${strong(amount)} wird gemäß Stornoregeln einbehalten.`),
        trip(ctx, [{ label: "Einbehalten", value: amount }]),
        note(t`Dann melde dich innerhalb von 48\u00A0Stunden nach Abfahrt über die Fahrtseite (Problem melden).`, { label: "Stimmt das nicht?" }),
        button("Problem melden", ctx.rideUrl),
      ],
      reason: WHY.rider,
    });
  },

  unfilled_choice(ctx: RideEmailContext): Rendered {
    return renderMail({
      subject: `Noch keine Mitfahrer: ${ctx.routeName}`,
      preheader: `Du kannst die Fahrt kostenlos absagen oder offen lassen.`,
      kicker: { label: "Deine Fahrt", tone: "neutral" },
      headline: "Noch keine Mitfahrer",
      blocks: [
        para(t`Für deine Fahrt hat sich bislang niemand angemeldet.`),
        trip(ctx),
        para(t`Du kannst die Fahrt kostenlos absagen oder sie offen lassen. Vielleicht springt noch jemand kurzfristig auf. Ohne Mitfahrer entstehen dir keinerlei Kosten oder Pflichten.`),
        button("Fahrt verwalten", ctx.rideUrl),
        optOutLine(),
      ],
      reason: WHY.initiator,
    });
  },

  payout_blocked(ctx: RideEmailContext, amountCents: number): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Auszahlung wartet auf dich: ${ctx.routeName}`,
      preheader: `${amount} liegen bereit. Bitte vervollständige dein Stripe-Konto.`,
      kicker: { label: "Aktion nötig", tone: "warning" },
      headline: "Deine Auszahlung wartet",
      blocks: [
        para(t`Für deine Fahrt liegen ${strong(amount)} zur Auszahlung bereit, aber dein Auszahlungskonto ist nicht (mehr) vollständig eingerichtet.`),
        trip(ctx, [{ label: "Zur Auszahlung bereit", value: amount, wide: true }]),
        para(t`Bitte vervollständige dein Stripe-Konto im Dashboard, dann zahlen wir automatisch aus.`),
        button("Zahlungsempfang prüfen", `${siteUrl()}/dashboard`),
      ],
      reason: WHY.payout,
    });
  },

  dispute_opened(ctx: RideEmailContext): Rendered {
    return renderMail({
      subject: `Problem gemeldet: ${ctx.routeName}`,
      preheader: `Die Auszahlung ist pausiert, bis wir den Fall geprüft haben.`,
      kicker: { label: "Meldung eingegangen", tone: "warning" },
      headline: "Problem gemeldet",
      blocks: [
        para(t`Für diese Fahrt wurde ein Problem gemeldet. Die Auszahlung ist pausiert, bis wir den Fall geprüft haben.`),
        trip(ctx),
        para(t`Wir melden uns, sobald es eine Entscheidung gibt.`),
      ],
      reason: WHY.member,
    });
  },

  // ----- dispute decisions (resolve-dispute) -----
  // refundedCents: what this decision refunds to the reporter (amount incl. fee).
  dispute_resolved_reporter(ctx: RideEmailContext, resolution: DisputeResolution, refundedCents: number, info: DisputeDecisionInfo = {}): Rendered {
    const amount = formatEuro(refundedCents);
    const checked = t`Wir haben deine Meldung zur Fahrt geprüft`;
    let lines: Rich[];
    let extra: Fact[] = [];
    let preheader: string;
    let kicker: { label: string; tone: Tone };
    if (resolution === "resolved_refund" && refundedCents > 0) {
      lines = [
        t`${checked} und erstatten dir deinen Beitrag von ${strong(amount)} vollständig.`,
        t`Die Rückerstattung erscheint je nach Bank innerhalb von 5–10\u00A0Werktagen.`,
      ];
      extra = [{ label: "Rückerstattung", value: amount }];
      preheader = `Wir erstatten dir deinen Beitrag von ${amount} vollständig.`;
      kicker = { label: "Rückerstattung", tone: "success" };
    } else if (resolution === "resolved_refund") {
      lines = [
        t`${checked} und zu deinen Gunsten entschieden.`,
        t`Eine Zahlung von dir, die wir erstatten könnten, ist für diese Fahrt nicht mehr offen.`,
      ];
      preheader = `Wir haben zu deinen Gunsten entschieden.`;
      kicker = { label: "Zu deinen Gunsten entschieden", tone: "success" };
    } else if (resolution === "resolved_dissolve") {
      lines = [
        t`${checked} und die Fahrt aufgelöst.`,
        refundedCents > 0
          ? t`Alle Beiträge werden vollständig erstattet. Deine Rückerstattung über ${strong(amount)} erscheint je nach Bank innerhalb von 5–10\u00A0Werktagen.`
          : t`Alle Beiträge der Gruppe werden vollständig erstattet.`,
      ];
      if (refundedCents > 0) extra = [{ label: "Rückerstattung", value: amount }];
      preheader = `Wir haben die Fahrt aufgelöst. Alle Beiträge werden vollständig erstattet.`;
      kicker = { label: "Fahrt aufgelöst", tone: "neutral" };
    } else {
      lines = [
        t`${checked}.`,
        t`Die Abrechnung der Fahrt bleibt unverändert. Eine Erstattung ist nicht vorgesehen.`,
      ];
      preheader = `Die Abrechnung der Fahrt bleibt unverändert.`;
      kicker = { label: "Meldung geprüft", tone: "neutral" };
    }
    return renderMail({
      subject: `Entscheidung zu deiner Meldung: ${ctx.routeName}`,
      preheader,
      kicker,
      headline: "Entscheidung zu deiner Meldung",
      blocks: [
        para(lines[0]),
        trip(ctx, extra),
        ...lines.slice(1).map(para),
        ...disputeDecisionBlocks(info),
        para(t`Danke, dass du uns Bescheid gegeben hast.`),
        button("Zur Fahrt", ctx.rideUrl),
      ],
      reason: WHY.reporter,
    });
  },

  dispute_resolved_initiator(ctx: RideEmailContext, resolution: DisputeResolution, info: DisputeInitiatorInfo): Rendered {
    const lines: Rich[] = [];
    const extra: Fact[] = [];
    let strike: Rich | null = null;
    let preheader: string;

    if (resolution === "resolved_dissolve") {
      lines.push(t`Wir haben die Fahrt deshalb aufgelöst: Alle Mitfahrer erhalten ihren Beitrag vollständig zurück, eine Auszahlung an dich gibt es für diese Fahrt nicht.`);
      preheader = `Wir haben die Fahrt aufgelöst. Alle Mitfahrer erhalten ihren Beitrag vollständig zurück.`;
      if (info.strike) {
        strike = t`Nach unserer Prüfung ist die Fahrt ausgefallen, weil du als Initiator nicht erschienen bist. Dafür erhältst du eine Verwarnung. Die Einzelheiten und wie du widersprechen kannst, schicken wir dir in einer eigenen E-Mail.`;
      }
    } else {
      if (resolution === "resolved_payout") {
        lines.push(t`An der Abrechnung der Fahrt ändert sich nichts.`);
        preheader = `An der Abrechnung der Fahrt ändert sich nichts.`;
      } else if (info.withheldCents > 0) {
        const withheld = formatEuro(info.withheldCents);
        lines.push(t`Wir erstatten der meldenden Person ihren Beitrag. Ihr Anteil von ${strong(withheld)} wird deshalb nicht an dich ausgezahlt.`);
        extra.push({ label: "Nicht ausgezahlt", value: withheld });
        preheader = `Wir erstatten der meldenden Person ihren Beitrag von ${withheld}.`;
      } else {
        lines.push(t`Wir haben zugunsten der meldenden Person entschieden; an deiner Auszahlung ändert das nichts.`);
        preheader = `An deiner Auszahlung ändert die Entscheidung nichts.`;
      }
      const confirmation = `Sobald das Geld unterwegs ist, bekommst du von uns eine Bestätigung mit dem Betrag.`;
      const payoutLine: Record<DisputePayoutState, Rich> = {
        paused: t`Zu deiner Fahrt ist noch eine weitere Meldung offen. Die Auszahlung bleibt pausiert, bis wir auch diese geprüft haben. Wir melden uns wieder per E-Mail.`,
        before_departure: t`Für die Auszahlung gilt der normale Ablauf: Etwa ${PAYOUT_DELAY_HOURS}\u00A0Stunden nach Abfahrt überweisen wir dir die Anteile deiner Mitfahrer automatisch.`,
        none: t`Da keine Anteile mehr offen sind, gibt es für diese Fahrt keine Auszahlung.`,
        scheduled: t`Die Auszahlung ist freigegeben: Wir überweisen dir die Anteile deiner Mitfahrer wie geplant etwa ${PAYOUT_DELAY_HOURS}\u00A0Stunden nach Abfahrt. ${confirmation}`,
        due: t`Die Auszahlung ist wieder freigegeben: Wir überweisen dir die Anteile deiner Mitfahrer in Kürze automatisch. ${confirmation}`,
        receipt: t`Die Auszahlung der Anteile, die dir zustehen, folgt, sobald wir den Taxibeleg geprüft und die Abrechnung ausgeführt haben, in der Regel spätestens 14 Tage nach der Abfahrt (§ 7 Abs. 3 der AGB). ${confirmation}`,
      };
      lines.push(payoutLine[info.payout]);
    }

    return renderMail({
      subject: `Entscheidung zur Meldung: ${ctx.routeName}`,
      preheader,
      kicker: resolution === "resolved_dissolve"
        ? { label: "Fahrt aufgelöst", tone: "danger" }
        : resolution === "resolved_payout"
        ? { label: "Abrechnung unverändert", tone: "success" }
        : { label: "Meldung geprüft", tone: extra.length ? "warning" : "neutral" },
      headline: "Entscheidung zur Meldung",
      blocks: [
        para(t`Wir haben das gemeldete Problem zu deiner Fahrt geprüft.`),
        trip(ctx, extra),
        ...lines.map(para),
        ...(strike ? [note(strike, { label: "Verwarnung", tone: "danger" })] : []),
        ...disputeDecisionBlocks(info),
        button("Zur Fahrt", ctx.rideUrl),
      ],
      reason: WHY.initiator,
    });
  },

  // ----- booking cancelled before any money was taken (cancel-membership) -----
  booking_cancelled_unpaid(ctx: RideEmailContext): Rendered {
    return renderMail({
      subject: `Buchung storniert: ${ctx.routeName}`,
      preheader: `Da keine Zahlung abgeschlossen war, wurde dir nichts berechnet.`,
      kicker: { label: "Storniert", tone: "neutral" },
      headline: "Buchung storniert",
      blocks: [
        para(t`Deine Buchung für diese Fahrt wurde storniert. Da keine Zahlung abgeschlossen war, wurde dir nichts berechnet.`),
        trip(ctx),
        fine(t`Ist eine Zahlung im selben Moment doch noch durchgegangen, erstatten wir sie automatisch in voller Höhe.`),
        button("Zur Fahrt", ctx.rideUrl),
      ],
      reason: WHY.rider,
    });
  },

  // ----- account e-mails (sent directly by auth-signup / auth-recover) -----
  // `rawCode` is generateLink's email_otp for the same token as the link: the
  // app verifies it with verifyOtp({ email, token, type }) (CodeEntry). Without
  // a usable code each mail falls back to the link-only version.
  // Subject decision: with a code, the code leads the subject. People who use
  // the home-screen web app read it from the notification banner and type it
  // without leaving the app, and iOS offers it as AutoFill. iOS hides banner
  // previews on the lock screen by default ("When Unlocked"); the mail body
  // asks people not to share the code.
  confirm_signup(rawName: string, link: string, rawCode?: string | null): Rendered {
    const name = cleanName(rawName);
    const validity = authLinkValidity();
    const code = authCode(rawCode);
    const title = "Bitte bestätige deine E-Mail-Adresse";
    const greeting = para(name ? t`Hallo ${name}, willkommen bei TaxiTeilen!` : t`Hallo, willkommen bei TaxiTeilen!`);
    if (!code) {
      return renderMail({
        subject: title,
        preheader: `Danach kannst du Fahrten anbieten und dich Fahrten anschließen. Der Link ist ${validity} gültig.`,
        headline: title,
        blocks: [
          greeting,
          para(t`Bitte bestätige deine E-Mail-Adresse, damit du Fahrten anbieten und dich Fahrten anschließen kannst.`),
          button("E-Mail bestätigen", link),
          fine(t`Der Link ist ${validity} gültig. Ist er abgelaufen, melde dich einfach mit deiner E-Mail-Adresse und deinem Passwort an. Dort kannst du dir einen neuen Link schicken lassen. Wenn du dich nicht registriert hast, ignoriere diese E-Mail einfach.`),
        ],
        reason: WHY.signup,
      });
    }
    return renderMail({
      subject: `${code} ist dein Bestätigungscode für TaxiTeilen`,
      preheader: `Gib den Code in der App ein, um deine E-Mail-Adresse zu bestätigen.`,
      headline: title,
      blocks: [
        greeting,
        codeBox(code),
        para(both(
          t`Gib den Code in der TaxiTeilen-App ein, um deine E-Mail-Adresse zu bestätigen, oder tipp auf den Button.`,
          t`Gib den Code in der TaxiTeilen-App ein, um deine E-Mail-Adresse zu bestätigen, oder öffne den Link.`,
        )),
        button("E-Mail bestätigen", link),
        fine(t`Code und Link sind ${validity} gültig. Teile den Code mit niemandem. Ist er abgelaufen, melde dich einfach mit deiner E-Mail-Adresse und deinem Passwort an. Dort kannst du dir eine neue E-Mail schicken lassen. Wenn du dich nicht registriert hast, ignoriere diese E-Mail einfach.`),
      ],
      reason: WHY.signup,
    });
  },

  // Re-registration of an address whose account was never confirmed: the
  // link is a recovery link, so whoever owns the inbox confirms it AND sets
  // the password (a password typed by an earlier registrant never survives).
  // The code is the matching recovery code (the app tries 'signup', then
  // 'recovery', and sends a recovery to /reset-password).
  confirm_signup_set_password(rawName: string, link: string, rawCode?: string | null): Rendered {
    const name = cleanName(rawName);
    const validity = authLinkValidity();
    const code = authCode(rawCode);
    const title = "Bitte bestätige deine E-Mail-Adresse";
    const greeting = para(name ? t`Hallo ${name}, willkommen bei TaxiTeilen!` : t`Hallo, willkommen bei TaxiTeilen!`);
    const reasonCopy = t`Für diese E-Mail-Adresse gab es schon eine unbestätigte Registrierung. Zu deiner Sicherheit legst du dein Passwort deshalb direkt nach der Bestätigung fest.`;
    if (!code) {
      return renderMail({
        subject: title,
        preheader: `Bestätige deine Adresse und leg danach dein Passwort fest. Der Link ist ${validity} gültig.`,
        headline: title,
        blocks: [
          greeting,
          para(reasonCopy),
          button("Bestätigen & Passwort festlegen", link),
          fine(t`Der Link ist ${validity} gültig. Ältere Bestätigungslinks für diese Adresse funktionieren nicht mehr. Wenn du dich nicht registriert hast, ignoriere diese E-Mail einfach. Ohne Klick auf den Link wird kein Konto aktiv.`),
        ],
        reason: WHY.signup,
      });
    }
    return renderMail({
      subject: `${code} ist dein Bestätigungscode für TaxiTeilen`,
      preheader: `Gib den Code in der App ein und leg danach dein Passwort fest.`,
      headline: title,
      blocks: [
        greeting,
        codeBox(code),
        para(both(
          t`Gib den Code in der TaxiTeilen-App ein oder tipp auf den Button. Danach legst du dein Passwort fest.`,
          t`Gib den Code in der TaxiTeilen-App ein oder öffne den Link. Danach legst du dein Passwort fest.`,
        )),
        button("Bestätigen & Passwort festlegen", link),
        note(reasonCopy),
        fine(t`Code und Link sind ${validity} gültig. Teile den Code mit niemandem. Ältere Codes und Bestätigungslinks für diese Adresse funktionieren nicht mehr. Wenn du dich nicht registriert hast, ignoriere diese E-Mail einfach. Ohne den Code oder den Link wird kein Konto aktiv.`),
      ],
      reason: WHY.signup,
    });
  },

  // pendingSignup: the account was never confirmed. auth-recover has replaced
  // its password (it may have been chosen by someone else), so "your password
  // stays unchanged" would be wrong; the link confirms the address and sets
  // the password.
  reset_password(link: string, pendingSignup = false, rawCode?: string | null): Rendered {
    const validity = authLinkValidity();
    const code = authCode(rawCode);
    const title = "Passwort zurücksetzen";
    const intro = para(t`Du hast angefordert, dein Passwort zurückzusetzen.`);
    if (!code) {
      const footer = pendingSignup
        ? t`Der Link ist ${validity} gültig. Deine Registrierung war noch nicht bestätigt: Mit dem Link bestätigst du deine E-Mail-Adresse und legst dein Passwort fest. Ältere Bestätigungslinks für diese Adresse funktionieren nicht mehr. Wenn du das nicht warst, ignoriere diese E-Mail einfach. Ohne Klick auf den Link wird kein Konto aktiv.`
        : t`Der Link ist ${validity} gültig. Wenn du das nicht warst, kannst du diese E-Mail ignorieren. Dein Passwort bleibt unverändert.`;
      return renderMail({
        subject: title,
        preheader: `Leg über den Link ein neues Passwort fest. Er ist ${validity} gültig.`,
        headline: title,
        blocks: [intro, button("Neues Passwort festlegen", link), fine(footer)],
        reason: WHY.reset,
      });
    }
    const footer = pendingSignup
      ? t`Code und Link sind ${validity} gültig. Teile den Code mit niemandem. Deine Registrierung war noch nicht bestätigt: Mit dem Code oder dem Link bestätigst du deine E-Mail-Adresse und legst dein Passwort fest. Ältere Codes und Bestätigungslinks für diese Adresse funktionieren nicht mehr. Wenn du das nicht warst, ignoriere diese E-Mail einfach. Ohne den Code oder den Link wird kein Konto aktiv.`
      : t`Code und Link sind ${validity} gültig. Teile den Code mit niemandem. Wenn du das nicht warst, kannst du diese E-Mail ignorieren. Dein Passwort bleibt unverändert.`;
    return renderMail({
      subject: `${code} ist dein Code zum Zurücksetzen des Passworts`,
      preheader: pendingSignup
        ? `Gib den Code in der App ein, um deine E-Mail-Adresse zu bestätigen und dein Passwort festzulegen.`
        : `Gib den Code in der App ein und leg danach ein neues Passwort fest.`,
      headline: title,
      blocks: [
        intro,
        codeBox(code),
        para(both(
          t`Gib den Code in der TaxiTeilen-App ein und leg danach ein neues Passwort fest, oder tipp auf den Button.`,
          pendingSignup
            ? t`Gib den Code in der TaxiTeilen-App ein, um deine E-Mail-Adresse zu bestätigen und dein Passwort festzulegen, oder öffne den Link.`
            : t`Gib den Code in der TaxiTeilen-App ein, um ein neues Passwort festzulegen, oder öffne den Link.`,
        )),
        button("Neues Passwort festlegen", link),
        fine(footer),
      ],
      reason: WHY.reset,
    });
  },

  // The code is a recovery code: typed into the app it signs in and leads to
  // /reset-password (resetLink's token is the same one).
  account_exists(resetLink: string, rawCode?: string | null): Rendered {
    const code = authCode(rawCode);
    const title = "Du hast bereits ein Konto";
    const intro = para(t`Jemand (vermutlich du) wollte sich mit dieser E-Mail-Adresse neu registrieren. Es gibt aber bereits ein Konto.`);
    const login = button("Zur Anmeldung", `${siteUrl()}/auth`);
    const resetLine = linkLine(both(
      t`Passwort vergessen? ${inlineLink("Hier ein neues festlegen", resetLink)}.`,
      t`Passwort vergessen? Hier ein neues festlegen:\n${resetLink}`,
    ));
    if (!code) {
      return renderMail({
        subject: title,
        preheader: `Melde dich einfach an oder leg ein neues Passwort fest.`,
        headline: title,
        blocks: [intro, login, resetLine],
        reason: WHY.signup,
      });
    }
    const validity = authLinkValidity();
    return renderMail({
      subject: `${code} ist dein Code, du hast bereits ein Konto`,
      preheader: `Mit dem Code legst du in der App ein neues Passwort fest.`,
      headline: title,
      blocks: [
        intro,
        codeBox(code),
        para(t`Mit dem Code legst du in der TaxiTeilen-App ein neues Passwort fest. Kennst du dein Passwort noch, melde dich einfach an.`),
        login,
        resetLine,
        fine(t`Code und Link sind ${validity} gültig. Teile den Code mit niemandem. Wenn du das nicht warst, ignoriere diese E-Mail einfach. Dein Passwort bleibt unverändert.`),
      ],
      reason: WHY.signup,
    });
  },

  flight_cancelled(ctx: RideEmailContext, rawRiderName: string, flightNumber: string): Rendered {
    const riderName = cleanName(rawRiderName) || "Ein Mitfahrer";
    return renderMail({
      subject: `Flug ${flightNumber} annulliert (${ctx.routeName})`,
      preheader: `Bitte stimmt euch im Gruppenchat ab, wie ihr weiter vorgeht.`,
      kicker: { label: "Flug annulliert", tone: "danger" },
      headline: `Flug ${flightNumber} annulliert`,
      blocks: [
        para(t`Der Flug ${strong(flightNumber)} von ${strong(riderName)} wurde laut Fluginformation ${strong("annulliert")}.`),
        trip(ctx, [{ label: "Flug", value: flightNumber }]),
        para(t`Eure Fahrt ist für ${strong(ctx.departureLabel)} geplant. Bitte stimmt euch im Gruppenchat ab, wie ihr weiter vorgeht.`),
        button("Zum Gruppenchat", ctx.rideUrl),
        optOutLine(),
      ],
      reason: WHY.member,
    });
  },

  // ----- flight delay (cron-flight-status) -----
  flight_delayed(ctx: RideEmailContext, rawRiderName: string, flightNumber: string, delayMinutes: number, estimatedLabel: string): Rendered {
    const riderName = cleanName(rawRiderName) || "Ein Mitfahrer";
    return renderMail({
      subject: `Flug ${flightNumber} verspätet sich (${ctx.routeName})`,
      preheader: `Neue erwartete Landung: ${estimatedLabel}. Stimmt euch im Gruppenchat ab, ob ihr wartet.`,
      kicker: { label: "Flug verspätet", tone: "warning" },
      headline: `Flug ${flightNumber} verspätet sich`,
      blocks: [
        para(t`Der Flug ${strong(flightNumber)} von ${strong(riderName)} ist voraussichtlich ${strong(`${delayMinutes} Minuten`)} verspätet. Neue erwartete Landung: ${strong(estimatedLabel)}.`),
        trip(ctx, [
          { label: "Flug", value: flightNumber },
          { label: "Verspätung", value: `ca. ${delayMinutes} Min.` },
          { label: "Neue Landung", value: estimatedLabel },
        ]),
        para(t`Eure Fahrt ist für ${strong(ctx.departureLabel)} geplant. Stimmt euch im Gruppenchat ab, ob ihr wartet.`),
        button("Zum Gruppenchat", ctx.rideUrl),
        optOutLine(),
      ],
      reason: WHY.member,
    });
  },

  // ----- Mein Konto (account-email, account-password, account-delete) -----

  // Code for a new e-mail address, sent to the NEW address. The current
  // address gets its own code (email_change_code_old); both are needed.
  email_change_code(rawCode: string): Rendered {
    const code = /^\d{8}$/.test(rawCode) ? rawCode : "";
    const minutes = EMAIL_CHANGE_CODE_TTL_MINUTES;
    return renderMail({
      subject: `${code} ist dein Code für die neue E-Mail-Adresse`,
      preheader: `Gib den Code in der TaxiTeilen-App ein, um diese Adresse zu bestätigen.`,
      headline: "Neue E-Mail-Adresse bestätigen",
      blocks: [
        para(t`Du möchtest diese Adresse ab jetzt für dein TaxiTeilen-Konto verwenden.`),
        codeBox(code),
        para(t`Gib den Code in der TaxiTeilen-App unter „Mein Konto“ ein, zusammen mit dem Code, den wir an deine bisherige Adresse geschickt haben. Erst dann gilt die neue Adresse, auch für die Anmeldung.`),
        fine(t`Der Code ist ${minutes}\u00A0Minuten gültig. Teile ihn mit niemandem. Wenn du das nicht warst, ignoriere diese E-Mail einfach. Ohne den Code ändert sich nichts.`),
      ],
      reason: WHY.emailChange,
    });
  },

  // Code for the CURRENT address: without it the login address cannot be
  // moved to another inbox, even by someone who holds a session.
  email_change_code_old(rawCode: string, newEmail: string): Rendered {
    const code = /^\d{8}$/.test(rawCode) ? rawCode : "";
    const masked = maskEmail(newEmail);
    const minutes = EMAIL_CHANGE_CODE_TTL_MINUTES;
    return renderMail({
      subject: `${code} ist dein Code, um deine E-Mail-Adresse zu ändern`,
      preheader: `Für dein Konto wurde die neue Adresse ${masked} angefragt.`,
      kicker: { label: "Sicherheit", tone: "neutral" },
      headline: "E-Mail-Adresse ändern?",
      blocks: [
        para(t`Für dein TaxiTeilen-Konto wurde gerade eine neue E-Mail-Adresse angefragt: ${strong(masked)}. Die Änderung gilt erst, wenn dieser Code und der Code an die neue Adresse in der App unter „Mein Konto“ eingegeben werden.`),
        codeBox(code),
        note(t`Warst du das nicht? Dann gib den Code an niemanden weiter. Ohne ihn ändert sich nichts. Setz zur Sicherheit über „Passwort vergessen“ ein neues Passwort und melde dich unter „Mein Konto“ auf allen Geräten ab.`, { tone: "warning" }),
        fine(t`Der Code ist ${minutes}\u00A0Minuten gültig.`),
      ],
      reason: WHY.account,
    });
  },

  // Notice to the OLD address after the change.
  email_changed(newEmail: string): Rendered {
    const masked = maskEmail(newEmail);
    return renderMail({
      subject: "Deine E-Mail-Adresse bei TaxiTeilen wurde geändert",
      preheader: `Neue Adresse: ${masked}`,
      kicker: { label: "Sicherheit", tone: "neutral" },
      headline: "E-Mail-Adresse geändert",
      blocks: [
        para(t`Die E-Mail-Adresse deines TaxiTeilen-Kontos wurde gerade geändert auf ${strong(masked)}. Ab jetzt meldest du dich mit der neuen Adresse an, und dorthin schicken wir auch alle E-Mails zu deinen Fahrten.`),
        note(t`Warst du das nicht? Dann antworte bitte sofort auf diese E-Mail, damit wir dein Konto sperren können.`, { tone: "warning" }),
      ],
      reason: WHY.account,
    });
  },

  password_changed(): Rendered {
    return renderMail({
      subject: "Dein Passwort bei TaxiTeilen wurde geändert",
      preheader: "Falls du das nicht warst, melde dich bitte sofort bei uns.",
      kicker: { label: "Sicherheit", tone: "neutral" },
      headline: "Passwort geändert",
      blocks: [
        para(t`Das Passwort deines TaxiTeilen-Kontos wurde gerade geändert.`),
        note(t`Warst du das nicht? Dann setz dein Passwort über „Passwort vergessen“ sofort neu und antworte auf diese E-Mail.`, { tone: "warning" }),
        button("Zur Anmeldung", `${siteUrl()}/auth`),
      ],
      reason: WHY.account,
    });
  },

  // Sent to the old address BEFORE it is removed from the account. Says
  // exactly what is gone and what stays (and where) for the retention period.
  account_deleted(): Rendered {
    return renderMail({
      subject: "Dein TaxiTeilen-Konto wurde gelöscht",
      preheader: "Name, E-Mail-Adresse und Handynummer sind aus deinem Konto entfernt.",
      kicker: { label: "Konto gelöscht", tone: "neutral" },
      headline: "Dein Konto wurde gelöscht",
      blocks: [
        para(t`Wie gewünscht haben wir dein TaxiTeilen-Konto gelöscht. Anmelden kannst du dich damit nicht mehr. Bei uns sind dein Name, deine E-Mail-Adresse und deine Handynummer entfernt und deine Chat-Nachrichten gelöscht. Bei Stripe haben wir deine gespeicherten Karten entfernt und die Angaben in deinem Kundenkonto gelöscht (Name, E-Mail-Adresse, Rechnungsadresse und USt-IdNr.).`),
        para(t`Buchungen und Zahlungen müssen wir aus gesetzlichen Gründen noch einige Jahre aufbewahren. Bei uns sind sie dann nicht mehr mit deinem Namen oder deiner E-Mail-Adresse verbunden. Die Zahlungsbelege selbst bewahrt Stripe für diese Frist auf, mit den Angaben, die beim Bezahlen gemacht wurden (zum Beispiel Name auf der Karte und E-Mail-Adresse für die Quittung).`),
        fine(t`Du kannst dich jederzeit mit derselben E-Mail-Adresse neu registrieren. Warst du das nicht? Dann antworte bitte auf diese E-Mail.`),
      ],
      reason: WHY.account,
    });
  },
};

// ===========================================================================
// Beleg-Abrechnung (receipt rides, spec E.4 and F.9). Only rides with
// settlement_model = 'receipt' get these; fixed rides keep `templates` above
// byte for byte. No em dashes in this block (E.4 copy rule).
// ===========================================================================

/** Link to the settlement card (`/fahrt/{id}?beleg=1`) through the login page. */
export function settlementUrl(groupId: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams({ beleg: "1", ...params }).toString();
  return `${siteUrl()}/auth?redirect=${encodeURIComponent(`/fahrt/${groupId}?${query}`)}`;
}

/** "Schreib uns an …" with the support address (E.4: every "Schreib uns" names it). */
function writeUs(): Rich {
  const address = supportEmail();
  return t`Schreib uns an ${inlineLink(address, `mailto:${address}`)}.`;
}

const WHY_ADMIN = "Du bekommst diese E-Mail, weil du bei TaxiTeilen Belege prüfst.";

/** Figures of a receipt settlement as riders see them (F.5). */
export interface RiderAmounts {
  /** printed total of the receipt(s); null for a settlement without receipt */
  totalCents: number | null;
  /** F, the shared fare */
  sharedCents: number;
  /** F_eff, what is actually split (min(F, R_cap)) */
  countedCents: number;
  /** R_cap, shown when the receipt was above it */
  rCapCents: number;
  /** final_share: this rider's part of the fare */
  shareCents: number;
  /** final_fee */
  feeCents: number;
  /** expected (or done) settlement refund */
  refundCents: number;
  /** democratic settlement: rules version of the ride (absent = 1, cap model) */
  rulesVersion?: 1 | 2;
  /** buffer of the ride in % (v1 cap text) */
  bufferPct?: number;
  /** v2: Nachbelastung of this booking (0 = none) */
  topupCents?: number;
  topupShareCents?: number;
  topupFeeCents?: number;
  /** v2: what the rider paid today (upfront amount) */
  upfrontCents?: number;
  /** v2: R_max, shown when the receipt was above it */
  rMaxCents?: number | null;
  /** v2: earliest charge date of the top-up ("frühestens am ...") */
  chargeDateLabel?: string | null;
  /**
   * Payout decoupling: "sent" = the refund is at Stripe (default, the text of
   * before); "waiting" = it goes out once the payment is settled at Stripe.
   */
  refundState?: "sent" | "waiting";
  /** ISO date or time when the rider's payment is settled at Stripe (only while waiting, only when ahead) */
  refundExpectedOn?: string | null;
  /** persons the final share covers (label "Fahrtanteil für 2 Personen", AGB § 7 Abs. 7); unknown: "Fahrtanteil" */
  sharePersons?: number | null;
  /** ride_groups.fee_pct (label "Servicegebühr TaxiTeilen, 15 %"); absent = 15 */
  feePct?: number;
}

/** Booking parts for the confirmation mail (AGB § 4 Abs. 6, § 7 Abs. 7, § 15 Abs. 2). */
export interface ReceiptBookingDetails {
  /** persons of the booking (null: label "Fahrtanteil") */
  persons: number | null;
  /** payments.share_cents, fee_cents, buffer_cents */
  shareCents: number;
  feeCents: number;
  bufferCents: number;
  /** ride_groups.fee_pct */
  feePct: number;
  /** ride_groups.terms_version: the AGB version of the ride */
  termsVersion?: string | null;
}

/** "2026-12-25" or an ISO time -> "25.12.2026" (Europe/Berlin). Empty for missing or invalid input. */
export function dateLabelDe(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" }).format(d);
}

/** 150 -> "1,5", 125 -> "1,25", 200 -> "2": the top-up limit as a factor of the Richtpreis. */
export function richtpreisFactor(pct: number): string {
  const v = Math.max(0, Math.round(pct)) / 100;
  return v.toLocaleString("de-DE", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

/** Link to the top-up payment page (login required). */
export function topupUrl(topupId: string): string {
  return `${siteUrl()}/nachzahlung/${encodeURIComponent(topupId)}`;
}

/** Reasons for "Bitte lade den Beleg noch einmal hoch" (fixed text per reason, E.4). */
export type ResubmitReason = "unreadable" | "wrong_date" | "cut_off" | "other";
const RESUBMIT_TEXT: Record<ResubmitReason, string> = {
  unreadable: "Auf dem Foto können wir den Betrag oder das Datum nicht lesen.",
  wrong_date: "Das Datum auf dem Beleg passt nicht zu eurer Fahrt.",
  cut_off: "Auf dem Foto fehlt ein Teil des Belegs.",
  other: "Mit dem Foto können wir die Fahrt noch nicht abrechnen.",
};

/** Admin alert kinds (admin_settlement_urgent). */
export type SettlementAlertKind =
  | "deadline_soon"
  | "objection"
  | "refund_failed"
  | "notice_not_sent"
  | "stuck_executing"
  | "blocked_chargeback"
  | "review_mode_downgraded"
  | "hold_started"
  | "duplicate_found"
  | "post_settlement_complaint"
  | "topup_over_limit"
  | "topup_failed"
  | "topup_defaulted"
  | "topup_advance_short"
  | "topup_disputed"
  | "topup_duplicate_refunded"
  | "topup_error"
  | "topup_capped"
  | "topup_initiator_pattern"
  | "objection_pattern"
  | "chat_report"
  | "account_banned"
  | "review_overdue"
  | "settlement_deadline"
  | "other";
const ALERT_LABEL: Record<SettlementAlertKind, string> = {
  deadline_soon: "Frist läuft bald ab",
  objection: "Meldung zu einem Beleg",
  refund_failed: "Erstattung fehlgeschlagen",
  notice_not_sent: "Mitteilung an Mitfahrer nicht verschickt",
  stuck_executing: "Abrechnung hängt",
  blocked_chargeback: "Rückbuchung blockiert Erstattung",
  review_mode_downgraded: "Prüfmodus auf manuell zurückgestuft",
  hold_started: "Beleg fehlt",
  duplicate_found: "Beleg doppelt verwendet",
  post_settlement_complaint: "Beschwerde nach der Abrechnung",
  topup_over_limit: "Beleg über dem 1,5-fachen Richtpreis",
  topup_failed: "Nachbelastung fehlgeschlagen",
  topup_defaulted: "Nachzahlung nach Frist offen",
  topup_advance_short: "Vorschuss reicht nicht für den offenen Anteil",
  topup_disputed: "Rückbuchung einer Nachbelastung",
  topup_duplicate_refunded: "Doppelte Nachzahlung erstattet",
  topup_error: "Nachbelastung hängt",
  topup_capped: "Nachbelastung gekürzt (Mitteilung oder Einwilligung)",
  topup_initiator_pattern: "Initiator: wiederholt Belege über der Puffergrenze",
  objection_pattern: "Wiederholt abgelehnte Einsprüche",
  chat_report: "Chat-Nachricht gemeldet",
  account_banned: "Konto gesperrt",
  review_overdue: "Seit 48 Stunden ohne Entscheidung",
  settlement_deadline: "14-Tage-Frist nach der Abfahrt",
  other: "Hinweis",
};

export const settlementTemplates = {
  // ----- before and right after the ride -----

  /** T0 - 30 min, initiator (B.2 receipt nudge). */
  receipt_nudge(ctx: RideEmailContext, groupId: string): Rendered {
    return renderMail({
      subject: "Gleich geht's los: Quittung nicht vergessen",
      preheader: "Lass dir am Ende eine Quittung vom Taxameter geben.",
      kicker: { label: "Abrechnung nach Beleg", tone: "neutral" },
      headline: "Quittung nicht vergessen",
      blocks: [
        para(t`Lass dir am Ende vom Fahrer eine Quittung vom Taxameter geben und fotografiere sie direkt in der App. Ohne Beleg verzögert sich deine Auszahlung.`),
        trip(ctx),
        button("Zur Fahrt", settlementUrl(groupId)),
      ],
      reason: WHY.initiator,
    });
  },

  /** T0' + duration, active riders (witness prompt). */
  witness_prompt(ctx: RideEmailContext, groupId: string): Rendered {
    return renderMail({
      subject: "Kurz vor dem Ziel?",
      preheader: "Wenn du magst, mach ein Foto vom Taxameter.",
      kicker: { label: "Abrechnung nach Beleg", tone: "neutral" },
      headline: "Kurz vor dem Ziel?",
      blocks: [
        para(t`Wenn du magst, mach ein Foto vom Taxameter. Damit hilfst du, dass die Abrechnung stimmt. Du kannst es später auf der Fahrtseite hochladen.`),
        trip(ctx),
        button("Foto hochladen", settlementUrl(groupId, { foto: "1" })),
        // Optional mail (OPTIONAL_MAIL_LABELS): says where to switch it off
        optOutLine(),
      ],
      reason: WHY.rider,
    });
  },

  /** T0' + 2 h (n = 1) and + 24 h (n = 2), initiator. */
  receipt_reminder(ctx: RideEmailContext, groupId: string, n: 1 | 2, noReceiptCents: number, deadlineLabel: string): Rendered {
    const fnr = formatEuro(noReceiptCents);
    return renderMail({
      subject: n === 1 ? "Lade jetzt den Taxibeleg hoch" : "Erinnerung: Dein Taxibeleg fehlt noch",
      preheader: `Frist: ${deadlineLabel}. Ein Foto vom Beleg genügt.`,
      kicker: { label: "Beleg fehlt", tone: n === 1 ? "neutral" : "warning" },
      headline: n === 1 ? "Lade jetzt den Taxibeleg hoch" : "Dein Taxibeleg fehlt noch",
      blocks: [
        para(t`Danke, dass du die Fahrt organisiert hast. Mach bitte ein Foto vom Taxibeleg und trag den Betrag ein. Das dauert eine Minute.`),
        trip(ctx, [{ label: "Frist", value: deadlineLabel, wide: true }]),
        note(t`Ohne Beleg verzögert sich deine Auszahlung, bis wir den Fall geprüft haben, und wir können dann höchstens ${strong(fnr)} verteilen.`),
        button("Beleg hochladen", settlementUrl(groupId)),
      ],
      reason: WHY.initiator,
    });
  },

  // ----- after the upload -----

  /** submit without a hard check failing (in_review / approved), initiator. */
  receipt_submitted_initiator(
    ctx: RideEmailContext,
    groupId: string,
    a: { totalCents: number; countedCents: number; payoutCents: number; settleDateLabel: string | null },
  ): Rendered {
    const total = formatEuro(a.totalCents);
    const shared = formatEuro(a.countedCents);
    const payout = formatEuro(a.payoutCents);
    const when = a.settleDateLabel ? t` am ${strong(a.settleDateLabel)}` : t` nach Ablauf der Frist für deine Mitfahrer`;
    return renderMail({
      subject: "Dein Beleg ist da",
      preheader: `Beleg über ${total} erhalten. Voraussichtlich bekommst du ${payout}.`,
      kicker: { label: "Beleg eingereicht", tone: "success" },
      headline: "Dein Beleg ist da",
      blocks: [
        para(t`Wir haben deinen Beleg über ${strong(total)} erhalten. Verteilt werden ${strong(shared)}. Voraussichtlich bekommst du ${strong(payout)}${when}.`),
        trip(ctx, [
          { label: "Laut Beleg", value: total },
          { label: "Verteilt", value: shared },
          { label: "Voraussichtliche Auszahlung", value: payout, wide: true, big: true },
        ]),
        note(t`Heb den Beleg auf, bis die Abrechnung durch ist.`),
        button("Zur Fahrt", settlementUrl(groupId)),
      ],
      reason: WHY.initiator,
    });
  },

  /** submit -> escalated, initiator. Never says which check failed (G.1 layer 11). */
  receipt_in_check_initiator(ctx: RideEmailContext, groupId: string): Rendered {
    return renderMail({
      subject: "Wir prüfen deinen Beleg",
      preheader: "Wir schauen uns deinen Beleg kurz genauer an.",
      kicker: { label: "Beleg in Prüfung", tone: "neutral" },
      headline: "Wir prüfen deinen Beleg",
      blocks: [
        para(t`Danke für deinen Beleg. Wir schauen ihn uns kurz genauer an und melden uns, falls wir etwas brauchen. Heb den Beleg bitte auf.`),
        trip(ctx),
        button("Zur Fahrt", settlementUrl(groupId)),
      ],
      reason: WHY.initiator,
    });
  },

  /**
   * Riders with a held payment: the figures (submit without hard fail, or the
   * decision after an escalation). basis 'no_receipt': settled without a
   * receipt after a rider confirmed the ride (A.9).
   */
  receipt_submitted_rider(
    ctx: RideEmailContext,
    groupId: string,
    a: RiderAmounts & { deadlineLabel: string | null; witness: boolean; basis?: "receipt" | "no_receipt" },
  ): Rendered {
    const shared = formatEuro(a.countedCents);
    const refund = formatEuro(a.refundCents);
    const noReceipt = a.basis === "no_receipt";
    const v2 = a.rulesVersion === 2;
    const topup = v2 ? a.topupCents ?? 0 : 0;
    const capped = !v2 && !noReceipt && a.sharedCents > a.rCapCents;
    const facts: Fact[] = [];
    if (!noReceipt && a.totalCents != null) facts.push({ label: "Laut Beleg", value: formatEuro(a.totalCents) });
    facts.push({ label: "Verteilt", value: shared });
    // AGB § 7 Abs. 7: share and service fee on lines of their own
    facts.push({ label: fareShareLineName(a.sharePersons), value: formatEuro(a.shareCents) });
    facts.push({ label: serviceFeeLineName(a.feePct), value: formatEuro(a.feeCents) });
    if (topup > 0) facts.push({ label: "Nachbelastung", value: formatEuro(topup), wide: true, big: true });
    else facts.push({ label: "Zurück an dich (voraussichtlich)", value: refund, wide: true, big: true });
    const topupText = topup > 0
      ? t`Das Taxi hat laut Beleg ${strong(formatEuro(a.totalCents ?? a.sharedCents))} gekostet, mehr als die Puffergrenze von ${formatEuro(a.rCapCents)}. Den Mehrbetrag teilen sich alle Plätze gleich, auch der Initiator. Dein Anteil: ${formatEuro(a.shareCents)} plus ${formatEuro(a.feeCents)} Servicegebühr. Bezahlt hast du ${formatEuro(a.upfrontCents ?? 0)}, wir buchen also ${strong(formatEuro(topup))} von deiner hinterlegten Zahlungsart nach${a.chargeDateLabel ? `, frühestens am ${a.chargeDateLabel}` : ""}.`
      : null;
    const blocks: Block[] = [
      topupText ? para(topupText) : noReceipt
        ? para(t`Für eure Fahrt gibt es keinen Taxibeleg. Ein Mitfahrer hat bestätigt, dass die Fahrt stattgefunden hat. Wir rechnen deshalb mit ${strong(shared)} ab. Dein Anteil: ${formatEuro(a.shareCents)} plus ${formatEuro(a.feeCents)} Servicegebühr. Du bekommst voraussichtlich ${strong(refund)} zurück.`)
        : para(t`Das Taxi hat laut Beleg ${strong(formatEuro(a.totalCents ?? a.sharedCents))} gekostet, verteilt werden ${strong(shared)}. Dein Anteil: ${formatEuro(a.shareCents)} plus ${formatEuro(a.feeCents)} Servicegebühr. Du bekommst voraussichtlich ${strong(refund)} zurück.`),
      trip(ctx, facts),
    ];
    if (capped) blocks.push(note(t`Verteilt werden höchstens ${strong(formatEuro(a.rCapCents))} (Richtpreis plus ${String(a.bufferPct ?? 10)} %).`));
    if (v2 && a.rMaxCents != null && a.sharedCents > a.rMaxCents) {
      blocks.push(note(t`Verteilt werden höchstens ${strong(formatEuro(a.rMaxCents))}. Den Teil darüber trägt der Initiator.`));
    }
    if (topup > 0) blocks.push(note(t`Schau dir den Beleg an. Stimmt etwas nicht, melde dich vor der Abbuchung über "Stimmt nicht". Dann buchen wir nichts ab, bis wir es geprüft haben.`));
    if (!noReceipt) {
      blocks.push(para(t`Passt der Beleg zu eurer Fahrt?`));
      blocks.push(button("Ja, passt", settlementUrl(groupId, { antwort: "passt" })));
      blocks.push(linkLine(t`${inlineLink("Stimmt nicht", settlementUrl(groupId, { antwort: "stimmt-nicht" }))}`));
      blocks.push(a.witness
        ? linkLine(t`${inlineLink("Beleg ansehen", settlementUrl(groupId, { bild: "1" }))}`)
        : fine(t`Den Beleg zeigen wir dir auf Nachfrage.`));
    } else {
      blocks.push(linkLine(t`${inlineLink("Stimmt etwas nicht?", settlementUrl(groupId, { antwort: "stimmt-nicht" }))}`));
    }
    if (a.deadlineLabel) blocks.push(fine(t`Melden kannst du dich bis ${a.deadlineLabel}. Bis dahin wird nichts abgerechnet.`));
    return renderMail({
      subject: topup > 0 ? `Das Taxi war teurer: wir buchen ${formatEuro(topup)} nach`
        : noReceipt ? "Abrechnung deiner Fahrt ohne Beleg" : "Der Taxibeleg für deine Fahrt ist da",
      preheader: topup > 0 ? `Dein Anteil am Mehrbetrag: ${formatEuro(topup)}. Stimmt etwas nicht? Melde dich vorher.`
        : `Du bekommst voraussichtlich ${refund} zurück.`,
      kicker: { label: noReceipt ? "Ohne Beleg" : "Beleg da", tone: "neutral" },
      headline: noReceipt ? "So rechnen wir ab" : "Der Taxibeleg ist da",
      blocks,
      reason: WHY.rider,
    });
  },

  /** Riders: receipt with a hard check failing, no figures yet. */
  receipt_present_rider(ctx: RideEmailContext, groupId: string, rawInitiatorName: string, witness: boolean): Rendered {
    const name = cleanName(rawInitiatorName) || "Der Initiator";
    const blocks: Block[] = [
      para(t`${strong(name)} hat den Beleg hochgeladen. Den Betrag prüfen wir noch.${witness ? " Du kannst den Beleg schon ansehen und uns sagen, ob er zu eurer Fahrt passt." : " Du kannst uns schon sagen, ob etwas nicht stimmt."}`),
      trip(ctx),
      button(witness ? "Beleg ansehen" : "Zur Fahrt", settlementUrl(groupId, witness ? { bild: "1" } : {})),
    ];
    return renderMail({
      subject: "Der Taxibeleg ist da",
      preheader: `${name} hat den Beleg hochgeladen. Den Betrag prüfen wir noch.`,
      kicker: { label: "Beleg da", tone: "neutral" },
      headline: "Der Taxibeleg ist da",
      blocks,
      reason: WHY.rider,
    });
  },

  /** object-receipt, to the objector. */
  objection_received(ctx: RideEmailContext, groupId: string): Rendered {
    return renderMail({
      subject: "Deine Meldung ist angekommen",
      preheader: "Wir prüfen den Beleg. Bis dahin wird nichts abgerechnet.",
      kicker: { label: "Meldung erhalten", tone: "neutral" },
      headline: "Deine Meldung ist angekommen",
      blocks: [
        para(t`Danke. Wir prüfen den Beleg und melden uns. Bis dahin wird nichts abgerechnet.`),
        trip(ctx),
        button("Zur Fahrt", settlementUrl(groupId)),
      ],
      reason: WHY.reporter,
    });
  },

  /** object-receipt, to the initiator (may respond within 24 h). */
  objection_initiator(ctx: RideEmailContext, groupId: string, deadlineLabel: string): Rendered {
    return renderMail({
      subject: "Ein Mitfahrer hat eine Frage zum Beleg",
      preheader: `Wenn du etwas ergänzen willst, antworte bis ${deadlineLabel}.`,
      kicker: { label: "Frage zum Beleg", tone: "warning" },
      headline: "Eine Frage zum Beleg",
      blocks: [
        para(t`Wir schauen uns den Beleg und die Meldung an. Wenn du etwas ergänzen willst, kannst du bis ${strong(deadlineLabel)} antworten.`),
        trip(ctx),
        button("Antworten", settlementUrl(groupId, { antwort: "meldung" })),
      ],
      reason: WHY.initiator,
    });
  },

  /**
   * admin-record-complaint decide_objection, to the rider: the decision on an
   * objection against an executed settlement (§ 6 Abs. 6), with the reason
   * and the way to object to it (§ 11 Abs. 8).
   */
  objection_decided(ctx: RideEmailContext, groupId: string, upheld: boolean, reason: string): Rendered {
    return renderMail({
      subject: upheld ? "Dein Einspruch ist berechtigt" : "Entscheidung zu deinem Einspruch",
      preheader: upheld ? "Wir korrigieren deine Abrechnung." : "Wir haben deinen Einspruch geprüft.",
      kicker: { label: "Einspruch entschieden", tone: upheld ? "success" : "neutral" },
      headline: upheld ? "Dein Einspruch ist berechtigt" : "Wir haben deinen Einspruch geprüft",
      blocks: [
        para(upheld
          ? t`Wir haben deinen Einspruch zum Beleg geprüft: Er ist berechtigt. Hast du deshalb zu viel gezahlt, erstatten wir dir die Differenz, eine noch offene Nachzahlung setzen wir herab. Den Betrag nennen wir dir in einer eigenen E-Mail.`
          : t`Wir haben deinen Einspruch zum Beleg geprüft und können ihm nicht folgen. Deine Abrechnung bleibt, wie sie ist.`),
        para(t`Begründung: ${reason}`),
        trip(ctx),
        button("Zur Fahrt", settlementUrl(groupId)),
        fine(t`Bist du nicht einverstanden, kannst du innerhalb von sechs Monaten kostenlos widersprechen. ${writeUs()}`),
      ],
      reason: WHY.rider,
    });
  },

  /** review-receipt decision resubmit, initiator. */
  receipt_resubmit(ctx: RideEmailContext, groupId: string, reason: ResubmitReason, deadlineLabel: string): Rendered {
    return renderMail({
      subject: "Bitte lade den Beleg noch einmal hoch",
      preheader: `Neues Foto bis ${deadlineLabel}.`,
      kicker: { label: "Neues Foto nötig", tone: "warning" },
      headline: "Bitte lade den Beleg noch einmal hoch",
      blocks: [
        para(t`${RESUBMIT_TEXT[reason] ?? RESUBMIT_TEXT.other} Lade bis ${strong(deadlineLabel)} ein neues Foto hoch, auf dem Betrag und Datum gut lesbar sind.`),
        trip(ctx, [{ label: "Frist", value: deadlineLabel, wide: true }]),
        button("Beleg hochladen", settlementUrl(groupId)),
      ],
      reason: WHY.initiator,
    });
  },

  /** Deadline passed without a receipt (no_receipt_hold), initiator. */
  receipt_hold_initiator(ctx: RideEmailContext, groupId: string, backstopLabel: string, noReceiptCents: number): Rendered {
    const fnr = formatEuro(noReceiptCents);
    return renderMail({
      subject: "Deine Auszahlung wartet auf den Beleg",
      preheader: `Bis ${backstopLabel} kannst du den Beleg noch hochladen.`,
      kicker: { label: "Beleg fehlt", tone: "warning" },
      headline: "Deine Auszahlung wartet auf den Beleg",
      blocks: [
        para(t`Wir haben noch keinen Taxibeleg. Bis ${strong(backstopLabel)} kannst du ihn noch hochladen, dann verteilen wir höchstens den Richtpreis.`),
        trip(ctx),
        note(t`Danach rechnen wir ohne Beleg mit ${strong(fnr)} ab, wenn ein Mitfahrer die Fahrt bestätigt, sonst lösen wir die Fahrt auf und erstatten alles.`),
        button("Beleg hochladen", settlementUrl(groupId)),
      ],
      reason: WHY.initiator,
    });
  },

  /** Hold start or "kein Beleg" declared: riders get the attestation question. */
  settlement_delayed_rider(ctx: RideEmailContext, groupId: string, backstopLabel: string): Rendered {
    return renderMail({
      subject: "Die Abrechnung deiner Fahrt dauert länger",
      preheader: "Der Beleg fehlt noch. Hat die Fahrt mit dir stattgefunden?",
      kicker: { label: "Beleg fehlt", tone: "neutral" },
      headline: "Hat die Fahrt stattgefunden?",
      blocks: [
        para(t`Der Beleg für deine Fahrt fehlt noch. Hat die Fahrt mit dir stattgefunden?`),
        trip(ctx),
        button("Ja", settlementUrl(groupId, { fahrt: "ja" })),
        linkLine(t`${inlineLink("Nein", settlementUrl(groupId, { fahrt: "nein" }))} · ${inlineLink("War nicht dabei", settlementUrl(groupId, { fahrt: "nicht-dabei" }))}`),
        note(t`Deine Zahlung liegt bis zur Abrechnung bei uns. Spätestens am ${strong(backstopLabel)} rechnen wir ab. Was dir zusteht, kommt danach automatisch zurück.`),
      ],
      reason: WHY.rider,
    });
  },

  /** Refund half done (cron-payout), each rider with a held payment. */
  settlement_result_rider(
    ctx: RideEmailContext,
    groupId: string,
    a: RiderAmounts & { resold?: boolean; basis?: "receipt" | "no_receipt" },
  ): Rendered {
    const refund = formatEuro(a.refundCents);
    const v2 = a.rulesVersion === 2;
    const topup = v2 ? a.topupCents ?? 0 : 0;
    const capped = !v2 && a.basis !== "no_receipt" && a.sharedCents > a.rCapCents;
    const blocks: Block[] = [
      para(a.basis === "no_receipt"
        ? t`Abgerechnet ohne Beleg: verteilt ${strong(formatEuro(a.countedCents))}. Dein Anteil: ${formatEuro(a.shareCents)} plus ${formatEuro(a.feeCents)} Servicegebühr.`
        : t`Taxipreis laut Beleg: ${strong(formatEuro(a.totalCents ?? a.sharedCents))}, verteilt: ${strong(formatEuro(a.countedCents))}. Dein Anteil: ${formatEuro(a.shareCents)} plus ${formatEuro(a.feeCents)} Servicegebühr.`),
      trip(ctx, [
        { label: fareShareLineName(a.sharePersons), value: formatEuro(a.shareCents) },
        { label: serviceFeeLineName(a.feePct), value: formatEuro(a.feeCents) },
        topup > 0
          ? { label: "Nachgebucht", value: formatEuro(topup), wide: true, big: true }
          : { label: a.refundState === "waiting" ? "Erstattung" : "Erstattet", value: refund, wide: true, big: true },
      ]),
    ];
    if (topup > 0) {
      blocks.push(para(t`Das Taxi war teurer als die Puffergrenze. Alle teilen den Mehrbetrag zu gleichen Teilen. Wir haben ${strong(formatEuro(topup))} von deiner hinterlegten Zahlungsart nachgebucht.`));
    }
    if (a.refundCents > 0) {
      const expected = a.refundState === "waiting" ? dateLabelDe(a.refundExpectedOn) : "";
      blocks.push(para(a.refundState !== "waiting"
        ? t`Wir haben ${strong(refund)} auf deine Karte erstattet. Je nach Bank siehst du es nach 5 bis 10 Werktagen.`
        : expected
          ? t`Wir erstatten dir ${strong(refund)}. Die Erstattung geht raus, sobald deine Zahlung bei Stripe verbucht ist, voraussichtlich am ${expected}. Danach siehst du sie je nach Bank nach 5 bis 10 Werktagen auf deiner Karte.`
          : t`Wir erstatten dir ${strong(refund)}. Die Erstattung geht in den nächsten Tagen raus. Danach siehst du sie je nach Bank nach 5 bis 10 Werktagen auf deiner Karte.`));
    }
    if (capped) blocks.push(note(t`Der Beleg lag über dem Richtpreis plus ${String(a.bufferPct ?? 10)} %. Mehr als den Puffer zahlst du nie.`));
    if (a.resold) blocks.push(note(t`Dein Platz wurde neu gebucht, deshalb bekommst du deinen Anteil zurück. Die Servicegebühr bleibt.`));
    blocks.push(button("Zur Fahrt", settlementUrl(groupId)));
    blocks.push(fine(t`Stimmt etwas nicht? ${writeUs()}`));
    return renderMail({
      subject: topup > 0 ? `Deine Fahrt ist abgerechnet: ${formatEuro(topup)} nachgebucht`
        : a.refundCents > 0 ? `Deine Fahrt ist abgerechnet: ${refund} kommen zurück` : "Deine Fahrt ist abgerechnet",
      preheader: topup > 0 ? `Wir haben ${formatEuro(topup)} für die Mehrkosten nachgebucht.`
        : a.refundCents > 0
          ? (a.refundState === "waiting" ? `Wir erstatten dir ${refund}, sobald deine Zahlung verbucht ist.` : `${refund} sind auf dem Weg zurück auf deine Karte.`)
          : "Hier ist deine Abrechnung.",
      kicker: { label: "Abgerechnet", tone: "success" },
      headline: "Deine Fahrt ist abgerechnet",
      blocks,
      reason: WHY.rider,
    });
  },

  /** payout_sent for receipt rides (transfer half done), initiator. */
  payout_sent_receipt(
    ctx: RideEmailContext,
    amountCents: number,
    a: {
      totalCents: number | null;
      countedCents: number;
      seatShareCents: number;
      paidSeats: number;
      nettedCents?: number;
      /** part of the seat shares that comes with the riders' top-ups (transferred separately) */
      topupShareCents?: number;
      /** payout decoupling: when Stripe frees the money (ISO, only when ahead) */
      availableOn?: string | null;
    },
  ): Rendered {
    const amount = formatEuro(amountCents);
    const blocks: Block[] = [
      para(t`Für deine Fahrt haben wir ${strong(amount)} an dein Konto überwiesen.`),
      trip(ctx, [{ label: "Überwiesen", value: amount, wide: true, big: true }]),
      para(a.totalCents != null
        ? t`Taxipreis laut Beleg ${formatEuro(a.totalCents)}, verteilt ${formatEuro(a.countedCents)}, pro Platz ${formatEuro(a.seatShareCents)}, ${a.paidSeats} ${a.paidSeats === 1 ? "Platz" : "Plätze"} bezahlt.`
        : t`Abgerechnet ohne Beleg: verteilt ${formatEuro(a.countedCents)}, pro Platz ${formatEuro(a.seatShareCents)}, ${a.paidSeats} ${a.paidSeats === 1 ? "Platz" : "Plätze"} bezahlt.`),
    ];
    if (a.topupShareCents && a.topupShareCents > 0) {
      blocks.push(note(t`${strong(formatEuro(a.topupShareCents))} davon kommen aus den Nachzahlungen deiner Mitfahrer. Diesen Teil überweisen wir getrennt, sobald die Nachzahlungen bezahlt sind. Dazu bekommst du eine eigene E-Mail.`));
    }
    if (a.nettedCents && a.nettedCents > 0) {
      blocks.push(note(t`Davon haben wir ${strong(formatEuro(a.nettedCents))} mit einer offenen Korrektur aus einer früheren Fahrt verrechnet.`));
    }
    const freeOn = dateLabelDe(a.availableOn);
    blocks.push(para(freeOn
      ? t`Stripe gibt das Geld voraussichtlich am ${freeOn} für dich frei und zahlt es dann automatisch auf dein Bankkonto aus. Die Gutschrift dauert danach meist 1 bis 3 Werktage.`
      : t`Stripe zahlt das Geld automatisch auf dein Bankkonto aus. Die Gutschrift dauert meist 1 bis 3 Werktage.`));
    blocks.push(fine(t`Bei deiner ersten Auszahlung kann Stripe ein paar Tage länger brauchen.`));
    return renderMail({
      subject: "Deine Auszahlung ist unterwegs",
      preheader: `Wir haben ${amount} an dein Konto überwiesen.`,
      kicker: { label: "Auszahlung", tone: "success" },
      headline: "Deine Auszahlung ist unterwegs",
      blocks,
      reason: WHY.payout,
    });
  },

  /** approve_capped (N.2), initiator. */
  settlement_capped_initiator(ctx: RideEmailContext, groupId: string, capCents: number): Rendered {
    const cap = formatEuro(capCents);
    return renderMail({
      subject: "Dein Beleg lag über der Puffergrenze",
      preheader: `Wir können höchstens ${cap} auf alle Plätze verteilen.`,
      kicker: { label: "Puffergrenze", tone: "warning" },
      headline: "Dein Beleg lag über der Puffergrenze",
      blocks: [
        para(t`Wir können höchstens ${strong(cap)} auf alle Plätze verteilen (Richtpreis plus 10 %). Den Rest trägst du selbst.`),
        trip(ctx, [{ label: "Höchstens verteilt", value: cap, wide: true }]),
        note(t`Bietet die Taxizentrale für deine Strecke einen Festpreis an, lass ihn dir bei der Bestellung nennen und trag ihn ein.`, { label: "Tipp für das nächste Mal" }),
        button("Zur Fahrt", settlementUrl(groupId)),
      ],
      reason: WHY.initiator,
    });
  },

  /** v2 approval with a top-up (D.6), initiator. Never promises money not yet collected. */
  settlement_topup_initiator(
    ctx: RideEmailContext,
    groupId: string,
    a: { collectedNowCents: number; topupShareCents: number; riders: number; atLimit: boolean; rMaxCents: number | null;
         advanceEnabled: boolean; topupMaxPct?: number | null },
  ): Rendered {
    const now = formatEuro(a.collectedNowCents);
    const per = formatEuro(a.topupShareCents);
    const blocks: Block[] = [
      para(t`Dein Beleg lag über der Puffergrenze. Alle zahlen den Mehrbetrag zu gleichen Teilen, auch du für deinen Platz.`),
      trip(ctx, [{ label: "Kommt mit der Abrechnung", value: now, wide: true, big: true }]),
      para(a.riders > 0 && a.topupShareCents > 0
        ? t`Du bekommst ${strong(now)} mit der Abrechnung und dazu je ${strong(per)}, sobald die Nachzahlungen der Mitfahrer da sind.`
        : t`Du bekommst ${strong(now)} mit der Abrechnung.`),
    ];
    if (a.atLimit && a.rMaxCents != null) {
      blocks.push(note(t`Verteilt werden höchstens ${strong(formatEuro(a.rMaxCents))} (das ${richtpreisFactor(a.topupMaxPct ?? 150)}-fache des Richtpreises). Den Teil darüber trägst du.`));
    }
    if (a.advanceEnabled) {
      blocks.push(fine(t`Zahlt jemand nicht rechtzeitig, zahlen wir dir den offenen Betrag bis zu einer Grenze vor.`));
    }
    blocks.push(button("Zur Fahrt", settlementUrl(groupId)));
    return renderMail({
      subject: "Dein Beleg lag über der Puffergrenze",
      preheader: "Alle teilen den Mehrbetrag zu gleichen Teilen.",
      kicker: { label: "Nachbelastung", tone: "neutral" },
      headline: "Alle teilen den Mehrbetrag",
      blocks,
      reason: WHY.initiator,
    });
  },

  /**
   * Off-session charge failed: payment link with deadline (C.2, marker
   * topup_link:<id>). variant "not_notified": no charge was tried because the
   * rider never got the amount notice; the mail is that notice (receipt link,
   * objection path, nothing charged). variant "overdue": the deadline has
   * passed (admin resend); the link still works, no date is named.
   */
  topup_payment_required(
    ctx: RideEmailContext,
    topupId: string,
    amountCents: number,
    dueLabel: string,
    variant: "failed" | "not_notified" | "overdue" = "failed",
    groupId?: string,
  ): Rendered {
    const amount = formatEuro(amountCents);
    if (variant === "not_notified") {
      return renderMail({
        subject: `Mehrkosten laut Taxibeleg: dein Anteil ${amount}`,
        preheader: `Das Taxi war teurer als die Puffergrenze. Bitte zahl deinen Anteil bis ${dueLabel}.`,
        kicker: { label: "Nachzahlung", tone: "neutral" },
        headline: "Das Taxi war teurer als die Puffergrenze",
        blocks: [
          para(t`Laut geprüftem Taxibeleg hat die Fahrt mehr gekostet als die Puffergrenze. Den Mehrbetrag teilen sich alle Plätze zu gleichen Teilen, auch der Initiator. Dein Anteil mit Servicegebühr: ${strong(amount)}.`),
          para(t`Wir haben dafür noch nichts von deiner Zahlungsart abgebucht. Bitte zahl ${strong(amount)} bis ${strong(dueLabel)} über diesen Link.`),
          trip(ctx, [{ label: "Dein Anteil", value: amount, wide: true, big: true }]),
          button("Jetzt bezahlen", topupUrl(topupId)),
          ...(groupId ? [para(t`Den Beleg siehst du auf der Fahrtseite: ${inlineLink("Beleg ansehen", settlementUrl(groupId))}.`)] : []),
          fine(t`Stimmt etwas mit dem Beleg nicht? ${writeUs()} Wir prüfen das, bevor die Frist abläuft.`),
        ],
        reason: WHY.rider,
      });
    }
    if (variant === "overdue") {
      return renderMail({
        subject: `Deine Nachzahlung über ${amount} ist noch offen (${ctx.routeName})`,
        preheader: "Deine Nachzahlung ist noch offen. Der Link funktioniert weiter.",
        kicker: { label: "Nachzahlung", tone: "warning" },
        headline: "Deine Nachzahlung ist noch offen",
        blocks: [
          para(t`Für deine Fahrt ist noch eine Nachzahlung über ${strong(amount)} offen. Bitte zahl sie so bald wie möglich über diesen Link.`),
          trip(ctx, [{ label: "Offen", value: amount, wide: true, big: true }]),
          button("Jetzt bezahlen", topupUrl(topupId)),
          fine(t`Bis die Nachzahlung da ist, kannst du keine neuen Fahrten buchen oder anlegen. Stimmt etwas nicht? ${writeUs()}`),
        ],
        reason: WHY.rider,
      });
    }
    return renderMail({
      subject: `Bitte zahl ${amount} nach (${ctx.routeName})`,
      preheader: `Die Nachbuchung hat nicht geklappt. Bitte zahl bis ${dueLabel}.`,
      kicker: { label: "Nachzahlung", tone: "warning" },
      headline: "Bitte zahl deinen Anteil nach",
      blocks: [
        para(t`Das Taxi war teurer als die Puffergrenze, alle teilen den Mehrbetrag. Die Nachbuchung von deiner Zahlungsart hat nicht geklappt. Bitte zahl ${strong(amount)} bis ${strong(dueLabel)} über diesen Link.`),
        trip(ctx, [{ label: "Offen", value: amount, wide: true, big: true }]),
        button("Jetzt bezahlen", topupUrl(topupId)),
        fine(t`Bis die Nachzahlung da ist, kannst du keine neuen Fahrten buchen oder anlegen.`),
      ],
      reason: WHY.rider,
    });
  },

  /** Reminders 1 and 2 before the deadline. */
  topup_reminder(ctx: RideEmailContext, topupId: string, n: 1 | 2, amountCents: number, dueLabel: string): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: n === 1 ? `Erinnerung: ${amount} Nachzahlung offen` : `Letzte Erinnerung: ${amount} bis ${dueLabel}`,
      preheader: `Bitte zahl ${amount} bis ${dueLabel}.`,
      kicker: { label: "Nachzahlung", tone: "warning" },
      headline: n === 1 ? "Deine Nachzahlung ist noch offen" : "Letzte Erinnerung",
      blocks: [
        para(t`Für deine Fahrt ist noch eine Nachzahlung über ${strong(amount)} offen. Bitte zahl bis ${strong(dueLabel)}.`),
        trip(ctx, [{ label: "Offen", value: amount, wide: true, big: true }]),
        button("Jetzt bezahlen", topupUrl(topupId)),
      ],
      reason: WHY.rider,
    });
  },

  /**
   * AGB § 5 Abs. 10: an objection, report or chargeback on the ride held the
   * payment deadline; it is decided now and the deadline starts anew.
   */
  topup_deadline_restarted(ctx: RideEmailContext, topupId: string, amountCents: number, dueLabel: string): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Neue Frist für deine Nachzahlung: ${dueLabel}`,
      preheader: `Bitte zahl ${amount} bis ${dueLabel}.`,
      kicker: { label: "Nachzahlung", tone: "warning" },
      headline: "Deine Zahlungsfrist beginnt neu",
      blocks: [
        para(t`Zu deiner Fahrt war ein Einspruch, eine Meldung oder eine Rückbuchung offen. Solange das so war, lief die Frist für deine Nachzahlung nicht. Jetzt ist darüber entschieden, und die Frist beginnt neu: Bitte zahl ${strong(amount)} bis ${strong(dueLabel)}.`),
        trip(ctx, [{ label: "Offen", value: amount, wide: true, big: true }]),
        button("Jetzt bezahlen", topupUrl(topupId)),
        fine(t`Bis die Nachzahlung da ist, kannst du keine neuen Fahrten buchen oder anlegen.`),
      ],
      reason: WHY.rider,
    });
  },

  /** Paid via the link or out of band. */
  topup_paid_rider(ctx: RideEmailContext, groupId: string, amountCents: number): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: "Danke, deine Nachzahlung ist da",
      preheader: `Deine Nachzahlung über ${amount} ist eingegangen.`,
      kicker: { label: "Bezahlt", tone: "success" },
      headline: "Danke, deine Nachzahlung ist da",
      blocks: [
        para(t`Deine Nachzahlung über ${strong(amount)} ist da. Deine Abrechnung ist damit erledigt.`),
        trip(ctx),
        button("Zur Fahrt", settlementUrl(groupId)),
      ],
      reason: WHY.rider,
    });
  },

  /** After the deadline: open claim, bookings blocked (D.6). */
  topup_defaulted_rider(ctx: RideEmailContext, topupId: string, amountCents: number, strike: boolean): Rendered {
    const amount = formatEuro(amountCents);
    const blocks: Block[] = [
      para(t`Deine Nachzahlung über ${strong(amount)} ist noch offen. Bis sie bezahlt ist, kannst du keine Fahrten buchen oder anlegen. Du kannst sie weiter über den Link bezahlen.`),
      trip(ctx, [{ label: "Offen", value: amount, wide: true, big: true }]),
      button("Jetzt bezahlen", topupUrl(topupId)),
    ];
    if (strike) blocks.push(note(t`Für die nicht fristgerecht bezahlte Nachzahlung erhältst du eine Verwarnung. Die Einzelheiten und wie du widersprechen kannst, schicken wir dir in einer eigenen E-Mail.`));
    blocks.push(fine(t`Stimmt etwas nicht? ${writeUs()}`));
    return renderMail({
      subject: `Deine Nachzahlung über ${amount} ist noch offen`,
      preheader: "Bis sie bezahlt ist, kannst du keine Fahrten buchen.",
      kicker: { label: "Offen", tone: "warning" },
      headline: "Deine Nachzahlung ist noch offen",
      blocks,
      reason: WHY.rider,
    });
  },

  /** Top-up shares and advances transferred to the initiator. */
  topup_payout_initiator(ctx: RideEmailContext, groupId: string, amountCents: number): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: "Weitere Auszahlung für deine Fahrt",
      preheader: `Wir haben ${amount} für die Mehrkosten laut Beleg überwiesen.`,
      kicker: { label: "Auszahlung", tone: "success" },
      headline: "Weitere Auszahlung für deine Fahrt",
      blocks: [
        para(t`Wir haben dir ${strong(amount)} für die Mehrkosten laut Beleg überwiesen.`),
        trip(ctx, [{ label: "Überwiesen", value: amount, wide: true, big: true }]),
        para(t`Stripe gibt das Geld frei, sobald die Zahlungen dafür dort verbucht sind (bis zu 7 Tage nach der Zahlung), und zahlt es dann automatisch auf dein Bankkonto aus.`),
        button("Zur Fahrt", settlementUrl(groupId)),
      ],
      reason: WHY.payout,
    });
  },

  // ----- F.9: receipt-ride versions of existing mails -----

  /**
   * join_confirmed for receipt rides: today's amount first (N.1), the expected
   * amount below. `limits` (rules version 2) names the Puffergrenze and the
   * Höchstbetrag der Nachzahlung (AGB § 5 Abs. 8). Only null (version 1, no
   * top-up) keeps the promise that the upfront payment is the most the rider
   * pays; unknown limits (undefined) are named without numbers.
   * With `details` (stripe-webhook): share, service fee and buffer on lines
   * of their own (AGB § 7 Abs. 7) and the link to the AGB version of the
   * ride (§ 4 Abs. 6, § 15 Abs. 2).
   */
  join_confirmed_receipt(
    ctx: RideEmailContext,
    amountCents: number,
    expectedCents: number,
    freeCancel = true,
    limits?: TopupInfo,
    details?: ReceiptBookingDetails,
  ): Rendered {
    const amount = formatEuro(amountCents);
    const expected = formatEuro(expectedCents);
    const topup = topupLimitSentence(limits);
    const parts: Fact[] = details
      ? [
        { label: fareShareLineName(details.persons), value: formatEuro(details.shareCents) },
        { label: serviceFeeLineName(details.feePct), value: formatEuro(details.feeCents) },
        ...(details.bufferCents > 0 ? [{ label: "Puffer", value: formatEuro(details.bufferCents) }] : []),
      ]
      : [];
    const terms: Block[] = details
      ? [fine(t`Für diese Fahrt gelten unsere ${inlineLink(termsLabel(details.termsVersion), termsUrl(siteUrl(), details.termsVersion))}. Dort kannst du sie speichern und ausdrucken.`)]
      : [];
    return renderMail({
      subject: `Du bist dabei: ${ctx.routeName}`,
      preheader: `Deine Zahlung über ${amount} ist eingegangen, dein Platz ist reserviert.`,
      kicker: { label: "Platz reserviert", tone: "success" },
      headline: "Du bist dabei!",
      blocks: [
        para(t`Deine Zahlung über ${strong(amount)} ist eingegangen. Dein Platz für diese Fahrt ist reserviert.`),
        trip(ctx, [{ label: "Heute bezahlt", value: amount, big: true }, { label: "Voraussichtlich", value: expected }, ...parts]),
        para(limits === null
          ? t`Abgerechnet wird nach dem Taxibeleg. Voraussichtlich zahlst du ${strong(expected)}, den Rest bekommst du nach der Fahrt zurück. Mehr als ${amount} zahlst du nie.`
          : t`Abgerechnet wird nach dem Taxibeleg. Voraussichtlich zahlst du ${strong(expected)}, was vom Puffer nicht gebraucht wird, bekommst du nach der Fahrt zurück.${topup ? ` ${topup}` : ""}`),
        note(t`${seatRuleText(freeCancel ? "cancelLater" : "cancelNow", limits)}`),
        button("Zur Fahrt", ctx.rideUrl),
        ...terms,
      ],
      reason: WHY.rider,
    });
  },

  /** cancelled_late for receipt rides (P2): nothing is final before the receipt (AGB § 8 Abs. 1 and 3). */
  cancelled_late_receipt(ctx: RideEmailContext, amountCents: number, limits?: TopupInfo): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Storno erhalten: ${ctx.routeName}`,
      preheader: "Weniger als 24 Stunden vor Abfahrt storniert: Abgerechnet wird nach dem Taxibeleg.",
      kicker: { label: "Storniert", tone: "warning" },
      headline: "Storno erhalten",
      blocks: [
        para(t`Deine Teilnahme an dieser Fahrt wurde storniert.`),
        trip(ctx, [{ label: "Bezahlt", value: amount }]),
        para(t`${seatRuleText("cancelled", limits)}`),
      ],
      reason: WHY.rider,
    });
  },

  /** ride_locked_rider for receipt rides: waiting time and no-show rule (AGB § 8 Abs. 1 and 6). */
  ride_locked_rider_receipt(ctx: RideEmailContext, meetingPoint: string | null, limits?: TopupInfo): Rendered {
    const meeting = meetingPoint ? oneLine(meetingPoint) : "";
    return renderMail({
      subject: `Fahrt ist fix: ${ctx.routeName}`,
      preheader: `Deine Fahrt am ${ctx.departureLabel} ist jetzt verbindlich. Bitte sei pünktlich.`,
      kicker: { label: "Fahrt bestätigt", tone: "success" },
      headline: "Deine Fahrt ist fix",
      blocks: [
        para(t`Deine Fahrt ist jetzt verbindlich. Abgerechnet wird nach dem Taxibeleg, den Rest bekommst du nach der Fahrt zurück.`),
        trip(ctx, meeting ? [{ label: "Treffpunkt", value: meeting, wide: true }] : []),
        note(t`Bitte sei pünktlich. ${riderWaitingText()} ${seatRuleText("noShowIf", limits)}`),
        button("Details & Gruppenchat", ctx.rideUrl),
      ],
      reason: WHY.rider,
    });
  },

  /** ride_locked_initiator for receipt rides: receipt hint, quote prompt, payout "voraussichtlich". */
  ride_locked_initiator_receipt(ctx: RideEmailContext, groupId: string, riders: number, expectedPayoutCents: number, richtpreisCents: number): Rendered {
    const payout = formatEuro(expectedPayoutCents);
    const verb = riders === 1 ? "ist" : "sind";
    return renderMail({
      subject: `Fahrt ist fix: ${ctx.routeName}, ${riders} Mitfahrer`,
      preheader: `${riders} Mitfahrer ${verb} verbindlich dabei. Lass dir am Ende eine Quittung geben.`,
      kicker: { label: "Fahrt bestätigt", tone: "success" },
      headline: "Deine Fahrt ist fix",
      blocks: [
        para(t`${strong(`${riders} Mitfahrer`)} ${verb} verbindlich dabei. Bei einem Taxipreis von ${formatEuro(richtpreisCents)} bekommst du voraussichtlich ${strong(payout)}, nach Prüfung des Belegs.`),
        trip(ctx, [{ label: "Mitfahrer", value: riders }, { label: "Voraussichtliche Auszahlung", value: payout, wide: true }]),
        note(t`Bestell das Taxi telefonisch vor und frag nach dem Preis. Den genannten Preis kannst du auf der Fahrtseite eintragen, deine Mitfahrer sehen ihn dann.`, { label: "Nächster Schritt" }),
        note(t`Lass dir am Ende eine Quittung vom Taxameter geben und fotografiere sie in der App.`, { label: "Wichtig" }),
        button("Zur Fahrt", settlementUrl(groupId)),
      ],
      reason: WHY.initiator,
    });
  },

  /** T-48 h, initiator of a receipt ride (cron-reminders). */
  reminder_initiator_receipt(ctx: RideEmailContext, groupId: string): Rendered {
    return renderMail({
      subject: `Bald geht's los: ${ctx.routeName}`,
      preheader: "Lass dir eine Quittung vom Taxameter geben.",
      kicker: { label: "Erinnerung", tone: "neutral" },
      headline: "Bald geht’s los",
      blocks: [
        para(t`Deine Fahrt startet am ${strong(ctx.departureLabel)}.`),
        trip(ctx),
        note(t`Lass dir eine Quittung vom Taxameter geben. Abgerechnet wird nach dem Beleg: Du fotografierst ihn nach der Fahrt in der App, dann bekommst du die Anteile deiner Mitfahrer.`, { label: "Wichtig" }),
        button("Zur Fahrt", settlementUrl(groupId)),
        // Transactional (TRANSACTIONAL_MAIL_LABELS): it looks like the
        // switchable reminder, so say why it comes anyway.
        para(t`Diese E-Mail bekommst du auch, wenn du Erinnerungen in Mein Konto abgeschaltet hast, weil der Taxibeleg für deine Auszahlung zählt.`),
      ],
      reason: WHY.initiator,
    });
  },

  /** no_show_marked for receipt rides (AGB § 8 Abs. 1 and 6). */
  no_show_marked_receipt(ctx: RideEmailContext, groupId: string, amountCents: number, limits?: TopupInfo): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Nichterscheinen vermerkt: ${ctx.routeName}`,
      preheader: "Stimmt das nicht? Sag uns Bescheid, bevor abgerechnet wird.",
      kicker: { label: "Nichterscheinen", tone: "warning" },
      headline: "Nichterscheinen vermerkt",
      blocks: [
        para(t`Der Initiator hat vermerkt, dass du bei dieser Fahrt nicht erschienen bist. ${seatRuleText("noShowMarked", limits)}`),
        trip(ctx, [{ label: "Bezahlt", value: amount }]),
        note(t`Dann melde dich über die Fahrtseite (Stimmt etwas nicht?), bevor abgerechnet wird.`, { label: "Stimmt das nicht?" }),
        button("Stimmt etwas nicht?", settlementUrl(groupId, { antwort: "stimmt-nicht" })),
      ],
      reason: WHY.rider,
    });
  },

  /** B.6 correction refund after settlement, rider. */
  settlement_correction_rider(ctx: RideEmailContext, groupId: string, amountCents: number): Rendered {
    const amount = formatEuro(amountCents);
    return renderMail({
      subject: `Korrektur deiner Abrechnung: ${amount} kommen zurück`,
      preheader: `Wir haben dir ${amount} erstattet.`,
      kicker: { label: "Korrektur", tone: "success" },
      headline: "Wir haben deine Abrechnung korrigiert",
      blocks: [
        para(t`Wir haben deine Meldung geprüft und dir ${strong(amount)} auf deine Karte erstattet. Je nach Bank siehst du es nach 5 bis 10 Werktagen.`),
        trip(ctx, [{ label: "Erstattet", value: amount, wide: true, big: true }]),
        button("Zur Fahrt", settlementUrl(groupId)),
        fine(t`Fragen? ${writeUs()}`),
      ],
      reason: WHY.rider,
    });
  },

  // ----- admin -----

  /** 08:00, 13:00, 19:00 Europe/Berlin when something is open. */
  admin_settlement_digest(
    counts: Record<string, number>,
    oldest: Array<{ label: string; status: string; due: string | null }>,
    adminUrl: string,
  ): Rendered {
    const total = Object.values(counts).reduce((s, n) => s + n, 0);
    const lines = Object.entries(counts).filter(([, n]) => n > 0).map(([status, n]) => `${status}: ${n}`).join(", ");
    const blocks: Block[] = [para(t`Offen: ${strong(String(total))} (${lines}).`)];
    for (const item of oldest.slice(0, 10)) {
      blocks.push(fine(t`${item.label} · ${item.status}${item.due ? ` · fällig ${item.due}` : ""}`));
    }
    blocks.push(button("Zur Prüfliste", adminUrl));
    return renderMail({
      subject: `[TaxiTeilen Admin] ${total} Belege offen`,
      preheader: `Offen: ${lines}`,
      kicker: { label: "Belege", tone: "neutral" },
      headline: `${total} Belege offen`,
      blocks,
      reason: WHY_ADMIN,
    });
  },

  /** Immediate admin alert (< 6 h to a deadline, failed refund, notice not sent, stuck run, ...). */
  admin_settlement_urgent(kind: SettlementAlertKind, lines: string[], url: string): Rendered {
    const label = ALERT_LABEL[kind] ?? ALERT_LABEL.other;
    const blocks: Block[] = lines.slice(0, 20).map((line) => para(t`${cleanName(line, 300)}`));
    blocks.push(button("Öffnen", url));
    return renderMail({
      subject: `[TaxiTeilen Admin] Dringend: ${label}`,
      preheader: lines[0] ? cleanName(lines[0], 120) : label,
      kicker: { label: "Dringend", tone: "danger" },
      headline: label,
      blocks,
      reason: WHY_ADMIN,
    });
  },
};

// ===========================================================================
// Verwarnungen, Sperren und Moderation (AGB § 6 Abs. 7, § 11, § 12). Every
// measure is told with the facts of § 11 Abs. 7: kind and duration, the
// facts, the rule, whether it was decided automatically, and the remedies
// (§ 11 Abs. 8). No em or en dashes in this block.
// ===========================================================================

/** The four reasons of § 12 Abs. 1 (strikes.reason). */
export type WarningReason = "late_cancel_initiator" | "no_show_initiator" | "receipt_fraud" | "topup_unpaid";

const WARNING_FACTS: Record<WarningReason, { fact: string; rule: string; short: string }> = {
  late_cancel_initiator: {
    short: "Absage weniger als 24 Stunden vor der Abfahrt",
    fact: "Du hast als Initiator eine Fahrt weniger als 24\u00A0Stunden vor der Abfahrt abgesagt, obwohl Mitfahrende schon bezahlt hatten.",
    rule: "§ 12 Abs. 1 Buchstabe a und § 8 der AGB",
  },
  no_show_initiator: {
    short: "Nicht zur Fahrt erschienen",
    fact: "Ein Mitarbeiter von TaxiTeilen hat nach einer Meldung festgestellt, dass du als Initiator nicht zur Fahrt erschienen bist.",
    rule: "§ 12 Abs. 1 Buchstabe b und § 9 der AGB",
  },
  topup_unpaid: {
    short: "Nachzahlung nicht fristgerecht bezahlt",
    fact: "Du hast eine angekündigte Nachzahlung nicht innerhalb der Zahlungsfrist bezahlt.",
    rule: "§ 12 Abs. 1 Buchstabe c und § 5 Abs. 10 der AGB",
  },
  receipt_fraud: {
    short: "Belegfälschung",
    fact: "Ein Mitarbeiter von TaxiTeilen hat festgestellt, dass du wissentlich einen veränderten oder erfundenen Beleg eingereicht hast oder einen Beleg, der zu einer anderen Fahrt gehört oder schon abgerechnet wurde.",
    rule: "§ 12 Abs. 1 Buchstabe d und § 11 Abs. 2 der AGB",
  },
};

/** Short German name of a warning reason (admin area, mails). */
export function warningReasonLabel(reason: string): string {
  return WARNING_FACTS[reason as WarningReason]?.short ?? "Verwarnung";
}

/** § 11 Abs. 8: objection by e-mail within six months, reviewed by someone not involved. */
function objectionRight(): Rich {
  const address = supportEmail();
  return t`Du kannst dieser Entscheidung innerhalb von sechs Monaten kostenlos per E-Mail an ${inlineLink(address, `mailto:${address}`)} widersprechen. Ein Mitarbeiter, der an der Entscheidung nicht beteiligt war, prüft deinen Widerspruch und antwortet dir mit Begründung. Der Rechtsweg bleibt offen (§ 11 Abs. 8 der AGB).`;
}

/** What a block means (§ 12 Abs. 5). */
function banConsequences(): Rich {
  return t`Solange dein Konto gesperrt ist, kannst du keine Fahrten anlegen, buchen oder übernehmen. Deine Buchungen als Mitfahrender bleiben bestehen. Fahrten, die du als Initiator angelegt hast und die noch nicht stattgefunden haben, lösen wir auf; die Mitfahrenden erhalten ihre Zahlung vollständig zurück. Offene Abrechnungen deiner Fahrten prüft ein Mitarbeiter, bevor wir sie ausführen (§ 12 Abs. 5 der AGB).`;
}

export interface WarningMailInfo {
  reason: WarningReason;
  /** the ride the warning is about; null when unknown */
  ride: RideEmailContext | null;
  /** decided by a fixed rule without staff review (§ 11 Abs. 5 Buchstabe b) */
  automated: boolean;
  /** warnings that count now (not expired, not revoked), this one included; null when unknown */
  activeCount: number | null;
  /** this warning started the block of the account */
  bannedNow: boolean;
  /** the account is blocked (now or before) */
  blocked: boolean;
  /** when this warning expires, e.g. "20.12.2027" */
  expiresLabel: string;
}

export interface WarningRevokedInfo {
  reason: WarningReason;
  ride: RideEmailContext | null;
  /** the admin's reason for the revocation */
  note: string;
  activeCount: number | null;
  /** the revocation also lifted the block */
  banLifted: boolean;
  /** the account stays blocked */
  stillBlocked: boolean;
}

export const sanctionTemplates = {
  /** Every warning (§ 12 Abs. 2): reason, consequences of further warnings, remedies. */
  warning_issued(info: WarningMailInfo): Rendered {
    const facts = WARNING_FACTS[info.reason];
    const fraud = info.reason === "receipt_fraud";
    const blocks: Block[] = [para(t`Wir haben dir eine Verwarnung erteilt. Grund: ${strong(facts.short)}.`)];
    if (info.ride) blocks.push(trip(info.ride));
    blocks.push(para(t`${facts.fact} Grundlage ist ${facts.rule}.`));
    blocks.push(para(info.automated
      ? t`Diese Entscheidung hat unser System nach einer festen Regel getroffen, ohne vorherige Prüfung durch einen Mitarbeiter (§ 11 Abs. 5 der AGB). Du kannst verlangen, dass ein Mitarbeiter sie überprüft.`
      : t`Diese Entscheidung hat ein Mitarbeiter von TaxiTeilen getroffen.`));

    if (info.bannedNow && fraud) {
      blocks.push(note(t`Wegen der Belegfälschung haben wir dein Konto ab sofort gesperrt (§ 12 Abs. 4 der AGB). Du kannst dich dazu äußern, dann entscheiden wir neu. Über die Aufhebung der Sperre entscheiden wir auf Antrag nach den Umständen des Einzelfalls (§ 12 Abs. 6 der AGB).`,
        { label: "Konto gesperrt", tone: "danger" }));
      blocks.push(para(banConsequences()));
    } else if (info.bannedNow) {
      blocks.push(note(t`Das ist deine dritte Verwarnung innerhalb von 12 Monaten. Deshalb haben wir dein Konto ab sofort gesperrt (§ 12 Abs. 4 der AGB). Die Sperre heben wir auf Antrag auf, wenn seit ihrem Beginn 12 Monate vergangen sind und keine Forderung aus einer Fahrt gegen dich offen ist (§ 12 Abs. 6 der AGB).`,
        { label: "Konto gesperrt", tone: "danger" }));
      // § 11 Abs. 5 Buchstabe c, Abs. 7: the ban itself is automated even when staff decided the warning
      if (!info.automated) {
        blocks.push(para(t`Die Sperre selbst folgt automatisch aus der festen Regel des § 12 Abs. 4 der AGB, ohne weitere Prüfung durch einen Mitarbeiter (§ 11 Abs. 5 der AGB). Du kannst verlangen, dass ein Mitarbeiter sie überprüft.`));
      }
      blocks.push(para(banConsequences()));
    } else if (info.blocked) {
      blocks.push(note(t`Dein Konto ist bereits gesperrt. An der Sperre ändert diese Verwarnung nichts.`, { label: "Verwarnung", tone: "danger" }));
    } else {
      const count = info.activeCount !== null
        ? `Du hast jetzt ${info.activeCount} von ${STRIKES_UNTIL_BLOCKED} Verwarnungen. `
        : "";
      blocks.push(note(t`${count}Jede Verwarnung verfällt 12 Monate, nachdem sie erteilt wurde, diese am ${info.expiresLabel}. Verfallene oder zurückgenommene Verwarnungen zählen nicht mit. Mit der ${STRIKES_UNTIL_BLOCKED === 3 ? "dritten" : `${STRIKES_UNTIL_BLOCKED}.`} nicht verfallenen Verwarnung sperren wir dein Konto (§ 12 Abs. 3 und 4 der AGB).`,
        { label: "Verwarnung", tone: "warning" }));
    }

    if (!fraud) {
      blocks.push(para(t`Hattest du einen Grund, den du nicht zu vertreten hast, etwa Krankheit, einen Unfall oder den Ausfall deines Flugs? Dann teil ihn uns mit. Ist der Grund nachvollziehbar, nehmen wir die Verwarnung zurück (§ 12 Abs. 1 der AGB).`));
    }
    blocks.push(fine(objectionRight()));

    return renderMail({
      subject: info.bannedNow ? "Dein TaxiTeilen-Konto ist gesperrt" : "Verwarnung zu deinem TaxiTeilen-Konto",
      preheader: info.bannedNow
        ? `Grund: ${facts.short}. Du kannst keine Fahrten mehr anlegen, buchen oder übernehmen.`
        : `Grund: ${facts.short}. Die Verwarnung verfällt nach 12 Monaten.`,
      kicker: info.bannedNow ? { label: "Konto gesperrt", tone: "danger" } : { label: "Verwarnung", tone: "warning" },
      headline: info.bannedNow ? "Dein Konto ist gesperrt" : "Du hast eine Verwarnung erhalten",
      blocks,
      reason: WHY.account,
    });
  },

  /** "Verwarnung zurücknehmen" (admin-moderation). */
  warning_revoked(info: WarningRevokedInfo): Rendered {
    const facts = WARNING_FACTS[info.reason];
    const blocks: Block[] = [para(t`Wir haben deine Verwarnung zurückgenommen. Grund der Verwarnung war: ${strong(facts.short)}.`)];
    if (info.ride) blocks.push(trip(info.ride));
    blocks.push(para(t`Begründung: ${cleanName(info.note, 500)}`));
    if (info.banLifted) {
      blocks.push(note(t`Damit entfällt auch die Grundlage deiner Sperre. Wir haben sie aufgehoben: Du kannst wieder Fahrten anlegen, buchen und übernehmen.`,
        { label: "Sperre aufgehoben", tone: "success" }));
    } else if (info.stillBlocked) {
      blocks.push(note(t`Dein Konto bleibt gesperrt, weil die Sperre noch auf anderen Gründen beruht.`, { label: "Konto gesperrt", tone: "danger" }));
    } else if (info.activeCount !== null) {
      blocks.push(para(t`Zurückgenommene Verwarnungen zählen nicht mit. Du hast jetzt ${info.activeCount} von ${STRIKES_UNTIL_BLOCKED} Verwarnungen.`));
    }
    blocks.push(fine(t`Fragen? ${writeUs()}`));
    return renderMail({
      subject: "Wir haben eine Verwarnung zurückgenommen",
      preheader: info.banLifted ? "Auch deine Sperre ist aufgehoben." : "Die Verwarnung zählt nicht mehr mit.",
      kicker: { label: "Zurückgenommen", tone: "success" },
      headline: "Verwarnung zurückgenommen",
      blocks,
      reason: WHY.account,
    });
  },

  /** "Sperre aufheben" (admin-moderation). */
  ban_lifted(note_: string): Rendered {
    return renderMail({
      subject: "Dein TaxiTeilen-Konto ist wieder freigeschaltet",
      preheader: "Du kannst wieder Fahrten anlegen, buchen und übernehmen.",
      kicker: { label: "Sperre aufgehoben", tone: "success" },
      headline: "Deine Sperre ist aufgehoben",
      blocks: [
        para(t`Wir haben die Sperre deines Kontos aufgehoben. Du kannst wieder Fahrten anlegen, buchen und übernehmen.`),
        para(t`Begründung: ${cleanName(note_, 500)}`),
        fine(t`Fragen? ${writeUs()}`),
      ],
      reason: WHY.account,
    });
  },

  /** § 6 Abs. 7: the warning that must come before an objection lock. */
  objection_warning(maxDays: number): Rendered {
    const address = supportEmail();
    return renderMail({
      subject: "Hinweis zu deinen Einsprüchen",
      preheader: "Mehrere deiner Einsprüche waren offensichtlich unbegründet.",
      kicker: { label: "Hinweis", tone: "warning" },
      headline: "Hinweis zu deinen Einsprüchen",
      blocks: [
        para(t`Wir haben mehrere deiner Einsprüche zu Taxibelegen geprüft und sie als offensichtlich unbegründet abgelehnt.`),
        para(t`Erhebst du weiter offensichtlich unbegründete Einsprüche, können wir dich für bis zu ${maxDays}\u00A0Tage von Einsprüchen über die App ausschließen (§ 6 Abs. 7 der AGB). Einsprüche per E-Mail an ${inlineLink(address, `mailto:${address}`)} und Meldungen zu einer Fahrt blieben dann möglich.`),
        para(t`Dieser Hinweis ist keine Verwarnung nach § 12 der AGB und hat keine Folgen für dein Konto.`),
        fine(t`Stimmt etwas nicht? ${writeUs()}`),
      ],
      reason: WHY.account,
    });
  },

  /** § 6 Abs. 7 with § 11 Abs. 7: objections in the app are locked until a date. */
  objection_lock_set(untilLabel: string, days: number, note_: string): Rendered {
    const address = supportEmail();
    return renderMail({
      subject: `Einsprüche über die App sind für dich bis ${untilLabel} gesperrt`,
      preheader: "Einsprüche per E-Mail und Meldungen zu einer Fahrt bleiben möglich.",
      kicker: { label: "Einschränkung", tone: "warning" },
      headline: "Einsprüche über die App gesperrt",
      blocks: [
        para(t`Wir haben dich für ${days}\u00A0Tage, bis ${strong(untilLabel)}, von Einsprüchen zu Taxibelegen über die App ausgeschlossen.`),
        para(t`Begründung: ${cleanName(note_, 500)}`),
        para(t`Grundlage ist § 6 Abs. 7 der AGB: Wir hatten dich vorher per E-Mail darauf hingewiesen, dass mehrere deiner Einsprüche offensichtlich unbegründet waren. Diese Entscheidung hat ein Mitarbeiter von TaxiTeilen getroffen.`),
        note(t`Einsprüche per E-Mail an ${inlineLink(address, `mailto:${address}`)} und Meldungen zu einer Fahrt (§ 9 der AGB) bleiben möglich. Wir prüfen sie, und sie halten die Abrechnung ebenfalls an.`,
          { label: "Weiter möglich", tone: "neutral" }),
        fine(objectionRight()),
      ],
      reason: WHY.account,
    });
  },

  /** The objection lock ended early (admin-moderation). */
  objection_lock_lifted(note_: string): Rendered {
    return renderMail({
      subject: "Einsprüche über die App sind wieder möglich",
      preheader: "Wir haben die Sperre für Einsprüche aufgehoben.",
      kicker: { label: "Aufgehoben", tone: "success" },
      headline: "Einsprüche wieder möglich",
      blocks: [
        para(t`Wir haben die Sperre für Einsprüche über die App aufgehoben. Du kannst wieder wie gewohnt Einspruch gegen einen Taxibeleg erheben.`),
        para(t`Begründung: ${cleanName(note_, 500)}`),
        fine(t`Fragen? ${writeUs()}`),
      ],
      reason: WHY.account,
    });
  },

  /** § 11 Abs. 4: the reporter gets a confirmation of receipt. */
  chat_report_received(ctx: RideEmailContext): Rendered {
    return renderMail({
      subject: "Wir haben deine Meldung erhalten",
      preheader: "Wir prüfen die gemeldete Nachricht und melden uns mit unserer Entscheidung.",
      kicker: { label: "Meldung erhalten", tone: "neutral" },
      headline: "Danke für deine Meldung",
      blocks: [
        para(t`Du hast eine Nachricht im Gruppenchat deiner Fahrt gemeldet. Ein Mitarbeiter von TaxiTeilen prüft sie und teilt dir die Entscheidung per E-Mail mit.`),
        trip(ctx),
        fine(t`Möchtest du noch etwas ergänzen? ${writeUs()}`),
      ],
      reason: WHY.member,
    });
  },

  /** § 11 Abs. 4 and 8: the decision on a chat report, to the reporter. */
  chat_report_decided(ctx: RideEmailContext, removed: boolean, note_: string): Rendered {
    return renderMail({
      subject: removed ? "Wir haben die gemeldete Nachricht entfernt" : "Entscheidung zu deiner Meldung",
      preheader: removed ? "Die Nachricht ist im Gruppenchat nicht mehr zu sehen." : "Wir haben die gemeldete Nachricht geprüft.",
      kicker: removed ? { label: "Entfernt", tone: "success" } : { label: "Geprüft", tone: "neutral" },
      headline: "Entscheidung zu deiner Meldung",
      blocks: [
        para(removed
          ? t`Wir haben die von dir gemeldete Nachricht geprüft und aus dem Gruppenchat entfernt.`
          : t`Wir haben die von dir gemeldete Nachricht geprüft. Sie verstößt nach unserer Prüfung nicht gegen unsere AGB oder das Gesetz und bleibt deshalb stehen.`),
        trip(ctx),
        para(t`Begründung: ${cleanName(note_, 500)}`),
        fine(objectionRight()),
      ],
      reason: WHY.reporter,
    });
  },

  /** § 11 Abs. 7: a message of the user was removed. */
  chat_message_removed(ctx: RideEmailContext, sentLabel: string, note_: string): Rendered {
    return renderMail({
      subject: "Wir haben eine deiner Nachrichten entfernt",
      preheader: "Eine Nachricht von dir im Gruppenchat ist nicht mehr zu sehen.",
      kicker: { label: "Nachricht entfernt", tone: "warning" },
      headline: "Nachricht im Gruppenchat entfernt",
      blocks: [
        para(t`Wir haben deine Nachricht vom ${sentLabel} im Gruppenchat dieser Fahrt dauerhaft entfernt. Die anderen Mitglieder sehen statt des Textes einen Hinweis.`),
        trip(ctx),
        para(t`Begründung: ${cleanName(note_, 500)}`),
        para(t`Grundlage sind § 11 Abs. 2 und 6 der AGB: Im Gruppenchat sind rechtswidrige Inhalte wie Beleidigungen, Bedrohungen oder diskriminierende Inhalte, Werbung und die Weitergabe von Daten Dritter ohne Anlass nicht erlaubt. Diese Entscheidung hat ein Mitarbeiter von TaxiTeilen getroffen.`),
        fine(objectionRight()),
      ],
      reason: WHY.member,
    });
  },
};

/** Options of enqueueEmail (one shape for account and settlement mails). */
export interface EnqueueOptions {
  /** Recipient's user id: the opt-out (reminder_emails) is looked up by user, not by address. */
  userId?: string;
  /** Replaces the address in email_send_log (process-email-queue, log_recipient). */
  logAs?: string;
  /** Per-message TTL in the queue (transactional default: 60 min); settlement notices (E.5). */
  ttlMinutes?: number;
  /** process-email-queue reports the send through mark_settlement_notice_sent (E.5). */
  notice?: { ride_group_id: string; kind: "receipt" | "amount"; shown_amount_cents: number | null; generation?: number | null };
}

/**
 * Queue a ride mail. Optional mails (reminders and hints, OPTIONAL_MAIL_LABELS
 * in account.ts) go out only while the recipient's profiles.reminder_emails is
 * true; pass `userId` so the setting is looked up by user, not by address. Any
 * other label is transactional and always queued. Returns true when queued.
 * `logAs` replaces the address in email_send_log (process-email-queue), e.g.
 * for the confirmation of an account deletion, whose address must not stay
 * behind in the log.
 */
export async function enqueueEmail(
  admin: SupabaseClient,
  to: string,
  rendered: Rendered,
  label: string,
  opts: EnqueueOptions = {},
): Promise<boolean> {
  if (isOptionalMail(label) && !(await wantsOptionalMail(admin, to, label, opts.userId))) {
    console.log("optional mail skipped (switched off in Mein Konto)", { label });
    return false;
  }
  const messageId = crypto.randomUUID();
  const payload: Record<string, unknown> = {
    run_id: crypto.randomUUID(),
    message_id: messageId,
    to,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    purpose: "transactional",
    label,
    ...(opts.logAs ? { log_recipient: opts.logAs } : {}),
    queued_at: new Date().toISOString(),
  };
  // Settlement notices (E.5) only; every other mail keeps the queue default.
  if (opts.ttlMinutes) payload.ttl_minutes = opts.ttlMinutes;
  if (opts.notice) payload.notice = opts.notice;
  const { error } = await admin.rpc("enqueue_email", {
    queue_name: "transactional_emails",
    payload,
  });
  if (error) {
    console.error("Failed to enqueue email", { label, error });
    return false;
  }
  return true;
}

/** reminder_emails of the recipient; a failed or ambiguous lookup skips the (optional) mail. */
async function wantsOptionalMail(
  admin: SupabaseClient,
  to: string,
  label: string,
  userId?: string,
): Promise<boolean> {
  const query = admin.from("profiles").select("reminder_emails");
  const { data, error } = await (userId ? query.eq("user_id", userId) : query.eq("email", to)).maybeSingle();
  if (error || !data) {
    if (error) console.warn("reminder_emails lookup failed, optional mail skipped", { label, error: error.message });
    return false;
  }
  return shouldSendMail(label, (data as { reminder_emails?: boolean | null }).reminder_emails);
}

export function departureLabel(departureAtIso: string): string {
  return new Intl.DateTimeFormat("de-DE", {
    weekday: "short",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  }).format(new Date(departureAtIso)) + " Uhr";
}
