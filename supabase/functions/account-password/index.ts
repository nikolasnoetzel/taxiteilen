// Change the password while signed in (Mein Konto → Anmeldung). verify_jwt = true.
//
// POST { current_password, new_password } → 200 { ok: true }
// The current password is checked against Supabase Auth first (5 tries per
// 15 minutes); the account gets a notice mail and an open e-mail change is
// dropped (also done by a trigger on auth.users for every password change,
// e.g. /reset-password). Afterwards the frontend may end the other sessions
// with supabase.auth.signOut({ scope: "others" }).
//
// Note: the current password is NOT a security boundary on its own. Supabase
// Auth lets a valid session set a password without it (PUT /auth/v1/user), so
// nothing may rely on this check alone (see _shared/email-change.ts).
//
// Without the current password ("Passwort vergessen"), the existing code flow
// stays as it is: auth-recover mails a recovery code, the app verifies
// it (verifyOtp type "recovery") and /reset-password sets the new password.
//
// Errors: weak_password, missing_fields, same_password, wrong_password,
// reauth_failed, reauth_rate_limited, password_change_failed, account_deleted.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { deliverAuthEmail } from "../_shared/authmail.ts";
import { requireCurrentPassword } from "../_shared/reauth.ts";
import { templates } from "../_shared/emails.ts";
import { dropEmailChange } from "../_shared/email-change.ts";

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const user = await requireUser(req);
  const body = await req.json().catch(() => ({}));
  const current = typeof body?.current_password === "string" ? body.current_password : "";
  const next = typeof body?.new_password === "string" ? body.new_password : "";
  if (!current) throw new ApiError("missing_fields");
  // Same rule as auth-signup (bcrypt reads at most 72 bytes)
  if (next.length < 8 || new TextEncoder().encode(next).length > 72) throw new ApiError("weak_password");
  if (next === current) throw new ApiError("same_password");

  const admin = adminClient();
  const { data: profile } = await admin.from("profiles").select("deleted_at").eq("user_id", user.id).maybeSingle();
  if (profile?.deleted_at) throw new ApiError("account_deleted", 403);

  await requireCurrentPassword(admin, user.id, user.email, current);

  const { error } = await admin.auth.admin.updateUserById(user.id, { password: next });
  if (error) {
    if (error.code === "weak_password") throw new ApiError("weak_password");
    console.error("updateUserById(password) failed", error.code, error.message);
    throw new ApiError("password_change_failed", 500);
  }
  await dropEmailChange(admin, user.id);
  if (user.email) await deliverAuthEmail(admin, user.email, templates.password_changed(), "password_changed");
  return json({ ok: true });
}));
