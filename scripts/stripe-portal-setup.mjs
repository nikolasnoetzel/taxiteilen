#!/usr/bin/env node
// Idempotent setup of the Stripe Customer Portal used by "Mein Konto" →
// "Gespeicherte Karten verwalten" (edge function stripe-customer-portal).
//
// Usage:
//   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-portal-setup.mjs
//   (optional: SITE_URL=https://www.taxi-teilen.de)
//
// Creates the portal configuration, or updates the one created earlier (found
// by its metadata tag), and prints its id plus the SQL that stores it in the
// Supabase Vault as STRIPE_PORTAL_CONFIGURATION_ID. Run it once per mode (test
// and live keys have separate configurations).
//
// Portal features: save/replace/remove cards; edit name, billing address and
// VAT ID. No e-mail change in the portal (the login address is changed in
// Mein Konto), no invoice history (our own invoices wait for the tax advisor),
// no subscriptions.
//
// The key is read from the environment only. Never commit keys.

const TAG_KEY = "taxiteilen";
const TAG_VALUE = "customer-portal-v1";

const key = process.env.STRIPE_SECRET_KEY || process.env.STRIPE_TEST_API_KEY;
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set. Run: STRIPE_SECRET_KEY=sk_... node scripts/stripe-portal-setup.mjs");
  process.exit(1);
}
const siteUrl = (process.env.SITE_URL || "https://www.taxi-teilen.de").replace(/\/+$/, "");

/** Stripe API call; `body` is a list of [key, value] pairs (form encoding with array indices). */
async function stripe(path, method = "GET", body = null) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: body ? new URLSearchParams(body).toString() : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path}: ${data.error?.message || res.status}`);
  return data;
}

/** All portal configurations of the account (paginated). */
async function listConfigurations() {
  const all = [];
  let startingAfter = null;
  for (;;) {
    const query = new URLSearchParams({ limit: "100" });
    if (startingAfter) query.set("starting_after", startingAfter);
    const page = await stripe(`billing_portal/configurations?${query}`);
    all.push(...page.data);
    if (!page.has_more || page.data.length === 0) return all;
    startingAfter = page.data[page.data.length - 1].id;
  }
}

const params = [
  ["name", "TaxiTeilen Mein Konto"],
  ["business_profile[headline]", "TaxiTeilen: Karten und Rechnungsangaben"],
  ["business_profile[privacy_policy_url]", `${siteUrl}/datenschutz`],
  ["business_profile[terms_of_service_url]", `${siteUrl}/agb`],
  ["default_return_url", `${siteUrl}/konto`],
  ["features[payment_method_update][enabled]", "true"],
  ["features[customer_update][enabled]", "true"],
  ["features[customer_update][allowed_updates][0]", "name"],
  ["features[customer_update][allowed_updates][1]", "address"],
  ["features[customer_update][allowed_updates][2]", "tax_id"],
  ["features[invoice_history][enabled]", "false"],
  ["features[subscription_cancel][enabled]", "false"],
  ["features[subscription_update][enabled]", "false"],
  [`metadata[${TAG_KEY}]`, TAG_VALUE],
];

const account = await stripe("account");
const mode = key.startsWith("sk_live") || key.startsWith("rk_live") ? "LIVE" : "TEST";
console.log(`✔ Stripe account: ${account.settings?.dashboard?.display_name || account.id} (${mode} mode)`);

const tagged = (await listConfigurations()).filter((c) => c.metadata?.[TAG_KEY] === TAG_VALUE);
// Prefer an active one; an inactive match is reactivated instead of duplicated
const existing = tagged.find((c) => c.active) ?? tagged[0];

let configuration;
if (existing) {
  configuration = await stripe(`billing_portal/configurations/${existing.id}`, "POST", [
    ...params,
    ["active", "true"],
  ]);
  console.log(`✔ Portal configuration updated: ${configuration.id}`);
  if (tagged.length > 1) {
    console.log(`  Note: ${tagged.length} configurations carry the tag; only ${configuration.id} was updated.`);
  }
} else {
  configuration = await stripe("billing_portal/configurations", "POST", params);
  console.log(`✔ Portal configuration created: ${configuration.id}`);
}

console.log(`
Configuration id: ${configuration.id}

  >>> Store it for the edge function stripe-customer-portal (Supabase SQL editor):
      select public.set_app_secret('STRIPE_PORTAL_CONFIGURATION_ID', '${configuration.id}');

  Check in the Stripe Dashboard (${mode} mode) → Settings → Billing → Customer portal:
  the configuration "TaxiTeilen Mein Konto" lists cards, name, address and VAT ID only.`);
