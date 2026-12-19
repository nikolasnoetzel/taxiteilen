// Registration with our own confirmation e-mail (verify_jwt = false).
//
// The HTTP answer never depends on whether the address has an account (no
// enumeration). Every path that gets past the limits sends exactly one mail:
//  - new address            → create the unconfirmed user with the caller's
//                             password, mail a signup link
//  - unconfirmed, caller knows the stored password (same person retrying)
//                           → fresh signup link (older links die), profile
//                             gets the new name/phone/terms timestamp
//  - unconfirmed, other password → whoever registered first may not own the
//                             inbox (pre-registration takeover): the stored
//                             password is replaced by one nobody knows, which
//                             also kills every earlier link, and the inbox
//                             owner gets a recovery link that confirms the
//                             address AND makes them set the password
//  - already confirmed      → "account exists" notice with a reset link
//  - resend: true           → only for a caller who proves the password of an
//                             unconfirmed account; otherwise nothing happens
//  - registration blocked by an address/global limit (429) → no mail, but a
//                             pending signup link for a password the caller
//                             does not know is disarmed (disarmForeignSignupLink)
// Consent (AGB § 3 Abs. 1, 2): three separate confirmations are required:
// the AGB (terms_accepted), the privacy notice (privacy_acknowledged) and
// "at least 18" (age_confirmed). The AGB version (settlement_config
// terms_version_receipt, receipt-2) is stored as terms_acceptances row with
// source 'signup' once the account exists; such a row only comes from a
// registration that passed all three checks.
// Every mail carries the link and the one-time code of the same token
// (emailOtp; link only when generateLink returned no code). The app does not
// know which case applied: it verifies the code as 'signup' first, then as
// 'recovery' (→ /reset-password). See src/lib/otp.ts.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json } from "../_shared/http.ts";
import {
  claimAddressSlot,
  confirmLink,
  deliverAuthEmail,
  emailOtp,
  enforceIpLimit,
  normalizeEmail,
  releaseSlot,
  unusablePassword,
} from "../_shared/authmail.ts";
import { type Rendered, templates } from "../_shared/emails.ts";
import { checkPassword } from "../_shared/reauth.ts";
import { normalizePhone, signupUserMetadata } from "../_shared/account.ts";
import { siteUrl } from "../_shared/config.ts";
import { loadSettlementConfig, recordTermsAcceptance } from "../_shared/settlement-io.ts";

const PURPOSE = "signup";

interface Registration {
  email: string;
  password: string;
  fullName: string;
  phone: string;
  termsAcceptedAt: string;
  /** AGB version the caller accepted (the current one), stored as terms_acceptances row */
  termsVersion: string | null;
  next?: string;
}

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const resend = body.resend === true;
  const next = typeof body.next === "string" ? body.next : undefined;
  if (!email) throw new ApiError("invalid_email");
  if (password.length < 8 || password.length > 72) throw new ApiError("weak_password");

  // All input is validated before any limit is consumed, so a correctable
  // mistake never burns the per-address slot.
  let fullName = "";
  let phone = "";
  if (!resend) {
    fullName = typeof body.full_name === "string" ? body.full_name.trim().slice(0, 80) : "";
    const rawPhone = typeof body.phone === "string" ? body.phone.trim() : "";
    if (fullName.length < 2) throw new ApiError("invalid_name");
    // Optional; stored in E.164 (+49 for a leading 0), see _shared/account.ts
    if (rawPhone) {
      const normalized = normalizePhone(rawPhone);
      if (!normalized) throw new ApiError("invalid_phone");
      phone = normalized;
    }
    if (body.terms_accepted !== true) throw new ApiError("terms_required");
    if (body.privacy_acknowledged !== true) throw new ApiError("privacy_required");
    if (body.age_confirmed !== true) throw new ApiError("age_required");
  }

  const admin = adminClient();
  await enforceIpLimit(admin, req, "signup_ip");

  if (resend) {
    await resendConfirmation(admin, email, password, next);
  } else {
    // The version shown at /agb is the current one. A page opened before a
    // version change sends the old name: no row then, TermsGate asks again.
    const current = (await loadSettlementConfig(admin)).terms_version_receipt;
    const sent = typeof body.terms_version === "string" ? body.terms_version : null;
    const termsVersion = sent === null || sent === current ? current : null;
    await register(admin, { email, password, fullName, phone, termsAcceptedAt: new Date().toISOString(), termsVersion, next });
  }
  return json({ ok: true });
}));

