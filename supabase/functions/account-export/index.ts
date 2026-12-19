// "Meine Daten herunterladen" (Mein Konto → Datenschutz). verify_jwt = true.
//
// POST {} → 200 { format: "taxiteilen-export-v1", generated_at, account,
//   profile, terms, notifications, memberships, rides_created, payments,
//   payouts, chat_messages, disputes_raised, strikes, moderation,
//   receipt_settlement, stripe_customer, stored_elsewhere }
// Only the caller's own data: their login account (incl. the Auth
// user_metadata), profile, seats, rides they offered, payments, payouts of
// their rides, chat messages they wrote, problems they reported, warnings
// (strikes) and moderation (their chat reports, their removed messages with
// the original text, decisions about their account), and
// what TaxiTeilen's Stripe customer holds about them (name, e-mail, billing
// address, VAT IDs, saved cards as brand/last 4/expiry). Receipt rides
// (receipt_settlement): the terms versions they accepted, their answers to
// "did the ride happen", the objections they raised, as initiator their
// receipts (amounts and dates, no image paths or checks), their replies to
// objections and the settlement of their rides; on payments the buffer, the
// final share and fee and the settlement refund; their top-ups
// (Nachbelastung), the consent to charge the saved method for a ride (card
// brand and last 4 only) and, as initiator, the transfers from top-ups. No other person's name,
// e-mail, phone number, user id or free text. The frontend saves the JSON as
// a file (taxiteilen-daten-<datum>.json).
// 10 exports per hour. Errors: rate_limited, export_failed, account_deleted.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { claimRate } from "../_shared/authmail.ts";
import { type CustomerExport, customerExport } from "../_shared/customers.ts";
import { stripeClient } from "../_shared/stripe.ts";

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const user = await requireUser(req);
  const admin = adminClient();
  if (!(await claimRate(admin, `user:${user.id}`, "data_export", 3600, 10))) {
    throw new ApiError("rate_limited", 429);
  }

  const profile = await one(admin
    .from("profiles")
    .select("full_name, email, phone, reminder_emails, terms_accepted_at, created_at, updated_at, blocked_at, deleted_at, stripe_customer_id, stripe_connect_account_id, stripe_connect_onboarding_complete")
    .eq("user_id", user.id)
    .maybeSingle(), "profile");
  if (profile?.deleted_at) throw new ApiError("account_deleted", 403);

  const memberships = await many(admin
    .from("memberships")
    .select("id, ride_group_id, role, num_persons, status, joined_at, cancelled_at, flight_number, flight_scheduled_at, flight_estimated_at, flight_status, flight_checked_at")
    .eq("user_id", user.id), "memberships");
  const ridesCreated = await many(admin
    .from("ride_groups")
    .select("id, route_id, direction, departure_at, meeting_point, seats_total, seat_price_cents, status, cancel_reason, locked_at, payout_due_at, created_at, settlement_model, richtpreis_cents, fee_pct, buffer_pct, seat_cap_cents, vehicle_class, quoted_fare_cents")
    .eq("initiator_id", user.id), "ride_groups");
  // Settlement columns (receipt rides): why the charge and the refund differ
  const payments = await many(admin
    .from("payments")
    .select("id, ride_group_id, membership_id, amount_cents, share_cents, fee_cents, currency, status, paid_at, refunded_at, created_at, stripe_payment_intent_id, stripe_refund_id, buffer_cents, final_share_cents, final_fee_cents, settlement_refund_cents, settlement_refund_status, settlement_refunded_at, out_of_band_paid_cents")
    .eq("user_id", user.id), "payments");
  const ownRideIds = ridesCreated.map((r) => r.id as string);
  const payouts = ownRideIds.length
    ? await many(admin
      .from("transfers")
      .select("ride_group_id, amount_cents, status, created_at, stripe_transfer_id")
      .in("ride_group_id", ownRideIds), "transfers")
    : [];
  const chat = await many(admin
    .from("chat_messages")
    .select("ride_group_id, message, created_at, removed_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true }), "chat_messages");
  const disputes = await many(admin
    .from("disputes")
    .select("ride_group_id, reason, status, resolution_note, created_at, resolved_at")
    .eq("raised_by", user.id), "disputes");
  const strikes = await many(admin
    .from("strikes")
    .select("ride_group_id, reason, created_at, revoked_at, revoke_reason")
    .eq("user_id", user.id), "strikes");
  // Moderation (AGB § 11, § 12): own reports, own removed messages with the
  // kept original, decisions about the account. No ids of staff or reporters.
  const chatReports = await many(admin
    .from("chat_message_reports")
    .select("ride_group_id, reason_code, note, status, decision_reason, created_at, decided_at")
    .eq("reporter_id", user.id), "chat_message_reports");
  const chatRemovals = await many(admin
    .from("chat_message_removals")
    .select("ride_group_id, original_message, reason, removed_at")
    .eq("author_id", user.id), "chat_message_removals");
  const sanctions = await many(admin
    .from("sanction_events")
    .select("kind, ride_group_id, reason, created_at")
    .eq("user_id", user.id), "sanction_events");

  // Receipt settlement (empty while the receipt model was never on). Explicit
  // columns: no storage paths, image hashes, review data or other users' ids.
  const termsAccepted = await many(admin
    .from("terms_acceptances")
    .select("version, accepted_at, source")
    .eq("user_id", user.id), "terms_acceptances");
  const attestations = await many(admin
    .from("rider_attestations")
    .select("ride_group_id, membership_status_at_answer, witness, linked_to_initiator, ride_happened, receipt_answer, confirmed_amount_cents, seen_amount_cents, in_cab_until_end, answered_at")
    .eq("user_id", user.id), "rider_attestations");
  const objectionsRaised = await many(admin
    .from("receipt_objections")
    .select("ride_group_id, phase, reason_code, witness, seen_amount_cents, in_cab_until_end, note, status, created_at, resolved_at")
    .eq("user_id", user.id), "receipt_objections");
  const objectionsAnswered = ownRideIds.length
    ? await many(admin
      .from("receipt_objections")
      .select("ride_group_id, reason_code, status, initiator_response, initiator_responded_at, created_at")
      .in("ride_group_id", ownRideIds)
      .not("initiator_response", "is", null), "receipt_objections (answered)")
    : [];
  const receiptsUploaded = await many(admin
    .from("receipts")
    .select("ride_group_id, cab_index, declared_kind, declared_total_cents, declared_tip_cents, declared_receipt_date, declared_taxi_number, status, uploaded_at, image_deleted_at")
    .eq("uploaded_by", user.id), "receipts");
  const settlements = ownRideIds.length
    ? await many(admin
      .from("ride_settlements")
      .select("ride_group_id, status, receipt_due_at, submitted_at, declared_total_cents, approved_total_cents, approved_amount_cents, counted_amount_cents, final_seat_share_cents, decision, decided_at, settled_at")
      .in("ride_group_id", ownRideIds), "ride_settlements")
    : [];

  // Nachbelastung (rules version 2): own top-ups, the consent to charge the
  // saved method for this ride (no payment method or customer id) and, as
  // initiator, what was transferred from top-ups (no Stripe ids)
  const topups = await many(admin
    .from("settlement_topups")
    .select("ride_group_id, amount_cents, share_cents, fee_cents, status, paid_via, due_at, succeeded_at, defaulted_at, waived_at, waive_reason, created_at")
    .eq("user_id", user.id), "settlement_topups", true);
  const mandates = await many(admin
    .from("payment_mandates")
    .select("consent_version, consented_at, max_topup_cents, wallet, card_brand, card_last4, ended_at, created_at")
    .eq("user_id", user.id), "payment_mandates", true);
  const topupTransfers = ownRideIds.length
    ? await many(admin
      .from("settlement_topup_transfers")
      .select("ride_group_id, kind, amount_cents, status, created_at")
      .in("ride_group_id", ownRideIds), "settlement_topup_transfers", true)
    : [];

  // Ride facts for every ride the caller appears in (route names, date)
  const rideIds = [...new Set([
    ...memberships.map((m) => m.ride_group_id as string),
    ...ownRideIds,
    ...payments.map((p) => p.ride_group_id as string),
  ])];
  const rides = rideIds.length
    ? await many(admin
      .from("ride_groups")
      .select("id, direction, departure_at, status, routes(hubs(name), cities(name))")
      .in("id", rideIds), "rides")
    : [];
  const rideInfo = new Map(rides.map((r) => [r.id as string, {
    route: routeName(r),
    departure_at: r.departure_at,
    status: r.status,
  }]));

  // TaxiTeilen's Stripe customer (Checkout writes billing name, address and
  // VAT ID there): part of what we hold about the person (Art. 15 DSGVO)
  let stripeCustomer: CustomerExport | null = null;
  if (profile?.stripe_customer_id) {
    try {
      stripeCustomer = await customerExport(await stripeClient(), profile.stripe_customer_id as string);
    } catch (err) {
      console.error("export: Stripe customer not readable", (err as Error).message);
      throw new ApiError("export_failed", 503);
    }
  }

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  return json({
    format: "taxiteilen-export-v1",
    generated_at: new Date().toISOString(),
    account: {
      user_id: user.id,
      email: user.email ?? null,
      email_confirmed_at: user.email_confirmed_at ?? null,
      created_at: user.created_at ?? null,
      last_sign_in_at: user.last_sign_in_at ?? null,
      // What the login service stores alongside the account (name and
      // terms timestamp from the registration; older registrations also
      // the phone number)
      user_metadata: meta,
    },
    profile: profile
      ? {
        full_name: profile.full_name,
        email: profile.email,
        phone: profile.phone,
        created_at: profile.created_at,
        updated_at: profile.updated_at,
        blocked_at: profile.blocked_at,
        stripe_customer_id: profile.stripe_customer_id,
        stripe_connect_account_id: profile.stripe_connect_account_id,
        stripe_connect_onboarding_complete: profile.stripe_connect_onboarding_complete,
      }
      : null,
    terms: {
      accepted_at: profile?.terms_accepted_at ?? null,
      accepted_at_signup: typeof meta.terms_accepted_at === "string" ? meta.terms_accepted_at : null,
    },
    notifications: { reminder_emails: profile?.reminder_emails ?? null },
    memberships: memberships.map((m) => ({ ...m, ride: rideInfo.get(m.ride_group_id as string) ?? null })),
    rides_created: ridesCreated.map((r) => ({ ...r, route: rideInfo.get(r.id as string)?.route ?? null })),
    payments: payments.map((p) => ({ ...p, ride: rideInfo.get(p.ride_group_id as string) ?? null })),
    payouts,
    chat_messages: chat,
    disputes_raised: disputes,
    strikes,
    moderation: {
      chat_reports_made: chatReports,
      chat_messages_removed: chatRemovals,
      decisions: sanctions,
    },
    receipt_settlement: {
      terms_accepted: termsAccepted,
      ride_confirmations: attestations,
      objections_raised: objectionsRaised,
      objections_answered: objectionsAnswered,
      receipts_uploaded: receiptsUploaded,
      settlements_of_own_rides: settlements,
      topups,
      payment_mandates: mandates,
      topup_transfers: topupTransfers,
    },
    stripe_customer: stripeCustomer,
    stored_elsewhere: [
      "Vollständige Kartennummern speichert nur Stripe, TaxiTeilen sieht sie nie. Gespeicherte Karten und Rechnungsangaben siehst und änderst du unter „Gespeicherte Karten verwalten“; was davon in unserem Kundenkonto bei Stripe steht, ist oben unter stripe_customer aufgeführt.",
      "Zahlungsbelege (zum Beispiel Name auf der Karte und E-Mail-Adresse für die Quittung) bewahrt Stripe für die gesetzliche Aufbewahrungsfrist auf.",
      "Auszahlungsdaten (Bankverbindung, Identitätsprüfung) speichert nur Stripe in deinem Express-Konto.",
    ],
  });
}));

type Row = Record<string, unknown>;

async function many(
  query: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>,
  what: string,
  allowMissing = false,
): Promise<Row[]> {
  const { data, error } = await query;
  if (error) {
    // Tables of a migration that is not applied yet count as empty
    if (allowMissing && (error.code === "42P01" || error.code === "PGRST205")) return [];
    console.error(`export: ${what} failed`, error.message);
    throw new ApiError("export_failed", 500);
  }
  return (data ?? []) as Row[];
}

async function one(query: PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<Row | null> {
  const { data, error } = await query;
  if (error) {
    console.error(`export: ${what} failed`, error.message);
    throw new ApiError("export_failed", 500);
  }
  return (data ?? null) as Row | null;
}

function routeName(ride: Row): string | null {
  const route = ride.routes as { hubs?: { name?: string }; cities?: { name?: string } } | null;
  const hub = route?.hubs?.name;
  const city = route?.cities?.name;
  if (!hub || !city) return null;
  return ride.direction === "to_hub" ? `${city} → ${hub}` : `${hub} → ${city}`;
}
