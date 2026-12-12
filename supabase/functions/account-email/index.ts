// Change the login e-mail address (Mein Konto → Anmeldung). verify_jwt = true.
//
// Supabase Auth's own e-mail change is not used: it mails through Supabase's
// mailer (we send everything through our own Resend flow) and, with "secure
// email change", wants links in BOTH inboxes. Instead:
//
//  POST { action: "start", new_email, password }
//       The caller proves the CURRENT password; an 8-digit code goes to the
//       NEW address only (30 minutes, 5 tries).
//       → 200 { ok: true, email: "<new address>", expires_in_seconds: 1800 }
//  POST { action: "confirm", code }
//       Right code → the new address becomes the login address (confirmed),
//       profiles.email and the Stripe customer follow, and the OLD address
//       gets a notice. The caller should refresh the session afterwards
//       (supabase.auth.refreshSession()) so the JWT carries the new address.
//       → 200 { ok: true, email: "<new address>" }
//  POST { action: "cancel" } → 200 { ok: true } (drops an open request)
//
// Errors (German text in `message`): invalid_email, email_unchanged,
// missing_fields, wrong_password, reauth_failed, reauth_rate_limited, email_taken,
// email_rate_limited, rate_limited, email_failed, invalid_code, code_expired,
// email_change_failed, account_deleted.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import {
  claimAddressSlot,
  claimRate,
  deliverAuthEmail,
  enforceIpLimit,
  normalizeEmail,
  releaseSlot,
} from "../_shared/authmail.ts";
import {
  EMAIL_CHANGE_CODE_TTL_MINUTES,
  EMAIL_CHANGE_MAX_ATTEMPTS,
  generateNumericCode,
  normalizeEmailChangeCode,
} from "../_shared/account.ts";
import { requireCurrentPassword } from "../_shared/reauth.ts";
import { templates } from "../_shared/emails.ts";
import { stripeClient } from "../_shared/stripe.ts";

const PURPOSE = "email_change";

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));
  const action = body?.action;

  const { data: profile } = await admin
    .from("profiles")
    .select("deleted_at, stripe_customer_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (profile?.deleted_at) throw new ApiError("account_deleted", 403);

  if (action === "start") return await start(admin, req, user, body);
  if (action === "confirm") {
    return await confirm(admin, user, body, (profile?.stripe_customer_id as string | null) ?? null);
  }
  if (action === "cancel") {
    const { error } = await admin.from("email_change_requests").delete().eq("user_id", user.id);
    if (error) console.error("email change cancel failed", error.message);
    return json({ ok: true });
  }
  throw new ApiError("invalid_request");
}));

type AuthUser = { id: string; email?: string };

async function start(admin: SupabaseClient, req: Request, user: AuthUser, body: Record<string, unknown>) {
  const newEmail = normalizeEmail(body.new_email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!newEmail) throw new ApiError("invalid_email");
  if (newEmail === (user.email ?? "").trim().toLowerCase()) throw new ApiError("email_unchanged");
  if (!password) throw new ApiError("missing_fields");

  await enforceIpLimit(admin, req, "email_change_ip");
  await requireCurrentPassword(admin, user.id, user.email, password);
  if (await addressTaken(admin, newEmail, user.id)) throw new ApiError("email_taken", 409);

  await claimAddressSlot(admin, newEmail, PURPOSE);
  const code = generateNumericCode();
  const expiresAt = new Date(Date.now() + EMAIL_CHANGE_CODE_TTL_MINUTES * 60_000);
  const { error } = await admin.from("email_change_requests").upsert({
    user_id: user.id,
    new_email: newEmail,
    code_hash: await codeHash(user.id, code),
    attempts: 0,
    expires_at: expiresAt.toISOString(),
    created_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) {
    console.error("email change request not stored", error.message);
    await releaseSlot(admin, newEmail, PURPOSE);
    throw new ApiError("email_change_failed", 500);
  }

  if (!(await deliverAuthEmail(admin, newEmail, templates.email_change_code(code), "email_change_code"))) {
    await releaseSlot(admin, newEmail, PURPOSE);
    await admin.from("email_change_requests").delete().eq("user_id", user.id);
    throw new ApiError(
      "email_failed",
      503,
      "Wir konnten dir gerade keine E-Mail schicken. Bitte versuch es in ein paar Minuten noch einmal.",
    );
  }
  return json({ ok: true, email: newEmail, expires_in_seconds: EMAIL_CHANGE_CODE_TTL_MINUTES * 60 });
}

async function confirm(
  admin: SupabaseClient,
  user: AuthUser,
  body: Record<string, unknown>,
  stripeCustomerId: string | null,
) {
  const code = normalizeEmailChangeCode(body.code);
  if (!code) throw new ApiError("invalid_code");
  // On top of the 5 tries per code: bounds guessing across fresh codes.
  if (!(await claimRate(admin, `user:${user.id}`, "email_change_verify", 900, 10))) {
    throw new ApiError("rate_limited", 429);
  }

  const { data, error } = await admin.rpc("consume_email_change_code", {
    p_user: user.id,
    p_code_hash: await codeHash(user.id, code),
    p_max_attempts: EMAIL_CHANGE_MAX_ATTEMPTS,
  });
  if (error) {
    console.error("consume_email_change_code failed", error.message);
    throw new ApiError("email_change_failed", 500);
  }
  const result = (data ?? {}) as { status?: string; new_email?: string };
  if (result.status === "invalid") throw new ApiError("invalid_code");
  if (result.status !== "ok" || !result.new_email) throw new ApiError("code_expired", 410);
  const newEmail = result.new_email;
  const oldEmail = user.email ?? null;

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
  const { error: profileError } = await admin.from("profiles").update({ email: newEmail }).eq("user_id", user.id);
  if (profileError) console.error("profiles.email not updated after e-mail change", profileError.message);

  if (stripeCustomerId) {
    try {
      const stripe = await stripeClient();
      await stripe.customers.update(stripeCustomerId, { email: newEmail });
    } catch (err) {
      console.warn("Stripe customer e-mail not updated", (err as Error).message);
    }
  }

  if (oldEmail && oldEmail.toLowerCase() !== newEmail) {
    await deliverAuthEmail(admin, oldEmail, templates.email_changed(newEmail), "email_changed");
  }
  return json({ ok: true, email: newEmail });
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
 * database), bound to the user, so a database read alone reveals no code.
 */
async function codeHash(userId: string, code: string): Promise<string> {
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!secret) throw new ApiError("email_change_failed", 500);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`email-change:${userId}:${code}`));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}
