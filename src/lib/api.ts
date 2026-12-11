// Typed wrappers around the edge functions, with German error translation.
import { supabase } from "@/integrations/supabase/client";
import { safeInternalPath } from "@/lib/redirect";

const GENERIC_ERROR = "Etwas ist schiefgelaufen. Bitte versuche es erneut.";

const ERROR_MESSAGES: Record<string, string> = {
  not_authenticated: "Bitte melde dich zuerst an.",
  account_blocked: "Dein Konto ist gesperrt. Bitte kontaktiere den Support.",
  connect_onboarding_required: "Richte zuerst den Zahlungsempfang ein, um Fahrten anzubieten.",
  group_not_found: "Diese Fahrt existiert nicht mehr.",
  group_not_joinable: "Dieser Fahrt kann nicht mehr beigetreten werden.",
  too_close_to_departure: "Die Abfahrt ist zu knapp — Beitritt ist bis 1 Stunde vorher möglich.",
  already_member: "Du bist bei dieser Fahrt bereits dabei.",
  not_enough_seats: "Nicht genügend freie Plätze.",
  departure_too_soon: "Die Abfahrt muss mindestens 1 Stunde in der Zukunft liegen.",
  departure_too_far: "Fahrten können maximal 90 Tage im Voraus angelegt werden.",
  route_not_found: "Diese Strecke ist nicht verfügbar.",
  not_a_member: "Du bist bei dieser Fahrt nicht dabei.",
  not_initiator: "Nur der Initiator kann das tun.",
  use_cancel_ride: "Als Initiator sagst du die ganze Fahrt ab.",
  group_not_cancellable: "Diese Fahrt kann nicht mehr storniert werden.",
  no_takeover_open: "Für diese Fahrt wird gerade kein Initiator gesucht.",
  takeover_expired: "Das Übernahme-Fenster ist abgelaufen.",
  ride_not_departed: "Das geht erst nach der Abfahrt.",
  window_closed: "Das Zeitfenster dafür ist abgelaufen.",
  dispute_already_open: "Du hast bereits ein Problem gemeldet.",
  payout_already_done: "Die Auszahlung ist bereits erfolgt.",
  dispute_not_found: "Dieser Fall ist bereits entschieden oder existiert nicht.",
  forbidden: "Dafür fehlt dir die Berechtigung.",
  invalid_email: "Bitte gib eine gültige E-Mail-Adresse ein.",
  weak_password: "Dein Passwort braucht mindestens 8 Zeichen.",
  invalid_name: "Bitte gib deinen vollständigen Namen ein.",
  terms_required: "Bitte akzeptiere AGB und Datenschutzerklärung.",
  rate_limited: "Zu viele Versuche — bitte warte einen Moment.",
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
  internal: GENERIC_ERROR,
};

const NETWORK_ERROR = "Keine Verbindung. Bitte prüfe dein Internet und versuche es noch einmal.";

export interface AdminDispute {
  dispute: {
    id: string;
    ride_group_id: string;
    raised_by: string;
    reason: string;
    status: string;
    created_at: string;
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

async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // No response at all (offline, flaky mobile network): context is the fetch error
    if (error.name === "FunctionsFetchError") throw new Error(NETWORK_ERROR);
    // supabase-js wraps non-2xx responses; read our { error, message } body if there is one
    let code = "internal";
    let serverMessage: string | undefined;
    const ctx = (error as { context?: Partial<Response> }).context;
    if (typeof ctx?.json === "function") {
      try {
        const parsed = await ctx.json();
        if (typeof parsed?.error === "string") code = parsed.error;
        // ApiError(code) without a text sends the code itself as message: never show that raw
        if (typeof parsed?.message === "string" && parsed.message && parsed.message !== code) {
          serverMessage = parsed.message;
        }
      } catch {
        /* not JSON, e.g. a gateway error page */
      }
    }
    throw new Error(ERROR_MESSAGES[code] ?? serverMessage ?? GENERIC_ERROR);
  }
  if (data?.error) {
    const serverMessage =
      typeof data.message === "string" && data.message && data.message !== data.error ? data.message : undefined;
    throw new Error(ERROR_MESSAGES[data.error] ?? serverMessage ?? GENERIC_ERROR);
  }
  return data as T;
}

/** Where StripeOnboarding continues after Stripe sends the user back. */
export const ONBOARDING_NEXT_KEY = "taxiteilen.onboarding.next";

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
  }) => invoke<{ ride_group_id: string }>("create-ride", input),

  joinRide: (ride_group_id: string, num_persons: number) =>
    invoke<{ url: string }>("join-ride", { ride_group_id, num_persons }),

  cancelMembership: (ride_group_id: string) =>
    invoke<{ status: string; refunded: boolean }>("cancel-membership", { ride_group_id }),

  cancelRide: (ride_group_id: string) =>
    invoke<{ status: string; refunds: number; strike: boolean }>("cancel-ride", { ride_group_id }),

  takeoverInitiator: (ride_group_id: string) =>
    invoke<{ status: string }>("takeover-initiator", { ride_group_id }),

  markNoShow: (ride_group_id: string, rider_user_id: string) =>
    invoke<{ status: string }>("mark-no-show", { ride_group_id, rider_user_id }),

  openDispute: (ride_group_id: string, reason: string) =>
    invoke<{ dispute_id: string }>("open-dispute", { ride_group_id, reason }),

  adminListDisputes: () =>
    invoke<{ disputes: AdminDispute[] }>("admin-list-disputes", {}),

  resolveDispute: (input: {
    dispute_id: string;
    resolution: "resolved_refund" | "resolved_payout" | "resolved_dissolve";
    note?: string;
    strike_initiator?: boolean;
  }) => invoke<{ status: string }>("resolve-dispute", input),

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
  signUp: (input: { email: string; password: string; full_name: string; phone?: string; terms_accepted: boolean; next?: string }) =>
    invoke<{ ok: true }>("auth-signup", input),

  resendConfirmation: (email: string, password: string, next?: string) =>
    invoke<{ ok: true }>("auth-signup", { email, password, resend: true, next }),

  recoverPassword: (email: string) => invoke<{ ok: true }>("auth-recover", { email }),
};
