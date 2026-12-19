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
 * out: payment, cancellation, refund, payout, disputes, changes to the ride
 * itself (someone joins or leaves, the ride becomes binding, the initiator
 * cancels) and, for receipt rides, every mail about the receipt, a decision,
 * a deadline or money. Only pure hints that can be ignored without any
 * consequence belong here.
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
  /** cron-settlement (receipt rides): "Wenn du magst, mach ein Foto vom Taxameter" to riders */
  "witness_prompt",
] as const;

/** Every other fixed label enqueueEmail is called with (checked by src/test/mail-labels.test.ts). */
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
  // Beleg-Abrechnung (receipt rides): the receipt, decisions, deadlines, money
  /** cron-reminders, initiator of a receipt ride: bring a receipt (missing it costs money) */
  "reminder_initiator_receipt",
  /** cron-settlement, initiator at departure: ask for the receipt (payout waits for it) */
  "receipt_nudge",
  "receipt_submitted_initiator",
  "receipt_in_check_initiator",
  "receipt_submitted_rider",
  "receipt_present_rider",
  "receipt_resubmit",
  "receipt_hold_initiator",
  "objection_received",
  "objection_initiator",
  /** admin-record-complaint: the decision on an objection after the execution (§ 6 Abs. 6) */
  "objection_decided",
  "settlement_capped_initiator",
  "settlement_delayed_rider",
  "settlement_result_rider",
  "settlement_correction_rider",
  "payout_sent_receipt",
  "admin_settlement_digest",
  // Nachbelastung (rules version 2): an extra charge above the cap
  /** review-receipt: the initiator learns that the excess is shared by everybody */
  "settlement_topup_initiator",
  /** off-session charge failed or needs the rider: pay link with deadline */
  "topup_payment_required",
  /** cron-settlement: reminders 1 and 2 before the deadline of the open top-up */
  "topup_reminder",
  "topup_paid_rider",
  "topup_defaulted_rider",
  "topup_payout_initiator",
  // Verwarnungen, Sperren und Moderation (AGB § 6 Abs. 7, § 11, § 12): every measure is told
  /** a warning (strike) was recorded, with reason, consequences and remedies (§ 12 Abs. 2) */
  "warning_issued",
  "warning_revoked",
  "ban_lifted",
  /** § 6 Abs. 7: the warning before an objection lock, the lock and its end */
  "objection_warning",
  "objection_lock_set",
  "objection_lock_lifted",
  /** group chat (§ 11 Abs. 4 to 7): receipt of a report, the decision, a removed message */
  "chat_report_received",
  "chat_report_decided",
  "chat_message_removed",
] as const;

/**
 * Label families built at runtime. Always transactional: they are checked
 * before OPTIONAL_MAIL_LABELS, so the opt-out can never suppress them.
 * - admin_…: every admin mail, e.g. admin_settlement_${kind} (settlement-io,
 *   stripe-settlement-notify) and admin_settlement_digest
 * - receipt_reminder_${n}: cron-settlement's receipt reminders 1 and 2 (deadline
 *   for the receipt, the payout depends on it)
 * - topup_…: every mail about a Nachbelastung (money owed, deadline, result)
 */
export const TRANSACTIONAL_MAIL_LABEL_PATTERNS: readonly RegExp[] = [
  /^admin_[a-z0-9_]+$/,
  /^receipt_reminder_[a-z0-9_]+$/,
  /^topup_[a-z0-9_]+$/,
];

export type OptionalMailLabel = typeof OPTIONAL_MAIL_LABELS[number];

/** "optional", "transactional", or null for a label nobody classified yet (sent as transactional). */
export function mailLabelClass(label: string): "optional" | "transactional" | null {
  if (TRANSACTIONAL_MAIL_LABEL_PATTERNS.some((pattern) => pattern.test(label))) return "transactional";
  if ((TRANSACTIONAL_MAIL_LABELS as readonly string[]).includes(label)) return "transactional";
  if ((OPTIONAL_MAIL_LABELS as readonly string[]).includes(label)) return "optional";
  return null;
}

