// Stripe webhook — source of truth for payment state.
// Register the endpoint for BOTH account and Connect events (docs/stripe-setup.md).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type Stripe from "https://esm.sh/stripe@18.5.0";
import { adminClient } from "../_shared/http.ts";
import { connectReady, cryptoProvider, stripeClient } from "../_shared/stripe.ts";
import { cfg } from "../_shared/config.ts";
import { refundPayment, PaymentRow } from "../_shared/money.ts";
import { loadGroup, loadProfiles, firstName } from "../_shared/rides.ts";
import { enqueueEmail, templates } from "../_shared/emails.ts";

serve(async (req) => {
  const stripe = await stripeClient(); // also loads config
  // Two endpoints feed this function: the platform endpoint (checkout, charge
  // events) and the Connect endpoint (account.updated of connected accounts).
  // Each has its own signing secret.
  const secrets = [cfg("STRIPE_WEBHOOK_SIGNING_SECRET"), cfg("STRIPE_CONNECT_WEBHOOK_SIGNING_SECRET")]
    .filter((s): s is string => !!s);

  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing signature", { status: 400 });

  const body = await req.text();
  let event: Stripe.Event | null = null;
  for (const secret of secrets) {
    try {
      event = await stripe.webhooks.constructEventAsync(body, signature, secret, undefined, cryptoProvider);
      break;
    } catch {
      // try the next endpoint secret
    }
  }
  if (!event) {
    console.error("Webhook signature verification failed for all configured secrets");
    return new Response("Invalid signature", { status: 400 });
  }

  const admin = adminClient();

  try {
    switch (event.type) {
      // ----- rider paid: activate membership, confirm, notify group -----
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const paymentId = session.metadata?.payment_id;
        const membershipId = session.metadata?.membership_id;
        const groupId = session.metadata?.ride_group_id;
        if (!paymentId || !membershipId || !groupId) break;

        // Resolve the charge id (needed for source_transaction on payout)
        let chargeId: string | null = null;
        const piId = session.payment_intent as string | null;
        if (piId) {
          const pi = await stripe.paymentIntents.retrieve(piId);
          chargeId = (pi.latest_charge as string) ?? null;
        }

        const { data: payment, error: paidError } = await admin
          .from("payments")
          .update({
            status: "paid",
            stripe_payment_intent_id: piId,
            stripe_charge_id: chargeId,
            paid_at: new Date().toISOString(),
          })
          .eq("id", paymentId)
          .in("status", ["requires_payment", "failed"]) // idempotent
          .select("*")
          .maybeSingle();
        // A DB error must not look like "already settled" (the backstop below
        // would refund a legitimate payment) → 500, Stripe retries.
        if (paidError) throw new Error(`payments update failed: ${paidError.message}`);

        // Retry race: the rider completed an older, already superseded session
        // while join-ride linked a fresh one → close the fresh one so it can't
        // be paid as well (the duplicate backstop would refund it, at a fee).
        if (payment?.stripe_checkout_session_id && payment.stripe_checkout_session_id !== session.id) {
          try {
            await stripe.checkout.sessions.expire(payment.stripe_checkout_session_id);
          } catch (_err) {
            // already expired or completed — a completed one hits the backstop
          }
        }

        // Backstop: a SECOND completed session for the same payment (e.g. an
        // old checkout tab from the retry path, or completion after a refund)
        // must never silently keep the extra money.
        // `settled`: redelivery of THIS completion (same intent, already
        // paid) after an earlier attempt failed before the seat was activated.
        let settled: PaymentRow | null = null;
        if (!payment && piId) {
          const { data: existingPayment, error: existingError } = await admin
            .from("payments")
            .select("*")
            .eq("id", paymentId)
            .maybeSingle();
          if (existingError) throw new Error(`payments read failed: ${existingError.message}`);
          if (
            existingPayment &&
            !["requires_payment", "failed"].includes(existingPayment.status) &&
            existingPayment.stripe_payment_intent_id !== piId
          ) {
            console.warn("Duplicate checkout completion — refunding the extra charge", {
              paymentId, duplicateIntent: piId, keptIntent: existingPayment.stripe_payment_intent_id,
            });
            await stripe.refunds.create(
              { payment_intent: piId },
              { idempotencyKey: `dup-refund-${piId}` }
            );
            break;
          }
          if (existingPayment?.status === "paid" && existingPayment.stripe_payment_intent_id === piId) {
            settled = existingPayment as PaymentRow;
          }
        }

        const { data: activated, error: activateError } = await admin
          .from("memberships")
          .update({ status: "active", pending_expires_at: null })
          .eq("id", membershipId)
          .eq("status", "pending_payment")
          .select("id")
          .maybeSingle();
        // A DB error is not "seat gone" — refunding here would take a paid
        // seat away. 500 → Stripe redelivers; the payment is already paid, so
        // the redelivery comes back here via `settled`.
        if (activateError) throw new Error(`memberships activate failed: ${activateError.message}`);

        // The payment this delivery confirms: paid just now, or (redelivery)
        // the already-paid row whose seat is only activated now. The
        // activation is the compare-and-swap, so mails go out exactly once.
        const confirmed: PaymentRow | null = (payment as PaymentRow | null) ?? (activated ? settled : null);

        // Backstop: payment completed after the seat expired, the rider
        // cancelled, or the ride was dissolved — money without a seat is
        // always refunded immediately.
        if (payment && !activated) {
          const { data: membership, error: membershipError } = await admin
            .from("memberships")
            .select("status")
            .eq("id", membershipId)
            .maybeSingle();
          if (membershipError) throw new Error(`memberships read failed: ${membershipError.message}`);
          if (membership?.status !== "active") {
            console.warn("Checkout completed without an activatable membership — auto-refunding", {
              paymentId, membershipId, membershipStatus: membership?.status,
            });
            await refundPayment(admin, stripe, payment as PaymentRow);
            break;
          }
        }
        // Same backstop for a redelivery whose seat lapsed (lazy expiry) while
        // Stripe was retrying. Only 'expired': a paid payment next to an
        // active, no_show or cancelled membership is a legitimate later state.
        if (!payment && settled && !activated) {
          const { data: membership, error: membershipError } = await admin
            .from("memberships")
            .select("status")
            .eq("id", membershipId)
            .maybeSingle();
          if (membershipError) throw new Error(`memberships read failed: ${membershipError.message}`);
          if (membership?.status === "expired") {
            console.warn("Redelivered checkout completion, seat expired meanwhile — auto-refunding", {
              paymentId, membershipId,
            });
            await refundPayment(admin, stripe, settled);
            break;
          }
        }
        if (confirmed) {
          const { data: groupRow } = await admin
            .from("ride_groups")
            .select("status")
            .eq("id", groupId)
            .maybeSingle();
          if (groupRow?.status === "cancelled") {
            console.warn("Checkout completed for a cancelled ride — auto-refunding", { paymentId, groupId });
            await refundPayment(admin, stripe, confirmed);
            break;
          }
        }

        if (confirmed) {
          const { group, emailCtx } = await loadGroup(admin, groupId);
          const { data: members } = await admin
            .from("memberships")
            .select("user_id, num_persons, status, role")
            .eq("ride_group_id", groupId)
            .in("status", ["active", "pending_payment"]);
          const takenSeats = (members ?? []).reduce((sum, m) => sum + m.num_persons, 0);
          const seatsLeft = Math.max(group.seats_total - takenSeats, 0);

          const userIds = [confirmed.user_id, ...(members ?? []).map((m) => m.user_id)];
          const profiles = await loadProfiles(admin, [...new Set(userIds)]);

          const rider = profiles.get(confirmed.user_id);
          if (rider?.email) {
            await enqueueEmail(admin, rider.email,
              templates.join_confirmed(emailCtx, confirmed.amount_cents), "join_confirmed");
          }
          const others = (members ?? []).filter(
            (m) => m.user_id !== confirmed.user_id && m.status === "active");
          for (const m of others) {
            const email = profiles.get(m.user_id)?.email;
            if (email) {
              await enqueueEmail(admin, email,
                templates.new_rider(emailCtx, firstName(rider), seatsLeft), "new_rider");
            }
          }
        }
        break;
      }

      // ----- checkout abandoned: free the seat -----
      // Only the payment's CURRENT session counts. join-ride's retry path
      // detaches the previous session (payments.stripe_checkout_session_id)
      // BEFORE expiring it and reuses the same payment + membership for the
      // new session — that superseded session's expiry (same metadata!) must
      // neither fail the payment nor free the seat the rider is paying for.
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        const paymentId = session.metadata?.payment_id;
        if (!paymentId) break;

        const { data: failed, error: failError } = await admin
          .from("payments")
          .update({ status: "failed" })
          .eq("id", paymentId)
          .eq("status", "requires_payment")
          .eq("stripe_checkout_session_id", session.id)
          .select("membership_id")
          .maybeSingle();
        if (failError) throw new Error(`payments update failed: ${failError.message}`);

        let membershipId: string | null = failed?.membership_id ?? null;
        if (!failed) {
          // Redelivery after a partial run: the payment already failed for
          // THIS session → finish freeing the seat. Anything else (superseded
          // session, already paid/refunded, unknown payment) → ignore.
          const { data: current, error: readError } = await admin
            .from("payments")
            .select("membership_id, status, stripe_checkout_session_id")
            .eq("id", paymentId)
            .maybeSingle();
          if (readError) throw new Error(`payments read failed: ${readError.message}`);
          if (current?.status === "failed" && current.stripe_checkout_session_id === session.id) {
            membershipId = current.membership_id;
          } else {
            console.info("checkout.session.expired for a non-current session — ignored", {
              paymentId,
              session: session.id,
              currentSession: current?.stripe_checkout_session_id ?? null,
              paymentStatus: current?.status ?? null,
            });
          }
        }
        if (membershipId) {
          const { error: expireError } = await admin
            .from("memberships")
            .update({ status: "expired" })
            .eq("id", membershipId)
            .eq("status", "pending_payment");
          if (expireError) throw new Error(`memberships update failed: ${expireError.message}`);
        }
        break;
      }

      // ----- reconcile refunds triggered outside our own flows -----
      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        await admin
          .from("payments")
          .update({ status: "refunded", refunded_at: new Date().toISOString() })
          .eq("stripe_charge_id", charge.id)
          .in("status", ["paid", "retained"]);
        break;
      }

      // ----- card chargeback: pause payout via an internal dispute -----
      case "charge.dispute.created": {
        const dispute = event.data.object as Stripe.Dispute;
        const chargeId = dispute.charge as string;
        const { data: payment } = await admin
          .from("payments")
          .select("id, ride_group_id, user_id, status")
          .eq("stripe_charge_id", chargeId)
          .maybeSingle();
        if (payment) {
          await admin.from("disputes").insert({
            ride_group_id: payment.ride_group_id,
            raised_by: payment.user_id,
            reason: `Stripe chargeback (${dispute.id})`,
          });
          if (payment.status === "transferred") {
            console.error("Chargeback on already-transferred payment — manual transfer reversal needed", {
              payment: payment.id, stripe_dispute: dispute.id,
            });
          }
        }
        break;
      }

      // ----- Connect onboarding progress -----
      case "account.updated": {
        const account = event.data.object as Stripe.Account;
        const complete = connectReady(account);
        await admin
          .from("profiles")
          .update({ stripe_connect_onboarding_complete: complete })
          .eq("stripe_connect_account_id", account.id);
        break;
      }

      default:
        break;
    }
  } catch (err) {
    console.error("Webhook handler error:", event.type, (err as Error).message);
    return new Response("Handler error", { status: 500 }); // Stripe retries
  }

  return new Response(JSON.stringify({ received: true }), {
    headers: { "Content-Type": "application/json" },
  });
});
