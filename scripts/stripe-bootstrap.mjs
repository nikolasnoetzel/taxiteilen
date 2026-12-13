#!/usr/bin/env node
// Idempotent Stripe setup for TaxiTeilen (test OR live mode — depends on the key).
//
// Usage:
//   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-bootstrap.mjs
//
// What it does:
//   1. Verifies the key and prints the account.
//   2. Creates (or finds) two webhook endpoints pointing at the Supabase
//      edge function `stripe-webhook`:
//        - platform endpoint: checkout + charge events on our own account
//        - Connect endpoint:  account.updated on connected (Express) accounts
//      and prints both signing secrets as SQL for the Supabase Vault.
//   3. Prints the remaining manual steps (Connect activation can't be done via API).
//
// The key is read from the environment only. Never commit keys.

const SUPABASE_PROJECT_REF = process.env.SUPABASE_PROJECT_REF || "bkkvhislnpgfbcnarsls";
const WEBHOOK_URL = `https://${SUPABASE_PROJECT_REF}.supabase.co/functions/v1/stripe-webhook`;
const ENDPOINTS = [
  {
    label: "platform",
    connect: false,
    secretName: "STRIPE_WEBHOOK_SIGNING_SECRET",
    events: [
      "checkout.session.completed",
      "checkout.session.expired",
      "charge.refunded",
      "charge.dispute.created",
    ],
  },
  {
    label: "connect",
    connect: true,
    secretName: "STRIPE_CONNECT_WEBHOOK_SIGNING_SECRET",
    events: ["account.updated"],
  },
];

const key = process.env.STRIPE_SECRET_KEY || process.env.STRIPE_TEST_API_KEY;
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set. Run: STRIPE_SECRET_KEY=sk_... node scripts/stripe-bootstrap.mjs");
  process.exit(1);
}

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

const account = await stripe("account");
const mode = key.startsWith("sk_live") ? "LIVE" : "TEST";
console.log(`✔ Stripe account: ${account.settings?.dashboard?.display_name || account.id} (${mode} mode)`);

// Webhook endpoints (idempotent by URL + platform/Connect kind).
// Connect endpoints carry an `application` id; platform endpoints don't.
const existing = (await stripe("webhook_endpoints?limit=100")).data
  .filter((e) => e.url === WEBHOOK_URL && e.status === "enabled");
const sql = [];
for (const spec of ENDPOINTS) {
  const found = existing.find((e) => Boolean(e.application) === spec.connect);
  if (found) {
    console.log(`✔ ${spec.label} webhook exists: ${found.id} (${found.enabled_events.join(", ")})`);
    console.log("  Signing secret is only shown at creation — reveal it in the Stripe dashboard if lost.");
    continue;
  }
  const params = {
    url: WEBHOOK_URL,
    description: `TaxiTeilen ${spec.label} (Supabase ${SUPABASE_PROJECT_REF})`,
    ...(spec.connect ? { connect: "true" } : {}),
  };
  spec.events.forEach((e, i) => (params[`enabled_events[${i}]`] = e));
  const created = await stripe("webhook_endpoints", "POST", params);
  console.log(`✔ ${spec.label} webhook created: ${created.id}`);
  sql.push(`select public.set_app_secret('${spec.secretName}', '${created.secret}');`);
}
if (sql.length) {
  console.log(`
  >>> Run in the Supabase SQL editor now (secrets are shown only once):
${sql.map((l) => "      " + l).join("\n")}
`);
}

console.log(`
Manual steps remaining (Stripe Dashboard, ${mode} mode):
  1. Connect → activate, platform type "Marketplace", Express accounts, country DE.
     Complete the platform profile and accept loss liability
     (required for separate charges & transfers).
  2. Connect → Branding: set name, icon, brand color (shown during Express onboarding).
  3. Supabase Vault: select public.set_app_secret('STRIPE_SECRET_KEY', '<this key>');
Full checklist: docs/stripe-setup.md`);
