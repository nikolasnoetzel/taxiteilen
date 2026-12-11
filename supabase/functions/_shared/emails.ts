// Transactional ride emails, delivered through the pgmq queue
// (process-email-queue drains 'transactional_emails' via Resend; the sender
// address is server config — EMAIL_FROM — never part of the payload).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { formatEuro } from "./pricing.ts";
import { siteUrl } from "./config.ts";
import { PAYOUT_DELAY_HOURS, STRIKES_UNTIL_BLOCKED } from "./policy.ts";

const BRAND_INK = "#141414";
const BRAND_PAPER = "#FAF9F6";
const BRAND_YELLOW = "#F5C518";

/** `title` is the plain-text subject; it is HTML-escaped here. */
function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html lang="de"><body style="margin:0;padding:0;background:${BRAND_PAPER};font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BRAND_INK};">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px;">
    <div style="font-size:18px;font-weight:700;letter-spacing:-0.02em;margin-bottom:24px;">
      <span style="display:inline-block;width:12px;height:12px;background:${BRAND_YELLOW};border-radius:3px;margin-right:8px;"></span>TaxiTeilen
    </div>
    <div style="background:#ffffff;border-radius:16px;padding:32px 28px;border:1px solid #ECEAE4;">
      <h1 style="font-size:20px;margin:0 0 16px;letter-spacing:-0.01em;">${esc(title)}</h1>
      ${bodyHtml}
    </div>
    <p style="font-size:12px;color:#8A877F;margin-top:20px;line-height:1.5;">
      TaxiTeilen · Taxi teilen, Kosten sparen ·
      <a href="${siteUrl()}" style="color:#8A877F;">${siteUrl().replace(/^https?:\/\//, "")}</a>
    </p>
  </div></body></html>`;
}

/** HTML-escape user-supplied text (names, meeting points). */
export function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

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

function p(text: string): string {
  return `<p style="font-size:15px;line-height:1.6;margin:0 0 14px;">${text}</p>`;
}

function cta(label: string, url: string): string {
  return `<a href="${url}" style="display:inline-block;background:${BRAND_INK};color:#fff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:999px;margin-top:6px;">${label}</a>`;
}

export interface RideEmailContext {
  routeName: string;      // "Kiel → Hamburg Airport"
  departureLabel: string; // "Mo., 14. Juli, 06:30 Uhr"
  rideUrl: string;
}

export function rideUrl(groupId: string): string {
  return `${siteUrl()}/fahrt/${groupId}`;
}

export type Rendered = { subject: string; html: string; text: string };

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
 */
export type DisputePayoutState = "paused" | "before_departure" | "none" | "scheduled" | "due";

/** What a dispute decision means for the initiator (resolve-dispute). */
export interface DisputeInitiatorInfo {
  /** resolved_refund: the reporter's share that is refunded instead of paid out. */
  withheldCents: number;
  /** resolved_refund / resolved_payout: where the payout stands now. */
  payout: DisputePayoutState;
  /** resolved_dissolve: a strike was recorded for the initiator. */
  strike: boolean;
  /** Their strikes including this one; null when unknown. */
  strikeCount: number | null;
}

export const templates = {
  join_confirmed(ctx: RideEmailContext, amountCents: number): Rendered {
    const subject = `Du bist dabei: ${ctx.routeName}`;
    const body =
      p(`Deine Zahlung über <strong>${formatEuro(amountCents)}</strong> ist eingegangen — dein Platz für die Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> ist reserviert.`) +
      p(`Kostenlos stornieren kannst du bis 24 Stunden vor Abfahrt. Danach wird der Betrag einbehalten.`) +
      cta("Zur Fahrt", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Deine Zahlung über ${formatEuro(amountCents)} ist eingegangen. Fahrt: ${ctx.routeName}, ${ctx.departureLabel}. Details: ${ctx.rideUrl}` };
  },

  new_rider(ctx: RideEmailContext, rawRiderName: string, seatsLeft: number): Rendered {
    const riderName = cleanName(rawRiderName);
    const subject = `${riderName} fährt mit (${ctx.routeName})`;
    const body =
      p(`<strong>${esc(riderName)}</strong> hat sich deiner Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> angeschlossen.`) +
      p(seatsLeft > 0 ? `Es ${seatsLeft === 1 ? "ist noch 1 Platz" : `sind noch ${seatsLeft} Plätze`} frei.` : `Die Fahrt ist damit voll besetzt.`) +
      cta("Zur Fahrt", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `${riderName} ist deiner Fahrt ${ctx.routeName} am ${ctx.departureLabel} beigetreten. ${ctx.rideUrl}` };
  },

  ride_locked_rider(ctx: RideEmailContext, meetingPoint: string | null): Rendered {
    const subject = `Fahrt ist fix: ${ctx.routeName}`;
    const body =
      p(`Deine Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> ist jetzt verbindlich.`) +
      (meetingPoint ? p(`Treffpunkt: <strong>${esc(meetingPoint)}</strong>`) : "") +
      p(`Bitte sei pünktlich — bei Nichterscheinen wird dein Beitrag einbehalten.`) +
      cta("Details & Gruppenchat", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Deine Fahrt ${ctx.routeName} am ${ctx.departureLabel} ist fix. ${meetingPoint ? `Treffpunkt: ${meetingPoint}. ` : ""}${ctx.rideUrl}` };
  },

  ride_locked_initiator(ctx: RideEmailContext, riders: number, expectedPayoutCents: number): Rendered {
    const subject = `Fahrt ist fix: ${ctx.routeName} — ${riders} Mitfahrer`;
    const body =
      p(`Deine Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> ist fix: <strong>${riders} Mitfahrer</strong> sind verbindlich dabei.`) +
      p(`Nach der Fahrt erhältst du voraussichtlich <strong>${formatEuro(expectedPayoutCents)}</strong> (Auszahlung ca. 48 Stunden nach Abfahrt).`) +
      p(`Denk daran, das Taxi telefonisch vorzubestellen — Empfehlungen findest du auf der Fahrtseite.`) +
      cta("Zur Fahrt", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Fahrt fix: ${ctx.routeName} am ${ctx.departureLabel}, ${riders} Mitfahrer. Erwartete Auszahlung ${formatEuro(expectedPayoutCents)}. ${ctx.rideUrl}` };
  },

  reminder(ctx: RideEmailContext): Rendered {
    const subject = `Bald geht's los: ${ctx.routeName}`;
    const body =
      p(`Erinnerung: Deine Fahrt <strong>${ctx.routeName}</strong> startet am <strong>${ctx.departureLabel}</strong>.`) +
      p(`Kostenlos stornieren kannst du nur noch bis 24 Stunden vor Abfahrt.`) +
      cta("Zur Fahrt", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Erinnerung: ${ctx.routeName} am ${ctx.departureLabel}. ${ctx.rideUrl}` };
  },

  cancelled_free(ctx: RideEmailContext, amountCents: number): Rendered {
    const subject = `Storno bestätigt: ${ctx.routeName}`;
    const body =
      p(`Deine Teilnahme an der Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> wurde storniert.`) +
      p(`Die Rückerstattung über <strong>${formatEuro(amountCents)}</strong> ist unterwegs und erscheint je nach Bank innerhalb von 5–10 Werktagen.`);
    return { subject, html: layout(subject, body), text: `Storno bestätigt. Rückerstattung ${formatEuro(amountCents)} unterwegs.` };
  },

  cancelled_late(ctx: RideEmailContext, amountCents: number): Rendered {
    const subject = `Storno erhalten: ${ctx.routeName}`;
    const body =
      p(`Deine Teilnahme an der Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> wurde storniert.`) +
      p(`Da die Stornierung weniger als 24 Stunden vor Abfahrt erfolgt ist, wird der Betrag von <strong>${formatEuro(amountCents)}</strong> gemäß unserer Stornoregeln einbehalten.`);
    return { subject, html: layout(subject, body), text: `Storno <24h: Betrag ${formatEuro(amountCents)} wird einbehalten.` };
  },

  seat_freed(ctx: RideEmailContext, rawRiderName: string): Rendered {
    const riderName = cleanName(rawRiderName);
    const subject = `Platz frei geworden: ${ctx.routeName}`;
    const body =
      p(`<strong>${esc(riderName)}</strong> hat die Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> verlassen. Der Platz ist wieder frei.`) +
      cta("Zur Fahrt", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `${riderName} hat die Fahrt verlassen. ${ctx.rideUrl}` };
  },

  ride_dissolved(ctx: RideEmailContext, amountCents: number | null): Rendered {
    const subject = `Fahrt abgesagt: ${ctx.routeName}`;
    const body =
      p(`Die Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> wurde leider abgesagt.`) +
      (amountCents ? p(`Dein Beitrag von <strong>${formatEuro(amountCents)}</strong> wird vollständig zurückerstattet (5–10 Werktage).`) : "") +
      p(`Schau gern nach einer anderen Fahrt auf derselben Strecke.`) +
      cta("Fahrten ansehen", siteUrl());
    return { subject, html: layout(subject, body), text: `Fahrt abgesagt: ${ctx.routeName} am ${ctx.departureLabel}.${amountCents ? ` Rückerstattung ${formatEuro(amountCents)} unterwegs.` : ""}` };
  },

  takeover_offer(ctx: RideEmailContext, deadlineLabel: string): Rendered {
    const subject = `Initiator gesucht: ${ctx.routeName}`;
    const body =
      p(`Der Initiator deiner Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> hat abgesagt.`) +
      p(`Du kannst die Fahrt als neue:r Initiator:in übernehmen (du bestellst das Taxi, zahlst den Fahrer und erhältst die Anteile der Mitfahrer). Dein eigener Beitrag wird dir dafür zurückerstattet.`) +
      p(`Übernimmt bis <strong>${deadlineLabel}</strong> niemand, wird die Fahrt aufgelöst und alle Beiträge werden vollständig erstattet.`) +
      cta("Fahrt übernehmen", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Initiator hat abgesagt. Übernimm die Fahrt bis ${deadlineLabel}, sonst wird sie aufgelöst: ${ctx.rideUrl}` };
  },

  payout_sent(ctx: RideEmailContext, amountCents: number): Rendered {
    const subject = `Auszahlung unterwegs: ${formatEuro(amountCents)}`;
    const body =
      p(`Für deine Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> haben wir <strong>${formatEuro(amountCents)}</strong> an dein Konto überwiesen.`) +
      p(`Die Gutschrift erfolgt je nach Bank innerhalb weniger Werktage.`);
    return { subject, html: layout(subject, body), text: `Auszahlung ${formatEuro(amountCents)} für ${ctx.routeName} unterwegs.` };
  },

  no_show_marked(ctx: RideEmailContext, amountCents: number): Rendered {
    const subject = `Nichterscheinen vermerkt: ${ctx.routeName}`;
    const body =
      p(`Der Initiator hat vermerkt, dass du bei der Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> nicht erschienen bist. Dein Beitrag von <strong>${formatEuro(amountCents)}</strong> wird gemäß Stornoregeln einbehalten.`) +
      p(`Stimmt das nicht? Dann melde dich innerhalb von 48 Stunden nach Abfahrt über die Fahrtseite (Problem melden).`) +
      cta("Problem melden", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `No-Show vermerkt für ${ctx.routeName}. Widerspruch innerhalb 48h: ${ctx.rideUrl}` };
  },

  unfilled_choice(ctx: RideEmailContext): Rendered {
    const subject = `Noch keine Mitfahrer: ${ctx.routeName}`;
    const body =
      p(`Für deine Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> hat sich bislang niemand angemeldet.`) +
      p(`Du kannst die Fahrt kostenlos absagen oder sie offen lassen — vielleicht springt noch jemand kurzfristig auf. Ohne Mitfahrer entstehen dir keinerlei Kosten oder Pflichten.`) +
      cta("Fahrt verwalten", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Noch keine Mitfahrer für ${ctx.routeName}. Verwalten: ${ctx.rideUrl}` };
  },

  payout_blocked(ctx: RideEmailContext, amountCents: number): Rendered {
    const subject = `Auszahlung wartet auf dich: ${ctx.routeName}`;
    const body =
      p(`Für deine Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> liegen <strong>${formatEuro(amountCents)}</strong> zur Auszahlung bereit — aber dein Auszahlungskonto ist nicht (mehr) vollständig eingerichtet.`) +
      p(`Bitte vervollständige dein Stripe-Konto im Dashboard, dann zahlen wir automatisch aus.`) +
      cta("Zahlungsempfang prüfen", `${siteUrl()}/dashboard`);
    return { subject, html: layout(subject, body), text: `${formatEuro(amountCents)} warten auf Auszahlung — bitte Stripe-Konto vervollständigen: ${siteUrl()}/dashboard` };
  },

  dispute_opened(ctx: RideEmailContext): Rendered {
    const subject = `Problem gemeldet: ${ctx.routeName}`;
    const body =
      p(`Für die Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> wurde ein Problem gemeldet. Die Auszahlung ist pausiert, bis wir den Fall geprüft haben.`) +
      p(`Wir melden uns, sobald es eine Entscheidung gibt.`);
    return { subject, html: layout(subject, body), text: `Problem gemeldet für ${ctx.routeName}. Auszahlung pausiert.` };
  },

  // ----- dispute decisions (resolve-dispute) -----
  // refundedCents: what this decision refunds to the reporter (amount incl. fee).
  dispute_resolved_reporter(ctx: RideEmailContext, resolution: DisputeResolution, refundedCents: number): Rendered {
    const subject = `Entscheidung zu deiner Meldung: ${ctx.routeName}`;
    const checked = `Wir haben deine Meldung zur Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> geprüft`;
    const checkedText = `Wir haben deine Meldung zur Fahrt ${ctx.routeName} am ${ctx.departureLabel} geprüft`;
    const amount = formatEuro(refundedCents);
    let decision: string;
    let decisionText: string;
    if (resolution === "resolved_refund" && refundedCents > 0) {
      decision =
        p(`${checked} und erstatten dir deinen Beitrag von <strong>${amount}</strong> vollständig.`) +
        p(`Die Rückerstattung erscheint je nach Bank innerhalb von 5–10 Werktagen.`);
      decisionText = `${checkedText} und erstatten dir deinen Beitrag von ${amount} vollständig (5–10 Werktage).`;
    } else if (resolution === "resolved_refund") {
      decision =
        p(`${checked} und zu deinen Gunsten entschieden.`) +
        p(`Eine Zahlung von dir, die wir erstatten könnten, ist für diese Fahrt nicht mehr offen.`);
      decisionText = `${checkedText} und zu deinen Gunsten entschieden. Eine Zahlung von dir ist für diese Fahrt nicht mehr offen.`;
    } else if (resolution === "resolved_dissolve") {
      decision =
        p(`${checked} und die Fahrt aufgelöst.`) +
        p(refundedCents > 0
          ? `Alle Beiträge werden vollständig erstattet — deine Rückerstattung über <strong>${amount}</strong> erscheint je nach Bank innerhalb von 5–10 Werktagen.`
          : `Alle Beiträge der Gruppe werden vollständig erstattet.`);
      decisionText = `${checkedText} und die Fahrt aufgelöst. Alle Beiträge werden vollständig erstattet${refundedCents > 0 ? `, deiner über ${amount} (5–10 Werktage)` : ""}.`;
    } else {
      decision =
        p(`${checked}.`) +
        p(`Die Abrechnung der Fahrt bleibt unverändert — eine Erstattung ist nicht vorgesehen.`);
      decisionText = `${checkedText}. Die Abrechnung der Fahrt bleibt unverändert, eine Erstattung ist nicht vorgesehen.`;
    }
    const body = decision + p(`Danke, dass du uns Bescheid gegeben hast.`) + cta("Zur Fahrt", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `${decisionText} ${ctx.rideUrl}` };
  },

  dispute_resolved_initiator(ctx: RideEmailContext, resolution: DisputeResolution, info: DisputeInitiatorInfo): Rendered {
    const subject = `Entscheidung zur Meldung: ${ctx.routeName}`;
    const lines: { html: string; text: string }[] = [{
      html: `Wir haben das gemeldete Problem zu deiner Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> geprüft.`,
      text: `Wir haben das gemeldete Problem zu deiner Fahrt ${ctx.routeName} am ${ctx.departureLabel} geprüft.`,
    }];
    const line = (html: string) => lines.push({ html, text: html.replace(/<\/?strong>/g, "") });

    if (resolution === "resolved_dissolve") {
      line(`Wir haben die Fahrt deshalb aufgelöst: Alle Mitfahrer erhalten ihren Beitrag vollständig zurück, eine Auszahlung an dich gibt es für diese Fahrt nicht.`);
      if (info.strike) {
        const reason = `Nach unserer Prüfung ist die Fahrt ausgefallen, weil du als Initiator nicht erschienen bist.`;
        const count = info.strikeCount;
        if (count !== null && count >= STRIKES_UNTIL_BLOCKED) {
          line(`${reason} Dafür haben wir dir einen Strike vermerkt. Mit jetzt ${count} Strikes ist dein Konto gesperrt: Neue Fahrten anbieten oder buchen ist nicht mehr möglich.`);
        } else {
          line(`${reason} Dafür haben wir dir einen Strike vermerkt${count !== null ? ` (jetzt ${count} von ${STRIKES_UNTIL_BLOCKED})` : ""} — bei ${STRIKES_UNTIL_BLOCKED} Strikes wird das Konto gesperrt.`);
        }
      }
    } else {
      if (resolution === "resolved_payout") {
        line(`An der Abrechnung der Fahrt ändert sich nichts.`);
      } else if (info.withheldCents > 0) {
        line(`Wir erstatten der meldenden Person ihren Beitrag. Ihr Anteil von <strong>${formatEuro(info.withheldCents)}</strong> wird deshalb nicht an dich ausgezahlt.`);
      } else {
        line(`Wir haben zugunsten der meldenden Person entschieden; an deiner Auszahlung ändert das nichts.`);
      }
      const confirmation = `Sobald das Geld unterwegs ist, bekommst du von uns eine Bestätigung mit dem Betrag.`;
      const payoutLine: Record<DisputePayoutState, string> = {
        paused: `Zu deiner Fahrt ist noch eine weitere Meldung offen. Die Auszahlung bleibt pausiert, bis wir auch diese geprüft haben — wir melden uns wieder per E-Mail.`,
        before_departure: `Für die Auszahlung gilt der normale Ablauf: Etwa ${PAYOUT_DELAY_HOURS} Stunden nach Abfahrt überweisen wir dir die Anteile deiner Mitfahrer automatisch.`,
        none: `Da keine Anteile mehr offen sind, gibt es für diese Fahrt keine Auszahlung.`,
        scheduled: `Die Auszahlung ist freigegeben: Wir überweisen dir die Anteile deiner Mitfahrer wie geplant etwa ${PAYOUT_DELAY_HOURS} Stunden nach Abfahrt. ${confirmation}`,
        due: `Die Auszahlung ist wieder freigegeben: Wir überweisen dir die Anteile deiner Mitfahrer in Kürze automatisch. ${confirmation}`,
      };
      line(payoutLine[info.payout]);
    }

    const body = lines.map((l) => p(l.html)).join("") + cta("Zur Fahrt", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `${lines.map((l) => l.text).join(" ")} ${ctx.rideUrl}` };
  },

  // ----- booking cancelled before any money was taken (cancel-membership) -----
  booking_cancelled_unpaid(ctx: RideEmailContext): Rendered {
    const subject = `Buchung storniert: ${ctx.routeName}`;
    const body =
      p(`Deine Buchung für die Fahrt <strong>${ctx.routeName}</strong> am <strong>${ctx.departureLabel}</strong> wurde storniert.`) +
      p(`Da keine Zahlung abgeschlossen war, wurde dir nichts berechnet.`) +
      p(`<span style="font-size:13px;color:#8A877F;">Ist eine Zahlung im selben Moment doch noch durchgegangen, erstatten wir sie automatisch in voller Höhe.</span>`) +
      cta("Zur Fahrt", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Deine Buchung für ${ctx.routeName} am ${ctx.departureLabel} wurde storniert. Es wurde dir nichts berechnet. ${ctx.rideUrl}` };
  },

  // ----- account e-mails (sent directly by auth-signup / auth-recover) -----
  confirm_signup(rawName: string, link: string): Rendered {
    const name = cleanName(rawName);
    const validity = authLinkValidity();
    const subject = "Bitte bestätige deine E-Mail-Adresse";
    const body =
      p(name ? `Hallo ${esc(name)}, willkommen bei TaxiTeilen!` : `Hallo, willkommen bei TaxiTeilen!`) +
      p(`Bitte bestätige deine E-Mail-Adresse, damit du Fahrten anbieten und dich Fahrten anschließen kannst.`) +
      cta("E-Mail bestätigen", link) +
      p(`<span style="font-size:13px;color:#8A877F;">Der Link ist ${validity} gültig. Ist er abgelaufen, melde dich einfach mit deiner E-Mail-Adresse und deinem Passwort an — dort kannst du dir einen neuen Link schicken lassen. Wenn du dich nicht registriert hast, ignoriere diese E-Mail einfach.</span>`);
    return { subject, html: layout(subject, body), text: `Willkommen bei TaxiTeilen! Bitte bestätige deine E-Mail-Adresse (Link ${validity} gültig): ${link}` };
  },

  // Re-registration of an address whose account was never confirmed: the
  // link is a recovery link, so whoever owns the inbox confirms it AND sets
  // the password (a password typed by an earlier registrant never survives).
  confirm_signup_set_password(rawName: string, link: string): Rendered {
    const name = cleanName(rawName);
    const validity = authLinkValidity();
    const subject = "Bitte bestätige deine E-Mail-Adresse";
    const body =
      p(name ? `Hallo ${esc(name)}, willkommen bei TaxiTeilen!` : `Hallo, willkommen bei TaxiTeilen!`) +
      p(`Für diese E-Mail-Adresse gab es schon eine unbestätigte Registrierung. Zu deiner Sicherheit legst du dein Passwort deshalb direkt nach der Bestätigung fest.`) +
      cta("E-Mail bestätigen & Passwort festlegen", link) +
      p(`<span style="font-size:13px;color:#8A877F;">Der Link ist ${validity} gültig. Ältere Bestätigungslinks für diese Adresse funktionieren nicht mehr. Wenn du dich nicht registriert hast, ignoriere diese E-Mail einfach — ohne Klick auf den Link wird kein Konto aktiv.</span>`);
    return { subject, html: layout(subject, body), text: `Willkommen bei TaxiTeilen! Bitte bestätige deine E-Mail-Adresse und lege danach dein Passwort fest (Link ${validity} gültig): ${link}` };
  },

  // pendingSignup: the account was never confirmed. auth-recover has replaced
  // its password (it may have been chosen by someone else), so "your password
  // stays unchanged" would be wrong; the link confirms the address and sets
  // the password.
  reset_password(link: string, pendingSignup = false): Rendered {
    const validity = authLinkValidity();
    const subject = "Passwort zurücksetzen";
    const footer = pendingSignup
      ? `Der Link ist ${validity} gültig. Deine Registrierung war noch nicht bestätigt: Mit dem Link bestätigst du deine E-Mail-Adresse und legst dein Passwort fest. Ältere Bestätigungslinks für diese Adresse funktionieren nicht mehr. Wenn du das nicht warst, ignoriere diese E-Mail einfach — ohne Klick auf den Link wird kein Konto aktiv.`
      : `Der Link ist ${validity} gültig. Wenn du das nicht warst, kannst du diese E-Mail ignorieren — dein Passwort bleibt unverändert.`;
    const body =
      p(`Du hast angefordert, dein Passwort zurückzusetzen.`) +
      cta("Neues Passwort festlegen", link) +
      p(`<span style="font-size:13px;color:#8A877F;">${footer}</span>`);
    return {
      subject,
      html: layout(subject, body),
      text: pendingSignup
        ? `Passwort festlegen und E-Mail-Adresse bestätigen (Link ${validity} gültig): ${link}`
        : `Passwort zurücksetzen (Link ${validity} gültig): ${link}`,
    };
  },

  account_exists(resetLink: string): Rendered {
    const subject = "Du hast bereits ein Konto";
    const body =
      p(`Jemand (vermutlich du) wollte sich mit dieser E-Mail-Adresse neu registrieren — es gibt aber bereits ein Konto.`) +
      cta("Zur Anmeldung", `${siteUrl()}/auth`) +
      p(`Passwort vergessen? <a href="${resetLink}" style="color:#141414;">Hier ein neues festlegen</a>.`);
    return { subject, html: layout(subject, body), text: `Es gibt bereits ein Konto mit dieser Adresse. Anmelden: ${siteUrl()}/auth — Passwort zurücksetzen: ${resetLink}` };
  },

  flight_cancelled(ctx: RideEmailContext, rawRiderName: string, flightNumber: string): Rendered {
    const riderName = cleanName(rawRiderName);
    const subject = `Flug ${flightNumber} annulliert (${ctx.routeName})`;
    const body =
      p(`Der Flug <strong>${esc(flightNumber)}</strong> von <strong>${esc(riderName)}</strong> wurde laut Fluginformation <strong>annulliert</strong>.`) +
      p(`Eure Fahrt <strong>${ctx.routeName}</strong> ist für <strong>${ctx.departureLabel}</strong> geplant. Bitte stimmt euch im Gruppenchat ab, wie ihr weiter vorgeht.`) +
      cta("Zum Gruppenchat", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Flug ${flightNumber} (${riderName}) wurde annulliert. Fahrt ${ctx.routeName}, ${ctx.departureLabel}. Abstimmen: ${ctx.rideUrl}` };
  },

  // ----- flight delay (cron-flight-status) -----
  flight_delayed(ctx: RideEmailContext, rawRiderName: string, flightNumber: string, delayMinutes: number, estimatedLabel: string): Rendered {
    const riderName = cleanName(rawRiderName);
    const subject = `Flug ${flightNumber} verspätet sich (${ctx.routeName})`;
    const body =
      p(`Der Flug <strong>${esc(flightNumber)}</strong> von <strong>${esc(riderName)}</strong> ist voraussichtlich <strong>${delayMinutes} Minuten</strong> verspätet — neue erwartete Landung: <strong>${estimatedLabel}</strong>.`) +
      p(`Eure Fahrt <strong>${ctx.routeName}</strong> ist für <strong>${ctx.departureLabel}</strong> geplant. Stimmt euch im Gruppenchat ab, ob ihr wartet.`) +
      cta("Zum Gruppenchat", ctx.rideUrl);
    return { subject, html: layout(subject, body), text: `Flug ${flightNumber} (${riderName}) ist ca. ${delayMinutes} Min. verspätet, erwartete Landung ${estimatedLabel}. Fahrt ${ctx.routeName}, ${ctx.departureLabel}. Abstimmen: ${ctx.rideUrl}` };
  },
};

export async function enqueueEmail(
  admin: SupabaseClient,
  to: string,
  rendered: Rendered,
  label: string
): Promise<void> {
  const messageId = crypto.randomUUID();
  const { error } = await admin.rpc("enqueue_email", {
    queue_name: "transactional_emails",
    payload: {
      run_id: crypto.randomUUID(),
      message_id: messageId,
      to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      purpose: "transactional",
      label,
      queued_at: new Date().toISOString(),
    },
  });
  if (error) console.error("Failed to enqueue email", { label, to, error });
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