// ---------------------------------------------------------------------------

async function resendConfirmation(admin: SupabaseClient, email: string, password: string, next?: string) {
  // The password is checked BEFORE the address slot is claimed: a stranger can
  // neither trigger mails nor block the address for its owner.
  const check = await checkPassword(admin, email, password);
  // Auth unreachable / rate-limited: say so instead of a fake "sent"
  if (check === "unknown") throw new ApiError("rate_limited", 429);
  if (check !== "unconfirmed") return;
  await claimAddressSlot(admin, email, PURPOSE);
  await releasingSlotOnFailure(admin, email, async () => {
    const { data, error } = await admin.auth.admin.generateLink({ type: "signup", email, password });
    if (error || !data?.properties?.hashed_token) {
      console.error("resend generateLink failed", error?.code, error?.message);
      throw new ApiError("signup_failed", 500);
    }
    const name = data.user?.user_metadata?.full_name;
    await send(
      admin,
      email,
      templates.confirm_signup(
        typeof name === "string" ? name : "",
        confirmLink(data.properties.hashed_token, "signup", next),
        emailOtp(data.properties),
      ),
      "confirm_signup",
    );
  });
}

async function register(admin: SupabaseClient, reg: Registration) {
  try {
    await claimAddressSlot(admin, reg.email, PURPOSE);
  } catch (err) {
    if (err instanceof ApiError && err.status === 429) await disarmForeignSignupLink(admin, reg);
    throw err;
  }
  await releasingSlotOnFailure(admin, reg.email, async () => {
    const state = await accountState(admin, reg.email);
    if (!state) return await createAccount(admin, reg);
    if (state.confirmed) return await accountExists(admin, reg.email);
    return await registerOverUnconfirmed(admin, reg, state.userId);
  });
}

async function createAccount(admin: SupabaseClient, reg: Registration) {
  const startedAt = Date.now();
  const { data, error } = await admin.auth.admin.generateLink({
    type: "signup",
    email: reg.email,
    password: reg.password,
    options: { data: metadata(reg) },
  });
  if (error) {
    if (isExistsError(error)) {
      // The address got an account between lookup and creation
      const state = await accountState(admin, reg.email);
      if (state?.confirmed) return await accountExists(admin, reg.email);
      if (state) return await registerOverUnconfirmed(admin, reg, state.userId);
    }
    console.error("generateLink(signup) failed", error.code, error.message);
    throw new ApiError("signup_failed", 500);
  }
  if (!data?.user || !data.properties?.hashed_token) throw new ApiError("signup_failed", 500);

  // Safety net: on an EXISTING unconfirmed user, generateLink(signup) creates
  // nothing and keeps that user's old password — such a link must never be
  // mailed (it would activate a password the inbox owner did not choose).
  const createdAt = Date.parse(data.user.created_at);
  if (!Number.isFinite(createdAt) || createdAt < startedAt - 120_000) {
    console.warn("signup: address already had an unconfirmed account (lookup missed it)");
    return await registerOverUnconfirmed(admin, reg, data.user.id);
  }
  // The phone number goes straight to the profile, never into user_metadata
  if (reg.phone) await refreshProfile(admin, data.user.id, reg);
  await recordSignupTerms(admin, data.user.id, reg);

  await send(
    admin,
    reg.email,
    templates.confirm_signup(reg.fullName, confirmLink(data.properties.hashed_token, "signup", reg.next), emailOtp(data.properties)),
    "confirm_signup",
  );
}

