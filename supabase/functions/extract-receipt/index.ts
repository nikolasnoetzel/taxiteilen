// Phase 3 (spec E.1): AI extraction of a receipt, called by cron-settlement
// with the cron secret. At launch no provider is configured
// (ai_extraction_enabled = false, ai_provider = null) and review_mode is
// 'manual', so no ride ever reaches 'extracting'. This function exists so the
// state cannot get stuck: without a provider, or on any failure, the ride
// goes to 'in_review' (spec: "on failure -> in_review"). The vision call and
// its strict schema (no names or addresses) are added with the provider.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireCronSecret } from "../_shared/http.ts";
import { loadSettlement, loadSettlementConfig, transition } from "../_shared/settlement-io.ts";

serve(handler(async (req) => {
  const admin = adminClient();
  await requireCronSecret(req, admin);
  const body = await req.json().catch(() => ({})) as { ride_group_id?: unknown };
  const rideId = typeof body.ride_group_id === "string" ? body.ride_group_id.toLowerCase() : "";
  if (!/^[0-9a-f-]{36}$/.test(rideId)) throw new ApiError("missing_fields", 400);

  const settlement = await loadSettlement(admin, rideId);
  if (!settlement || settlement.status !== "extracting") return json({ ok: true, skipped: "not_extracting" });

  const config = await loadSettlementConfig(admin, 0);
  const reason = config.ai_extraction_enabled && config.ai_provider ? "provider_not_implemented" : "ai_disabled";
  // A provider adapter would run here (30 s timeout, one retry) and store an
  // ai_extraction review; with ai_shadow it never decides.
  const result = await transition(admin, rideId, ["extracting"], "in_review", {}, { kind: "ai" });
  console.warn("extract-receipt: no extraction, ride handed to manual review", { ride: rideId, reason, applied: result.applied });
  return json({ ok: true, status: result.status, fallback: reason });
}));
