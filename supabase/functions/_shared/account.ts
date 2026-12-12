// Pure account rules ("Mein Konto"), shared by the edge functions, the
// frontend (re-exported in src/lib/account.ts) and the tests. No Deno, npm or
// network imports here: everything is plain data in, plain data out.
//
// The database mirrors two of these rules and is the real gate:
//  - normalizePhone      ↔ public.normalize_phone_e164 (trigger on profiles.phone)
//  - phone window        ↔ public.get_ride_phones (24 h before to 6 h after departure)
// Keep both sides in sync (migration 20261213100000_account.sql).

// ---------------------------------------------------------------------------
// Phone numbers
// ---------------------------------------------------------------------------

/** E.164: "+", a country code that does not start with 0, 8 to 15 digits in total. */
export const PHONE_E164_RE = /^\+[1-9]\d{7,14}$/;

/** Longest input we look at (the profile stores at most this). */
export const PHONE_MAX_INPUT = 40;

/**
 * A phone number as typed ("0171 1234567", "+49 (0)171-123 45 67",
 * "0049 171 1234567") in E.164 ("+491711234567"), or null when it is not a
 * usable number. A leading single 0 means Germany (+49); "00" is the
 * international prefix. Letters, extensions and numbers without a country or
 * trunk prefix are refused rather than guessed.
 */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.normalize("NFKC").trim();
  if (!s || s.length > PHONE_MAX_INPUT) return null;
  s = s.replace(/\(0\)/g, ""); // "+49 (0)171 …": the trunk 0 in brackets
  s = s.replace(/[\s./()-]/g, ""); // separators people type
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  else if (s.startsWith("0")) s = `+49${s.slice(1)}`;
  if (!/^\+\d+$/.test(s)) return null;
  if (s.startsWith("+490")) s = `+49${s.slice(4)}`; // "+49 0171 …"
  return PHONE_E164_RE.test(s) ? s : null;
}

/** Hours before departure from which the group sees each other's numbers. */
export const PHONE_VISIBLE_HOURS_BEFORE = 24;
/** Hours after departure until which the numbers stay visible. */
export const PHONE_VISIBLE_HOURS_AFTER = 6;

const HOUR_MS = 3_600_000;

/** When the numbers of a ride's group become visible, and until when. */
export function phoneWindow(departureAt: string | Date): { from: Date; until: Date } {
  const departure = new Date(departureAt).getTime();
  return {
    from: new Date(departure - PHONE_VISIBLE_HOURS_BEFORE * HOUR_MS),
    until: new Date(departure + PHONE_VISIBLE_HOURS_AFTER * HOUR_MS),
  };
}

export type PhoneVisibility =
  /** Numbers are shown (when anyone in the group stored one). */
  | "visible"
  /** Too early: shown from 24 h before departure. */
  | "not_yet"
  /** Too late: hidden again 6 h after departure. */
  | "over"
  /** Not a confirmed member (or initiator) of this ride, or the ride is cancelled. */
  | "not_allowed";

/**
 * Whether the viewer sees the group's phone numbers now. Same rule as
 * public.get_ride_phones: only confirmed members (status 'active'; the
 * initiator always is one) of a ride that is not cancelled, from 24 hours
 * before until 6 hours after departure (both ends included).
 */
export function phoneVisibility(input: {
  departureAt: string | Date;
  rideStatus: string;
  /** The viewer's membership status in this ride, null when none. */
  viewerStatus: string | null | undefined;
  now?: Date;
}): PhoneVisibility {
  if (input.viewerStatus !== "active" || input.rideStatus === "cancelled") return "not_allowed";
  const now = (input.now ?? new Date()).getTime();
  const { from, until } = phoneWindow(input.departureAt);
  if (now < from.getTime()) return "not_yet";
  if (now > until.getTime()) return "over";
  return "visible";
}

// ---------------------------------------------------------------------------
// E-mail preferences
// ---------------------------------------------------------------------------

/**
 * Mails a user can switch off (profiles.reminder_emails = false). Labels as
 * passed to enqueueEmail. Everything else is transactional and always goes
 * out: payment, cancellation, refund, payout, disputes and changes to the
 * ride itself (someone joins or leaves, the ride becomes binding, the
 * initiator cancels).
 */
