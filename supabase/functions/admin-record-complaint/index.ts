// AGB § 6 Abs. 6 and 7, § 9 Abs. 1 (P21): objections and reports that reach
// support@taxi-teilen.de by e-mail. An admin records them here; they hold the
// settlement exactly like the ones from the app (the same receipt_objections
// and disputes rows, so settlement_transition, executeSettlement,
// transferHold and the top-up charge all wait for the decision). Deadlines
// count from when the e-mail arrived (received_at), not from the recording.
// The in-app suspension (§ 6 Abs. 7) does not apply to e-mails.
//
// POST (JWT, admin only, no conflict of interest on the ride):
//   { action: "list" }
//       open objections after the execution started (phase post_settlement)
//   { action: "objection", ride_group_id, email | user_id, reason_code, note?, received_at? }
//       before execution: pre_settlement, the settlement escalates (as in
//       the app); while executing or within 30 days after settled:
//       post_settlement, the rest of the execution waits for the decision
//   { action: "report", ride_group_id, email | user_id, reason, received_at? }
//       a report (§ 9) until the settlement executes; afterwards only as an
//       objection
//   { action: "decide_objection", objection_id, outcome: "upheld" | "rejected", note, no_refund? }
//       decides an open post_settlement objection (pre_settlement ones are
//       decided with the receipt in review-receipt). The objection holds the
//       transfers; "upheld" releases them, so the money consequence comes
//       first: a settlement-correction for the rider's booking (also while
//       the settlement executes; it is netted against the initiator's
//       transfer of that booking) or an admin action on the rider's top-up
//       (reduce_claim, cancel, waive), each after the objection came in.
//       Without one, "upheld" is refused (objection_refund_first) unless
//       no_refund: true says no money is owed.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { enqueueEmail, settlementTemplates, templates } from "../_shared/emails.ts";
import {
  deadlineLabel,
  emailsOf,
  isReceiptRide,
  loadSettlement,
  logSettlementEvent,
  receiptGroup,
  requireAdmin,
  requireNoConflictOfInterest,
  witnessFlags,
} from "../_shared/settlement-io.ts";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ACTIONS = ["list", "objection", "report", "decide_objection"] as const;
type Action = typeof ACTIONS[number];
/** Same codes as object-receipt (receipt_objections.reason_code). */
const OBJECTION_REASONS = ["amount_wrong", "date_wrong", "not_our_taxi", "detour", "other_taxi", "other"];
/** The initiator may answer a pre_settlement objection within this time (§ 6 Abs. 6). */
const RESPONSE_HOURS = 24;
/** Postgres unique_violation (idx_disputes_one_open_user_report). */
const UNIQUE_VIOLATION = "23505";
/** A received_at this far ahead of the server clock is a typo, not a clock skew. */
const FUTURE_SLACK_MS = 5 * 60_000;

const notFound = () => new ApiError("complaint_user_not_found", 404,
  "Zu dieser E-Mail-Adresse gibt es in der Fahrt keine Person. Prüf die Adresse oder nimm die Nutzer-ID.");
const notMember = () => new ApiError("complaint_not_a_member", 409,
  "Die Person hat in dieser Fahrt keinen bezahlten Platz.");
const alreadyOpen = () => new ApiError("complaint_already_open", 409,
  "Für diese Person und Fahrt ist schon ein Einspruch oder eine Meldung offen.");
const windowClosed = () => new ApiError("complaint_window_closed", 409,
  "Die Frist war beim Eingang der E-Mail schon vorbei.");
const noReceipt = () => new ApiError("complaint_no_receipt", 409,
  "Zu dieser Fahrt gibt es keinen Beleg, gegen den sich ein Einspruch richten kann. Erfass es als Meldung.");
const inFuture = () => new ApiError("complaint_received_in_future", 400,
  "Der Eingang der E-Mail liegt in der Zukunft. Bitte Datum und Uhrzeit prüfen.");

