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

/**
 * True when Stripe says a connected account is gone or not reachable with the
 * current key: deleted/rejected, no longer connected to this platform, or
 * created in the other mode (sandbox acct_ id after the switch to live keys).
 * Stripe answers these with 404 `resource_missing` or — for accounts — 403
 * `account_invalid` ("The provided key … does not have access to account …").
 * A generic 403 permission error of a restricted key is deliberately NOT
 * matched: clearing every profile's account id over a key misconfiguration
 * would be far worse than a 500.
 */
export function isInaccessibleAccountError(err: unknown): boolean {
  const e = err as { code?: string; statusCode?: number; message?: string } | null | undefined;
  if (!e) return false;
  if (e.code === "resource_missing" || e.code === "account_invalid") return true;
  if (e.statusCode === 404) return true;
  return e.statusCode === 403 &&
    /does not have access to account|no such account/i.test(e.message ?? "");
}

/**
 * Retrieve a connected account, or null when it is gone / not reachable with
 * the current key (see isInaccessibleAccountError). Other errors propagate.
 */
export async function retrieveConnectAccount(
  stripe: Stripe,
  accountId: string,
): Promise<Stripe.Account | null> {
  try {
    return await stripe.accounts.retrieve(accountId);
  } catch (err) {
    if (isInaccessibleAccountError(err)) return null;
    throw err;
  }
}

/** Stripe's "No such customer" (e.g. a sandbox cus_ id after the switch to live keys). */
export function isMissingCustomerError(err: unknown): boolean {
  const e = err as { code?: string; param?: string } | null | undefined;
  return e?.code === "resource_missing" && e.param === "customer";
}

/**
 * Live check of a user's payout readiness, mirrored into profiles. The stored
 * `stripe_connect_onboarding_complete` flag is only a cache: it can be stale
 * (account restricted later, sandbox acct_ id after the switch to live keys,
 * account disconnected). Every place that is about to make someone the payee
 * of a ride — or to transfer money to them — must ask Stripe first.
 *
 * Returns the account when it exists, plus whether it can receive transfers.
 * A gone/foreign account id is cleared from the profile (guarded on the id so
 * a concurrently created new account is kept). Other Stripe errors propagate.
 */
export async function syncConnectStatus(
  // deno-lint-ignore no-explicit-any
  admin: any,
  stripe: Stripe,
  userId: string,
  accountId: string | null | undefined,
  mirrored: boolean | null | undefined,
): Promise<{ account: Stripe.Account | null; ready: boolean }> {
  if (!accountId) return { account: null, ready: false };
  const account = await retrieveConnectAccount(stripe, accountId);
  if (!account) {
    console.warn("Connect account not accessible — clearing stale id", { user: userId, accountId });
    await admin
      .from("profiles")
      .update({ stripe_connect_account_id: null, stripe_connect_onboarding_complete: false })
      .eq("user_id", userId)
      .eq("stripe_connect_account_id", accountId);
    return { account: null, ready: false };
  }
  const ready = connectReady(account);
  if (ready !== Boolean(mirrored)) {
    await admin
      .from("profiles")
      .update({ stripe_connect_onboarding_complete: ready })
      .eq("user_id", userId)
      .eq("stripe_connect_account_id", accountId);
  }
  return { account, ready };
}

/**
 * Create the user's Stripe customer (one per user, reused for every Checkout
 * and the Customer Portal) and store its id in profiles. Callers use it when
 * profiles.stripe_customer_id is empty or Stripe no longer knows the stored id
 * (isMissingCustomerError).
 */
export async function createStripeCustomer(
  // deno-lint-ignore no-explicit-any
  admin: any,
  stripe: Stripe,
  userId: string,
  email: string | undefined,
  name: string | null | undefined,
): Promise<string> {
  const customer = await stripe.customers.create({
    email,
    name: name ?? undefined,
    metadata: { user_id: userId },
  });
  await admin.from("profiles").update({ stripe_customer_id: customer.id }).eq("user_id", userId);
  return customer.id;
}
