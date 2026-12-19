#!/usr/bin/env node
// Idempotent Stripe setup for TaxiTeilen (test OR live mode — depends on the key).
//
// Usage:
//   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-bootstrap.mjs            # create or update
//   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-bootstrap.mjs --dry-run  # show the plan only
//   STRIPE_SECRET_KEY=sk_live_... node scripts/stripe-bootstrap.mjs --verify   # deploy checklist, read-only
//
// What it does:
//   1. Verifies the key and prints the account.
//   2. Makes sure two webhook endpoints point at the Supabase edge function
//      `stripe-webhook`:
//        - platform endpoint: checkout, charge, refund and dispute events on our own account
//        - Connect endpoint:  account.updated on connected (Express) accounts
//      Missing endpoints are created (their signing secrets are printed as SQL
//      for the Supabase Vault). An existing enabled endpoint is NEVER
//      recreated: if events are missing, it is updated in place with the full
//      list (its events plus the required ones), so its signing secret stays.
//   3. --verify changes nothing and exits 1 when an endpoint or a required
//      event is missing, or when the platform payout schedule is not
//      'manual' (receipt settlement precondition: platform-funded movements,
//      i.e. advances, waivers and transfers without source, and money of
//      already-settled payments need the available balance; settlements do
//      not wait for it).
//   4. Prints the remaining manual steps (Connect activation can't be done via API).
//
// The key is read from the environment only. Never commit keys.

import { pathToFileURL } from "node:url";

export const PLATFORM_EVENTS = [
  "checkout.session.completed",
  "checkout.session.expired",
  "charge.refunded",
  "charge.dispute.created",
  // Receipt settlement (spec C.5): refund status from the Refund object, chargeback outcome.
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.closed",
  "charge.dispute.funds_reinstated",
  // Nachbelastung (top-up, rules version 2): the off-session PaymentIntent of
  // a top-up (metadata.kind = settlement_topup); booking PIs are ignored there.
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "payment_intent.requires_action",
  "payment_intent.processing",
];

export const ENDPOINTS = [
  { label: "platform", connect: false, secretName: "STRIPE_WEBHOOK_SIGNING_SECRET", events: PLATFORM_EVENTS },
  { label: "connect", connect: true, secretName: "STRIPE_CONNECT_WEBHOOK_SIGNING_SECRET", events: ["account.updated"] },
];

export function webhookUrl(projectRef) {
  return `https://${projectRef}.supabase.co/functions/v1/stripe-webhook`;
}

/** Required events an endpoint does not receive yet ("*" receives everything). */
export function missingEvents(enabledEvents, required) {
  const have = new Set(enabledEvents ?? []);
  if (have.has("*")) return [];
  return required.filter((e) => !have.has(e));
}

/**
 * What to do for one required endpoint, given the account's webhook endpoints:
 *  - { action: "create", events }
 *  - { action: "update", endpoint, missing, events }  events = existing + missing, existing order kept
 *  - { action: "ok", endpoint }
 * Only ENABLED endpoints with the same URL and kind count (Connect endpoints
 * carry an `application` id, platform endpoints don't).
 */
export function planEndpoint(spec, existingEndpoints, url) {
  const found = (existingEndpoints ?? []).find(
    (e) => e.url === url && e.status === "enabled" && Boolean(e.application) === spec.connect,
  );
  if (!found) return { action: "create", events: [...spec.events] };
  const missing = missingEvents(found.enabled_events, spec.events);
  if (missing.length === 0) return { action: "ok", endpoint: found };
  return { action: "update", endpoint: found, missing, events: [...found.enabled_events, ...missing] };
}

/** Form fields for POST /v1/webhook_endpoints[/{id}] with the full event list. */
export function enabledEventsParams(events) {
  const params = {};
  events.forEach((e, i) => (params[`enabled_events[${i}]`] = e));
  return params;
}

/**
 * Precondition: the platform's payouts are manual. Platform-funded movements
 * (advances, waivers, transfers without source) and money of already-settled
 * payments need the available balance; settlements do not wait for it.
 */