async function registerOverUnconfirmed(admin: SupabaseClient, reg: Registration, userId: string) {
  // "unknown" (check not possible right now) falls through to the safe path
  const check = await checkPassword(admin, reg.email, reg.password);
  if (check === "confirmed") return await accountExists(admin, reg.email);

  if (check === "unconfirmed") {
    // The caller knows the stored password: the same person retrying. Fresh
    // signup link (GoTrue replaces the token, so older links stop working).
    const { data, error } = await admin.auth.admin.generateLink({
      type: "signup",
      email: reg.email,
      password: reg.password,
      options: { data: metadata(reg) },
    });
    if (error && isExistsError(error)) return await accountExists(admin, reg.email);
    if (error || !data?.properties?.hashed_token) {
      console.error("generateLink(signup, existing) failed", error?.code, error?.message);
      throw new ApiError("signup_failed", 500);
    }
    await refreshProfile(admin, userId, reg);
    await recordSignupTerms(admin, userId, reg);
    await send(
      admin,
      reg.email,
      templates.confirm_signup(reg.fullName, confirmLink(data.properties.hashed_token, "signup", reg.next), emailOtp(data.properties)),
      "confirm_signup",
    );
    return;
  }

  // Different password: the earlier registrant may be someone else. Replace
  // the stored password with one nobody knows — GoTrue's password update also
  // clears the confirmation/recovery tokens, so every earlier link dies — and
  // let the inbox owner confirm via a recovery link, which ends on
  // /reset-password where they choose their own password.
  const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
    password: unusablePassword(),
    // phone: null removes a number an older registration left there
    user_metadata: { ...metadata(reg), phone: null },
  });
  if (updateError) {
    console.error("updateUserById(unconfirmed) failed", updateError.code, updateError.message);
    throw new ApiError("signup_failed", 500);
  }
  if (!(await refreshProfile(admin, userId, reg))) {
    // Confirmed in the meantime → the owner needs the reset link anyway
    return await accountExists(admin, reg.email);
  }
  await recordSignupTerms(admin, userId, reg);
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: reg.email });
  if (error || !data?.properties?.hashed_token) {
    console.error("generateLink(recovery, unconfirmed) failed", error?.code, error?.message);
    throw new ApiError("signup_failed", 500);
  }
  await send(
    admin,
    reg.email,
    templates.confirm_signup_set_password(
      reg.fullName,
      confirmLink(data.properties.hashed_token, "recovery", reg.next),
      emailOtp(data.properties),
    ),
    "confirm_signup_set_password",
  );
}

/**
 * This registration is blocked by an address/global limit, so no mail goes
 * out now. A signup link still pending in the inbox, however, would activate
 * the password of whoever registered before — and the 429 ("we just sent you
 * a mail") sends the inbox owner straight to it. An attacker who keeps the
 * address limit busy (resend with their own password) could otherwise get the
 * owner to confirm the attacker's password. So unless the caller knows the
 * stored password, it is replaced by one nobody knows, which kills that link;
 * the retry after the wait gets the "confirm & set password" mail. Nothing
 * happens when no signup link is pending (e.g. only a set-password link is
 * out). Failures are only logged: the caller gets the 429 either way.
 */
async function disarmForeignSignupLink(admin: SupabaseClient, reg: Registration) {
  try {
    const state = await accountState(admin, reg.email);
    if (!state || state.confirmed || !state.signupLinkPending) return;
    const check = await checkPassword(admin, reg.email, reg.password);
    if (check === "unconfirmed" || check === "confirmed") return;
    const { error } = await admin.auth.admin.updateUserById(state.userId, { password: unusablePassword() });
    if (error) console.error("updateUserById(disarm) failed", error.code, error.message);
  } catch (err) {
    console.error("disarmForeignSignupLink failed", err);
  }
}