/** A ride id or a link that contains one (e.g. copied from the rider's e-mail). */
function rideIdOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return UUID.exec(value)?.[0].toLowerCase() ?? null;
}

/** When the e-mail arrived: ISO time, default now; never in the future. */
function receivedAtOf(value: unknown): Date {
  if (value === undefined || value === null || value === "") return new Date();
  const at = typeof value === "string" ? new Date(value) : new Date(NaN);
  if (Number.isNaN(at.getTime())) throw new ApiError("missing_fields");
  if (at.getTime() > Date.now() + FUTURE_SLACK_MS) throw inFuture();
  return at;
}

/** The person the e-mail came from, among the ride's people (by user id or e-mail address). */
async function personOf(
  admin: SupabaseClient,
  rideId: string,
  initiatorId: string,
  body: { user_id?: unknown; email?: unknown },
): Promise<string> {
  const { data, error } = await admin.from("memberships").select("user_id").eq("ride_group_id", rideId);
  if (error) throw new Error(`memberships read failed: ${error.message}`);
  const people = [...new Set([initiatorId, ...((data ?? []) as Array<{ user_id: string }>).map((m) => m.user_id)])];
  if (typeof body.user_id === "string" && body.user_id) {
    const id = body.user_id.toLowerCase();
    if (!people.includes(id)) throw notFound();
    return id;
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email) throw new ApiError("missing_fields");
  const profiles = await emailsOf(admin, people);
  const match = people.find((id) => profiles.get(id)?.email?.trim().toLowerCase() === email);
  if (!match) throw notFound();
  return match;
}

async function recordObjection(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const rideId = rideIdOf(body.ride_group_id);
  if (!rideId || !OBJECTION_REASONS.includes(body.reason_code as string)) throw new ApiError("missing_fields");
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : null;
  const receivedAt = receivedAtOf(body.received_at);

  const ctx = await loadGroup(admin, rideId);
  const { group } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw noReceipt();
  await requireNoConflictOfInterest(admin, adminId, rideId, group.initiator_id, "record_objection");
  const userId = await personOf(admin, rideId, group.initiator_id, body);
  if (userId === group.initiator_id) throw notMember();
  const settlement = await loadSettlement(admin, rideId);
  if (!settlement) throw noReceipt();

  const flags = await witnessFlags(admin, group, userId);
  const member = !!flags.membershipStatus && ["active", "no_show", "cancelled_late"].includes(flags.membershipStatus);
  // As in the app: before the execution the rider must still hold money on
  // the ride; once it runs or is settled, every rider who paid (§ 6 Abs. 6).
  const executed = ["executing", "settled"].includes(settlement.status);
  if (!member || (!executed && !flags.hasHeldPayment)) throw notMember();

  const { data, error } = await admin.rpc("settlement_record_objection", {
    p_ride: rideId,
    p_user: userId,
    p_reason: body.reason_code,
    p_witness: flags.witness,
    p_linked: flags.linked,
    p_note: note,
    p_received_at: receivedAt.toISOString(),
    p_admin: adminId,
  });
  if (error) throw new Error(`settlement_record_objection failed: ${error.message}`);
  const result = data as { applied: boolean; reason?: string; objection_id?: string; phase?: string; status?: string };
  if (!result.applied) {
    if (result.reason === "already_open") throw alreadyOpen();
    if (result.reason === "window_closed") throw windowClosed();
    if (result.reason === "received_in_future") throw inFuture();
    throw noReceipt();
  }

  try {
    const people = await emailsOf(admin, [userId, group.initiator_id]);
    const rider = people.get(userId);
    if (rider?.email) {
      await enqueueEmail(admin, rider.email, settlementTemplates.objection_received(ctx.emailCtx, rideId), "objection_received");
    }
    const initiator = people.get(group.initiator_id);
    if (initiator?.email && result.phase === "pre_settlement") {
      const until = deadlineLabel(new Date(Date.now() + RESPONSE_HOURS * 3_600_000)) ?? "";
      await enqueueEmail(admin, initiator.email, settlementTemplates.objection_initiator(ctx.emailCtx, rideId, until), "objection_initiator");
    }
  } catch (err) {
    console.error("admin-record-complaint: objection mails failed", { ride: rideId, error: (err as Error).message });
  }
  return { objection_id: result.objection_id, phase: result.phase, settlement_status: result.status };
}

