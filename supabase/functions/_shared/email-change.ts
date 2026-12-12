// Change of the login e-mail address (Mein Konto → Anmeldung), used by the
// edge function account-email. Kept apart from the function's entry point so
// the tests can run it against fakes.
//
// A session alone must never be enough to move an account to another inbox:
// Supabase Auth lets any holder of a valid session set a new password
// (PUT /auth/v1/user, which /reset-password relies on), so the current
// password proves little on its own. The change therefore needs proof from
// BOTH inboxes:
//   start   — current password; then one 8-digit code goes to the NEW address
//             and another one to the CURRENT address. The mail to the current
//             address names the requested address (masked) and says what to
//             do if it was not the owner.
//   confirm — both codes, checked together under a row lock by
//             consume_email_change_code (5 wrong tries end the request). Only
//             then does the new address become the login address.
// An open request ends when the password changes (trigger on auth.users and
// account-password) or when the login address is no longer the one the code
// went to.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { ApiError } from "./http.ts";
import {
  claimAddressSlot,
  claimRate,
  deliverAuthEmail,
  enforceIpLimit,
  normalizeEmail,
  releaseSlot,
} from "./authmail.ts";
import {
  EMAIL_CHANGE_CODE_TTL_MINUTES,
  EMAIL_CHANGE_MAX_ATTEMPTS,
  type EmailChangeInbox,
  emailChangeCodeMessage,
  generateNumericCode,
  normalizeEmailChangeCode,
} from "./account.ts";
import { requireCurrentPassword } from "./reauth.ts";
import { templates } from "./emails.ts";

/** Purposes of the per-address mail throttle (claimAddressSlot), one per inbox. */
export const EMAIL_CHANGE_PURPOSE = { new: "email_change", old: "email_change_old" } as const;

export interface ChangeUser {
  id: string;
  email?: string | null;
}

/** Current login address in the form Auth stores it, or a 500 when there is none. */
function currentAddress(user: ChangeUser): string {
  const email = (user.email ?? "").trim().toLowerCase();
  if (!email) {
    console.error("email change: account has no login address", { user: user.id });
    throw new ApiError("email_change_failed", 500);
  }
  return email;
}

/**
 * Step 1. Checks the current password and mails one code to each inbox.
 * Every earlier open request of the user is replaced (its codes stop working).
 */
