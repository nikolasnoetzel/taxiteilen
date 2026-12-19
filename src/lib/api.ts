// Typed wrappers around the edge functions, with German error translation.
import { supabase } from "@/integrations/supabase/client";
import type { ChatReportReason } from "@/lib/chat";
import { safeInternalPath } from "@/lib/redirect";
import type {
  AdminSettlementCard,
  AdminTopupActionInput,
  AdminSettlementList,
  BlindReadInput,
  NoReceiptReason,
  ObjectionReasonCode,
  ReviewDecisionInput,
  SubmitReceiptInput,
  SubmitReceiptResult,
  TopupCheckoutResult,
} from "@/lib/settlement-api";

const GENERIC_ERROR = "Etwas ist schiefgelaufen. Bitte versuche es erneut.";
const SUPPORT_EMAIL = "support@taxi-teilen.de";

const ERROR_MESSAGES: Record<string, string> = {
  not_authenticated: "Bitte melde dich zuerst an.",
  account_blocked: "Dein Konto ist gesperrt. Bitte kontaktiere den Support.",
  connect_onboarding_required: "Richte zuerst den Zahlungsempfang ein, um Fahrten anzubieten.",
  group_not_found: "Diese Fahrt existiert nicht mehr.",
  group_not_joinable: "Dieser Fahrt kann nicht mehr beigetreten werden.",
  too_close_to_departure: "Die Abfahrt ist zu knapp. Beitreten kannst du bis 1 Stunde vor Abfahrt.",
  already_member: "Du bist bei dieser Fahrt bereits dabei.",
  not_enough_seats: "Nicht genügend freie Plätze.",
  departure_too_soon: "Die Abfahrt muss mindestens 1 Stunde in der Zukunft liegen.",
  departure_too_far: "Fahrten können maximal 90 Tage im Voraus angelegt werden.",
  route_not_found: "Diese Strecke ist nicht verfügbar.",
  not_a_member: "Du bist bei dieser Fahrt nicht dabei.",
  // Nachbelastung (D2)
  topup_open:
    "Für eine frühere Fahrt ist noch eine Nachzahlung offen. Bitte bezahl sie zuerst, du findest sie unter „Zu erledigen“.",
  topup_not_payable: "Diese Nachzahlung kannst du gerade nicht bezahlen. Sie ist schon erledigt oder wird noch geprüft.",
  topup_already_paid: "Diese Nachzahlung ist schon bezahlt. Danke!",
  topup_not_found: "Diese Nachzahlung gibt es nicht oder sie gehört zu einem anderen Konto.",
  topup_confirmation_required:
    "Der Betrag liegt über der Puffergrenze. Bitte bestätige die Nachbelastung und prüfe, ob Datum, Uhrzeit, Start und Ziel auf dem Beleg zur Fahrt passen.",
  decision_not_allowed: "Diese Entscheidung passt nicht zu den Regeln dieser Fahrt.",
  // Admin: Nachzahlungen (admin-topup-action)
  action_not_allowed: "Das geht im jetzigen Zustand der Nachzahlung nicht. Bitte lade die Liste neu.",
  checkout_open: "Die Zahlungsseite ist gerade offen. Bitte versuch es in ein paar Minuten noch einmal.",
  invalid_days: "Bitte 1 bis 14 Tage angeben.",
  attempts_exhausted: "Es gab schon drei Versuche mit der Karte. Bitte den Zahlungslink nutzen.",
  charge_blocked: "Für diese Fahrt läuft ein Einspruch oder eine Rückbuchung. Erst klären, dann neu abbuchen.",
  busy: "Die Nachzahlung wird gerade bearbeitet. Bitte versuch es gleich noch einmal.",
  not_initiator: "Nur der Initiator kann das tun.",
  use_cancel_ride: "Als Initiator sagst du die ganze Fahrt ab.",
  group_not_cancellable: "Diese Fahrt kann nicht mehr storniert werden.",
  no_takeover_open: "Für diese Fahrt wird gerade kein Initiator gesucht.",
  takeover_expired: "Das Übernahme-Fenster ist abgelaufen.",
  ride_not_departed: "Das geht erst nach der Abfahrt.",
  ride_departed: "Die Abfahrt ist vorbei, stornieren geht nicht mehr. Gab es ein Problem mit der Fahrt? Dann melde es über „Problem melden“.",
  window_closed: "Das Zeitfenster dafür ist abgelaufen.",
  dispute_already_open: "Du hast bereits ein Problem gemeldet.",
  dispute_window_closed:
    "Probleme kannst du nur bis 48 Stunden nach der Abfahrt melden. Diese Frist ist abgelaufen.",
  payout_already_done: "Die Auszahlung ist bereits erfolgt.",
  dispute_not_found: "Dieser Fall ist bereits entschieden oder existiert nicht.",
  membership_changed:
    "Deine Buchung hat sich gerade geändert. Bitte lade die Seite neu und prüfe den aktuellen Stand.",
  // mark-no-show: the initiator marks someone else's seat, so not "Deine Buchung"
  rider_booking_changed:
    "Die Buchung dieses Mitfahrers hat sich gerade geändert, zum Beispiel durch eine Stornierung. Bitte lade die Seite neu und prüfe den aktuellen Stand.",
  // Admin (resolve-dispute). These only stand in when the function sends no
  // text of its own (see SERVER_TEXT_FIRST).
  chargeback_decision_required:
    "Bei einer Kartenrückbuchung entscheidet die Bank über das Geld, erstatten oder auflösen geht hier nicht. Schließe den Fall mit „Auszahlung freigeben“ (Rückbuchung gewonnen oder Verlust übernommen) oder mit „Rückbuchung verloren“.",
  transfer_exists_check_by_hand:
    "Die Auszahlung an den Initiator ist doch erfolgt (jetzt vermerkt), deshalb wurde nichts erstattet. Erstatte erst, nachdem du den Transfer im Stripe-Dashboard zurückgebucht hast, oder schließe den Fall mit „Auszahlung freigeben“.",
  chargeback_open:
    "Für diese Zahlung läuft eine Kartenrückbuchung, Stripe lässt keine Erstattung zu. Entscheide zuerst die Rückbuchung und dann diesen Fall.",
  not_a_chargeback: "„Rückbuchung verloren“ gibt es nur für Kartenrückbuchungen.",
  chargeback_not_found: "Diese Rückbuchung finden wir bei Stripe nicht. Prüfe sie im Stripe-Dashboard.",
  chargeback_not_lost:
    "Stripe führt die Rückbuchung noch nicht als verloren. „Rückbuchung verloren“ geht erst, wenn sie verloren oder akzeptiert ist. Trägt die Plattform den Verlust, gib stattdessen die Auszahlung frei.",
  chargeback_payment_not_found: "Zu dieser Rückbuchung gibt es in der Fahrt keine Zahlung.",
  group_not_dissolvable: "Die Fahrt kann in ihrem jetzigen Status nicht aufgelöst werden. Bitte lade die Seite neu.",
  // Thrown after the money step: only closing the case failed. The same
  // decision again is safe (refunds are idempotent, strike and mails follow the close).
  update_failed:
    "Die Entscheidung wurde ausgeführt, der Fall konnte aber nicht als entschieden gespeichert werden. Bitte wähle dieselbe Entscheidung noch einmal.",
  forbidden: "Dafür fehlt dir die Berechtigung.",
  invalid_email: "Bitte gib eine gültige E-Mail-Adresse ein.",
  weak_password: "Dein Passwort braucht mindestens 8 Zeichen.",
  invalid_name: "Bitte gib deinen vollständigen Namen ein.",
  terms_required: "Bitte akzeptiere die AGB.",
  privacy_required: "Bitte bestätige, dass du die Datenschutzerklärung zur Kenntnis genommen hast.",
  age_required: "TaxiTeilen kannst du erst ab 18 Jahren nutzen. Bitte bestätige dein Alter.",
  rate_limited: "Zu viele Versuche. Bitte warte einen Moment.",
  signup_failed: "Die Registrierung hat nicht geklappt. Bitte versuche es erneut.",
  invalid_flight_number: "Bitte gib eine gültige Flugnummer ein, z. B. LH2042.",
  not_an_airport_pickup: "Flugnummern gibt es nur bei Fahrten ab dem Flughafen.",
  ride_closed: "Diese Fahrt ist bereits abgeschlossen.",
  invalid_request: "Ungültige Anfrage.",
  method_not_allowed: "Ungültige Anfrage.",
  missing_fields: "Da fehlt noch eine Angabe. Bitte prüfe deine Eingaben.",
  invalid_direction: "Bitte wähle, ob du zum oder vom Flughafen fährst.",
  invalid_departure: "Bitte wähle ein gültiges Datum und eine Uhrzeit.",
  create_failed: "Das hat gerade nicht geklappt. Bitte versuche es erneut.",
  profile_not_found: "Dein Profil wurde nicht gefunden. Bitte melde dich neu an.",
  reserve_failed: "Der Platz konnte gerade nicht reserviert werden. Bitte versuche es erneut.",
  checkout_in_progress: "Deine Zahlung wird gerade schon vorbereitet. Bitte versuche es in ein paar Sekunden erneut.",
  reservation_expired: "Deine Platzreservierung ist abgelaufen. Bitte lade die Seite neu und versuche es erneut.",
  email_rate_limited:
    "An diese Adresse haben wir gerade erst eine E-Mail geschickt. Bitte warte ein wenig und versuch es dann noch einmal.",
  email_failed: "Wir konnten dir gerade keine E-Mail schicken. Bitte versuch es in ein paar Minuten noch einmal.",
  // Mein Konto (account-email, account-password, account-export, account-delete, stripe-customer-portal)
  invalid_phone: "Bitte gib eine gültige Handynummer ein, z. B. 0171 1234567 oder +49 171 1234567.",
  account_deleted: "Dieses Konto wurde gelöscht.",
  email_unchanged: "Das ist schon deine aktuelle E-Mail-Adresse.",
  email_taken: "Mit dieser E-Mail-Adresse gibt es schon ein Konto. Bitte nimm eine andere.",
  wrong_password: "Das aktuelle Passwort stimmt nicht.",
  same_password: "Das neue Passwort muss sich vom aktuellen unterscheiden.",
  reauth_rate_limited: "Zu viele Versuche mit dem aktuellen Passwort. Bitte warte 15 Minuten und versuch es dann noch einmal.",
  reauth_failed: "Wir konnten dein Passwort gerade nicht prüfen. Bitte versuch es in ein paar Minuten noch einmal.",
  invalid_code: "Die Codes stimmen nicht. Bitte prüfe die 8 Ziffern aus beiden E-Mails.",
  invalid_code_new: "Der Code für die neue Adresse stimmt nicht. Bitte prüfe die 8 Ziffern aus der E-Mail an die neue Adresse.",
  invalid_code_old:
    "Der Code für deine bisherige Adresse stimmt nicht. Bitte prüfe die 8 Ziffern aus der E-Mail an deine bisherige Adresse.",
  code_expired: "Der Code ist abgelaufen oder wurde zu oft falsch eingegeben. Bitte fordere einen neuen an.",
  email_change_failed: "Die E-Mail-Adresse konnte gerade nicht geändert werden. Bitte versuch es erneut.",
  password_change_failed: "Das Passwort konnte gerade nicht geändert werden. Bitte versuch es erneut.",
  portal_not_configured: "Die Kartenverwaltung ist gerade nicht verfügbar. Bitte versuch es später noch einmal.",
  portal_failed: "Die Kartenverwaltung konnte gerade nicht geöffnet werden. Bitte versuch es erneut.",
  export_failed: "Deine Daten konnten gerade nicht zusammengestellt werden. Bitte versuch es erneut.",
  deletion_blocked: "Dein Konto kann gerade noch nicht gelöscht werden.",
  deletion_failed: "Dein Konto konnte gerade nicht gelöscht werden. Bitte versuch es erneut.",
  stripe_cleanup_failed:
    "Deine Angaben bei Stripe konnten gerade nicht entfernt werden, deshalb ist dein Konto noch nicht gelöscht. Bitte versuch es in ein paar Minuten noch einmal.",
  // Abrechnung nach Taxibeleg (Spec F.4)
  settlement_not_open: "Gerade kannst du keinen Beleg hochladen.",
  receipt_upload_closed: "Für diese Fahrt ist die Abrechnung schon abgeschlossen.",
  receipt_replace_limit: `Du hast den Beleg schon ersetzt. Schreib uns an ${SUPPORT_EMAIL}, wenn noch etwas nicht stimmt.`,
  receipt_file_missing: "Das Foto ist nicht angekommen. Bitte lade es noch einmal hoch.",
  receipt_file_invalid: "Das Foto konnten wir nicht lesen. Bitte mach ein neues Foto.",
  receipt_amount_invalid: "Bitte gib den Betrag so ein, wie er auf dem Beleg steht.",
  receipt_tip_invalid: "Das Trinkgeld kann nicht höher sein als der Betrag.",
  receipt_date_invalid: "Das Datum passt nicht zu eurer Fahrt. Bitte prüf das Datum auf dem Beleg.",
  receipt_parts_invalid: "Bei zwei Taxis brauchen wir zwei Belege.",
  confirm_required: "Bitte bestätige, dass das der Originalbeleg ist.",
  receipt_duty_required: "Bitte bestätige, dass du eine Quittung vom Taxameter verlangst.",
  rides_along_required: "Bitte bestätige, dass du selbst mitfährst.",
  objection_window_closed: `Die Frist ist abgelaufen. Schreib uns an ${SUPPORT_EMAIL}, wir schauen es uns trotzdem an.`,
  objection_already_open: "Du hast dich schon gemeldet. Wir melden uns.",
  // § 6 Abs. 7: the lock only closes the in-app path, never the objection itself.
  objections_suspended: `Einsprüche über die App sind für dich gerade gesperrt. Du kannst aber per E-Mail an ${SUPPORT_EMAIL} Einspruch erheben. Wenn die Fahrt nicht stattgefunden hat, nutze „Die Fahrt hat nicht stattgefunden“.`,
  objection_not_found: "Diese Meldung gibt es nicht mehr.",
  objection_response_closed: "Auf diese Meldung kannst du nicht mehr antworten.",
  no_receipt_yet: "Es gibt noch keinen Beleg.",
  attestation_closed: "Für diese Fahrt kannst du gerade nichts mehr angeben.",
  quote_closed: "Den Preis der Zentrale kannst du jetzt nicht mehr ändern.",
  terms_update_required: "Unsere AGB haben sich geändert. Bitte lies und bestätige sie, dann geht es weiter.",
  payout_account_blocked: `Dieses Auszahlungskonto können wir nicht verwenden. Schreib uns an ${SUPPORT_EMAIL}.`,
  settlement_locked: "Die Abrechnung läuft schon und kann nicht mehr geändert werden.",
  // Admin-Prüfung
  version_conflict: "Jemand hat den Fall gerade bearbeitet. Wir haben ihn neu geladen.",
  blind_read_required: "Bitte lies zuerst den Beleg ab.",
  attestation_required: "Ohne Bestätigung eines Mitfahrers geht das nicht.",
  amount_required: "Bitte gib den Betrag an.",
  amount_invalid: "Dieser Betrag passt nicht.",
  adjust_reason_required: "Bitte wähle den Grund für die Abweichung (§ 6 Abs. 4 AGB, Buchstaben a bis i).",
  // Admin: Einspruch oder Meldung per E-Mail (admin-record-complaint)
  complaint_user_not_found:
    "Zu dieser E-Mail-Adresse gibt es in der Fahrt keine Person. Prüf die Adresse oder nimm die Nutzer-ID.",
  complaint_not_a_member: "Die Person hat in dieser Fahrt keinen bezahlten Platz.",
  complaint_already_open: "Für diese Person und Fahrt ist schon ein Einspruch oder eine Meldung offen.",
  complaint_window_closed: "Die Frist war beim Eingang der E-Mail schon vorbei.",
  complaint_no_receipt:
    "Zu dieser Fahrt gibt es keinen Beleg, gegen den sich ein Einspruch richten kann. Erfass es als Meldung.",
  complaint_received_in_future: "Der Eingang der E-Mail liegt in der Zukunft. Bitte Datum und Uhrzeit prüfen.",
  complaint_use_objection:
    "Die Abrechnung wird schon ausgeführt. Meldungen gehen nur bis dahin. Erfass es als Einspruch, dann wartet der Rest der Abrechnung.",
  decision_note_required: "Bitte schreib kurz die Begründung. Sie geht an die Person, die den Einspruch erhoben hat.",
  objection_refund_first:
    "Buche zuerst die Erstattung (Korrektur der Buchung) oder senke die offene Nachzahlung. Ist kein Geld zu erstatten, kreuz „Keine Erstattung nötig“ an.",
  resolution_note_required: "Bitte gib eine Begründung an (mindestens 5 Zeichen). Sie geht an den Meldenden und den Initiator.",
  objection_not_open: "Dieser Einspruch ist schon entschieden. Bitte lade die Liste neu.",
  objection_in_review: "Diesen Einspruch entscheidest du in der Belegprüfung, zusammen mit dem Beleg.",
  objections_unresolved: "Bitte entscheide zuerst jede offene Meldung.",
  label_required: "Bei Betrug bitte eine Verwarnung setzen oder begründen, warum nicht.",
  correction_window_closed: "Eine Korrektur geht ab der Ausführung der Abrechnung bis 30 Tage nach ihrem Abschluss.",
  correction_too_early: "Diese Buchung ist in der Abrechnung noch nicht festgelegt. Bitte versuch es gleich noch einmal.",
  correction_failed: "Stripe hat die Erstattung abgelehnt. Bitte prüfe Betrag und Zahlung im Stripe-Dashboard.",
  correction_pending: "Für diese Zahlung ist noch eine Korrektur offen. Schick dieselbe Korrektur noch einmal, dann prüfen wir bei Stripe nach.",
  conflict_of_interest: "Diese Fahrt betrifft dich selbst. Die Prüfung macht ein anderer Admin.",
  config_invalid: "Dieser Wert passt nicht zu dieser Einstellung.",
  legal_gate_missing: "Für diesen Prüfmodus fehlt noch die rechtliche Freigabe.",
  // Moderation (admin-moderation, report-chat-message; AGB § 6 Abs. 7, § 11, § 12)
  reason_required: "Bitte gib eine Begründung an (mindestens 5 Zeichen).",
  own_account: "Das betrifft dein eigenes Konto. Das entscheidet ein anderer Admin.",
  user_not_found: "Dieses Konto gibt es nicht.",
  warning_not_found: "Diese Verwarnung gibt es nicht.",
  warning_already_revoked: "Diese Verwarnung ist schon zurückgenommen.",
  account_not_blocked: "Dieses Konto ist nicht gesperrt.",
  days_invalid: "Bitte gib 1 bis 180 Tage an.",
  objection_warning_required: "Eine Einspruchssperre geht erst, nachdem die Warn-Mail verschickt ist.",
  objections_not_locked: "Einsprüche sind für dieses Konto nicht gesperrt.",
  message_not_found: "Diese Nachricht gibt es nicht mehr.",
  message_removed: "Diese Nachricht ist schon entfernt.",
  report_not_found: "Zu dieser Nachricht ist keine Meldung mehr offen.",
  report_note_required: "Bitte beschreib kurz, was an der Nachricht nicht stimmt.",
  cannot_report_own: "Eigene Nachrichten kannst du nicht melden.",
  already_reported: "Du hast diese Nachricht schon gemeldet. Wir prüfen sie.",
  internal: GENERIC_ERROR,
};