/** True for the mails a user may switch off; unknown labels count as transactional. */
export function isOptionalMail(label: string): boolean {
  return mailLabelClass(label) === "optional";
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
/** Problems can be reported until this many hours after departure (= PAYOUT_DELAY_HOURS in policy.ts, P8). */
export const REPORT_WINDOW_HOURS = 48;

export type DeletionBlocker =
  | "upcoming_ride"
  | "open_membership"
  | "takeover_pending"
  | "unsettled_payout"
  | "refund_pending"
  | "settlement_pending"
  | "topup_open"
  | "topup_owed"
  | "open_dispute";

/**
 * settlement_refund_status values after which nothing more goes back to the
 * rider of a receipt ride (none: nothing to refund; succeeded/manual_paid:
 * paid back). null (not frozen yet), pending, failed, canceled and
 * blocked_chargeback still owe the rider their buffer or difference.
 */
export const SETTLEMENT_REFUND_FINAL = ["none", "succeeded", "manual_paid"] as const;

export interface DeletionInput {
  /** All memberships of the user (any role, any status) with their ride. */
  memberships: Array<{
    status: string;
    ride: { status: string; departure_at: string; payout_due_at?: string | null } | null;
  }>;
  /** Rides the user is the initiator of (ride_groups.initiator_id). */
  initiatedRides: Array<{ status: string; departure_at: string }>;
  /** Payments in rides the user initiated, with the ride's status. */
  payoutPayments: Array<{ status: string; ride_status: string }>;
  /** The user's own payments (as payer) with their seat and the ride's status. */
  ownPayments: Array<{
    status: string;
    membership_status: string | null;
    membership_role: string | null;
    ride_status: string;
    /** ride_groups.settlement_model ('fixed' or 'receipt'; missing = fixed). */
    settlement_model?: string | null;
    /** payments.settlement_refund_status (receipt rides only). */
    settlement_refund_status?: string | null;
  }>;
  /** Open disputes the user raised or that concern a ride they are still part of (disputeRideIds). */
  openDisputes: number;
  /**
   * Receipt rides the user is still part of (disputeRideIds) whose settlement
   * is neither settled nor void (ride_settlements). Missing = 0.
   */
  openSettlements?: number;
  /**
   * Open receipt objections (receipt_objections.status = 'open') the user
   * raised or that concern a ride they are still part of. Missing = 0.
   */
  openObjections?: number;
  /**
   * The user's own top-ups (Nachbelastung) that are not resolved yet, in any
   * open state (scheduled, processing, action_required, defaulted): deleting
   * the Stripe customer would end the saved payment method. Missing = 0.
   */
  openTopups?: number;
  /**
   * Top-ups of rides the user initiated that are still open, so a share of
   * the taxi fare is still owed to the user (an admin can waive them). Missing = 0.
   */
  owedTopups?: number;
}

const isLiveRide = (status: string) => (LIVE_RIDE_STATUSES as readonly string[]).includes(status);
const isLiveSeat = (status: string) => (LIVE_MEMBERSHIP_STATUSES as readonly string[]).includes(status);
const isHeld = (status: string) => (PAYOUT_HELD_STATUSES as readonly string[]).includes(status);

/** Until when problems with this ride can be reported (payout_due_at, else departure + 48 h). */
function reportDeadline(ride: { departure_at: string; payout_due_at?: string | null }): number {
  const due = ride.payout_due_at ? Date.parse(ride.payout_due_at) : NaN;
  return Number.isFinite(due) ? due : Date.parse(ride.departure_at) + REPORT_WINDOW_HOURS * 3_600_000;
}

/**
 * Whether held money of the user's own payment goes back to them (a refund is
 * still due), by the same rule as payoutBlocker in money.ts: a dissolved ride,
 * a takeover initiator's own payment, or a seat that no longer counts
 * (cancelled for free, expired, unpaid). On a fixed ride, seats that end in a
 * payout (active, no_show, a late cancellation that was retained) owe the user
 * nothing. On a receipt ride the same seats still get the buffer (and what the
 * receipt does not use) back when the settlement executes, so a refund is due
 * until settlement_refund_status is final (SETTLEMENT_REFUND_FINAL).
 */
export function refundStillDue(p: DeletionInput["ownPayments"][number]): boolean {
  if (!isHeld(p.status)) return false;
  if (p.ride_status === "cancelled") return true;
  if (p.membership_role === "initiator") return true;
  if (p.settlement_model === "receipt" && ["active", "no_show", "cancelled_late"].includes(p.membership_status ?? "")) {
    return !(SETTLEMENT_REFUND_FINAL as readonly string[]).includes(p.settlement_refund_status ?? "");
  }
  switch (p.membership_status) {
    case "active":
    case "no_show":
      return false;
    case "cancelled_late":
      return p.status === "paid";
    default:
      return true;
  }
}

/**
 * Why the account cannot be deleted right now (empty: it can).
 *  - upcoming_ride: a seat in, or an own ride that has not departed and is
 *    not cancelled
 *  - open_membership: a seat in a ride that has departed less than 48 h ago
 *    (problems can still be reported, P8). After that the seat no longer
 *    blocks, even while the initiator's payout is stuck: the rider has
 *    nothing left to do in that ride.
 *  - takeover_pending: the user cancelled an own ride and it waits for a
 *    takeover (initiator_needed); it is taken over or dissolved soon
 *  - unsettled_payout: an own ride that has departed but is not paid out
 *    yet, or held money that still waits for the payout
 *  - refund_pending: a refund of the user's own payment is still due
 *    (on a receipt ride also the buffer until the settlement executed)
 *  - settlement_pending: a receipt ride the user is part of is not settled
 *    yet, or an objection to its receipt is open (the rider can still object
 *    and gets the result mail; the initiator still owes or defends the receipt)
 *  - topup_open: an own top-up (Nachbelastung) is not resolved yet
 *  - topup_owed: a top-up of a ride the user initiated is still open
 *  - open_dispute: a reported problem that is not decided yet
 */
export function deletionBlockers(input: DeletionInput, now: Date = new Date()): DeletionBlocker[] {
  const t = now.getTime();
  const departed = (iso: string) => new Date(iso).getTime() <= t;
  const blockers = new Set<DeletionBlocker>();

  for (const m of input.memberships) {
    if (!isLiveSeat(m.status) || !m.ride || !isLiveRide(m.ride.status)) continue;
    if (!departed(m.ride.departure_at)) blockers.add("upcoming_ride");
    else if (t < reportDeadline(m.ride)) blockers.add("open_membership");
  }
  for (const r of input.initiatedRides) {
    // cancel-ride keeps initiator_id on the person who cancelled (own seat
    // cancelled_free): nothing to cancel and nothing paid out to them
    if (r.status === "initiator_needed") {
      blockers.add("takeover_pending");
      continue;
    }
    if (!isLiveRide(r.status)) continue;
    blockers.add(departed(r.departure_at) ? "unsettled_payout" : "upcoming_ride");
  }
  for (const p of input.payoutPayments) {
    // cancelled: goes back to the riders; initiator_needed: goes to whoever takes over
    if (p.ride_status === "cancelled" || p.ride_status === "initiator_needed") continue;
    if (isHeld(p.status)) blockers.add("unsettled_payout");
  }
  if (input.ownPayments.some(refundStillDue)) blockers.add("refund_pending");
  if ((input.openSettlements ?? 0) > 0 || (input.openObjections ?? 0) > 0) blockers.add("settlement_pending");
  if (input.openDisputes > 0) blockers.add("open_dispute");
  if ((input.openTopups ?? 0) > 0) blockers.add("topup_open");
  if ((input.owedTopups ?? 0) > 0) blockers.add("topup_owed");

  const order: DeletionBlocker[] = [
    "upcoming_ride",
    "open_membership",
    "takeover_pending",
    "unsettled_payout",
    "refund_pending",
    "settlement_pending",
    "topup_open",
    "topup_owed",
    "open_dispute",
  ];
  return order.filter((b) => blockers.has(b));
}

/**
 * Rides whose open disputes keep the user from deleting the account: rides
 * they currently offer (not one they cancelled and left), and rides where
 * their own seat or money is still at stake (a seat that is active, unpaid
 * or marked no-show, or a late cancellation whose payment is still held).
 * A former member whose seat ended is no party to a dispute between others.
 * Disputes the user raised count anyway (looked up by raised_by).
 */
export function disputeRideIds(input: {
  initiatedRides: Array<{ id: string; status: string }>;
  memberships: Array<{ ride_group_id: string; status: string }>;
  ownPayments: Array<{ ride_group_id: string; status: string }>;
}): string[] {
  const ids = new Set<string>();
  for (const r of input.initiatedRides) {
    if (["open", "locked", "completed"].includes(r.status)) ids.add(r.id);
  }
  const heldIn = new Set(input.ownPayments.filter((p) => isHeld(p.status)).map((p) => p.ride_group_id));
  for (const m of input.memberships) {
    if (["active", "pending_payment", "no_show"].includes(m.status)) ids.add(m.ride_group_id);
    else if (m.status === "cancelled_late" && heldIn.has(m.ride_group_id)) ids.add(m.ride_group_id);
  }
  return [...ids].sort();
}

/** German reason per blocker (informal "du", shown as is). */
export const DELETION_BLOCKER_MESSAGES: Record<DeletionBlocker, string> = {
  upcoming_ride:
    "Du hast noch eine anstehende Fahrt. Storniere sie oder warte, bis sie vorbei ist, dann kannst du dein Konto löschen.",
  open_membership:
    "Eine deiner Fahrten ist gerade erst vorbei. Bis 48 Stunden nach der Abfahrt kann dazu noch ein Problem gemeldet werden, danach kannst du dein Konto löschen.",
  takeover_pending:
    "Wir suchen noch jemanden, der deine abgesagte Fahrt übernimmt. Danach kannst du dein Konto löschen.",
  unsettled_payout:
    "Für eine deiner angebotenen Fahrten steht die Auszahlung noch aus. Sobald sie überwiesen ist, kannst du dein Konto löschen.",
  refund_pending:
    "Eine Erstattung an dich ist noch nicht abgeschlossen. Danach kannst du dein Konto löschen.",
  settlement_pending:
    "Eine deiner Fahrten wird noch nach dem Taxibeleg abgerechnet. Sobald die Abrechnung abgeschlossen ist, kannst du dein Konto löschen.",
  topup_open:
    "Für eine Fahrt ist noch eine Nachzahlung offen. Du kannst dein Konto löschen, sobald sie bezahlt ist.",
  topup_owed:
    "Für eine deiner angebotenen Fahrten steht noch eine Nachzahlung einer Mitfahrerin oder eines Mitfahrers aus. Sobald sie geklärt ist, kannst du dein Konto löschen.",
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

/**
 * Auth user_metadata written at registration (auth-signup). Only what the
 * profile trigger needs; the phone number is NOT part of it: user_metadata
 * travels in every access token and is not touched when the number is changed
 * or removed in Mein Konto, so the number goes straight to the profile
 * (refresh_pending_signup_profile) instead.
 */
export function signupUserMetadata(reg: { fullName: string; termsAcceptedAt: string }): {
  full_name: string;
  terms_accepted_at: string;
} {
  return { full_name: reg.fullName, terms_accepted_at: reg.termsAcceptedAt };
}

/**
 * user_metadata keys cleared when an account is deleted (null removes a key
 * in GoTrue). Covers what auth-signup wrote (also the phone of older
 * registrations) and the address copy GoTrue keeps there (email,
 * email_verified, phone_verified). "sub" (the user id) stays.
 */
export const DELETED_USER_METADATA: Readonly<Record<string, null>> = Object.freeze({
  full_name: null,
  name: null,
  phone: null,
  terms_accepted_at: null,
  email: null,
  email_verified: null,
  phone_verified: null,
});

// ---------------------------------------------------------------------------
// E-mail change codes
// ---------------------------------------------------------------------------

/** Digits of each code (one to the new address, one to the current one). */
export const EMAIL_CHANGE_CODE_LENGTH = 8;

/**
 * Which inbox a code of an e-mail change went to: "new" (the address that is
 * to become the login) or "old" (the current login address, proof that the
 * change is wanted by whoever owns the account's inbox).
 */
export type EmailChangeInbox = "old" | "new";

/**
 * What is signed (HMAC) to store a code. The inbox is part of it, so the code
 * from one mail never passes as the code from the other.
 */
export function emailChangeCodeMessage(userId: string, inbox: EmailChangeInbox, code: string): string {
  return `email-change:${inbox}:${userId}:${code}`;
}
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
