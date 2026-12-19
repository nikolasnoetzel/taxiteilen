// P8: a group member reports a problem ("ride didn't happen", wrong no-show)
// until 48h after departure (payout_due_at). An open dispute pauses the whole
// group's payout until an admin resolves it.
//
// One open report per person and ride: only the person's OWN reports count
// (source 'user'). Disputes that stripe-webhook opens for a chargeback or a
// dashboard partial refund carry the rider as raised_by, but they are not the
// rider's report and never keep them from reporting. The unique index
// idx_disputes_one_open_user_report backs this up against double clicks.
//
// Receipt rides (spec E.2): the payout is the settlement run, so the window
// runs until the settlement starts executing (not 48 h); an open dispute
// keeps the settlement from being approved or executed (settlement_transition).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup, loadProfiles } from "../_shared/rides.ts";
import { enqueueEmail, templates } from "../_shared/emails.ts";
import { isReceiptRide, loadSettlement } from "../_shared/settlement-io.ts";

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = "23505";

/**
 * Reason prefixes of the disputes stripe-webhook opens. resolve-dispute
 * recognises automated disputes by them (no reporter to answer), so a rider's
 * own text must never start like that.
 */
const AUTOMATED_REASON = /^(Stripe chargeback \(|Stripe-Teilerstattung \()/;

function alreadyOpen(): ApiError {
  return new ApiError("dispute_already_open", 409);
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const { ride_group_id, reason } = await req.json();
  if (typeof ride_group_id !== "string" || !ride_group_id || typeof reason !== "string" || !reason.trim()) {
    throw new ApiError("missing_fields");
  }
  let text = reason.trim();
  if (AUTOMATED_REASON.test(text)) text = `Meldung: ${text}`;
  text = text.slice(0, 2000);

  const { group, emailCtx } = await loadGroup(admin, ride_group_id);

  // limit(1), not maybeSingle: after a cancel and a rejoin a rider can hold
  // several qualifying rows (e.g. cancelled_late + active).
  const { data: memberships, error: membershipError } = await admin
    .from("memberships")
    .select("id")
    .eq("ride_group_id", ride_group_id)
    .eq("user_id", user.id)
    .in("status", ["active", "no_show", "cancelled_late"])
    .limit(1);
  if (membershipError) throw new Error(`memberships read failed: ${membershipError.message}`);
  // The initiator reports as initiator only while the ride is theirs. During a
  // takeover window (P4, 'initiator_needed') initiator_id still names the
  // initiator who cancelled the ride: they have left it (seat cancelled_free)
  // and must not pause the payout of whoever takes it over. A dissolved ride
  // pays them nothing, and an open dispute there would only hold up the
  // riders' refund retries (cron-payout's sweep leaves disputed rides alone).
  // A completed ride is answered with payout_already_done below.
  const isInitiator = group.initiator_id === user.id && ["open", "locked", "completed"].includes(group.status);
  if (!memberships?.length && !isInitiator) throw new ApiError("not_a_member", 403);

  // Disputes only make sense before the payout has run
  if (group.status === "completed") throw new ApiError("payout_already_done", 409);

  // P8: reports are accepted until 48h after departure (= payout_due_at,
  // when cron-payout may start transferring). Receipt rides: until the
  // settlement starts executing.
  const settlement = isReceiptRide(group as { settlement_model?: string | null })
    ? await loadSettlement(admin, ride_group_id)
    : null;
  if (settlement) {
    if (["executing", "settled", "void"].includes(settlement.status)) {
      throw new ApiError(
        "objection_window_closed",
        409,
        "Die Frist ist abgelaufen. Schreib uns an support@taxi-teilen.de, wir schauen es uns trotzdem an.",
      );
    }
  } else if (Date.now() > new Date(group.payout_due_at).getTime()) {
    throw new ApiError(
      "dispute_window_closed",
      409,
      "Probleme kannst du nur bis 48 Stunden nach der Abfahrt melden. Diese Frist ist abgelaufen.",
    );
  }

  const { data: existing, error: existingError } = await admin
    .from("disputes")
    .select("id")
    .eq("ride_group_id", ride_group_id)
    .eq("raised_by", user.id)
    .eq("status", "open")
    .eq("source", "user")
    .limit(1);
  if (existingError) throw new Error(`disputes read failed: ${existingError.message}`);
  if (existing?.length) throw alreadyOpen();

  const { data: dispute, error } = await admin
    .from("disputes")
    .insert({ ride_group_id, raised_by: user.id, reason: text, source: "user" })
    .select("id")
    .single();
  // A concurrent request (double click, second tab) won the unique index
  if (error?.code === UNIQUE_VIOLATION) throw alreadyOpen();
  if (error || !dispute) {
    // DB details stay in the logs; the client only gets the code
    console.error("open-dispute: insert failed", { ride_group_id, error });
    throw new ApiError("create_failed", 500);
  }

  // Notify the reporter and the initiator — one mail when the initiator
  // reported it themself (the Set collapses the two ids). Only the request
  // whose insert succeeded gets here, so a retry or double click never mails
  // twice. The initiator is told while the ride and its payout are theirs
  // (same rule as resolve-dispute): during a takeover window (P4,
  // 'initiator_needed') initiator_id still names the initiator who cancelled,
  // and a dissolved ride pays nobody out.
  // The dispute exists at this point: a notification problem must not turn it
  // into an error (a retry would only get dispute_already_open).
  try {
    const recipients = [
      ...new Set(["open", "locked"].includes(group.status) ? [group.initiator_id, user.id] : [user.id]),
    ];
    const profiles = await loadProfiles(admin, recipients);
    for (const uid of recipients) {
      const email = profiles.get(uid)?.email;
      if (email) await enqueueEmail(admin, email, templates.dispute_opened(emailCtx), "dispute_opened");
    }
  } catch (err) {
    console.error("open-dispute: notification failed (dispute already open)", {
      dispute: dispute.id, error: (err as Error).message,
    });
  }

  return json({ dispute_id: dispute.id, status: "open" });
}));