const NETWORK_ERROR = "Keine Verbindung. Bitte prüfe dein Internet und versuche es noch einmal.";

/**
 * Codes whose server text carries what the reader needs for this very case
 * (how many payments, which decision is left, how long to wait): that text
 * wins, the entry in ERROR_MESSAGES is only the fallback. For every other code
 * our own text wins.
 */
const SERVER_TEXT_FIRST = new Set([
  // claimAddressSlot: "warte eine Minute" vs. "in der letzten Stunde schon mehrere"
  "email_rate_limited",
  "chargeback_decision_required",
  "transfer_exists_check_by_hand",
  "payout_already_done",
  "chargeback_open",
  "not_a_chargeback",
  "chargeback_not_found",
  "chargeback_not_lost", // names Stripe's current dispute status
  "chargeback_payment_not_found",
  "group_not_dissolvable", // names the ride's status
  "deletion_blocked", // names every reason that blocks the deletion
  "email_failed", // account-delete / account-email say what did NOT happen
  "amount_invalid", // settlement-correction names the refundable rest
  "correction_pending", // names the open correction's amount
  "decision_not_allowed", // says why for this ride's rules version
  "topup_confirmation_required", // names the checklist item
]);

function errorText(code: string, serverMessage: string | undefined): string {
  if (SERVER_TEXT_FIRST.has(code)) return serverMessage ?? ERROR_MESSAGES[code] ?? GENERIC_ERROR;
  return ERROR_MESSAGES[code] ?? serverMessage ?? GENERIC_ERROR;
}

