// Stripe Customer Portal for the caller's own saved cards and billing details
// ("Gespeicherte Karten verwalten" in Mein Konto). verify_jwt = true.
//
// POST {} → 200 { url } (a one-time portal session URL; open it in the same tab).
// The portal only ever gets the caller's own stripe_customer_id; a missing or
// stale customer is (re)created exactly like join-ride does (createStripeCustomer
// keeps it to one customer per user when both run at the same moment). The portal
// configuration (cards, name/address/VAT ID; no subscriptions, no invoices)
// comes from STRIPE_PORTAL_CONFIGURATION_ID (scripts/stripe-portal-setup.mjs);
// without it Stripe uses the account's default configuration.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { cfg, trustedOrigin } from "../_shared/config.ts";
import { createStripeCustomer, isMissingCustomerError, type Stripe, stripeClient } from "../_shared/stripe.ts";

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const user = await requireUser(req);
  const admin = adminClient();

  const { data: profile, error } = await admin
    .from("profiles")
    .select("full_name, stripe_customer_id, deleted_at")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("portal: profile lookup failed", error.message);
    throw new ApiError("portal_failed", 503);
  }
  if (!profile) throw new ApiError("profile_not_found", 404);
  if (profile.deleted_at) throw new ApiError("account_deleted", 403);

  const stripe = await stripeClient();
  const configuration = cfg("STRIPE_PORTAL_CONFIGURATION_ID");
  const params = (customer: string): Stripe.BillingPortal.SessionCreateParams => ({
    customer,
    return_url: `${trustedOrigin(req)}/konto`,
    locale: "de",
    ...(configuration ? { configuration } : {}),
  });
  // `replacing`: the stale id Stripe no longer knows (null for a first customer)
  const createCustomer = (replacing: string | null = null) =>
    createStripeCustomer(admin, stripe, user.id, user.email, profile.full_name, replacing);

  const customerId = (profile.stripe_customer_id as string | null) ?? await createCustomer();
  let session: Stripe.BillingPortal.Session;
  try {
    session = await createSession(stripe, params(customerId));
  } catch (err) {
    if (!isMissingCustomerError(err)) throw err;
    console.warn("Stripe customer not found, replacing stale id", { user: user.id, customerId });
    session = await createSession(stripe, params(await createCustomer(customerId)));
  }
  return json({ url: session.url });
}));

/** A missing/invalid portal configuration is a setup problem, not a 500. */
async function createSession(
  stripe: Stripe,
  params: Stripe.BillingPortal.SessionCreateParams,
): Promise<Stripe.BillingPortal.Session> {
  try {
    return await stripe.billingPortal.sessions.create(params);
  } catch (err) {
    if (isMissingCustomerError(err)) throw err;
    const e = err as { type?: string; param?: string; message?: string };
    // No default configuration saved in the Dashboard / unknown bpc_ id
    if (e.type === "StripeInvalidRequestError" && (e.param === "configuration" || /configuration/i.test(e.message ?? ""))) {
      console.error("portal configuration missing or invalid", e.message);
      throw new ApiError("portal_not_configured", 503);
    }
    throw err;
  }
}
