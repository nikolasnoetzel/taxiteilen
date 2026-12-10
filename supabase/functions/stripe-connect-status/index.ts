// Reports (and mirrors into profiles) whether the caller can receive payouts.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, handler, json, requireUser } from "../_shared/http.ts";
import { connectReady, stripeClient } from "../_shared/stripe.ts";

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("stripe_connect_account_id, stripe_connect_onboarding_complete")
    .eq("user_id", user.id)
    .single();

  if (!profile?.stripe_connect_account_id) {
    return json({ onboarded: false, has_account: false });
  }

  const stripe = await stripeClient();
  let account;
  try {
    account = await stripe.accounts.retrieve(profile.stripe_connect_account_id);
  } catch (err) {
    if ((err as { code?: string }).code === "resource_missing" || (err as { statusCode?: number }).statusCode === 404) {
      // Stale id (e.g. sandbox account after the switch to live keys)
      await admin
        .from("profiles")
        .update({ stripe_connect_account_id: null, stripe_connect_onboarding_complete: false })
        .eq("user_id", user.id);
      return json({ onboarded: false, has_account: false });
    }
    throw err;
  }

  const isComplete = connectReady(account);
  if (isComplete !== profile.stripe_connect_onboarding_complete) {
    await admin
      .from("profiles")
      .update({ stripe_connect_onboarding_complete: isComplete })
      .eq("user_id", user.id);
  }

  return json({
    onboarded: isComplete,
    has_account: true,
    details_submitted: account.details_submitted,
    payouts_enabled: account.payouts_enabled,
    transfers_active: account.capabilities?.transfers === "active",
    requirements_due: account.requirements?.currently_due?.length ?? 0,
  });
}));