export async function startEmailChange(
  admin: SupabaseClient,
  req: Request,
  user: ChangeUser,
  body: Record<string, unknown>,
): Promise<{ ok: true; email: string; old_email: string; expires_in_seconds: number }> {
  const newEmail = normalizeEmail(body.new_email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!newEmail) throw new ApiError("invalid_email");
  const oldEmail = currentAddress(user);
  if (newEmail === oldEmail) throw new ApiError("email_unchanged");
  if (!password) throw new ApiError("missing_fields");

  await enforceIpLimit(admin, req, "email_change_ip");
  await requireCurrentPassword(admin, user.id, oldEmail, password);
  if (await addressTaken(admin, newEmail, user.id)) throw new ApiError("email_taken", 409);

  await claimAddressSlot(admin, newEmail, EMAIL_CHANGE_PURPOSE.new);
  try {
    await claimAddressSlot(admin, oldEmail, EMAIL_CHANGE_PURPOSE.old);
  } catch (err) {
    await releaseSlot(admin, newEmail, EMAIL_CHANGE_PURPOSE.new);
    throw err;
  }
  const giveUp = async () => {
    await releaseSlot(admin, newEmail, EMAIL_CHANGE_PURPOSE.new);
    await releaseSlot(admin, oldEmail, EMAIL_CHANGE_PURPOSE.old);
    const { error } = await admin.from("email_change_requests").delete().eq("user_id", user.id);
    if (error) console.error("email change request not dropped", error.message);
  };

  const newCode = generateNumericCode();
  let oldCode = generateNumericCode();
  while (oldCode === newCode) oldCode = generateNumericCode();
  const expiresAt = new Date(Date.now() + EMAIL_CHANGE_CODE_TTL_MINUTES * 60_000);
  const { error } = await admin.from("email_change_requests").upsert({
    user_id: user.id,
    old_email: oldEmail,
    new_email: newEmail,
    new_code_hash: await emailChangeCodeHash(user.id, "new", newCode),
    old_code_hash: await emailChangeCodeHash(user.id, "old", oldCode),
    attempts: 0,
    expires_at: expiresAt.toISOString(),
    created_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) {
    console.error("email change request not stored", error.message);
    await giveUp();
    throw new ApiError("email_change_failed", 500);
  }

  const sentNew = await deliverAuthEmail(admin, newEmail, templates.email_change_code(newCode), "email_change_code");
  const sentOld = sentNew &&
    await deliverAuthEmail(admin, oldEmail, templates.email_change_code_old(oldCode, newEmail), "email_change_code_old");
  if (!sentNew || !sentOld) {
    await giveUp();
    throw new ApiError(
      "email_failed",
      503,
      "Wir konnten gerade nicht beide E-Mails verschicken, deine Adresse bleibt unverändert. Bitte versuch es in ein paar Minuten noch einmal.",
    );
  }
  return { ok: true, email: newEmail, old_email: oldEmail, expires_in_seconds: EMAIL_CHANGE_CODE_TTL_MINUTES * 60 };
}

/**
 * Step 2. Both codes → the new address becomes the confirmed login address.
 * `afterChange` runs once the change has happened (profile, Stripe), its
 * failures are only logged. The current address gets a notice.
 */
export async function confirmEmailChange(
  admin: SupabaseClient,
  user: ChangeUser,
  body: Record<string, unknown>,
  afterChange: (newEmail: string) => Promise<void>,
): Promise<{ ok: true; email: string }> {
  const newCode = normalizeEmailChangeCode(body.code_new);
  const oldCode = normalizeEmailChangeCode(body.code_old);
  if (!newCode && !oldCode) throw new ApiError("invalid_code");
  if (!newCode) throw new ApiError("invalid_code_new");
  if (!oldCode) throw new ApiError("invalid_code_old");
  const oldEmail = currentAddress(user);
  // On top of the 5 tries per request: bounds guessing across fresh requests.
  if (!(await claimRate(admin, `user:${user.id}`, "email_change_verify", 900, 10))) {
    throw new ApiError("rate_limited", 429);
  }

  const { data, error } = await admin.rpc("consume_email_change_code", {
    p_user: user.id,
    p_old_email: oldEmail,
    p_new_code_hash: await emailChangeCodeHash(user.id, "new", newCode),
    p_old_code_hash: await emailChangeCodeHash(user.id, "old", oldCode),
    p_max_attempts: EMAIL_CHANGE_MAX_ATTEMPTS,
  });
  if (error) {
    console.error("consume_email_change_code failed", error.message);
    throw new ApiError("email_change_failed", 500);
  }
  const result = (data ?? {}) as { status?: string; new_email?: string; new_ok?: boolean; old_ok?: boolean };
  if (result.status === "invalid") {
    if (result.new_ok === true) throw new ApiError("invalid_code_old");
    if (result.old_ok === true) throw new ApiError("invalid_code_new");
    throw new ApiError("invalid_code");
  }
  if (result.status !== "ok" || !result.new_email) throw new ApiError("code_expired", 410);
  const newEmail = result.new_email;

  if (await addressTaken(admin, newEmail, user.id)) throw new ApiError("email_taken", 409);
  const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
    email: newEmail,
    email_confirm: true,
  });
  if (updateError) {
    if (updateError.code === "email_exists" || /already (been )?registered|already exists/i.test(updateError.message)) {
      throw new ApiError("email_taken", 409);
    }
    console.error("updateUserById(email) failed", updateError.code, updateError.message);
    throw new ApiError("email_change_failed", 500);
  }

  // From here on the change has happened; the rest follows best-effort.
  try {
    await afterChange(newEmail);
  } catch (err) {
    console.error("follow-up of the e-mail change failed", (err as Error).message);
  }
  await deliverAuthEmail(admin, oldEmail, templates.email_changed(newEmail), "email_changed");
  return { ok: true, email: newEmail };
}

/** Drops an open request (cancel, password change). */
export async function dropEmailChange(admin: SupabaseClient, userId: string): Promise<void> {
  const { error } = await admin.from("email_change_requests").delete().eq("user_id", userId);
  if (error) console.error("email change request not dropped", error.message);
}

/** Does another Auth user (confirmed or not) already use this address? */
async function addressTaken(admin: SupabaseClient, email: string, ownId: string): Promise<boolean> {
  const { data, error } = await admin.rpc("auth_signup_account_state", { p_email: email });
  if (error) {
    console.error("auth_signup_account_state failed", error.message);
    throw new ApiError("email_change_failed", 500);
  }
  const rows = (Array.isArray(data) ? data : data ? [data] : []) as Array<{ user_id?: string }>;
  return rows.some((r) => r.user_id && r.user_id !== ownId);
}

/**
 * Codes are stored only as an HMAC (key: the service-role key, never in the
 * database), bound to the user and the inbox, so a database read alone
 * reveals no code and one inbox's code never passes for the other's.
 */
export async function emailChangeCodeHash(userId: string, inbox: EmailChangeInbox, code: string): Promise<string> {
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!secret) throw new ApiError("email_change_failed", 500);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(emailChangeCodeMessage(userId, inbox, code)));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}