/**
 * A failed edge-function call: the German text as message, plus the backend
 * error code ("network" when no response arrived) and the HTTP status if one
 * came back — e.g. to tell a 429 apart (isRateLimitError in lib/otp.ts).
 */
export class ApiRequestError extends Error {
  readonly code: string;
  readonly status?: number;
  /** Structured data the function sent with the error (ApiError details), e.g. the top-up preview */
  readonly details?: Record<string, unknown>;

  constructor(message: string, code: string, status?: number, details?: Record<string, unknown>) {
    super(message);
    this.name = "ApiRequestError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface AdminDispute {
  dispute: {
    id: string;
    ride_group_id: string;
    raised_by: string;
    reason: string;
    status: string;
    created_at: string;
    /**
     * Who opened the case (migration 20261211090000_dispute_integrity).
     * Missing while an older admin-list-disputes is deployed: then the reason
     * prefix tells (see disputeKind in Admin.tsx).
     */
    source?: "user" | "stripe_chargeback" | "stripe_partial_refund";
  };
  group: {
    id: string;
    departure_at: string;
    status: string;
    payout_due_at: string;
    initiator_id: string;
  } | null;
  routeName: string;
  reporter: { name: string | null; email: string | null; is_initiator: boolean } | null;
  payments: { user_id: string; amount_cents: number; share_cents: number; status: string }[];
}

/** An open objection after the execution started (admin-record-complaint list). */
export interface AdminLateObjection {
  id: string;
  ride_group_id: string;
  user_id: string;
  reason_code: ObjectionReasonCode;
  note: string | null;
  created_at: string;
  rider: { name: string | null; email: string | null };
  ride: { routeName: string; departure_at: string; settlement_status: string | null } | null;
}

/** Record an objection or a report that came by e-mail (admin-record-complaint). */
export type AdminRecordComplaintInput =
  | {
      action: "objection";
      ride_group_id: string;
      email?: string;
      user_id?: string;
      reason_code: ObjectionReasonCode;
      note?: string;
      received_at?: string;
    }
  | { action: "report"; ride_group_id: string; email?: string; user_id?: string; reason: string; received_at?: string };

async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // No response at all (offline, flaky mobile network): context is the fetch error
    if (error.name === "FunctionsFetchError") throw new ApiRequestError(NETWORK_ERROR, "network");
    // supabase-js wraps non-2xx responses; read our { error, message } body if there is one
    let code = "internal";
    let serverMessage: string | undefined;
    let details: Record<string, unknown> | undefined;
    const ctx = (error as { context?: Partial<Response> }).context;
    const status = typeof ctx?.status === "number" ? ctx.status : undefined;
    if (typeof ctx?.json === "function") {
      try {
        const parsed = await ctx.json();
        if (typeof parsed?.error === "string") code = parsed.error;
        if (parsed?.details && typeof parsed.details === "object") details = parsed.details as Record<string, unknown>;
        // ApiError(code) without a text sends the code itself as message: never show that raw
        if (typeof parsed?.message === "string" && parsed.message && parsed.message !== code) {
          serverMessage = parsed.message;
        }
      } catch {
        /* not JSON, e.g. a gateway error page */
      }
    }
    throw new ApiRequestError(errorText(code, serverMessage), code, status, details);
  }
  if (data?.error) {
    const serverMessage =
      typeof data.message === "string" && data.message && data.message !== data.error ? data.message : undefined;
    throw new ApiRequestError(errorText(String(data.error), serverMessage), String(data.error));
  }
  return data as T;
}

