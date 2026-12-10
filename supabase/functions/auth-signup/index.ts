// Registration with our own confirmation e-mail (verify_jwt = false).
//  - new address        → create unconfirmed user + send confirmation link
//  - unconfirmed, same  → (resend: true, password matches) send a fresh link
//  - already confirmed  → send an "account exists" notice (no enumeration:
//                         the HTTP response is identical in every case)
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json } from "../_shared/http.ts";
import { claimSlot, clientIp, confirmLink, normalizeEmail } from "../_shared/authmail.ts";
import { sendEmail } from "../_shared/mailer.ts";
import { templates } from "../_shared/emails.ts";
import { siteUrl } from "../_shared/config.ts";

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const resend = body.resend === true;
  const next = typeof body.next === "string" ? body.next : undefined;
  if (!email) throw new ApiError("invalid_email");
  if (password.length < 8 || password.length > 72) throw new ApiError("weak_password");

  const admin = adminClient();

  // Abuse guards: one mail per address per minute, a burst cap per IP.
  if (!(await claimSlot(admin, `ip:${clientIp(req)}`, "signup_ip", 3))) throw new ApiError("rate_limited", 429);
  if (!(await claimSlot(admin, email, "signup", 60))) return json({ ok: true });

  if (resend) {
    // Only for an existing, unconfirmed account whose password the caller knows
    const anon = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_ANON_KEY") ?? "");
    const { error } = await anon.auth.signInWithPassword({ email, password });
    if (!error || error.code !== "email_not_confirmed") return json({ ok: true });
    const { data, error: linkError } = await admin.auth.admin.generateLink({ type: "signup", email, password });
    if (linkError || !data?.properties?.hashed_token) {
      console.error("resend generateLink failed", linkError?.message);
      throw new ApiError("signup_failed", 500);
    }
    const name = (data.user?.user_metadata?.full_name as string | undefined) ?? "";
    await sendEmail({ to: email, ...templates.confirm_signup(name, confirmLink(data.properties.hashed_token, "signup", next)) });
    return json({ ok: true });
  }

  const fullName = typeof body.full_name === "string" ? body.full_name.trim().slice(0, 80) : "";
  const phone = typeof body.phone === "string" ? body.phone.trim().slice(0, 30) : "";
  if (fullName.length < 2) throw new ApiError("invalid_name");
  if (body.terms_accepted !== true) throw new ApiError("terms_required");

  const { data, error } = await admin.auth.admin.generateLink({
    type: "signup",
    email,
    password,
    options: { data: { full_name: fullName, phone, terms_accepted_at: new Date().toISOString() } },
  });

  if (error) {
    const exists = error.code === "email_exists" || error.code === "user_already_exists" ||
      /already (been )?registered/i.test(error.message);
    if (!exists) {
      console.error("generateLink(signup) failed", error.code, error.message);
      throw new ApiError("signup_failed", 500);
    }
    const { data: rec } = await admin.auth.admin.generateLink({ type: "recovery", email });
    const resetLink = rec?.properties?.hashed_token
      ? confirmLink(rec.properties.hashed_token, "recovery")
      : `${siteUrl()}/auth?forgot=1`;
    await sendEmail({ to: email, ...templates.account_exists(resetLink) });
    return json({ ok: true });
  }

  await sendEmail({
    to: email,
    ...templates.confirm_signup(fullName, confirmLink(data.properties.hashed_token, "signup", next)),
  });
  return json({ ok: true });
}));