async function recordReport(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const rideId = rideIdOf(body.ride_group_id);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!rideId || !reason) throw new ApiError("missing_fields");
  const receivedAt = receivedAtOf(body.received_at);

  const { group, emailCtx } = await loadGroup(admin, rideId);
  await requireNoConflictOfInterest(admin, adminId, rideId, group.initiator_id, "record_report");
  const userId = await personOf(admin, rideId, group.initiator_id, body);

  // Who may report (§ 9 Abs. 1): the same rule as open-dispute.
  const { data: memberships, error: membershipError } = await admin.from("memberships").select("id")
    .eq("ride_group_id", rideId).eq("user_id", userId).in("status", ["active", "no_show", "cancelled_late"]).limit(1);
  if (membershipError) throw new Error(`memberships read failed: ${membershipError.message}`);
  const isInitiator = group.initiator_id === userId && ["open", "locked", "completed"].includes(group.status);
  if (!memberships?.length && !isInitiator) throw notMember();
  if (group.status === "completed") throw new ApiError("payout_already_done", 409);

  if (isReceiptRide(group as { settlement_model?: string | null })) {
    const settlement = await loadSettlement(admin, rideId);
    if (settlement && ["executing", "settled"].includes(settlement.status)) {
      // A report decision (refund, dissolve) cannot run on an executed
      // settlement; an objection holds the rest of it instead (§ 6 Abs. 6).
      throw new ApiError("complaint_use_objection", 409,
        "Die Abrechnung wird schon ausgeführt. Meldungen gehen nur bis dahin. Erfass es als Einspruch, dann wartet der Rest der Abrechnung.");
    }
    if (settlement?.status === "void") throw windowClosed();
  } else if (receivedAt.getTime() > new Date(group.payout_due_at).getTime()) {
    throw windowClosed();
  }

  const { data: existing, error: existingError } = await admin.from("disputes").select("id")
    .eq("ride_group_id", rideId).eq("raised_by", userId).eq("status", "open").eq("source", "user").limit(1);
  if (existingError) throw new Error(`disputes read failed: ${existingError.message}`);
  if (existing?.length) throw alreadyOpen();

  // The prefix keeps resolve-dispute from taking it for an automated case and
  // tells the admin where it came from.
  const text = `Per E-Mail (Eingang ${deadlineLabel(receivedAt) ?? receivedAt.toISOString()}): ${reason}`.slice(0, 2000);
  const { data: dispute, error } = await admin.from("disputes")
    .insert({ ride_group_id: rideId, raised_by: userId, reason: text, source: "user" })
    .select("id").single();
  if (error?.code === UNIQUE_VIOLATION) throw alreadyOpen();
  if (error || !dispute) {
    console.error("admin-record-complaint: dispute insert failed", { ride: rideId, error });
    throw new ApiError("create_failed", 500);
  }

  try {
    const recipients = [...new Set(["open", "locked"].includes(group.status) ? [group.initiator_id, userId] : [userId])];
    const people = await emailsOf(admin, recipients);
    for (const id of recipients) {
      const email = people.get(id)?.email;
      if (email) await enqueueEmail(admin, email, templates.dispute_opened(emailCtx), "dispute_opened");
    }
  } catch (err) {
    console.error("admin-record-complaint: report mails failed", { dispute: dispute.id, error: (err as Error).message });
  }
  return { dispute_id: dispute.id, status: "open" };
}

