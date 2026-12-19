// Stripe webhook — source of truth for payment state.
// Register the endpoint for BOTH account and Connect events (docs/stripe-setup.md).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type Stripe from "https://esm.sh/stripe@18.5.0";
import { adminClient } from "../_shared/http.ts";
import { connectReady, cryptoProvider, stripeClient } from "../_shared/stripe.ts";
import { cfg } from "../_shared/config.ts";
import { refundPayment, PaymentRow } from "../_shared/money.ts";
import { formatEuro, sharePersonsOf } from "../_shared/pricing.ts";
import { isFreeCancellation } from "../_shared/policy.ts";
import { loadGroup, loadProfiles, firstName } from "../_shared/rides.ts";
import { enqueueEmail, settlementTemplates, templates } from "../_shared/emails.ts";
import {
  classifyChargeRefund,
  handleDisputeClosed,
  handleRefundEvent,
  ownRefundCents,
  receiptCardFingerprint,
  receiptCheckoutFields,
  storeCardFingerprint,
} from "../_shared/stripe-settlement-webhook.ts";
import { isReceiptRide, rideTopupLimits } from "../_shared/settlement-io.ts";
import {
  handleTopupCheckoutCompleted,
  handleTopupCheckoutExpired,
  handleTopupDisputeClosed,
  handleTopupDisputeCreated,
  handleTopupIntentEvent,
  handleTopupRefundEvent,
  isTopupObject,
  storePaymentMandate,
} from "../_shared/stripe-topup-webhook.ts";

/**
 * Membership states that may hold a completed checkout's money when the seat
 * was NOT activated by this delivery. In every other state the payment is
 * refunded in full — provided it is still 'paid' with this delivery's intent
 * when re-read (money another flow already refunded or retained is left as
 * it is):
 *
 * - active   — activated by an earlier attempt of this delivery.
 * - no_show  — only reachable from active (P3: the initiator keeps the share;
 *              mark-no-show may have failed before setting 'retained').
 * - expired, cancelled_free, missing row — money without a seat (P1 / lapsed
 *              reservation / dissolved ride) → refund.
 * - cancelled_late — refund as well. Decision: P2 retention only applies to a
 *              seat the rider had actually paid for when cancelling.
 *              cancel-membership turns a PAID payment into 'retained' before
 *              it cancels the seat (and only cancels an unpaid seat with a
 *              status compare-and-swap), so a payment that is still 'paid'
 *              next to cancelled_late was not charged at cancel time: the
 *              checkout completed after (or racing with) the late cancel.
 *              That was never a valid booking — the rider was told nothing was
 *              charged — so it is refunded like any other money without a seat.
 *              A 'retained' payment next to cancelled_late is a valid P2 (the
 *              rider had paid when cancelling) and is never refunded here.
 * - pending_payment — cannot follow a failed activation; refund defensively.
 */
const SEAT_KEEPS_PAYMENT = new Set(["active", "no_show"]);

/**
 * Prefix of the disputes this webhook opens for a partial refund made by hand
 * in the Stripe dashboard (see charge.refunded), like the "Stripe chargeback ("
 * prefix for chargebacks. Keep both unchanged: resolve-dispute recognises
 * automated disputes by them, and the redelivery check below finds an
 * already opened dispute by its exact reason.
 *
 * Every dispute this webhook opens also carries `source` (disputes.source):
 * raised_by is the affected rider, but it is not the rider's report — with
 * source != 'user' it never counts as their open report (open-dispute) and is
 * exempt from the one-open-report-per-person index.
 */
