// "Konto löschen" (Mein Konto → Datenschutz). verify_jwt = true.
//
// POST { check: true }   → 200 { can_delete: boolean, blockers: [{ code, message }] }
//   For step 1 of the two-step confirmation in the UI (nothing changes).
// POST { confirm: true } → 200 { ok: true, deleted: true }
//   Refused with 409 deletion_blocked (German reason in `message`) while the
//   caller has an upcoming ride, a seat in a ride that departed less than
//   48 h ago, an own ride waiting for a takeover or its payout, a refund still
//   due to them (on a receipt ride also the buffer), a receipt ride they are
//   part of that is not settled yet or has an open objection, or an open
//   problem report they are part of (deletionBlockers and disputeRideIds in
//   _shared/account.ts). Otherwise, in this order:
//    1. profiles.blocked_at is set as a lock (no new bookings meanwhile), the
//       preconditions are checked again;
//    2. Stripe: on every customer of the caller (the stored one and any other
//       with metadata.user_id) the saved payment methods are detached, the
//       VAT IDs deleted and name, e-mail, phone and addresses cleared; the
//       customer objects stay for the bookkeeping of the payments on them;
//    3. the confirmation mail is queued to the OLD address (logged under the
//       placeholder address, not the real one);
//    4. anonymize_account(): name, e-mail, phone, flight numbers and chat texts
//       are removed and the address in email_send_log replaced; memberships,
//       payments, transfers, disputes and strikes stay (statutory retention)
//       without personal data;
//    5. the Auth user is NOT deleted (profiles.user_id → auth.users is ON
//       DELETE CASCADE and would take the profile row with the Stripe ids
//       along) but banned, its address replaced by a placeholder that frees
//       the real address, its password replaced and its metadata cleared
//       (DELETED_USER_METADATA);
//    6. all sessions are signed out (refresh tokens revoked).
//   A retry after a failure in 5/6 finishes the Auth part only.
// Errors: deletion_blocked, invalid_request, rate_limited, email_failed,
// stripe_cleanup_failed, deletion_failed, profile_not_found.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { claimRate, unusablePassword } from "../_shared/authmail.ts";
import {
  DELETED_USER_METADATA,
  DELETION_BLOCKER_MESSAGES,
  type DeletionBlocker,
  deletionBlockers,
  type DeletionInput,
  deletedAccountEmail,
  deletionRefusalMessage,
  disputeRideIds,
} from "../_shared/account.ts";
import { enqueueEmail, templates } from "../_shared/emails.ts";
import { scrubCustomer, userCustomerIds } from "../_shared/customers.ts";
import { stripeClient } from "../_shared/stripe.ts";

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

    // 2. Stripe: saved cards, VAT IDs and the personal data on the customer(s)
    await cleanUpStripe(user.id, (profile.stripe_customer_id as string | null) ?? null);

    // 3. Confirmation mail to the old address, before it is removed
    const oldEmail = user.email ?? (profile.email as string | null);
    const queued = oldEmail &&
      await enqueueEmail(admin, oldEmail, templates.account_deleted(), "account_deleted", {
        logAs: deletedAccountEmail(user.id),
      });
    if (oldEmail && !queued) {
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

/** Missing table or function (migration not applied yet): treated as "nothing open". */
function isMissingRelation(error: { code?: string; message?: string }): boolean {
  return error.code === "42P01" || error.code === "42883" || error.code === "PGRST202" || error.code === "PGRST205";
}

/** What deletionBlockers needs, read with the service role. */
async function deletionInput(admin: SupabaseClient, userId: string): Promise<DeletionInput> {
  const fail = (what: string, message: string): never => {
    console.error(`account-delete: ${what} failed`, message);
    throw new ApiError("deletion_failed", 500);
  };

  const { data: memberships, error: mError } = await admin
    .from("memberships")
    .select("id, status, role, ride_group_id, ride_groups(status, departure_at, payout_due_at, settlement_model)")
    .eq("user_id", userId);
  if (mError) fail("memberships", mError.message);
  const { data: initiated, error: iError } = await admin
    .from("ride_groups")
    .select("id, status, departure_at, settlement_model")
    .eq("initiator_id", userId);
  if (iError) fail("ride_groups", iError.message);
  const { data: paid, error: pError } = await admin
    .from("payments")
    .select("status, membership_id, ride_group_id, settlement_refund_status")
    .eq("user_id", userId);
  if (pError) fail("own payments", pError.message);

  const ownRides = (initiated ?? []) as Array<{ id: string; status: string; departure_at: string; settlement_model?: string | null }>;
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
    id: string;
    status: string;
    role: string;
    ride_group_id: string;
    ride_groups: { status: string; departure_at: string; payout_due_at: string | null; settlement_model?: string | null } | null;
  }>;
  const seatById = new Map(seats.map((m) => [m.id, m]));
  const ownModel = new Map(ownRides.map((r) => [r.id, r.settlement_model ?? null]));
  const payerRows = (paid ?? []) as Array<{
    status: string;
    membership_id: string | null;
    ride_group_id: string;
    settlement_refund_status?: string | null;
  }>;
  const ownPayments: DeletionInput["ownPayments"] = payerRows.map((p) => {
    const seat = p.membership_id ? seatById.get(p.membership_id) : undefined;
    return {
      status: p.status,
      membership_status: seat?.status ?? null,
      membership_role: seat?.role ?? null,
      ride_status: seat?.ride_groups?.status ?? rideStatus.get(p.ride_group_id) ?? "unknown",
      settlement_model: seat?.ride_groups?.settlement_model ?? ownModel.get(p.ride_group_id) ?? null,
      settlement_refund_status: p.settlement_refund_status ?? null,
    };
  });

  // Open disputes: the ones the user raised, and those about a ride they are
  // still part of (not every ride they ever had a seat in)
  const openDisputeIds = new Set<string>();
  const { data: raised, error: rError } = await admin
    .from("disputes")
    .select("id")
    .eq("status", "open")
    .eq("raised_by", userId);
  if (rError) fail("disputes", rError.message);
  for (const d of (raised ?? []) as Array<{ id: string }>) openDisputeIds.add(d.id);
  const involvedRides = disputeRideIds({
    initiatedRides: ownRides,
    memberships: seats,
    ownPayments: payerRows,
  });
  if (involvedRides.length) {
    const { data: aboutRides, error } = await admin
      .from("disputes")
      .select("id")
      .eq("status", "open")
      .in("ride_group_id", involvedRides);
    if (error) fail("disputes", error.message);
    for (const d of (aboutRides ?? []) as Array<{ id: string }>) openDisputeIds.add(d.id);
  }

  // Receipt rides (settlement_model = 'receipt'): a settlement that is not
  // settled or void yet, and open objections (raised by the user or about a
  // ride they are part of). With the receipt model off there are no rows.
  const modelOf = (id: string) => ownModel.get(id) ?? seats.find((m) => m.ride_group_id === id)?.ride_groups?.settlement_model;
  const receiptRides = involvedRides.filter((id) => modelOf(id) === "receipt");
  let openSettlements = 0;
  if (receiptRides.length) {
    const { data: open, error } = await admin
      .from("ride_settlements")
      .select("ride_group_id")
      .in("ride_group_id", receiptRides)
      .not("status", "in", "(settled,void)");
    if (error) fail("ride_settlements", error.message);
    openSettlements = ((open ?? []) as unknown[]).length;
  }
  const openObjectionIds = new Set<string>();
  const { data: ownObjections, error: oError } = await admin
    .from("receipt_objections")
    .select("id")
    .eq("status", "open")
    .eq("user_id", userId);
  if (oError) fail("receipt_objections", oError.message);
  for (const o of (ownObjections ?? []) as Array<{ id: string }>) openObjectionIds.add(o.id);
  if (receiptRides.length) {
    const { data: aboutRides, error } = await admin
      .from("receipt_objections")
      .select("id")
      .eq("status", "open")
      .in("ride_group_id", receiptRides);
    if (error) fail("receipt_objections", error.message);
    for (const o of (aboutRides ?? []) as Array<{ id: string }>) openObjectionIds.add(o.id);
  }

  // Nachbelastung (top-ups): own open claims in any open state (deleting the
  // Stripe customer would end the saved method), and open claims of rides the
  // user initiated (a share is still owed to them). Table missing: none.
  let openTopups = 0;
  const { data: ownOpen, error: tError } = await admin.rpc("user_open_topups", { p_user: userId, p_all_open: true });
  if (tError && !isMissingRelation(tError)) fail("user_open_topups", tError.message);
  openTopups = Number(ownOpen ?? 0) || 0;
  // A defaulted top-up stops blocking once its outcome for the initiator is
  // final: the advance was paid, or no budget was left (shortfall recorded,
  // design D.1/D.5). The rider's own claim stays open on the rider's side.
  let owedTopups = 0;
  if (ownIds.length) {
    const { data: owed, error } = await admin
      .from("settlement_topups")
      .select("id, status, advance_shortfall_cents")
      .in("ride_group_id", ownIds)
      .in("status", ["scheduled", "processing", "action_required", "defaulted"]);
    if (error && !isMissingRelation(error)) fail("settlement_topups", error.message);
    const rows = (owed ?? []) as Array<{ id: string; status: string; advance_shortfall_cents: number | null }>;
    const defaulted = rows.filter((t) => t.status === "defaulted").map((t) => t.id);
    const advanced = new Set<string>();
    if (defaulted.length) {
      const { data: transfers, error: trError } = await admin
        .from("settlement_topup_transfers")
        .select("topup_id, kind, status")
        .in("topup_id", defaulted)
        .eq("kind", "advance");
      if (trError && !isMissingRelation(trError)) fail("settlement_topup_transfers", trError.message);
      const pending = new Set<string>();
      for (const t of (transfers ?? []) as Array<{ topup_id: string; status: string }>) {
        if (t.status === "paid") advanced.add(t.topup_id);
        if (t.status === "pending") pending.add(t.topup_id);
      }
      for (const t of rows) {
        if (t.status === "defaulted" && t.advance_shortfall_cents !== null && !pending.has(t.id)) advanced.add(t.id);
      }
    }
    owedTopups = rows.filter((t) => !advanced.has(t.id)).length;
  }

  return {
    memberships: seats.map((m) => ({ status: m.status, ride: m.ride_groups })),
    initiatedRides: ownRides.map((r) => ({ status: r.status, departure_at: r.departure_at })),
    payoutPayments,
    ownPayments,
    openDisputes: openDisputeIds.size,
    openSettlements,
    openObjections: openObjectionIds.size,
    openTopups,
    owedTopups,
  };
}

/**
 * Detach saved payment methods and remove the personal data from every Stripe
 * customer of the user (scrubCustomer). Any failure stops the deletion: the
 * confirmation mail must not claim what did not happen.
 */
async function cleanUpStripe(userId: string, storedId: string | null): Promise<void> {
  try {
    const stripe = await stripeClient();
    for (const customerId of await userCustomerIds(stripe, userId, storedId)) {
      await scrubCustomer(stripe, customerId);
    }
  } catch (err) {
    console.error("account-delete: Stripe cleanup failed", (err as Error).message);
    throw new ApiError(
      "stripe_cleanup_failed",
      503,
      "Deine Angaben bei Stripe konnten gerade nicht entfernt werden, deshalb ist dein Konto noch nicht gelöscht. Bitte versuch es in ein paar Minuten noch einmal.",
    );
  }
}

/** Ban the Auth user, free its address and end all sessions. */
async function lockAuthUser(admin: SupabaseClient, userId: string, jwt: string): Promise<void> {
  const { error } = await admin.auth.admin.updateUserById(userId, {
    email: deletedAccountEmail(userId),
    email_confirm: true,
    password: unusablePassword(),
    user_metadata: { ...DELETED_USER_METADATA },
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