/** Corrections that count as booked (as LIVE_CORRECTIONS in settlement-correction). */
const BOOKED_CORRECTIONS = ["pending", "succeeded", "manual_paid"];

/**
 * Has an admin booked the money consequence of an upheld objection since it
 * came in? A correction of the rider's booking on this ride, or an admin
 * action on the rider's top-up (reduce_claim, cancel, waive; set_topup_status
 * and reduce_topup_claim log them as settlement_events kind 'topup').
 */
async function refundBooked(admin: SupabaseClient, objection: { ride_group_id: string; user_id: string; created_at: string }): Promise<boolean> {
  const since = Date.parse(objection.created_at);
  const { data: payments, error } = await admin.from("payments").select("id")
    .eq("ride_group_id", objection.ride_group_id).eq("user_id", objection.user_id);
  if (error) throw new Error(`payments read failed: ${error.message}`);
  const paymentIds = ((payments ?? []) as Array<{ id: string }>).map((p) => p.id);
  if (paymentIds.length === 0) return false;

  const { data: corrections, error: correctionsError } = await admin.from("settlement_corrections")
    .select("status, created_at").in("payment_id", paymentIds);
  if (correctionsError) throw new Error(`settlement_corrections read failed: ${correctionsError.message}`);
  if (((corrections ?? []) as Array<{ status: string; created_at: string }>)
    .some((c) => BOOKED_CORRECTIONS.includes(c.status) && Date.parse(c.created_at) >= since)) return true;

  const { data: topups, error: topupsError } = await admin.from("settlement_topups").select("id").in("payment_id", paymentIds);
  if (topupsError && topupsError.code !== "42P01" && topupsError.code !== "PGRST205") {
    throw new Error(`settlement_topups read failed: ${topupsError.message}`);
  }
  const topupIds = new Set(((topups ?? []) as Array<{ id: string }>).map((t) => t.id));
  if (topupIds.size === 0) return false;
  const { data: events, error: eventsError } = await admin.from("settlement_events")
    .select("to_status, payload, created_at").eq("ride_group_id", objection.ride_group_id).eq("kind", "topup").eq("actor_kind", "admin");
  if (eventsError) throw new Error(`settlement_events read failed: ${eventsError.message}`);
  return ((events ?? []) as Array<{ to_status: string | null; payload: Record<string, unknown> | null; created_at: string }>)
    .some((e) => Date.parse(e.created_at) >= since && topupIds.has(String(e.payload?.topup_id ?? "")) &&
      (e.payload?.action === "reduce_claim" || e.to_status === "canceled" || e.to_status === "waived"));
}