const PARTIAL_REFUND_REASON_PREFIX = "Stripe-Teilerstattung (";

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
        // Democratic settlement: a Nachzahlung paid through its link. Routed
        // before the booking branch (amendment 13).
        if (isTopupObject(session)) {
          const outcome = await handleTopupCheckoutCompleted(admin, stripe, session, event.created);
          console.info("Top-up checkout completed", { session: session.id, outcome });
          break;
        }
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
        // Receipt rides only (metadata.settlement_model): card fingerprint
        // (G.4) and the Checkout AGB consent (H.3). Fixed rides: nothing.
        const receiptFields = await receiptCheckoutFields(stripe, session, chargeId);
        const cardFingerprint = await receiptCardFingerprint(stripe, session, chargeId);

        const { data: payment, error: paidError } = await admin
          .from("payments")
          .update({
            status: "paid",
            stripe_payment_intent_id: piId,
            stripe_charge_id: chargeId,
            paid_at: new Date().toISOString(),
            ...receiptFields,
          })
          .eq("id", paymentId)
          .in("status", ["requires_payment", "failed"]) // idempotent
          .select("*")
          .maybeSingle();
        // A DB error must not look like "already settled" (the backstop below
        // would refund a legitimate payment) → 500, Stripe retries.
        if (paidError) throw new Error(`payments update failed: ${paidError.message}`);
        if (payment && cardFingerprint) await storeCardFingerprint(admin, payment, cardFingerprint);
        // v2 receipt rides: the payment method saved for a later top-up (D2.C1).
        if (payment && session.metadata?.rules_version === "2") {
          try {
            await storePaymentMandate(admin, stripe, session, payment, event.created);
          } catch (err) {
            // Never lose the paid booking over the mandate: the top-up then uses the link.
            console.error("payment mandate not stored", { payment: payment.id, error: (err as Error).message });
          }
        }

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
            try {
              await stripe.refunds.create(
                { payment_intent: piId },
                { idempotencyKey: `dup-refund-${piId}` }
              );
            } catch (err) {
              // A redelivery more than 24 h after a refund whose response was
              // lost: the idempotency key has expired and Stripe refuses a
              // second refund — the money is back with the rider, done.
              if ((err as { code?: string })?.code !== "charge_already_refunded") throw err;
              console.info("Duplicate charge was already refunded", { paymentId, duplicateIntent: piId });
            }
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
        // The money this delivery is about, whether or not its seat could be
        // activated: paid just now, or (redelivery) still 'paid' from an
        // earlier attempt with this same intent. Anything the money already
        // moved on to (refunded, retained, transferred) is never touched here.
        const held: PaymentRow | null = (payment as PaymentRow | null) ?? settled;

        // `held` is the row as this delivery saw it. The refund decisions
        // below re-read it first: between the 'paid' update above and now,
        // cancel-membership (P1 refund / P2 retain) or a dissolve may already
        // have settled the money, and refundPayment trusts the status of the
        // row it is given.
        const reloadPayment = async (): Promise<PaymentRow | null> => {
          const { data: current, error: reloadError } = await admin
            .from("payments")
            .select("*")
            .eq("id", paymentId)
            .maybeSingle();
          if (reloadError) throw new Error(`payments read failed: ${reloadError.message}`);
          return current as PaymentRow | null;
        };

        // Backstop: money without a valid seat is always refunded
        // immediately (docs/policies.md, Auflösungs-Regel) — on the first
        // delivery AND on every redelivery, so a backstop refund that failed
        // (Stripe error → 500) is retried by Stripe's redelivery. Idempotent:
        // refundPayment uses the Stripe idempotency key `refund-<payment id>`
        // and only acts while the row is still paid/retained.
        if (held && !activated) {
          const { data: membership, error: membershipError } = await admin
            .from("memberships")
            .select("status")
            .eq("id", membershipId)
            .maybeSingle();
          if (membershipError) throw new Error(`memberships read failed: ${membershipError.message}`);
          const membershipStatus: string | null = membership?.status ?? null;
          if (!SEAT_KEEPS_PAYMENT.has(membershipStatus ?? "")) {
            // Re-read AFTER the membership. cancel-membership retains a paid
            // payment BEFORE it cancels the seat, so a rider who paid and then
            // cancelled late (while this delivery was between its 'paid'
            // update and the activation) shows up here as 'retained' — a
            // valid P2 that is left alone. Only money still exactly as this
            // completion left it ('paid', this intent) is refunded.
            const current = await reloadPayment();
            if (current?.status === "paid" && current.stripe_payment_intent_id === piId) {
              console.warn(
                payment
                  ? "Checkout completed without an activatable membership — auto-refunding"
                  : "Redelivered checkout completion for a seat that is no longer live — auto-refunding",
                { paymentId, membershipId, membershipStatus },
              );
              await refundPayment(admin, stripe, current);
            } else {
              console.info("Checkout completion for a seat that is no longer live — money already settled, left alone", {
                paymentId, membershipId, membershipStatus, paymentStatus: current?.status ?? null,
              });
            }
            break;
          }
        }
        // A cancelled (dissolved) ride never keeps money — also when an
        // earlier attempt of this delivery had already activated the seat.
        // Retained money is refunded too (Auflösungs-Regel).
        if (held) {
          const { data: groupRow, error: groupError } = await admin
            .from("ride_groups")
            .select("status")
            .eq("id", groupId)
            .maybeSingle();
          // A DB error must not look like "ride still on" → 500, Stripe retries.
          if (groupError) throw new Error(`ride_groups read failed: ${groupError.message}`);
          if (groupRow?.status === "cancelled") {
            const current = await reloadPayment();
            if (current && ["paid", "retained"].includes(current.status)) {
              console.warn("Checkout completed for a cancelled ride — auto-refunding", { paymentId, groupId });
              await refundPayment(admin, stripe, current);
            }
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
            // Joining is open until 1 h before departure: a late booking must
            // not be promised the free 24-hour cancellation window
            const freeCancel = isFreeCancellation(group.departure_at);
            // Receipt rides (F.9, P2 receipt): today's amount, the expected
            // amount (share + fee) and the receipt-based late-cancel rule.
            // The fixed-ride text ("Betrag einbehalten") would be wrong there.
            // Rules version 2 names the Puffergrenze and the Höchstbetrag der
            // Nachzahlung of this booking (AGB § 5 Abs. 8), as the Checkout did.
            // AGB § 7 Abs. 7 and § 4 Abs. 6: share, fee and buffer apart, and
            // the AGB version of the ride (§ 15 Abs. 2) linked.
            const receiptRide = group as { settlement_model?: string | null; fee_pct?: number | null; terms_version?: string | null };
            const bookingPersons = (members ?? []).find((m) => m.user_id === confirmed.user_id && m.role !== "initiator")?.num_persons ??
              sharePersonsOf(confirmed.share_cents, group.seat_price_cents);
            const confirmation = isReceiptRide(receiptRide)
              ? settlementTemplates.join_confirmed_receipt(
                emailCtx, confirmed.amount_cents, confirmed.share_cents + confirmed.fee_cents, freeCancel,
                rideTopupLimits(group, bookingPersons), {
                  persons: bookingPersons,
                  shareCents: confirmed.share_cents,
                  feeCents: confirmed.fee_cents,
                  // payments_amount_parts: amount = share + fee + buffer
                  bufferCents: Math.max(0, confirmed.amount_cents - confirmed.share_cents - confirmed.fee_cents),
                  feePct: Number(receiptRide.fee_pct ?? 15),
                  termsVersion: receiptRide.terms_version ?? null,
                })
              : templates.join_confirmed(emailCtx, confirmed.amount_cents, freeCancel);
            await enqueueEmail(admin, rider.email, confirmation, "join_confirmed");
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
        if (isTopupObject(session)) {
          await handleTopupCheckoutExpired(admin, session);
          break;
        }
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
      // Our own refunds (refundPayment) are always full and have already set
      // 'refunded' — for them this is a no-op.
      //
      // FOR ADMINS — partial refunds: Stripe also sends charge.refunded when
      // only PART of a charge was refunded (only possible by hand in the
      // Stripe dashboard). Such a payment is NOT marked 'refunded' — it is not
      // fully refunded, and 'refunded' would silently drop the remaining
      // share from the payout. Instead this webhook opens a dispute
      // (reason "Stripe-Teilerstattung (<charge id>): …", raised_by = the
      // rider, source 'stripe_partial_refund'), which pauses cron-payout for
      // the whole ride (P8) until an admin decides in the dispute tool:
      //   - "Erstatten" (resolved_refund) refunds the REST of the rider's
      //     payment (Stripe refunds the remaining amount) → 'refunded', no
      //     payout for this seat.
      //   - "Auszahlen" (resolved_payout) releases the payout: cron-payout then
      //     transfers the FULL share to the initiator; the partially refunded
      //     amount stays a cost of the platform.
      // A partial refund of a payment that was already transferred only logs:
      // the share is with the initiator; reverse the transfer by hand if needed.
      // If the rest is refunded later (dashboard, rider cancel, dissolve), the
      // payment becomes 'refunded' but the dispute stays open (it is never
      // closed automatically, so an admin's own resolution is not raced) —
      // resolve it so the other shares of the ride are paid out.
      //
      // Receipt rides (spec C.5): once a payment's final amounts are frozen,
      // our own settlement and correction refunds (metadata.kind) are
      // expected partial refunds. Only a dashboard refund ON TOP of them
      // (amount_refunded > prior manual refunds + ours) opens the case, for
      // that extra amount. Payments without frozen amounts (every fixed-price
      // payment) take exactly the path above.
      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        const { data: refundedPayment, error: readError } = await admin
          .from("payments")
          .select("id, ride_group_id, user_id, status, amount_cents, final_share_cents, prior_refunded_cents")
          .eq("stripe_charge_id", charge.id)
          .maybeSingle();
        if (readError) throw new Error(`payments read failed: ${readError.message}`);
        // Not one of our kept charges (e.g. a duplicate the backstop refunded)
        if (!refundedPayment) break;

        const fullyRefunded = charge.refunded === true || charge.amount_refunded >= refundedPayment.amount_cents;
        // Statuses whose money would still be transferred by cron-payout
        const payable = ["paid", "retained", "transfer_failed"].includes(refundedPayment.status);

        if (fullyRefunded) {
          // transfer_failed included: otherwise cron-payout's retry would pay
          // out a share whose money went back to the rider.
          const { error: refundError } = await admin
            .from("payments")
            .update({ status: "refunded", refunded_at: new Date().toISOString() })
            .eq("id", refundedPayment.id)
            .in("status", ["paid", "retained", "transfer_failed"]);
          if (refundError) throw new Error(`payments update failed: ${refundError.message}`);
          if (refundedPayment.status === "transferred") {
            console.error("Full refund on an already-transferred payment — share already paid out, manual transfer reversal needed", {
              payment: refundedPayment.id, charge: charge.id,
            });
          }
          break;
        }

        // What was refunded outside our own flows.
        let manualCents = charge.amount_refunded;
        if (refundedPayment.final_share_cents != null) {
          const verdict = classifyChargeRefund({
            chargeRefunded: charge.refunded === true,
            amountRefunded: charge.amount_refunded,
            paymentAmount: refundedPayment.amount_cents,
            priorRefunded: refundedPayment.prior_refunded_cents,
            ourRefunds: await ownRefundCents(stripe, charge.id),
          });
          if (verdict.kind !== "manual_on_top") break; // only our own refunds: nothing to do here
          manualCents = verdict.manualCents;
        }

        if (refundedPayment.status === "transferred") {
          console.error("Partial refund on an already-transferred payment — share already paid out, check by hand", {
            payment: refundedPayment.id, charge: charge.id, amountRefunded: charge.amount_refunded,
          });
          break;
        }
        if (!payable) break; // refunded already, or never paid

        // One dispute per (charge, cumulative refunded amount): a redelivery
        // finds the dispute it opened before (whatever its status) and does
        // not pause a payout an admin has already released; a further partial
        // refund (new total) opens a new one.
        const reason =
          `${PARTIAL_REFUND_REASON_PREFIX}${charge.id}): ${formatEuro(manualCents)} von ` +
          `${formatEuro(refundedPayment.amount_cents)} im Stripe-Dashboard erstattet. Auszahlung der Fahrt ` +
          `pausiert. Erstatten = Restbetrag an den Mitfahrer erstatten; Auszahlen = vollen Anteil an den ` +
          `Initiator überweisen.`;
        const { data: existingDispute, error: disputeReadError } = await admin
          .from("disputes")
          .select("id")
          .eq("ride_group_id", refundedPayment.ride_group_id)
          .eq("reason", reason)
          .limit(1);
        if (disputeReadError) throw new Error(`disputes read failed: ${disputeReadError.message}`);
        if (!existingDispute?.length) {
          const { error: disputeError } = await admin.from("disputes").insert({
            ride_group_id: refundedPayment.ride_group_id,
            raised_by: refundedPayment.user_id,
            reason,
            source: "stripe_partial_refund",
          });
          // No dispute = no payout pause → 500, Stripe retries.
          if (disputeError) throw new Error(`disputes insert failed: ${disputeError.message}`);
        }
        console.error("Partial refund outside our flows — payment left unchanged, payout paused via dispute", {
          payment: refundedPayment.id, paymentStatus: refundedPayment.status, charge: charge.id,
          amountRefunded: charge.amount_refunded, amount: refundedPayment.amount_cents,
        });
        break;
      }

      // ----- card chargeback: pause payout via an internal dispute -----
      case "charge.dispute.created": {
        const dispute = event.data.object as Stripe.Dispute;
        const chargeId = dispute.charge as string;
        const { data: payment, error: readError } = await admin
          .from("payments")
          .select("id, ride_group_id, user_id, status")
          .eq("stripe_charge_id", chargeId)
          .maybeSingle();
        // A swallowed DB error would mean no dispute and therefore no payout
        // pause: the share would go to the initiator while the bank pulls
        // the money back from the platform → 500, Stripe retries.
        if (readError) throw new Error(`payments read failed: ${readError.message}`);
        if (!payment) {
          // A chargeback on a Nachzahlung: no disputes row, the ride is not paused.
          await handleTopupDisputeCreated(admin, dispute);
        }
        if (payment) {
          // One dispute per Stripe dispute: a redelivery must not open a
          // second one (or re-pause a payout an admin has already released).
          const reason = `Stripe chargeback (${dispute.id})`;
          const { data: existingDispute, error: disputeReadError } = await admin
            .from("disputes")
            .select("id")
            .eq("ride_group_id", payment.ride_group_id)
            .eq("reason", reason)
            .limit(1);
          if (disputeReadError) throw new Error(`disputes read failed: ${disputeReadError.message}`);
          if (!existingDispute?.length) {
            const { error: disputeError } = await admin.from("disputes").insert({
              ride_group_id: payment.ride_group_id,
              raised_by: payment.user_id,
              reason,
              source: "stripe_chargeback",
            });
            if (disputeError) throw new Error(`disputes insert failed: ${disputeError.message}`);
          }
          if (payment.status === "transferred") {
            console.error("Chargeback on already-transferred payment — manual transfer reversal needed", {
              payment: payment.id, stripe_dispute: dispute.id,
            });
          }
        }
        break;
      }

      // ----- receipt settlement: refund status from the Refund object (C.3) -----
      // Only refunds with metadata.kind 'settlement' or 'correction' (created
      // by cron-payout / the correction flow); every other refund is ignored.
      case "refund.created":
      case "refund.updated":
      case "refund.failed": {
        const refund = event.data.object as Stripe.Refund;
        // Refunds of top-up charges have their own handler (amendment 2).
        const topupOutcome = await handleTopupRefundEvent(admin, refund, event.created);
        if (topupOutcome !== "not_topup") {
          console.info("Top-up refund event", { type: event.type, refund: refund.id, outcome: topupOutcome });
          break;
        }
        const outcome = await handleRefundEvent(admin, stripe, refund, event.created);
        if (outcome !== "ignored") {
          console.info("Settlement refund event", { type: event.type, refund: refund.id, status: refund.status, outcome });
        }
        break;
      }

      // ----- chargeback decided: blocked settlement refunds move on (C.4) -----
      case "charge.dispute.closed": {
        const dispute = event.data.object as Stripe.Dispute;
        const outcome = await handleDisputeClosed(admin, stripe, dispute, event.created);
        if (outcome === "not_ours") await handleTopupDisputeClosed(admin, dispute);
        console.info("charge.dispute.closed", { dispute: dispute.id, status: dispute.status, outcome });
        break;
      }

      // ----- democratic settlement: off-session top-ups (C.4) -----
      // Booking PaymentIntents emit these events too: everything without
      // metadata.kind 'settlement_topup' is answered 200 at once (amendment 13).
      case "payment_intent.succeeded":
      case "payment_intent.payment_failed":
      case "payment_intent.requires_action":
      case "payment_intent.processing": {
        const pi = event.data.object as Stripe.PaymentIntent;
        if (!isTopupObject(pi)) break;
        const outcome = await handleTopupIntentEvent(admin, stripe, event.type, pi, event.created);
        console.info("Top-up PaymentIntent event", { type: event.type, pi: pi.id, outcome });
        break;
      }

      case "charge.dispute.funds_reinstated": {
        const dispute = event.data.object as Stripe.Dispute;
        console.info("Chargeback funds reinstated", { dispute: dispute.id, charge: dispute.charge, status: dispute.status });
        break;
      }

      // ----- Connect onboarding progress -----
      case "account.updated": {
        const account = event.data.object as Stripe.Account;
        const complete = connectReady(account);
        const { error: profileError } = await admin
          .from("profiles")
          .update({ stripe_connect_onboarding_complete: complete })
          .eq("stripe_connect_account_id", account.id);
        // A lost update would leave the cached flag stale → 500, Stripe retries.
        if (profileError) throw new Error(`profiles update failed: ${profileError.message}`);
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
