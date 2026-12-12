// Change the login e-mail address (Mein Konto → Anmeldung). verify_jwt = true.
//
// Supabase Auth's own e-mail change is not used: it mails through Supabase's
// mailer (we send everything through our own Resend flow). Like its "secure
// email change", ours needs proof from both inboxes (_shared/email-change.ts):
//
//  POST { action: "start", new_email, password }
//       The caller proves the CURRENT password; one 8-digit code goes to the
//       NEW address and another one to the CURRENT address (30 minutes,
//       5 tries for both together).
//       → 200 { ok: true, email: "<new address>", old_email, expires_in_seconds: 1800 }
//  POST { action: "confirm", code_new, code_old }
//       Both codes right → the new address becomes the login address
//       (confirmed), profiles.email and the Stripe customer follow, and the
//       OLD address gets a notice. The caller should refresh the session
//       afterwards (supabase.auth.refreshSession()) so the JWT carries the new
//       address.
//       → 200 { ok: true, email: "<new address>" }
//  POST { action: "cancel" } → 200 { ok: true } (drops an open request)
//
// Errors (German text in `message`): invalid_email, email_unchanged,
// missing_fields, wrong_password, reauth_failed, reauth_rate_limited, email_taken,
// email_rate_limited, rate_limited, email_failed, invalid_code, invalid_code_new,
// invalid_code_old, code_expired, email_change_failed, account_deleted.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { confirmEmailChange, dropEmailChange, startEmailChange } from "../_shared/email-change.ts";
import { stripeClient } from "../_shared/stripe.ts";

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

  if (action === "start") return json(await startEmailChange(admin, req, user, body));
  if (action === "confirm") {
    const stripeCustomerId = (profile?.stripe_customer_id as string | null) ?? null;
    return json(await confirmEmailChange(admin, user, body, async (newEmail) => {
      const { error } = await admin.from("profiles").update({ email: newEmail }).eq("user_id", user.id);
      if (error) console.error("profiles.email not updated after e-mail change", error.message);
      if (stripeCustomerId) {
        try {
          const stripe = await stripeClient();
          await stripe.customers.update(stripeCustomerId, { email: newEmail });
        } catch (err) {
          console.warn("Stripe customer e-mail not updated", (err as Error).message);
        }
      }
    }));
  }
  if (action === "cancel") {
    await dropEmailChange(admin, user.id);
    return json({ ok: true });
  }
  throw new ApiError("invalid_request");
}));