export function payoutScheduleIssue(account) {
  const interval = account?.settings?.payouts?.schedule?.interval ?? null;
  return interval === "manual" ? null : `platform payout schedule is '${interval ?? "unknown"}', must be 'manual'`;
}

/** Everything --verify reports (empty = passed). */
export function verifyIssues(account, existingEndpoints, url) {
  const issues = [];
  for (const spec of ENDPOINTS) {
    const plan = planEndpoint(spec, existingEndpoints, url);
    if (plan.action === "create") issues.push(`${spec.label} webhook endpoint missing (${url})`);
    if (plan.action === "update") issues.push(`${spec.label} webhook ${plan.endpoint.id} misses: ${plan.missing.join(", ")}`);
  }
  const payout = payoutScheduleIssue(account);
  if (payout) issues.push(payout);
  return issues;
}

async function main(argv) {
  const verify = argv.includes("--verify");
  const dryRun = argv.includes("--dry-run");
  const projectRef = process.env.SUPABASE_PROJECT_REF || "bkkvhislnpgfbcnarsls";
  const url = webhookUrl(projectRef);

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

  const endpoints = (await stripe("webhook_endpoints?limit=100")).data;

  if (verify) {
    const issues = verifyIssues(account, endpoints, url);
    if (issues.length) {
      for (const issue of issues) console.error(`✘ ${issue}`);
      console.error("Verify FAILED (nothing was changed). Fix: run without --verify, set payouts to manual in the dashboard.");
      process.exit(1);
    }
    console.log("✔ Verify passed: both webhooks receive every required event, platform payouts are manual.");
    return;
  }

  const sql = [];
  for (const spec of ENDPOINTS) {
    const plan = planEndpoint(spec, endpoints, url);
    if (plan.action === "ok") {
      console.log(`✔ ${spec.label} webhook up to date: ${plan.endpoint.id}`);
      continue;
    }
    if (plan.action === "update") {
      console.log(`… ${spec.label} webhook ${plan.endpoint.id} misses: ${plan.missing.join(", ")}`);
      if (dryRun) continue;
      await stripe(`webhook_endpoints/${plan.endpoint.id}`, "POST", enabledEventsParams(plan.events));
      console.log(`✔ ${spec.label} webhook updated in place (signing secret unchanged)`);
      continue;
    }
    console.log(`… ${spec.label} webhook missing`);
    if (dryRun) continue;
    const created = await stripe("webhook_endpoints", "POST", {
      url,
      description: `TaxiTeilen ${spec.label} (Supabase ${projectRef})`,
      ...(spec.connect ? { connect: "true" } : {}),
      ...enabledEventsParams(plan.events),
    });
    console.log(`✔ ${spec.label} webhook created: ${created.id}`);
    sql.push(`select public.set_app_secret('${spec.secretName}', '${created.secret}');`);
  }
  if (sql.length) {
    console.log(`
  >>> Run in the Supabase SQL editor now (secrets are shown only once):
${sql.map((l) => "      " + l).join("\n")}
`);
  }

  const payout = payoutScheduleIssue(account);
  console.log(`
Manual steps remaining (Stripe Dashboard, ${mode} mode):
  1. Connect → activate, platform type "Marketplace", Express accounts, country DE.
     Complete the platform profile and accept loss liability
     (required for separate charges & transfers).
  2. Connect → Branding: set name, icon, brand color (shown during Express onboarding).
  3. Supabase Vault: select public.set_app_secret('STRIPE_SECRET_KEY', '<this key>');
  4. Receipt settlement (before switching it on): payout schedule "manual"${payout ? ` (now: ${payout})` : " (ok)"},
     Settings → Public details: terms of service URL; Emails: customer refund e-mails off.
     Check with: node scripts/stripe-bootstrap.mjs --verify
Full checklist: docs/stripe-setup.md`);
}

const invokedDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`✘ ${err.message}`);
    process.exit(1);
  });
}
