// Server-side proof that a user accepted a terms version (spec H.3). TermsGate
// used to write profiles.terms_accepted_at from the browser only, which is no
// evidence; this stores terms_acceptances(user_id, version, source
// 'terms_gate', accepted_at) and keeps the old column filled for
// compatibility. Only the current version can be accepted.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadSettlementConfig, recordTermsAcceptance } from "../_shared/settlement-io.ts";

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));
  const version = typeof body?.version === "string" ? body.version.trim() : "";
  if (!version || version.length > 40) throw new ApiError("missing_fields");

  const config = await loadSettlementConfig(admin, 0);
  if (version !== config.terms_version_receipt) {
    throw new ApiError("terms_update_required", 409, "Unsere AGB haben sich geändert. Bitte lies und bestätige sie, dann geht es weiter.");
  }
  await recordTermsAcceptance(admin, user.id, version, "terms_gate");
  const { error } = await admin.from("profiles").update({ terms_accepted_at: new Date().toISOString() })
    .eq("user_id", user.id).is("terms_accepted_at", null);
  if (error) console.error("accept-terms: profiles mirror failed", { error: error.message });
  return json({ version, accepted: true });
}));