/** Where StripeOnboarding continues after Stripe sends the user back. */
export const ONBOARDING_NEXT_KEY = "taxiteilen.onboarding.next";

/** CreateRide's form draft (sessionStorage), kept across the Stripe onboarding detour. */
export const CREATE_RIDE_DRAFT_KEY = "taxiteilen.createRide.draft";

/** Stripe's return_url is fixed — remember where onboarding was started (same-site paths only). */
export function rememberOnboardingReturn(path: string) {
  const next = safeInternalPath(path, null);
  try {
    if (next) sessionStorage.setItem(ONBOARDING_NEXT_KEY, next);
    else sessionStorage.removeItem(ONBOARDING_NEXT_KEY);
  } catch {
    /* private mode: falls back to /fahrt-erstellen */
  }
}

/**
 * Opens an empty tab for a Stripe page right away, inside the tap: Safari/iOS
 * only allows window.open during the user gesture, not after an awaited
 * request. The tab shows a short note until the caller sets its location (or
 * closes it). null when the browser blocked the popup.
 */
export function openPendingTab(): Window | null {
  const tab = window.open("", "_blank");
  if (!tab) return null;
  try {
    tab.opener = null; // the Stripe page must not reach back into ours
    const doc = tab.document;
    doc.documentElement.lang = "de"; // screen readers read the note in German
    const viewport = doc.createElement("meta");
    viewport.name = "viewport";
    viewport.content = "width=device-width, initial-scale=1";
    doc.head.appendChild(viewport);
    doc.title = "Stripe wird geöffnet …";
    doc.body.textContent = "Stripe wird geöffnet …";
    doc.body.style.font = "16px system-ui, sans-serif";
    doc.body.style.padding = "24px";
  } catch {
    /* cosmetic only */
  }
  return tab;
}

