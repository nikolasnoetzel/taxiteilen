// "Konto löschen" (Mein Konto → Datenschutz). verify_jwt = true.
//
// POST { check: true }   → 200 { can_delete: boolean, blockers: [{ code, message }] }
//   For step 1 of the two-step confirmation in the UI (nothing changes).
// POST { confirm: true } → 200 { ok: true, deleted: true }
//   Refused with 409 deletion_blocked (German reason in `message`) while the
//   caller has an upcoming ride, a seat in a ride that is not settled yet, a
//   payout that is still due or an open problem report (deletionBlockers in
//   _shared/account.ts). Otherwise, in this order:
//    1. profiles.blocked_at is set as a lock (no new bookings meanwhile), the
//       preconditions are checked again;
//    2. saved payment methods are detached from the caller's Stripe customer;
//    3. the confirmation mail is queued to the OLD address;
//    4. anonymize_account(): name, e-mail, phone, flight numbers and chat texts
//       are removed; memberships, payments, transfers, disputes and strikes
//       stay (statutory retention) without personal data;
//    5. the Auth user is NOT deleted (profiles.user_id → auth.users is ON
//       DELETE CASCADE and would take the profile row with the Stripe ids
//       along) but banned, its address replaced by a placeholder that frees
//       the real address, its password replaced and its metadata cleared;
//    6. all sessions are signed out (refresh tokens revoked).
//   A retry after a failure in 5/6 finishes the Auth part only.
// Errors: deletion_blocked, invalid_request, rate_limited, email_failed,
// stripe_cleanup_failed, deletion_failed, profile_not_found.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { claimRate, unusablePassword } from "../_shared/authmail.ts";
import {
  DELETION_BLOCKER_MESSAGES,
  type DeletionBlocker,
  deletionBlockers,
  type DeletionInput,
  deletedAccountEmail,
  deletionRefusalMessage,
} from "../_shared/account.ts";
import { enqueueEmail, templates } from "../_shared/emails.ts";
import { isMissingCustomerError, type Stripe, stripeClient } from "../_shared/stripe.ts";

/** Ban long enough to outlive any retention period (100 years). */
const BAN_DURATION = "876000h";

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const user = await requireUser(req);
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const body = await req.json().catch(() => ({}));
  const admin = adminClient();

  if (!(await claimRate(admin, `user:${user.id}`, "account_delete", 3600, 20))) {
    throw new ApiError("rate_limited", 429);
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("email, stripe_customer_id, blocked_at, deleted_at")
    .eq("user_id", user.id)
    .maybeSingle();
  if (profileError) {
    console.error("account-delete: profile lookup failed", profileError.message);
    throw new ApiError("deletion_failed", 500);
  }
  if (!profile) throw new ApiError("profile_not_found", 404);

  // Earlier attempt anonymised the profile but did not finish the Auth part
  if (profile.deleted_at) {
    if (body?.check === true) return json({ can_delete: true, blockers: [] });
    await lockAuthUser(admin, user.id, jwt);
    return json({ ok: true, deleted: true });
  }

  const blockers = deletionBlockers(await deletionInput(admin, user.id));
  if (body?.check === true) {
    return json({
      can_delete: blockers.length === 0,
      blockers: blockers.map((code) => ({ code, message: DELETION_BLOCKER_MESSAGES[code] })),
    });
  }
  if (body?.confirm !== true) throw new ApiError("invalid_request");
  refuse(blockers);

  // 1. Lock: join-ride, create-ride and takeover-initiator refuse blocked
  //    profiles, so no new booking can slip in between check and deletion.
  const lockedHere = !profile.blocked_at;
  if (lockedHere) {
    const { error } = await admin
      .from("profiles")
      .update({ blocked_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .is("blocked_at", null);
    if (error) {
      console.error("account-delete: lock failed", error.message);
      throw new ApiError("deletion_failed", 500);
    }
  }
  const unlock = async () => {
    if (!lockedHere) return;
    const { error } = await admin.from("profiles").update({ blocked_at: null }).eq("user_id", user.id).is("deleted_at", null);
    if (error) console.error("account-delete: unlock failed", error.message);
  };

  try {
    refuse(deletionBlockers(await deletionInput(admin, user.id)));

    // 2. Saved cards
    if (profile.stripe_customer_id) await detachPaymentMethods(profile.stripe_customer_id as string);

    // 3. Confirmation mail to the old address, before it is removed
    const oldEmail = user.email ?? (profile.email as string | null);
    if (oldEmail && !(await enqueueEmail(admin, oldEmail, templates.account_deleted(), "account_deleted"))) {
      throw new ApiError(
        "email_failed",
        503,
        "Wir konnten dir gerade keine Bestätigung schicken, deshalb ist dein Konto noch nicht gelöscht. Bitte versuch es in ein paar Minuten noch einmal.",
      );
    }
  } catch (err) {
    await unlock();
    throw err;
  }

  // 4. Anonymise (one transaction in the database)
  const { error: anonError } = await admin.rpc("anonymize_account", { p_user: user.id });
  if (anonError) {
    console.error("anonymize_account failed", anonError.message);
    await unlock();
    throw new ApiError("deletion_failed", 500);
  }

  // 5./6. Auth
  await lockAuthUser(admin, user.id, jwt);
  return json({ ok: true, deleted: true });
}));

