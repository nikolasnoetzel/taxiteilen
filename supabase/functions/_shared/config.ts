// Runtime configuration for all edge functions.
// Resolution order per key: Deno env (Supabase function secrets) → Supabase
// Vault (`taxiteilen.<KEY>`, read via the service-role-only RPC
// get_app_secrets) → built-in default. Cached per isolate for 5 minutes, so a
// rotated key takes effect without a redeploy. A failed Vault read keeps the
// last good values and is retried within seconds, not after the full TTL.
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

export const CONFIG_KEYS = [
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SIGNING_SECRET",
  "STRIPE_CONNECT_WEBHOOK_SIGNING_SECRET",
  "RESEND_API_KEY",
  "SITE_URL",
  "EMAIL_FROM",
  "EMAIL_REPLY_TO",
  "ALLOWED_ORIGINS",
  "FLIGHT_API_KEY",
  "FLIGHT_API_PROVIDER",
  // Customer Portal configuration (bpc_…) from scripts/stripe-portal-setup.mjs;
  // without it Stripe uses the account's default portal configuration.
  "STRIPE_PORTAL_CONFIGURATION_ID",
  // Beleg-Abrechnung (E.4): Empfänger der Admin-Hinweise, Adresse für "Schreib uns"
  "ADMIN_ALERT_EMAIL",
  "SUPPORT_EMAIL",
] as const;
export type ConfigKey = typeof CONFIG_KEYS[number];

const DEFAULTS: Partial<Record<ConfigKey, string>> = {
  SITE_URL: "https://www.taxi-teilen.de",
  EMAIL_FROM: "TaxiTeilen <noreply@taxi-teilen.de>",
  FLIGHT_API_PROVIDER: "aerodatabox",
  SUPPORT_EMAIL: "support@taxi-teilen.de",
};

const TTL_MS = 5 * 60_000;
/** After a failed Vault read while the last good Vault values are served. */
const RETRY_WITH_CACHE_MS = 10_000;
/** After a failed Vault read when no read has ever succeeded in this isolate. */
const RETRY_COLD_MS = 1_000;
let cache: Partial<Record<ConfigKey, string>> | null = null;
/** Values of the last SUCCESSFUL Vault read — never replaced by a failed one. */
let lastVault: Record<string, string> | null = null;
let expiresAt = 0;
let inflight: Promise<void> | null = null;

/** One Vault read with a single quick retry; null when it failed. */
async function readVault(): Promise<Record<string, string> | null> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const admin = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      );
      const { data, error } = await admin.rpc("get_app_secrets", { p_names: [...CONFIG_KEYS] });
      if (!error) {
        return data && typeof data === "object" ? data as Record<string, string> : {};
      }
      console.warn(`config: vault not readable (attempt ${attempt}) —`, error.message);
    } catch (err) {
      console.warn(`config: vault lookup failed (attempt ${attempt}) —`, (err as Error).message);
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}

export function loadConfig(): Promise<void> {
  if (cache && Date.now() < expiresAt) return Promise.resolve();
  if (!inflight) {
    inflight = (async () => {
      const fresh = await readVault();
      if (fresh) lastVault = fresh;
      // A failed read must not throw away good config: keep serving the last
      // successful Vault values (env still wins, defaults fill the rest).
      const vault = fresh ?? lastVault ?? {};
      if (!fresh && lastVault) console.warn("config: keeping the last good Vault values, retrying soon");
      const next: Partial<Record<ConfigKey, string>> = {};
      for (const key of CONFIG_KEYS) {
        const value = Deno.env.get(key) || vault[key] || DEFAULTS[key];
        if (value) next[key] = value;
      }
      // Name used by Lovable Cloud's Stripe integration (legacy projects)
      if (!next.STRIPE_SECRET_KEY && Deno.env.get("STRIPE_TEST_API_KEY")) {
        next.STRIPE_SECRET_KEY = Deno.env.get("STRIPE_TEST_API_KEY");
      }
      cache = next;
      // Success → full TTL. Failure → never pin a degraded config for the
      // full TTL: retry soon (sooner still if nothing good was ever loaded).
      expiresAt = Date.now() + (fresh ? TTL_MS : lastVault ? RETRY_WITH_CACHE_MS : RETRY_COLD_MS);
    })().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

/** Synchronous read; callers must have awaited loadConfig() (handler() does). */
export function cfg(key: ConfigKey): string | undefined {
  if (!cache) {
    console.warn(`config: ${key} read before loadConfig() — using default`);
    return DEFAULTS[key];
  }
  return cache[key];
}

export function requireCfg(key: ConfigKey): string {
  const value = cfg(key);
  if (!value) throw new Error(`${key} is not configured`);
  return value;
}

/** Address of every "Schreib uns" in settlement mails and error texts (E.4). */
export function supportEmail(): string {
  return cfg("SUPPORT_EMAIL") ?? DEFAULTS.SUPPORT_EMAIL!;
}

export function siteUrl(): string {
  return (cfg("SITE_URL") ?? DEFAULTS.SITE_URL!).replace(/\/+$/, "");
}

/**
 * Origin for Stripe return URLs. The browser-sent Origin header is only
 * trusted when it is on the allowlist (SITE_URL + ALLOWED_ORIGINS, comma
 * separated) — otherwise anyone could bounce payers to a look-alike site.
 */
export function trustedOrigin(req: Request): string {
  const origin = req.headers.get("origin")?.replace(/\/+$/, "");
  const allowed = new Set(
    [siteUrl(), ...(cfg("ALLOWED_ORIGINS") ?? "").split(",")]
      .map((o) => o.trim().replace(/\/+$/, ""))
      .filter(Boolean),
  );
  return origin && allowed.has(origin) ? origin : siteUrl();
}
