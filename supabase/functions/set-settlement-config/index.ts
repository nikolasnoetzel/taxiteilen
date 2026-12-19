// Admin writes one settlement_config key (spec E.1, D.4). The audit trigger
// logs every change as a settlement_events row of kind 'config'. A review
// mode whose legal gate is not met is refused (B.4); the code would run it as
// 'manual' anyway, this keeps the stored value honest. buffer_pct and
// topup_max_pct are checked as a pair (they are frozen together per ride).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { parseSettlementConfig, SETTLEMENT_CONFIG_DEFAULTS, TOPUP_MAX_PCT_LIMIT } from "../_shared/settlement.ts";
import { loadSettlementConfig, requireAdmin, resetSettlementConfigCache } from "../_shared/settlement-io.ts";

const invalid = () => new ApiError("config_invalid", 400, "Dieser Wert passt nicht zu dieser Einstellung.");

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  await requireAdmin(admin, user.id);
  const body = await req.json().catch(() => ({}));

  const key = body?.key;
  if (typeof key !== "string" || !(key in SETTLEMENT_CONFIG_DEFAULTS) || !("value" in (body ?? {}))) {
    throw new ApiError("missing_fields");
  }
  const value = body.value as unknown;
  // The typed parser must take the value as given (no silent fallback to the default).
  const parsed = parseSettlementConfig([{ key, value }]) as unknown as Record<string, unknown>;
  if (JSON.stringify(parsed[key]) !== JSON.stringify(value)) throw invalid();
  if (typeof value === "number" && value < 0) throw invalid();

  const current = await loadSettlementConfig(admin, 0);
  const next = { ...current, [key]: value } as typeof current;
  if (key === "review_mode" || key === "legal_gate_version" || key === "required_legal_gate" || key === "ai_shadow") {
    const required = next.required_legal_gate[next.review_mode] ?? Number.MAX_SAFE_INTEGER;
    if (next.legal_gate_version < required) {
      throw new ApiError("legal_gate_missing", 409, "Für diesen Prüfmodus fehlt noch die rechtliche Freigabe.");
    }
    if (next.ai_shadow && next.legal_gate_version < (next.required_legal_gate.ai_shadow ?? Number.MAX_SAFE_INTEGER)) {
      throw new ApiError("legal_gate_missing", 409, "Für diesen Prüfmodus fehlt noch die rechtliche Freigabe.");
    }
  }

  // Amendment 23: new rides freeze buffer_pct and topup_max_pct together;
  // ride_groups_topup_terms needs 100 + buffer <= topup_max <= 300 and a
  // rules version of 1 or 2. Refuse a pair that would break it.
  if (["buffer_pct", "topup_max_pct", "settlement_rules_version", "topup_min_cents"].includes(key)) {
    const pairBroken = !Number.isInteger(next.buffer_pct) || next.buffer_pct > 100 ||
      !Number.isInteger(next.topup_max_pct) || next.topup_max_pct > TOPUP_MAX_PCT_LIMIT ||
      next.topup_max_pct < 100 + next.buffer_pct ||
      ![1, 2].includes(next.settlement_rules_version) || !Number.isInteger(next.topup_min_cents);
    if (pairBroken) {
      throw new ApiError("config_invalid", 400,
        `Die Höchstgrenze muss mindestens 100 % plus Puffer und höchstens ${TOPUP_MAX_PCT_LIMIT} % des Richtpreises betragen.`);
    }
  }

  const { error } = await admin.from("settlement_config")
    .upsert({ key, value, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`settlement_config write failed: ${error.message}`);
  resetSettlementConfigCache();
  return json({ key, value });
}));
