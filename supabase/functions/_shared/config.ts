// Runtime configuration for all edge functions.
// Resolution order per key: Deno env (Supabase function secrets) → Supabase
// Vault (`taxiteilen.<KEY>`, read via the service-role-only RPC
// get_app_secrets) → built-in default. Cached per isolate for 5 minutes, so a
// rotated key takes effect without a redeploy.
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
] as const;
export type ConfigKey = typeof CONFIG_KEYS[number];

const DEFAULTS: Partial<Record<ConfigKey, string>> = {
  SITE_URL: "https://taxi-teilen.de",
  EMAIL_FROM: "TaxiTeilen <noreply@taxi-teilen.de>",
  FLIGHT_API_PROVIDER: "aerodatabox",
};

const TTL_MS = 5 * 60_000;
let cache: Partial<Record<ConfigKey, string>> | null = null;
let loadedAt = 0;
let inflight: Promise<void> | null = null;

export function loadConfig(): Promise<void> {
  if (cache && Date.now() - loadedAt < TTL_MS) return Promise.resolve();
  if (!inflight) {
    inflight = (async () => {
      let vault: Record<string, string> = {};
      try {
        const admin = createClient(
          Deno.env.get("SUPABASE_URL") ?? "",
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
        );
        const { data, error } = await admin.rpc("get_app_secrets", { p_names: [...CONFIG_KEYS] });
        if (error) console.warn("config: vault not readable —", error.message);
        else if (data && typeof data === "object") vault = data as Record<string, string>;
      } catch (err) {
        console.warn("config: vault lookup failed —", (err as Error).message);
      }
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
      loadedAt = Date.now();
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
