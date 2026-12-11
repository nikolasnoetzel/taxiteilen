/**
 * One-time codes from our account e-mails (auth-signup / auth-recover).
 *
 * Every account mail carries a link AND the code of the same token
 * (generateLink's email_otp). The code exists for the iOS home-screen web app:
 * a link from Mail opens Safari, whose storage is separate, so the person
 * would stay logged out in the app. Typing the code keeps the flow in the app.
 *
 * Verify types (auth-js 2.99 EmailOtpType, GoTrue internal/api/verify.go):
 *  - 'signup'   checks only the confirmation token (confirm_signup mails)
 *  - 'recovery' checks only the recovery token (reset_password,
 *               confirm_signup_set_password, account_exists)
 *  - 'email'    checks the confirmation token and then ALSO the recovery
 *               token, which it accepts as a magic link. That would sign
 *               the person in without telling us it was a recovery code, so
 *               they would skip /reset-password. Hence never 'email' here:
 *               'signup' first, then 'recovery'.
 * Wrong, used and expired codes all fail alike (403 otp_expired), and an
 * address without an account fails the same way (no enumeration).
 */
import type { EmailOtpType } from "@supabase/supabase-js";
import { safeInternalPath } from "@/lib/redirect";

/** GoTrue's mailer OTP length is configurable from 6 to 10 digits (default 6). */
export const OTP_MIN_LENGTH = 6;
export const OTP_MAX_LENGTH = 10;

/**
 * Gap between two auth mails to the same address: AUTH_LIMITS.addressGapSeconds
 * in supabase/functions/_shared/authmail.ts (claimAddressSlot, used by
 * auth-signup and auth-recover). Keep both in sync.
 */
export const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Default validity of code and link (Auth → Email OTP Expiration, 3600 s; the
 * functions' AUTH_LINK_TTL_SECONDS). Only picks the wording of an error: past
 * this age a failed code is called expired rather than "wrong or expired".
 */
export const OTP_TTL_HINT_SECONDS = 3600;

/** After sign-up: a signup code, or a recovery code when the address already had an account. */
export const SIGNUP_CODE_TYPES: readonly EmailOtpType[] = ["signup", "recovery"];
/** After "Passwort vergessen": always a recovery code. */
export const RECOVERY_CODE_TYPES: readonly EmailOtpType[] = ["recovery"];

/**
 * The code in whatever was typed, pasted or auto-filled: digit groups split by
 * spaces or dashes ("123 456", "123-456") are joined, full-width digits count,
 * and from a pasted sentence ("Dein Code: 123456") the one 6–10 digit group is
 * taken. Otherwise all digits, at most OTP_MAX_LENGTH.
 */
export function normalizeOtpInput(raw: string): string {
  const text = raw.normalize("NFKC");
  const joined = text.replace(/(\d)[\s\-‐-―.]+(?=\d)/g, "$1");
  const runs = joined.match(/\d+/g) ?? [];
  const codes = runs.filter((run) => run.length >= OTP_MIN_LENGTH && run.length <= OTP_MAX_LENGTH);
  if (codes.length === 1) return codes[0];
  return runs.join("").slice(0, OTP_MAX_LENGTH);
}

export function isCompleteOtp(code: string): boolean {
  return code.length >= OTP_MIN_LENGTH && code.length <= OTP_MAX_LENGTH && /^\d+$/.test(code);
}

export type OtpFailure = "incomplete" | "invalid" | "rate_limited" | "network" | "unknown";

/** The fields of an AuthError (auth-js) that tell failures apart. */
export interface OtpErrorLike {
  name?: string;
  status?: number;
  code?: string;
}

export function classifyOtpError(error: OtpErrorLike | null | undefined): OtpFailure {
  if (!error) return "unknown";
  const { name, status, code } = error;
  // GoTrue's /verify limit per IP (over_request_rate_limit, HTTP 429)
  if (status === 429 || code === "over_request_rate_limit" || code === "over_email_send_rate_limit") {
    return "rate_limited";
  }
  // auth-js: no response at all → AuthRetryableFetchError with status 0
  if (name === "AuthRetryableFetchError" && !status) return "network";
  // Wrong, used or expired code, or no such account (403 otp_expired); also a
  // malformed request (400/422 validation_failed) and a banned account
  if (code === "otp_expired" || code === "validation_failed" || code === "user_banned") return "invalid";
  if (status === 400 || status === 403 || status === 422) return "invalid";
  return "unknown";
}

export type VerifyFn = (params: {
  email: string;
  token: string;
  type: EmailOtpType;
}) => Promise<{ error: OtpErrorLike | null }>;

export type VerifyResult = { ok: true; type: EmailOtpType } | { ok: false; reason: OtpFailure };

/**
 * Verifies `code` with each type in order and stops at the first success.
 * Only an "invalid" answer moves on to the next type; a rate limit or a
 * network failure is reported right away (another try would fail the same way
 * and burn the limit further).
 */
export async function verifyEmailCode(
  verify: VerifyFn,
  email: string,
  code: string,
  types: readonly EmailOtpType[],
): Promise<VerifyResult> {
  const token = normalizeOtpInput(code);
  if (!isCompleteOtp(token)) return { ok: false, reason: "incomplete" };
  const address = email.trim().toLowerCase();
  for (const type of types) {
    let error: OtpErrorLike | null;
    try {
      ({ error } = await verify({ email: address, token, type }));
    } catch (err) {
      return { ok: false, reason: classifyOtpError(err as OtpErrorLike) };
    }
    if (!error) return { ok: true, type };
    const reason = classifyOtpError(error);
    if (reason !== "invalid") return { ok: false, reason };
  }
  return { ok: false, reason: "invalid" };
}

/**
 * German text for a failed code. `secondsSinceSent`: age of the newest mail
 * this screen asked for (null when none was sent from here).
 */
export function otpErrorMessage(reason: OtpFailure, secondsSinceSent: number | null = null): string {
  switch (reason) {
    case "incomplete":
      return `Bitte gib den ganzen Code aus der E-Mail ein (mindestens ${OTP_MIN_LENGTH} Ziffern).`;
    case "invalid":
      return secondsSinceSent !== null && secondsSinceSent >= OTP_TTL_HINT_SECONDS
        ? "Dieser Code ist abgelaufen. Lass dir unten einen neuen schicken."
        : "Dieser Code stimmt nicht oder gilt nicht mehr. Prüf die Ziffern und nimm den Code aus der neuesten E-Mail.";
    case "rate_limited":
      return "Zu viele Versuche. Bitte warte ein paar Minuten und versuch es dann noch einmal.";
    case "network":
      return "Keine Verbindung. Bitte prüfe dein Internet und versuche es noch einmal.";
    default:
      return "Das hat gerade nicht geklappt. Bitte versuch es noch einmal.";
  }
}

/** True for a 429 from our functions (ApiRequestError) or from Supabase Auth. */
export function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { status, code } = err as { status?: unknown; code?: unknown };
  return status === 429 || code === "rate_limited" || code === "email_rate_limited" || code === "over_request_rate_limit";
}

/** Whole seconds until `untilMs`, never negative. */
export function secondsLeft(untilMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((untilMs - nowMs) / 1000));
}

/** /reset-password, keeping a safe same-site target for after the new password. */
export function resetPasswordPath(next?: string | null): string {
  const target = safeInternalPath(next, null);
  return target ? `/reset-password?next=${encodeURIComponent(target)}` : "/reset-password";
}