export const api = {
  createRide: (input: {
    route_id: string;
    direction: "to_hub" | "from_hub";
    departure_at: string;
    meeting_point?: string;
    seats_total: number;
    num_persons: number;
    // Nur bei eingeschalteter Beleg-Abrechnung gesetzt (H.3); sonst bleibt der
    // Request-Body genau wie bisher (undefined fällt beim Serialisieren weg).
    receipt_duty_accepted?: boolean;
    accepted_terms_version?: string;
    // AGB § 2 Abs. 5: "Ich fahre selbst mit." (Pflicht, beide Modelle)
    rides_along: boolean;
  }) => invoke<{ ride_group_id: string; settlement_model?: "fixed" | "receipt" }>("create-ride", input),

  joinRide: (ride_group_id: string, num_persons: number) =>
    invoke<{ url: string }>("join-ride", { ride_group_id, num_persons }),

  cancelMembership: (ride_group_id: string) =>
    invoke<{ status: string; refunded: boolean }>("cancel-membership", { ride_group_id }),

  cancelRide: (ride_group_id: string) =>
    invoke<{ status: string; refunds: number; strike: boolean }>("cancel-ride", { ride_group_id }),

  // rides_along: "Ich fahre selbst mit." (AGB § 2 Abs. 5), required by the server;
  // receipt_duty_accepted only for receipt rides.
  takeoverInitiator: (
    ride_group_id: string,
    consent: { rides_along: boolean; receipt_duty_accepted?: boolean; accepted_terms_version?: string },
  ) => invoke<{ status: string }>("takeover-initiator", { ride_group_id, ...consent }),

  markNoShow: (ride_group_id: string, rider_user_id: string) =>
    invoke<{ status: string }>("mark-no-show", { ride_group_id, rider_user_id }),

  openDispute: (ride_group_id: string, reason: string) =>
    invoke<{ dispute_id: string }>("open-dispute", { ride_group_id, reason }),

  adminListDisputes: () =>
    invoke<{ disputes: AdminDispute[] }>("admin-list-disputes", {}),

  resolveDispute: (input: {
    dispute_id: string;
    // resolved_chargeback_lost: card chargebacks only (resolve-dispute), the bank refunded the rider
    resolution: "resolved_refund" | "resolved_payout" | "resolved_dissolve" | "resolved_chargeback_lost";
    note?: string;
    strike_initiator?: boolean;
  }) =>
    invoke<{
      status: string;
      decision?: string;
      refunds?: number;
      /** Dissolve: refunds that failed for a passing reason; cron-payout's sweep finishes them. */
      refunds_pending?: number;
      /** Dissolve: refunds Stripe refused because of an open card chargeback; the bank decides. */
      chargeback_pending?: number;
    }>("resolve-dispute", input),

  connectStatus: () =>
    invoke<{
      onboarded: boolean;
      has_account: boolean;
      details_submitted?: boolean;
      payouts_enabled?: boolean;
      requirements_due?: number;
    }>("stripe-connect-status", {}),

  connectOnboarding: () =>
    invoke<{ url?: string; already_complete?: boolean; dashboard_url?: string }>("stripe-connect-onboarding", {}),

  setFlight: (ride_group_id: string, flight_number: string | null) =>
    // monitoring: whether delay alerts actually go out (FLIGHT_API_KEY configured)
    invoke<{ ok: true; flight_number: string | null; monitoring?: boolean }>("set-flight", { ride_group_id, flight_number }),

  // Account e-mails are sent by our own functions (Resend), not Supabase Auth
  // AGB § 3 Abs. 1, 2: AGB accepted, privacy notice acknowledged, at least 18
  // (three separate checkboxes); terms_version names the accepted AGB version.
  signUp: (input: {
    email: string;
    password: string;
    full_name: string;
    phone?: string;
    terms_accepted: boolean;
    privacy_acknowledged: boolean;
    age_confirmed: boolean;
    terms_version?: string;
    next?: string;
  }) =>
    invoke<{ ok: true }>("auth-signup", input),

  resendConfirmation: (email: string, password: string, next?: string) =>
    invoke<{ ok: true }>("auth-signup", { email, password, resend: true, next }),

  recoverPassword: (email: string) => invoke<{ ok: true }>("auth-recover", { email }),

  // ----- Mein Konto -----
  /**
   * Sends one 8-digit code to the NEW and another to the current (old)
   * address; the current password is required as well. Both codes are needed
   * to confirm, so a stolen session alone cannot move the login elsewhere.
   */
  startEmailChange: (new_email: string, password: string) =>
    invoke<{ ok: true; email: string; old_email: string; expires_in_seconds: number }>("account-email", {
      action: "start",
      new_email,
      password,
    }),

  /** Makes the new address the login address; call supabase.auth.refreshSession() afterwards. */
  confirmEmailChange: (code_new: string, code_old: string) =>
    invoke<{ ok: true; email: string }>("account-email", { action: "confirm", code_new, code_old }),

  cancelEmailChange: () => invoke<{ ok: true }>("account-email", { action: "cancel" }),

  changePassword: (current_password: string, new_password: string) =>
    invoke<{ ok: true }>("account-password", { current_password, new_password }),

  /** Stripe Customer Portal for the own saved cards (open the URL in the same tab). */
  customerPortal: () => invoke<{ url: string }>("stripe-customer-portal", {}),

  /** JSON export of the own data ("Meine Daten herunterladen"). */
  exportMyData: () => invoke<Record<string, unknown> & { format: string; generated_at: string }>("account-export", {}),

  /** Step 1 of "Konto löschen": what still blocks the deletion (nothing changes). */
  checkAccountDeletion: () =>
    invoke<{ can_delete: boolean; blockers: { code: string; message: string }[] }>("account-delete", { check: true }),

  /** Step 2: deletes and anonymises the account; sign out locally afterwards. */
  deleteAccount: () => invoke<{ ok: true; deleted: true }>("account-delete", { confirm: true }),
  // --- Abrechnung nach Taxibeleg (Spec E.1; nur für settlement_model = 'receipt') ---
  acceptTerms: (version: string) => invoke<{ version: string; accepted: true }>("accept-terms", { version }),

  submitReceipt: (input: SubmitReceiptInput) => invoke<SubmitReceiptResult>("submit-receipt", { ...input }),

  declareNoReceipt: (input: { ride_group_id: string; reason: NoReceiptReason; total_cents?: number }) =>
    invoke<{ settlement_status: string; hold_backstop_at: string | null; no_receipt_cents: number | null }>(
      "declare-no-receipt",
      input,
    ),

  attestRide: (input: {
    ride_group_id: string;
    ride_happened?: "yes" | "no" | "not_there";
    receipt_answer?: "confirm" | "deny" | "did_not_see";
    seen_amount_cents?: number;
    in_cab_until_end?: boolean;
    meter_photo_path?: string;
  }) => invoke<{ recorded: boolean; settlement_status: string; witness: boolean }>("attest-ride", input),

  objectReceipt: (input: {
    ride_group_id: string;
    reason_code: ObjectionReasonCode;
    seen_amount_cents?: number;
    in_cab_until_end?: boolean;
    meter_photo_path?: string;
    note?: string;
  }) => invoke<{ objection_id: string; phase: string; settlement_status: string }>("object-receipt", input),

  respondObjection: (objection_id: string, response: string) =>
    invoke<{ ok: true }>("respond-objection", { objection_id, response }),

  setQuote: (ride_group_id: string, quoted_fare_cents: number) =>
    invoke<{ quoted_fare_cents: number; quoted_at: string; change_left: boolean }>("set-quote", {
      ride_group_id,
      quoted_fare_cents,
    }),

  getReceiptImage: (ride_group_id: string) =>
    invoke<{ images: { receipt_id: string; cab_index: number; url: string | null; deleted: boolean }[]; expires_in: number }>(
      "get-receipt-image",
      { ride_group_id },
    ),

  adminListSettlements: (input: { status?: string[]; limit?: number; cursor?: string | null } = {}) =>
    invoke<AdminSettlementList>("admin-list-settlements", input),

  adminReceiptImage: (input: { receipt_id: string } | { path: string; ride_group_id: string } | { drill_id: string }) =>
    invoke<{ url: string | null; expires_in: number; deleted: boolean }>("admin-receipt-image", input),

  reviewBlindRead: (input: { ride_group_id: string; blind_read: BlindReadInput; time_to_decision_ms?: number }) =>
    invoke<{ card: AdminSettlementCard }>("review-receipt", { phase: "blind_read", ...input }),

  reviewDecide: (input: ReviewDecisionInput) =>
    invoke<{
      settlement_status: string;
      version: number | null;
      approved_amount_cents: number | null;
      settle_due_at: string | null;
      new_objection_window: boolean;
    }>("review-receipt", { phase: "decide", ...input }),

  /** D2: Checkout link for an open Nachzahlung (topup-checkout). */
  topupCheckout: (topup_id: string) => invoke<TopupCheckoutResult>("topup-checkout", { topup_id }),

  /** P21: objections and reports that came by e-mail (admin-record-complaint). */
  adminListLateObjections: () => invoke<{ objections: AdminLateObjection[] }>("admin-record-complaint", { action: "list" }),
  adminRecordComplaint: (input: AdminRecordComplaintInput) =>
    invoke<{ objection_id?: string; dispute_id?: string; phase?: string; settlement_status?: string; status?: string }>(
      "admin-record-complaint",
      { ...input },
    ),
  adminDecideObjection: (input: { objection_id: string; outcome: "upheld" | "rejected"; note: string; no_refund?: boolean }) =>
    invoke<{ objection_id: string; status: string }>("admin-record-complaint", { action: "decide_objection", ...input }),

  /** D2: admin actions on an open Nachzahlung (admin-topup-action). */
  adminTopupAction: (input: AdminTopupActionInput) =>
    invoke<{ outcome: string; status: string | null; version: number | null }>("admin-topup-action", { ...input }),

  reviewDrill: (input: { drill_id: string; decision: string; blind_read: { amount_total_cents: number }; fraud_label?: string; time_to_decision_ms?: number }) =>
    invoke<{ drill: string; correct: boolean; truth: Record<string, unknown> }>("review-receipt", input),

  /** Group chat "Melden" (report-chat-message, AGB § 11 Abs. 4). */
  reportChatMessage: (input: { message_id: string; reason_code: ChatReportReason; note?: string }) =>
    invoke<{ ok: true }>("report-chat-message", { ...input }),

  /** Admin area "Moderation" (admin-moderation, AGB § 6 Abs. 7, § 11, § 12). */
  adminModerationLookup: (input: { email: string } | { user_id: string }) =>
    invoke<ModerationAccount>("admin-moderation", { action: "lookup", ...input }),
  adminModerationAction: (input: ModerationActionInput) =>
    invoke<Record<string, unknown> & { ok: true }>("admin-moderation", { ...input }),
  adminModerationReports: () =>
    invoke<{ messages: ModerationReportedMessage[] }>("admin-moderation", { action: "list_reports" }),
};