export const OPTIONAL_MAIL_LABELS = [
  /** cron-reminders: "Bald geht's los", 48 h before departure */
  "reminder_48h",
  /** cron-lock-rides: nobody has joined the initiator's ride yet (nothing changes) */
  "unfilled_choice",
  /** cron-flight-status: a co-rider's flight is late (information only) */
  "flight_delayed",
  /** cron-flight-status: a co-rider's flight is cancelled (information only) */
  "flight_cancelled",
] as const;

/** Every other label enqueueEmail is called with (checked by src/test/account.test.ts). */
export const TRANSACTIONAL_MAIL_LABELS = [
  "join_confirmed",
  "new_rider",
  "ride_locked_rider",
  "ride_locked_initiator",
  "cancelled_free",
  "cancelled_late",
  "booking_cancelled_unpaid",
  "seat_freed",
  "ride_dissolved",
  "takeover_offer",
  "payout_sent",
  "payout_blocked",
  "no_show_marked",
  "dispute_opened",
  "dispute_resolved_reporter",
  "dispute_resolved_initiator",
  "account_deleted",
] as const;

export type OptionalMailLabel = typeof OPTIONAL_MAIL_LABELS[number];

/** True for the mails a user may switch off; unknown labels count as transactional. */
export function isOptionalMail(label: string): boolean {
  return (OPTIONAL_MAIL_LABELS as readonly string[]).includes(label);
}

/**
 * Whether a mail with this label goes to someone whose reminder setting is
 * `reminderEmails` (null/undefined: setting unknown, e.g. no profile found).
 * Transactional mails always go; optional ones only with an explicit yes,
 * so an unreadable setting never sends a mail the person switched off.
 */
export function shouldSendMail(label: string, reminderEmails: boolean | null | undefined): boolean {
  if (!isOptionalMail(label)) return true;
  return reminderEmails === true;
}

// ---------------------------------------------------------------------------
// Account deletion
// ---------------------------------------------------------------------------

/** Ride states in which a ride is still running (not completed, not cancelled). */
export const LIVE_RIDE_STATUSES = ["open", "initiator_needed", "locked"] as const;
/** Membership states that hold a seat. */
export const LIVE_MEMBERSHIP_STATUSES = ["pending_payment", "active"] as const;
/** Payment states whose money still waits for the payout (same as HELD_STATUSES in money.ts). */
export const PAYOUT_HELD_STATUSES = ["paid", "retained", "transfer_failed"] as const;

export type DeletionBlocker = "upcoming_ride" | "open_membership" | "unsettled_payout" | "open_dispute";

export interface DeletionInput {
  /** All memberships of the user (any role, any status) with their ride. */
  memberships: Array<{ status: string; ride: { status: string; departure_at: string } | null }>;
  /** Rides the user is the initiator of (ride_groups.initiator_id). */
  initiatedRides: Array<{ status: string; departure_at: string }>;
  /** Payments in rides the user initiated, with the ride's status. */
  payoutPayments: Array<{ status: string; ride_status: string }>;
  /** Open disputes the user raised or that concern one of their rides. */
  openDisputes: number;
}

const isLiveRide = (status: string) => (LIVE_RIDE_STATUSES as readonly string[]).includes(status);
const isLiveSeat = (status: string) => (LIVE_MEMBERSHIP_STATUSES as readonly string[]).includes(status);

/**
 * Why the account cannot be deleted right now (empty: it can).
 *  - upcoming_ride: a seat in, or an own ride that has not departed and is
 *    not cancelled
 *  - open_membership: a seat in a ride that has departed but is not settled
 *    yet (problems can be reported until 48 h after departure)
 *  - unsettled_payout: an own ride that has departed but is not paid out
 *    yet, or held money that still waits for the payout
 *  - open_dispute: a reported problem that is not decided yet
 */
