import Stripe from "https://esm.sh/stripe@18.5.0";
import { loadConfig, requireCfg } from "./config.ts";

let client: Stripe | null = null;
let clientKey = "";

/** Stripe client configured for the Deno runtime (fetch transport). */
export async function stripeClient(): Promise<Stripe> {
  await loadConfig();
  const key = requireCfg("STRIPE_SECRET_KEY");
  if (!client || clientKey !== key) {
    client = new Stripe(key, {
      apiVersion: "2025-08-27.basil",
      httpClient: Stripe.createFetchHttpClient(),
    });
    clientKey = key;
  }
  return client;
}

/** Web Crypto provider — Deno has no node:crypto HMAC for webhook signatures. */
export const cryptoProvider = Stripe.createSubtleCryptoProvider();

export type { Stripe };

/**
 * A connected account can receive our transfers once onboarding is submitted,
 * payouts are on and the `transfers` capability is active. (charges_enabled is
 * deliberately NOT checked: our Express accounts only request `transfers`, so
 * charges stay disabled forever.)
 */
export function connectReady(account: Stripe.Account): boolean {
  return Boolean(
    account.details_submitted &&
      account.payouts_enabled &&
      account.capabilities?.transfers === "active",
  );
}