export interface ModerationWarning {
  id: string;
  reason: string;
  reason_label: string;
  ride_group_id: string | null;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoke_reason: string | null;
  /** Counts toward the ban: not revoked and younger than 12 months (§ 12 Abs. 3). */
  active: boolean;
}

export interface ModerationAccount {
  user: {
    user_id: string;
    email: string | null;
    full_name: string | null;
    blocked_at: string | null;
    deleted_at: string | null;
    is_admin: boolean;
    own: boolean;
  };
  warnings: ModerationWarning[];
  active_count: number;
  /** Blocked, but not by three warnings that counted when the ban began (§ 12 Abs. 3): an admin decides. */
  ban_basis_gone: boolean;
  objections: { suspended_until: string | null; warning_sent_at: string | null; rejected_180d: number; total_180d: number };
  future_rides: Array<{ id: string; departure_at: string; status: string; settlement_model: string | null; route_name: string | null }>;
  events: Array<{ kind: string; reason: string | null; created_at: string; ride_group_id: string | null }>;
}

export interface ModerationReportedMessage {
  message_id: string;
  ride_group_id: string;
  route_name: string | null;
  text: string | null;
  sent_at: string | null;
  removed: boolean;
  author: { user_id: string; name: string | null; email: string | null } | null;
  reports: Array<{
    id: string;
    reason_code: ChatReportReason;
    note: string | null;
    created_at: string;
    reporter: { user_id: string; name: string | null; email: string | null };
  }>;
}

export type ModerationActionInput =
  | { action: "revoke_warning"; strike_id: string; reason: string }
  | { action: "lift_ban"; user_id: string; reason: string }
  | { action: "objection_warning"; user_id: string }
  | { action: "objection_lock"; user_id: string; days: number; reason: string }
  | { action: "objection_unlock"; user_id: string; reason: string }
  | { action: "dissolve_rides"; user_id: string; ride_group_id?: string }
  | { action: "remove_message"; message_id: string; reason: string }
  | { action: "keep_message"; message_id: string; reason: string };
