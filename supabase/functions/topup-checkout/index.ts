// Democratic settlement (D2.C3): the payment link of a Nachzahlung.
// POST { topup_id } -> { url } of a Stripe Checkout session for exactly the
// open amount. JWT required (verify_jwt = true); only the rider who owes the
// top-up may open it. An open session is reused, a completed one answers
// topup_already_paid; no setup_future_usage (an on-session payment).
// Apple Pay and Google Pay work as in every Checkout.
// Runs under the top-up's lease (the cron cannot move the top-up meanwhile);
// the session id is recorded with a status-independent conditional update.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { siteUrl, trustedOrigin } from "../_shared/config.ts";
import { createStripeCustomer, isMissingCustomerError, type Stripe, stripeClient } from "../_shared/stripe.ts";
import { CHECKOUT_SESSION_MINUTES } from "../_shared/policy.ts";
import { loadGroup } from "../_shared/rides.ts";
import { formatEuro } from "../_shared/pricing.ts";
import { descriptorSuffix, readTopup, recordTopupIntent, type TopupRow, withTopupLease } from "../_shared/stripe-topup.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Sessions per top-up (abuse guard; an open one is reused anyway). */
const MAX_SESSIONS = 20;

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));
  const topupId = typeof body?.topup_id === "string" ? body.topup_id.toLowerCase() : "";
  if (!UUID.test(topupId)) throw new ApiError("missing_fields");

  const first = await readTopup(admin, topupId);
  if (!first || first.user_id !== user.id) throw new ApiError("topup_not_found", 404, "Diese Nachzahlung gibt es nicht.");
  const result = await withTopupLease(admin, topupId, async () => {
    // Re-read under the lease: the cron may have moved it in between.
    const topup = await readTopup(admin, topupId);
    if (!topup || topup.user_id !== user.id) throw new ApiError("topup_not_found", 404, "Diese Nachzahlung gibt es nicht.");
    return await openCheckout(req, admin, user, topup);
  });
  if (result === null) throw new ApiError("busy", 409, "Wir prüfen deine Nachzahlung gerade. Bitte versuch es in einer Minute noch einmal.");
  return json({ url: result });
}));

async function openCheckout(
  req: Request,
  admin: ReturnType<typeof adminClient>,
  user: { id: string; email?: string | null },
  topup: TopupRow,
): Promise<string> {
  if (topup.status === "succeeded") throw new ApiError("topup_already_paid", 409, "Diese Nachzahlung ist schon bezahlt.");
  if (!["action_required", "defaulted"].includes(topup.status) || topup.dispute_status === "open") {
    throw new ApiError("topup_not_payable", 409, "Diese Nachzahlung kannst du gerade nicht bezahlen.");
  }

  const stripe = await stripeClient();
  if (topup.stripe_checkout_session_id) {
    try {
      const existing = await stripe.checkout.sessions.retrieve(topup.stripe_checkout_session_id);
      const fresh = existing.expires_at && existing.expires_at * 1000 > Date.now() + 60_000;
      if (existing.status === "open" && fresh && existing.url) return existing.url;
      if (existing.status === "complete") {
        const pi = typeof existing.payment_intent === "string" ? await stripe.paymentIntents.retrieve(existing.payment_intent) : null;
        if (pi?.status === "succeeded") await recordTopupIntent(admin, topup, pi);
        throw new ApiError("topup_already_paid", 409, "Diese Nachzahlung ist schon bezahlt.");
      }
      if (existing.status === "open") await stripe.checkout.sessions.expire(existing.id);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      // expired already, or unknown: a new session follows
    }
  }
  const n = (topup.checkout_sessions ?? 0) + 1;
  if (n > MAX_SESSIONS) throw new ApiError("rate_limited", 429, "Bitte versuche es später noch einmal.");

  const { data: profile, error } = await admin.from("profiles").select("full_name, stripe_customer_id").eq("user_id", user.id).maybeSingle();
  if (error || !profile) throw new ApiError("internal", 500, "Etwas ist schiefgelaufen. Bitte versuche es erneut.");
  const { routeName, emailCtx } = await loadGroup(admin, topup.ride_group_id);
  const origin = trustedOrigin(req);
  const brandIcon = `${siteUrl()}/icon-512.png`;
  const params = (customer: string): Stripe.Checkout.SessionCreateParams => ({
    mode: "payment",
    customer,
    payment_method_types: ["card"],
    locale: "de",
    adaptive_pricing: { enabled: false },
    branding_settings: {
      display_name: "TaxiTeilen",
      background_color: "#FAF8F3",
      button_color: "#F5C518",
      border_style: "pill",
      font_family: "inter",
      ...(brandIcon.startsWith("https://") ? { icon: { type: "url" as const, url: brandIcon } } : {}),
    },
    line_items: [{
      price_data: {
        currency: "eur",
        unit_amount: topup.amount_cents,
        product_data: {
          name: `Nachzahlung TaxiTeilen: ${routeName}`,
          description: `Dein Anteil am Mehrbetrag laut Taxibeleg (${formatEuro(topup.share_cents)}) und 15 % Servicegebühr (${formatEuro(topup.fee_cents)}).`,
        },
      },
      quantity: 1,
    }],
    payment_intent_data: {
      transfer_group: topup.ride_group_id,
      // Card only (payment_method_types above): "NACHZAHLUNG" on the statement
      statement_descriptor_suffix: descriptorSuffix("card")!,
      metadata: {
        kind: "settlement_topup", topup_id: topup.id, topup_payment_id: topup.payment_id,
        ride_group_id: topup.ride_group_id, via: "checkout",
      },
    },
    metadata: { kind: "settlement_topup", topup_id: topup.id },
    custom_text: {
      submit: { message: `Du zahlst ${formatEuro(topup.amount_cents)} für die Fahrt am ${emailCtx.departureLabel}. Danach ist deine Abrechnung erledigt.` },
    },
    // Amendment 11: CHECKOUT_SESSION_MINUTES (35) as join-ride; 30 exactly is refused with clock skew.
    expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_SESSION_MINUTES * 60,
    success_url: `${origin}/nachzahlung/${topup.id}?bezahlt=1`,
    cancel_url: `${origin}/nachzahlung/${topup.id}`,
  });
  const createCustomer = (replacing: string | null = null) =>
    createStripeCustomer(admin, stripe, user.id, user.email ?? null, profile.full_name, replacing);
  const customerId = (profile.stripe_customer_id as string | null) ?? await createCustomer();
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(params(customerId), { idempotencyKey: `topup-checkout-${topup.id}-${n}` });
  } catch (err) {
    if (!isMissingCustomerError(err)) throw err;
    console.warn("Stripe customer not found, replacing stale id", { user: user.id });
    session = await stripe.checkout.sessions.create(params(await createCustomer(customerId)),
      { idempotencyKey: `topup-checkout-${topup.id}-${n}-c` });
  }
  // Status-independent: only the session counter guards it, so a status
  // change by a webhook in between cannot drop the session id (the
  // off-session guard needs it to see the open link payment).
  const { error: recordError } = await admin.from("settlement_topups")
    .update({ checkout_sessions: n, stripe_checkout_session_id: session.id })
    .eq("id", topup.id).eq("checkout_sessions", n - 1);
  if (recordError) throw new Error(`settlement_topups update failed (${topup.id}): ${recordError.message}`);
  if (!session.url) throw new ApiError("internal", 500, "Etwas ist schiefgelaufen. Bitte versuche es erneut.");
  return session.url;
}
