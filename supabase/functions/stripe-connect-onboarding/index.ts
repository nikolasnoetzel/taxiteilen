// Starts (or resumes) Stripe Express onboarding for a ride initiator, or —
// once onboarding is done — returns a login link to their Express dashboard.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, handler, json, requireUser } from "../_shared/http.ts";
import { connectReady, stripeClient } from "../_shared/stripe.ts";
import { siteUrl, trustedOrigin } from "../_shared/config.ts";

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const stripe = await stripeClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("stripe_connect_account_id, stripe_connect_onboarding_complete, email, full_name")
    .eq("user_id", user.id)
    .single();

  let accountId = profile?.stripe_connect_account_id as string | null;

  if (accountId) {
    let account;
    try {
      account = await stripe.accounts.retrieve(accountId);
    } catch (err) {
      // e.g. sandbox account id after switching to live keys
      if ((err as { code?: string }).code === "resource_missing" || (err as { statusCode?: number }).statusCode === 404) {
        accountId = null;
      } else throw err;
    }
    if (account && connectReady(account)) {
      if (!profile?.stripe_connect_onboarding_complete) {
        await admin.from("profiles").update({ stripe_connect_onboarding_complete: true }).eq("user_id", user.id);
      }
      const login = await stripe.accounts.createLoginLink(account.id);
      return json({ already_complete: true, dashboard_url: login.url });
    }
  }

  if (!accountId) {
    const name = (profile?.full_name ?? "").trim();
    const account = await stripe.accounts.create({
      type: "express",
      country: "DE",
      email: profile?.email || user.email,
      capabilities: { transfers: { requested: true } },
      business_type: "individual",
      // Private cost sharing (BlaBlaCar principle) — prefilled so the
      // initiator is not asked for a "business website".
      business_profile: {
        mcc: "4121",
        url: siteUrl(),
        product_description: "Private Kostenteilung einer gemeinsam genutzten Taxifahrt über TaxiTeilen",
      },
      individual: {
        email: profile?.email || user.email,
        first_name: name.split(/\s+/)[0] || undefined,
        last_name: name.split(/\s+/).slice(1).join(" ") || undefined,
      },
      metadata: { user_id: user.id },
    }, { idempotencyKey: `connect-account-${user.id}` });
    accountId = account.id;
    await admin
      .from("profiles")
      .update({ stripe_connect_account_id: accountId, stripe_connect_onboarding_complete: false })
      .eq("user_id", user.id);
  }

  const origin = trustedOrigin(req);
  const link = await stripe.accountLinks.create({
    account: accountId,
    refresh_url: `${origin}/stripe-onboarding?refresh=true`,
    return_url: `${origin}/stripe-onboarding?success=true`,
    type: "account_onboarding",
  });
  return json({ url: link.url });
}));