async function decideObjection(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const id = typeof body.objection_id === "string" && UUID.test(body.objection_id) ? body.objection_id.toLowerCase() : null;
  const outcome = body.outcome === "upheld" || body.outcome === "rejected" ? body.outcome : null;
  if (!id || !outcome) throw new ApiError("missing_fields");
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";
  if (note.length < 3) {
    throw new ApiError("decision_note_required", 400, "Bitte schreib kurz die Begründung. Sie geht an die Person, die den Einspruch erhoben hat.");
  }

  const { data: row, error } = await admin.from("receipt_objections")
    .select("id, ride_group_id, user_id, status, phase, created_at").eq("id", id).maybeSingle();
  if (error) throw new Error(`receipt_objections read failed: ${error.message}`);
  const objection = row as { id: string; ride_group_id: string; user_id: string; status: string; phase: string; created_at: string } | null;
  if (!objection || objection.status !== "open") {
    throw new ApiError("objection_not_open", 409, "Dieser Einspruch ist schon entschieden. Bitte lade die Liste neu.");
  }
  if (objection.phase !== "post_settlement") {
    throw new ApiError("objection_in_review", 409, "Diesen Einspruch entscheidest du in der Belegprüfung, zusammen mit dem Beleg.");
  }
  const ctx = await loadGroup(admin, objection.ride_group_id);
  await requireNoConflictOfInterest(admin, adminId, objection.ride_group_id, ctx.group.initiator_id, "decide_objection");
  // "upheld" lifts the hold on the transfers: the refund has to be booked
  // before, or the initiator would be paid the part the rider objected to.
  const noRefund = body.no_refund === true;
  if (outcome === "upheld" && !noRefund && !(await refundBooked(admin, objection))) {
    throw new ApiError("objection_refund_first", 409,
      "Buche zuerst die Erstattung (Korrektur der Buchung) oder senke die offene Nachzahlung. Ist kein Geld zu erstatten, kreuz „Keine Erstattung nötig“ an.");
  }

  const resolvedAt = new Date().toISOString();
  const { data: updated, error: updateError } = await admin.from("receipt_objections")
    .update({ status: outcome, resolved_by: adminId, resolved_at: resolvedAt })
    .eq("id", id).eq("status", "open").select("id");
  if (updateError) throw new Error(`receipt_objections update failed: ${updateError.message}`);
  if (!(updated ?? []).length) {
    throw new ApiError("objection_not_open", 409, "Dieser Einspruch ist schon entschieden. Bitte lade die Liste neu.");
  }
  // The reason goes to the rider by mail; events carry no free text.
  await logSettlementEvent(admin, objection.ride_group_id, "objection", { kind: "admin", id: adminId },
    { objection_id: id, decision: outcome, phase: objection.phase, no_refund: outcome === "upheld" ? noRefund : null });

  try {
    const rider = (await emailsOf(admin, [objection.user_id])).get(objection.user_id);
    if (rider?.email) {
      await enqueueEmail(admin, rider.email,
        settlementTemplates.objection_decided(ctx.emailCtx, objection.ride_group_id, outcome === "upheld", note), "objection_decided");
    }
  } catch (err) {
    console.error("admin-record-complaint: decision mail failed", { objection: id, error: (err as Error).message });
  }
  return { objection_id: id, status: outcome };
}

/** Open objections after the execution started, oldest first, with what the admin needs to decide. */
async function listOpen(admin: SupabaseClient) {
  const { data, error } = await admin.from("receipt_objections")
    .select("id, ride_group_id, user_id, reason_code, note, created_at")
    .eq("status", "open").eq("phase", "post_settlement").order("created_at").limit(100);
  if (error) throw new Error(`receipt_objections read failed: ${error.message}`);
  const rows = (data ?? []) as Array<{
    id: string; ride_group_id: string; user_id: string; reason_code: string; note: string | null; created_at: string;
  }>;
  const people = await emailsOf(admin, rows.map((r) => r.user_id));
  const rides = new Map<string, { routeName: string; departure_at: string; settlement_status: string | null }>();
  for (const rideId of [...new Set(rows.map((r) => r.ride_group_id))]) {
    try {
      const ctx = await loadGroup(admin, rideId);
      const settlement = await loadSettlement(admin, rideId);
      rides.set(rideId, { routeName: ctx.routeName, departure_at: ctx.group.departure_at, settlement_status: settlement?.status ?? null });
    } catch (err) {
      console.error("admin-record-complaint: ride read failed", { ride: rideId, error: (err as Error).message });
    }
  }
  return {
    objections: rows.map((r) => ({
      ...r,
      rider: { name: people.get(r.user_id)?.name ?? null, email: people.get(r.user_id)?.email ?? null },
      ride: rides.get(r.ride_group_id) ?? null,
    })),
  };
}

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const user = await requireUser(req);
  const admin = adminClient();
  await requireAdmin(admin, user.id);
  const body = await req.json().catch(() => ({}));
  const action = body?.action as Action;
  if (!ACTIONS.includes(action)) throw new ApiError("missing_fields");
  if (action === "list") return json(await listOpen(admin));
  if (action === "objection") return json(await recordObjection(admin, user.id, body));
  if (action === "report") return json(await recordReport(admin, user.id, body));
  return json(await decideObjection(admin, user.id, body));
}));
