// Reserves a seat (atomic, 45-min TTL) and returns a Stripe Checkout URL.
// Funds land on the PLATFORM balance (separate charges & transfers) — the
// initiator is paid out 48h after departure by cron-payout.
// Called again by a rider whose checkout is still pending, it issues a fresh
// Checkout session for the existing reservation instead of failing.
//
// Session invariant: a payment has at most ONE current Checkout session,
// payments.stripe_checkout_session_id. stripe-webhook frees the seat only
// when THAT session expires, so a superseded session (expired by the retry
// path below) can never take the reused reservation down with it.
import { siteUrl, trustedOrigin } from "../_shared/config.ts";
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { createStripeCustomer, isMissingCustomerError, type Stripe, stripeClient } from "../_shared/stripe.ts";
import { riderCharge } from "../_shared/pricing.ts";
import { CHECKOUT_SESSION_MINUTES, isFreeCancellation, PENDING_PAYMENT_TTL_MINUTES } from "../_shared/policy.ts";
import { loadGroup, loadProfile } from "../_shared/rides.ts";

/** DB failure: log the details, give the rider a retryable German message. */
function dbFailure(step: string, error: { message: string }): ApiError {
  console.error(`join-ride: ${step} failed —`, error.message);
  return new ApiError("internal", 500, "Etwas ist schiefgelaufen. Bitte versuche es erneut.");
}

/**
 * The payment/reservation changed under us (old checkout completed, second
 * tab retried at the same time, seat expired or ride dissolved). Pick the
 * error that matches the state the rider will see after a reload.
 */