function refuse(blockers: DeletionBlocker[]) {
  if (blockers.length) throw new ApiError("deletion_blocked", 409, deletionRefusalMessage(blockers));
}

/** What deletionBlockers needs, read with the service role. */
async function deletionInput(admin: SupabaseClient, userId: string): Promise<DeletionInput> {
  const fail = (what: string, message: string): never => {
    console.error(`account-delete: ${what} failed`, message);
    throw new ApiError("deletion_failed", 500);
  };

  const { data: memberships, error: mError } = await admin
    .from("memberships")
    .select("status, ride_group_id, ride_groups(status, departure_at)")
    .eq("user_id", userId);
  if (mError) fail("memberships", mError.message);
  const { data: initiated, error: iError } = await admin
    .from("ride_groups")
    .select("id, status, departure_at")
    .eq("initiator_id", userId);
  if (iError) fail("ride_groups", iError.message);

  const ownRides = (initiated ?? []) as Array<{ id: string; status: string; departure_at: string }>;
  const ownIds = ownRides.map((r) => r.id);
  const rideStatus = new Map(ownRides.map((r) => [r.id, r.status]));

  let payoutPayments: DeletionInput["payoutPayments"] = [];
  if (ownIds.length) {
    const { data: payments, error } = await admin
      .from("payments")
      .select("status, ride_group_id")
      .in("ride_group_id", ownIds);
    if (error) fail("payments", error.message);
    payoutPayments = ((payments ?? []) as Array<{ status: string; ride_group_id: string }>).map((p) => ({
      status: p.status,
      ride_status: rideStatus.get(p.ride_group_id) ?? "unknown",
    }));
  }

  // Many-to-one embed: one ride object per membership (not an array)
  const seats = (memberships ?? []) as unknown as Array<{
    status: string;
    ride_group_id: string;
    ride_groups: { status: string; departure_at: string } | null;
  }>;
  const involvedRides = [...new Set([...ownIds, ...seats.map((m) => m.ride_group_id)])];
  const openDisputeIds = new Set<string>();
  const { data: raised, error: rError } = await admin
    .from("disputes")
    .select("id")
    .eq("status", "open")
    .eq("raised_by", userId);
  if (rError) fail("disputes", rError.message);
  for (const d of (raised ?? []) as Array<{ id: string }>) openDisputeIds.add(d.id);
  if (involvedRides.length) {
    const { data: aboutRides, error } = await admin
      .from("disputes")
      .select("id")
      .eq("status", "open")
      .in("ride_group_id", involvedRides);
    if (error) fail("disputes", error.message);
    for (const d of (aboutRides ?? []) as Array<{ id: string }>) openDisputeIds.add(d.id);
  }

  return {
    memberships: seats.map((m) => ({ status: m.status, ride: m.ride_groups })),
    initiatedRides: ownRides.map((r) => ({ status: r.status, departure_at: r.departure_at })),
    payoutPayments,
    openDisputes: openDisputeIds.size,
  };
}

/** Detach every saved payment method; the customer itself stays (bookkeeping). */
async function detachPaymentMethods(customerId: string): Promise<void> {
  let stripe: Stripe;
  try {
    stripe = await stripeClient();
    // Collect first: detaching while paging would shift the list under the cursor
    const methods = await stripe.customers
      .listPaymentMethods(customerId, { limit: 100 })
      .autoPagingToArray({ limit: 1000 });
    for (const pm of methods) await stripe.paymentMethods.detach(pm.id);
  } catch (err) {
    if (isMissingCustomerError(err)) return; // nothing stored with the current key
    console.error("account-delete: detaching payment methods failed", (err as Error).message);
    throw new ApiError(
      "stripe_cleanup_failed",
      503,
      "Deine gespeicherten Karten konnten gerade nicht entfernt werden, deshalb ist dein Konto noch nicht gelöscht. Bitte versuch es in ein paar Minuten noch einmal.",
    );
  }
}

/** Ban the Auth user, free its address and end all sessions. */
async function lockAuthUser(admin: SupabaseClient, userId: string, jwt: string): Promise<void> {
  const { error } = await admin.auth.admin.updateUserById(userId, {
    email: deletedAccountEmail(userId),
    email_confirm: true,
    password: unusablePassword(),
    user_metadata: { full_name: null, name: null, phone: null, terms_accepted_at: null },
    ban_duration: BAN_DURATION,
  });
  if (error) {
    console.error("account-delete: auth update failed", error.code, error.message);
    throw new ApiError("deletion_failed", 500);
  }
  if (jwt) {
    const { error: outError } = await admin.auth.admin.signOut(jwt, "global");
    if (outError) console.warn("account-delete: global sign-out failed", outError.message);
  }
}
