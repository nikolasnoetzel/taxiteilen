// "Passwort vergessen" with our own e-mail (verify_jwt = false). The response
// never reveals whether the address has an account.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json } from "../_shared/http.ts";
import { claimSlot, clientIp, confirmLink, normalizeEmail } from "../_shared/authmail.ts";
import { sendEmail } from "../_shared/mailer.ts";
import { templates } from "../_shared/emails.ts";

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  if (!email) throw new ApiError("invalid_email");

  const admin = adminClient();
  if (!(await claimSlot(admin, `ip:${clientIp(req)}`, "recover_ip", 3))) throw new ApiError("rate_limited", 429);
  if (!(await claimSlot(admin, email, "recover", 60))) return json({ ok: true });

  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (error || !data?.properties?.hashed_token) {
    // Unknown address (or transient error) — same answer either way
    if (error && !/not.?found/i.test(error.message)) console.error("generateLink(recovery) failed", error.message);
    return json({ ok: true });
  }
  await sendEmail({ to: email, ...templates.reset_password(confirmLink(data.properties.hashed_token, "recovery")) });
  return json({ ok: true });
}));