async function conflictError(
  admin: SupabaseClient,
  paymentId: string,
  membershipId: string,
): Promise<ApiError> {
  const [{ data: payment }, { data: membership }] = await Promise.all([
    admin.from("payments").select("status").eq("id", paymentId).maybeSingle(),
    admin.from("memberships").select("status").eq("id", membershipId).maybeSingle(),
  ]);
  if (membership?.status === "active") return new ApiError("already_member", 409);
  if (membership?.status === "pending_payment" && payment?.status === "paid") {
    return new ApiError("already_member", 409); // webhook is activating the seat right now
  }
  if (membership?.status === "pending_payment" && payment?.status === "requires_payment") {
    return new ApiError(
      "checkout_in_progress",
      409,
      "Deine Zahlung wird gerade schon vorbereitet. Bitte versuche es in ein paar Sekunden erneut.",
    );
  }
  return new ApiError(
    "reservation_expired",
    409,
    "Deine Platzreservierung ist abgelaufen. Bitte lade die Seite neu und versuche es erneut.",
  );
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  if (!user.email) throw new ApiError("not_authenticated", 401);
  const admin = adminClient();
  const stripe = await stripeClient();

  const { ride_group_id, num_persons } = await req.json();
  if (!ride_group_id) throw new ApiError("missing_fields");
  const persons = Math.min(Math.max(Number(num_persons) || 1, 1), 7);

  const profile = await loadProfile(admin, user.id);
  if (profile.blocked_at) throw new ApiError("account_blocked", 403);

  const { group, routeName } = await loadGroup(admin, ride_group_id);
  if (group.initiator_id === user.id) throw new ApiError("already_member");

  // Retry path: an unpaid reservation already exists → reuse it with a fresh session
  const { data: existing } = await admin
    .from("memberships")
    .select("id, num_persons, payments(id, status, amount_cents, share_cents, fee_cents, stripe_checkout_session_id)")
    .eq("ride_group_id", ride_group_id)
    .eq("user_id", user.id)
    .eq("status", "pending_payment")
    .maybeSingle();

  let membershipId: string;
  let paymentId: string;
  let amountCents: number;
  let productPersons: number;

  // payments.membership_id is UNIQUE → PostgREST embeds an object; normalise
  // defensively in case it is ever returned as a one-element array.
  type PendingPayment = { id: string; status: string; amount_cents: number; stripe_checkout_session_id: string | null };
  const rawPayment = existing?.payments as unknown as PendingPayment | PendingPayment[] | null | undefined;
  const existingPayment = Array.isArray(rawPayment) ? rawPayment[0] : rawPayment;

  if (existing && existingPayment?.status === "requires_payment") {
    const payment = existingPayment;
    membershipId = existing.id;
    paymentId = payment.id;
    amountCents = payment.amount_cents;
    productPersons = existing.num_persons;
    const oldSessionId = payment.stripe_checkout_session_id;

    // 1. Detach the old session (compare-and-swap) BEFORE expiring it.
    //    Stripe answers the expire below with checkout.session.expired, whose
    //    metadata carries the very payment/membership ids we are reusing; once
    //    it is no longer the payment's current session, the webhook ignores
    //    that event instead of failing the payment and freeing the seat.
    //    A failed swap means someone else changed the payment first (webhook,
    //    second tab) — never guess, report the actual state.
    let detach = admin
      .from("payments")
      .update({ stripe_checkout_session_id: null })
      .eq("id", paymentId)
      .eq("status", "requires_payment");
    detach = oldSessionId
      ? detach.eq("stripe_checkout_session_id", oldSessionId)
      : detach.is("stripe_checkout_session_id", null);
    const { data: detached, error: detachError } = await detach.select("id").maybeSingle();
    if (detachError) throw dbFailure("detach old checkout session", detachError);
    if (!detached) throw await conflictError(admin, paymentId, membershipId);

    // 2. The old session must die before a new one exists — otherwise both are
    //    payable and a second tab can double-charge (webhook backstop refunds
    //    duplicates, but not opening the window at all is better).
    if (oldSessionId) {
      try {
        await stripe.checkout.sessions.expire(oldSessionId);
      } catch (_err) {
        // already expired, or completed in this instant — then the webhook
        // marks the payment paid and the guarded link below refuses S2
      }
    }

    // 3. Extend the seat reservation to cover the new session lifetime — only
    //    while it is still ours (not dissolved, cancelled or lazily expired by
    //    reserve_membership in the meantime).
    const { data: extended, error: extendError } = await admin
      .from("memberships")
      .update({ pending_expires_at: new Date(Date.now() + PENDING_PAYMENT_TTL_MINUTES * 60_000).toISOString() })
      .eq("id", membershipId)
      .eq("status", "pending_payment")
      .select("id")
      .maybeSingle();
    if (extendError) throw dbFailure("extend reservation", extendError);
    if (!extended) {
      // The seat is gone: close the now session-less payment instead of
      // leaving it in requires_payment forever. (If the old session completed
      // in this instant, its webhook still moves failed → paid and refunds.)
      await admin
        .from("payments")
        .update({ status: "failed" })
        .eq("id", paymentId)
        .eq("status", "requires_payment")
        .is("stripe_checkout_session_id", null);
      throw await conflictError(admin, paymentId, membershipId);
    }
  } else {
    // Atomic seat reservation (row lock prevents overbooking)
    const { data: reservedId, error: reserveError } = await admin.rpc("reserve_membership", {
      p_group: ride_group_id,
      p_user: user.id,
      p_persons: persons,
      p_ttl_minutes: PENDING_PAYMENT_TTL_MINUTES,
    });
    if (reserveError) {
      const code = reserveError.message?.match(
        /group_not_found|group_not_joinable|too_close_to_departure|already_member|not_enough_seats/
      )?.[0] ?? "reserve_failed";
      throw new ApiError(code, 409);
    }
    membershipId = reservedId as string;
    productPersons = persons;

    const charge = riderCharge(group.seat_price_cents, persons);
    amountCents = charge.amount_cents;
    const { data: payment, error: paymentError } = await admin
      .from("payments")
      .insert({
        membership_id: membershipId,
        ride_group_id,
        user_id: user.id,
        share_cents: charge.share_cents,
        fee_cents: charge.fee_cents,
        amount_cents: charge.amount_cents,
        status: "requires_payment",
      })
      .select("id")
      .single();
    if (paymentError || !payment) {
      // Release the seat: a reservation without a payment row can neither be
      // paid nor retried (reserve_membership would answer already_member).
      await admin
        .from("memberships")
        .update({ status: "expired" })
        .eq("id", membershipId)
        .eq("status", "pending_payment");
      throw dbFailure("create payment", paymentError ?? { message: "no row returned" });
    }
    paymentId = payment.id;
  }

  // `replacing`: the stale id Stripe no longer knows (null for a first customer)
  const createCustomer = (replacing: string | null = null) =>
    createStripeCustomer(admin, stripe, user.id, user.email, profile.full_name, replacing);

  const origin = trustedOrigin(req);
  // Stripe fetches the icon itself, so it must come from the public site.
  const brandIcon = `${siteUrl()}/icon-512.png`;
  const cancelNote = isFreeCancellation(group.departure_at)
    ? "Kostenlose Stornierung bis 24h vor Abfahrt."
    : "Weniger als 24h bis zur Abfahrt: bei Stornierung wird der Betrag einbehalten.";
  const sessionParams = (customer: string): Stripe.Checkout.SessionCreateParams => ({
    customer,
    mode: "payment",
    payment_method_types: ["card"], // no SEPA: 8-week chargeback right clashes with the retention policy
    // Always charge in EUR: no FX conversion (refunds, transfers and the
    // fixed-price promise all assume the euro amount the rider was shown).
    adaptive_pricing: { enabled: false },
    // TaxiTeilen look on the hosted payment page (paper background, taxi
    // yellow pill buttons). Platform branding for the Express onboarding is a
    // Dashboard setting and not part of this call.
    branding_settings: {
      display_name: "TaxiTeilen",
      background_color: "#FAF8F3",
      button_color: "#F5C518",
      border_style: "pill",
      font_family: "inter",
      ...(brandIcon.startsWith("https://") ? { icon: { type: "url" as const, url: brandIcon } } : {}),
    },
    expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_SESSION_MINUTES * 60,
    // Optional business details (company name + VAT ID). Stripe only asks for
    // them when the payer says they are buying as a business; with an
    // existing customer it requires customer_update name/address = auto, which
    // stores what was entered on the customer. Billing address collection stays
    // at Stripe's default (auto: only when needed). No invoice_creation: our
    // own invoices wait for the tax advisor.
    tax_id_collection: { enabled: true, required: "never" },
    customer_update: { name: "auto", address: "auto" },
    // Stripe offers a "save this card" checkbox; saved cards are offered again
    // in later Checkouts and managed in the Customer Portal (Mein Konto).
    saved_payment_method_options: { payment_method_save: "enabled" },
    payment_intent_data: {
      receipt_email: user.email,
      transfer_group: ride_group_id,
      metadata: { payment_id: paymentId, membership_id: membershipId, ride_group_id },
    },
    metadata: { payment_id: paymentId, membership_id: membershipId, ride_group_id },
    line_items: [
      {
        price_data: {
          currency: "eur",
          product_data: {
            name: `TaxiTeilen — ${routeName}`,
            description: `Fester Anteil für ${productPersons} Person${productPersons > 1 ? "en" : ""} inkl. 15% Servicegebühr. ${cancelNote}`,
          },
          unit_amount: amountCents,
        },
        quantity: 1,
      },
    ],
    success_url: `${origin}/fahrt/${ride_group_id}?payment=success`,
    cancel_url: `${origin}/fahrt/${ride_group_id}?payment=cancelled`,
  });

  // Get or create the Stripe customer
  const customerId = profile.stripe_customer_id ?? await createCustomer();
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(sessionParams(customerId));
  } catch (err) {
    // Stale customer id (e.g. created with sandbox keys before the switch to
    // live keys) → replace it once instead of failing every join.
    if (!isMissingCustomerError(err)) throw err;
    console.warn("Stripe customer not found — replacing stale id", { user: user.id, customerId });
    session = await stripe.checkout.sessions.create(sessionParams(await createCustomer(customerId)));
  }

  // Link the new session as the payment's ONLY current session. Guarded on
  // status (the webhook may have marked the payment paid via the old session
  // in the meantime — never overwrite its session/intent ids) and on "no
  // session linked" (a concurrent retry from a second tab may have linked its
  // own session first) …
  const { data: linked, error: linkError } = await admin
    .from("payments")
    .update({
      stripe_checkout_session_id: session.id,
      stripe_payment_intent_id: (session.payment_intent as string) ?? null,
    })
    .eq("id", paymentId)
    .eq("status", "requires_payment")
    .is("stripe_checkout_session_id", null)
    .select("id")
    .maybeSingle();
  // … otherwise kill the fresh session: it must never become payable. Its
  // expiry event does not match the payment's current session, so the
  // webhook ignores it.
  if (!linked) {
    try {
      await stripe.checkout.sessions.expire(session.id);
    } catch (_err) {
      // completed in the same instant — the webhook activates the seat or,
      // if it is already paid, refunds the duplicate
    }
    if (linkError) throw dbFailure("link checkout session", linkError);
    throw await conflictError(admin, paymentId, membershipId);
  }

  return json({ url: session.url });
}));