export function deletionBlockers(input: DeletionInput, now: Date = new Date()): DeletionBlocker[] {
  const t = now.getTime();
  const departed = (iso: string) => new Date(iso).getTime() <= t;
  const blockers = new Set<DeletionBlocker>();

  for (const m of input.memberships) {
    if (!isLiveSeat(m.status) || !m.ride || !isLiveRide(m.ride.status)) continue;
    blockers.add(departed(m.ride.departure_at) ? "open_membership" : "upcoming_ride");
  }
  for (const r of input.initiatedRides) {
    if (!isLiveRide(r.status)) continue;
    blockers.add(departed(r.departure_at) ? "unsettled_payout" : "upcoming_ride");
  }
  for (const p of input.payoutPayments) {
    if (p.ride_status === "cancelled") continue; // goes back to the riders, not to the user
    if ((PAYOUT_HELD_STATUSES as readonly string[]).includes(p.status)) blockers.add("unsettled_payout");
  }
  if (input.openDisputes > 0) blockers.add("open_dispute");

  const order: DeletionBlocker[] = ["upcoming_ride", "open_membership", "unsettled_payout", "open_dispute"];
  return order.filter((b) => blockers.has(b));
}

/** German reason per blocker (informal "du", shown as is). */
export const DELETION_BLOCKER_MESSAGES: Record<DeletionBlocker, string> = {
  upcoming_ride:
    "Du hast noch eine anstehende Fahrt. Storniere sie oder warte, bis sie vorbei ist, dann kannst du dein Konto löschen.",
  open_membership:
    "Eine deiner Fahrten ist noch nicht abgeschlossen. Das passiert automatisch etwa 48 Stunden nach der Abfahrt.",
  unsettled_payout:
    "Für eine deiner angebotenen Fahrten steht die Auszahlung noch aus. Sobald sie überwiesen ist, kannst du dein Konto löschen.",
  open_dispute:
    "Zu einer deiner Fahrten ist noch ein gemeldetes Problem offen. Wir melden uns, sobald es geklärt ist.",
};

/** All reasons as one German text (for the 409 answer). */
export function deletionRefusalMessage(blockers: readonly DeletionBlocker[]): string {
  const lines = blockers.map((b) => DELETION_BLOCKER_MESSAGES[b]);
  return lines.length ? `Dein Konto kann gerade noch nicht gelöscht werden. ${lines.join(" ")}` : "";
}

/**
 * Login address of a deleted account: frees the real address for a new
 * registration and never reaches anyone (the account is banned and the
 * profile carries no address any more).
 */
export function deletedAccountEmail(userId: string): string {
  return `geloescht-${userId.toLowerCase()}@taxi-teilen.de`;
}

// ---------------------------------------------------------------------------
// E-mail change codes
// ---------------------------------------------------------------------------

/** Digits of the code mailed to the new address. */
export const EMAIL_CHANGE_CODE_LENGTH = 8;
/** How long a code is valid. */
export const EMAIL_CHANGE_CODE_TTL_MINUTES = 30;
/** Wrong tries until the code is void and a new one must be requested. */
export const EMAIL_CHANGE_MAX_ATTEMPTS = 5;

/**
 * A uniformly random numeric code (rejection sampling, so no digit is more
 * likely than another). `fill` defaults to the platform CSPRNG.
 */
export function generateNumericCode(
  length: number = EMAIL_CHANGE_CODE_LENGTH,
  fill: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes),
): string {
  let code = "";
  while (code.length < length) {
    for (const byte of fill(new Uint8Array(length * 2))) {
      if (byte < 250 && code.length < length) code += String(byte % 10); // 250 = 25 × 10
    }
  }
  return code;
}

/** The code in what was typed or pasted (spaces, dashes, full-width digits), or null when it is not 8 digits. */
export function normalizeEmailChangeCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.normalize("NFKC").replace(/[\s\-‐-―.]/g, "");
  return new RegExp(`^\\d{${EMAIL_CHANGE_CODE_LENGTH}}$`).test(digits) ? digits : null;
}

/**
 * An address shortened for a security notice to the OLD address
 * ("anna.schmidt@example.com" → "an***@example.com"): enough to recognise
 * one's own address, not enough to hand a stranger the new one.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  const local = email.slice(0, at);
  const keep = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, keep)}***${email.slice(at)}`;
}