async function accountExists(admin: SupabaseClient, email: string) {
  const { data: rec, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (error) console.error("generateLink(recovery, existing) failed", error.code, error.message);
  const resetLink = rec?.properties?.hashed_token
    ? confirmLink(rec.properties.hashed_token, "recovery")
    : `${siteUrl()}/auth?forgot=1`;
  // The code belongs to the same recovery token; without a token, no code
  const code = rec?.properties?.hashed_token ? emailOtp(rec.properties) : undefined;
  await send(admin, email, templates.account_exists(resetLink, code), "account_exists");
}

// ---------------------------------------------------------------------------

/**
 * user_metadata of the Auth user: name and terms timestamp for the profile
 * trigger. Not the phone number: user_metadata travels in every access token
 * and would keep a number the person later changes or removes in Mein Konto;
 * the number goes to the profile via refresh_pending_signup_profile.
 */
function metadata(reg: Registration) {
  return signupUserMetadata(reg);
}

function isExistsError(error: { code?: string; message: string }): boolean {
  return error.code === "email_exists" || error.code === "user_already_exists" ||
    /already (been )?registered/i.test(error.message);
}

/** null = no account for this address (same lookup as GoTrue: LOWER(email), no SSO). */
async function accountState(
  admin: SupabaseClient,
  email: string,
): Promise<{ userId: string; confirmed: boolean; signupLinkPending: boolean } | null> {
  const { data, error } = await admin.rpc("auth_signup_account_state", { p_email: email });
  if (error) {
    console.error("auth_signup_account_state failed", error.message);
    throw new ApiError("signup_failed", 500);
  }
  const row = (Array.isArray(data) ? data[0] : data) as
    | { user_id?: string; confirmed?: boolean; signup_link_pending?: boolean }
    | null
    | undefined;
  return row?.user_id
    ? { userId: row.user_id, confirmed: row.confirmed === true, signupLinkPending: row.signup_link_pending !== false }
    : null;
}

/**
 * Write the newest registration's name/phone/terms timestamp into the profile
 * (handle_new_user only runs on INSERT). Only while the account is still
 * unconfirmed; false when it was confirmed in the meantime.
 */
async function refreshProfile(admin: SupabaseClient, userId: string, reg: Registration): Promise<boolean> {
  const { data, error } = await admin.rpc("refresh_pending_signup_profile", {
    p_user_id: userId,
    p_full_name: reg.fullName,
    p_phone: reg.phone,
    p_terms_accepted_at: reg.termsAcceptedAt,
  });
  if (error) {
    console.error("refresh_pending_signup_profile failed", error.message);
    throw new ApiError("signup_failed", 500);
  }
  return data === true;
}

/**
 * Server-side proof of the AGB version accepted at signup (H.3, AGB § 3 Abs. 1).
 * Before the mail goes out: a failure answers signup_failed and frees the
 * address slot; the retry (same password) records it again (a repeat keeps
 * the first row).
 */
async function recordSignupTerms(admin: SupabaseClient, userId: string, reg: Registration) {
  if (!reg.termsVersion) return;
  try {
    await recordTermsAcceptance(admin, userId, reg.termsVersion, "signup");
  } catch (err) {
    console.error("signup: terms_acceptances insert failed", (err as Error).message);
    throw new ApiError("signup_failed", 500);
  }
}

async function send(admin: SupabaseClient, to: string, rendered: Rendered, label: string) {
  if (!(await deliverAuthEmail(admin, to, rendered, label))) {
    throw new ApiError(
      "email_failed",
      503,
      "Wir konnten dir gerade keine E-Mail schicken. Bitte versuch es in ein paar Minuten noch einmal.",
    );
  }
}

/** Nothing was sent → free the address slot again, so a retry is not answered with 429. */
async function releasingSlotOnFailure(admin: SupabaseClient, email: string, work: () => Promise<void>) {
  try {
    await work();
  } catch (err) {
    await releaseSlot(admin, email, PURPOSE);
    throw err;
  }
}
