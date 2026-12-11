// "Passwort vergessen" with our own e-mail (verify_jwt = false). Neither the
// status code nor the response time reveals whether the address has an
// account: after the (account-independent) limits the request is answered
// at once and the lookup + mail run in the background.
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
  runInBackground,
  unusablePassword,
} from "../_shared/authmail.ts";
import { templates } from "../_shared/emails.ts";

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  if (!email) throw new ApiError("invalid_email");

  const admin = adminClient();
  await enforceIpLimit(admin, req, "recover_ip");
  // Claimed for every address alike; a taken slot is an honest 429. The slot
  // is deliberately NOT released when the background work fails: whether it
  // was released would again tell existing from unknown addresses.
  await claimAddressSlot(admin, email, "recover");

  await runInBackground(() => sendRecovery(admin, email));
  return json({ ok: true });
}));

async function sendRecovery(admin: SupabaseClient, email: string) {
  const { data: state, error: stateError } = await admin.rpc("auth_signup_account_state", { p_email: email });
  if (stateError) {
    console.error("auth_signup_account_state failed", stateError.message);
    return;
  }
  const row = (Array.isArray(state) ? state[0] : state) as { user_id?: string; confirmed?: boolean } | null | undefined;
  if (!row?.user_id) return; // unknown address: nothing to send

  const pendingSignup = row.confirmed !== true;
  if (pendingSignup) {
    // A recovery link also confirms the address. A password set before
    // confirmation may belong to someone who does not own the inbox, so it
    // must not survive: replace it with one nobody knows (the link then ends
    // on /reset-password, where the owner chooses their own).
    const { error } = await admin.auth.admin.updateUserById(row.user_id, { password: unusablePassword() });
    if (error) {
      console.error("updateUserById(unconfirmed, recover) failed", error.code, error.message);
      return;
    }
  }

  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (error || !data?.properties?.hashed_token) {
    console.error("generateLink(recovery) failed", error?.code, error?.message);
    return;
  }
  const delivered = await deliverAuthEmail(
    admin,
    email,
    templates.reset_password(confirmLink(data.properties.hashed_token, "recovery"), pendingSignup, emailOtp(data.properties)),
    "reset_password",
  );
  if (!delivered) console.error("reset_password mail could neither be sent nor queued");
}
