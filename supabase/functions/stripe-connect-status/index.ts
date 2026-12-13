// Reports (and mirrors into profiles) whether the caller can receive payouts.
// Receipt settlement (spec E.2): while receipt_model_enabled, the bank
// account's fingerprint is stored and a bank account of a blocked profile is
// refused (payout_account_blocked). Flag off: unchanged.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, handler, json, requireUser } from "../_shared/http.ts";
import { stripeClient, syncConnectStatus } from "../_shared/stripe.ts";
import { loadSettlementConfig } from "../_shared/settlement-io.ts";
import { checkPayoutAccount } from "../_shared/settlement-flow.ts";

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
  const { account, ready: isComplete } = await syncConnectStatus(
    admin, stripe, user.id,
    profile.stripe_connect_account_id as string,
    profile.stripe_connect_onboarding_complete as boolean,
  );
  if (!account) return json({ onboarded: false, has_account: false });
  await checkPayoutAccount(admin, stripe, user.id, account.id, await loadSettlementConfig(admin));

  return json({
    onboarded: isComplete,
    has_account: true,
    details_submitted: account.details_submitted,
    payouts_enabled: account.payouts_enabled,
    transfers_active: account.capabilities?.transfers === "active",
    requirements_due: account.requirements?.currently_due?.length ?? 0,
  });
}));
