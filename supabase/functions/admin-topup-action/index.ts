// Democratic settlement (D2.D4): admin actions on one Nachzahlung.
// POST { topup_id, action, expected_version, ... } (JWT, admin only, no
// conflict of interest). Every action first settles an open Checkout session
// of the top-up (amendment 10: complete -> recorded as paid and nothing else
// happens; open -> expired before anything moves). Each status change is
// logged as settlement_events kind 'topup' by set_topup_status.
//
//   resend_link             mail topup_payment_required again (once per 24 h)
//   extend_deadline         { days: 1..14 }, only action_required
//   retry_off_session       only action_required, attempts < 3: back to
//                           scheduled (admin-only edge) and one new attempt
//   mark_paid_out_of_band   { cents = amount }: succeeded, paid_via out_of_band
//   waive                   { reason }: the platform pays the initiator's part
//   reduce_claim            { share_cents, fee_cents } lower (amendment 18)
//   cancel                  reduce to 0 (before any money moved)
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { type Stripe, stripeClient } from "../_shared/stripe.ts";
import { loadGroup } from "../_shared/rides.ts";
import { requireAdmin, requireNoConflictOfInterest } from "../_shared/settlement-io.ts";
import {
  chargeTopupOffSession,
  clearTopupCheckoutSession,
  loadTopupConfig,
  readTopup,
  recordTopupIntent,
  sendTopupMail,
  setTopupStatus,
  topupChargeBlocker,
  TOPUP_MAX_OFFSESSION_ATTEMPTS,
  type TopupRow,
  withTopupLease,
} from "../_shared/stripe-topup.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = [
  "resend_link", "extend_deadline", "retry_off_session", "mark_paid_out_of_band", "waive", "reduce_claim", "cancel",
] as const;
type Action = typeof ACTIONS[number];
const WAIVE_REASONS = ["goodwill", "uncollectible", "dispute_lost", "correction", "other"];
const RESEND_HOURS = 24;

const conflict = () => new ApiError("version_conflict", 409, "Jemand hat die Nachzahlung gerade bearbeitet. Bitte neu laden.");
const notAllowed = () => new ApiError("action_not_allowed", 409, "Das geht in diesem Zustand nicht.");

function berlinDateLabel(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" })
    .format(new Date(iso));
}

/** Amendment 10: "paid" when the session completed (recorded), "clear" when none is open any more, else "wait". */
async function settleOpenSession(admin: ReturnType<typeof adminClient>, stripe: Stripe, topup: TopupRow): Promise<"paid" | "clear" | "wait"> {
  if (!topup.stripe_checkout_session_id) return "clear";
  const session = await stripe.checkout.sessions.retrieve(topup.stripe_checkout_session_id);
  if (session.status === "complete") {
    const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    if (piId) {
      const pi = await stripe.paymentIntents.retrieve(piId);
      if (pi.status === "succeeded") {
        await recordTopupIntent(admin, topup, pi);
        return "paid";
      }
    }
    return "wait";
  }
  if (session.status === "open") {
    const expired = await stripe.checkout.sessions.expire(session.id);
    if (expired.status !== "expired") return "wait";
  }
  await clearTopupCheckoutSession(admin, topup.id, session.id);
  return "clear";
}

serve(handler(async (req) => {
  if (req.method !== "POST") throw new ApiError("method_not_allowed", 405);
  const user = await requireUser(req);
  const admin = adminClient();
  await requireAdmin(admin, user.id);
  const body = await req.json().catch(() => ({}));
  const topupId = typeof body?.topup_id === "string" ? body.topup_id.toLowerCase() : "";
  const action = body?.action as Action;
  if (!UUID.test(topupId) || !ACTIONS.includes(action)) throw new ApiError("missing_fields");
  const expected = typeof body.expected_version === "number" && Number.isSafeInteger(body.expected_version)
    ? body.expected_version : null;
  if (expected === null) throw new ApiError("missing_fields");

  const topupRow = await readTopup(admin, topupId);
  if (!topupRow) throw new ApiError("topup_not_found", 404);
  const { group } = await loadGroup(admin, topupRow.ride_group_id);
  await requireNoConflictOfInterest(admin, user.id, topupRow.ride_group_id, (group as { initiator_id: string }).initiator_id,
    `topup_${action}`);
  if (topupRow.version !== expected) throw conflict();
  const actor = { kind: "admin" as const, id: user.id };
  const stripe = await stripeClient();

  const result = await withTopupLease(admin, topupId, async () => {
    let topup = (await readTopup(admin, topupId)) ?? topupRow;
    if (topup.version !== expected) throw conflict();
    if (action !== "resend_link" && action !== "extend_deadline") {
      const open = await settleOpenSession(admin, stripe, topup);
      if (open === "paid") return { outcome: "already_paid" };
      if (open === "wait") throw new ApiError("checkout_open", 409, "Die Zahlungsseite ist gerade offen. Bitte in ein paar Minuten noch einmal.");
      topup = (await readTopup(admin, topupId)) ?? topup;
    }
    switch (action) {
      case "resend_link": {
        if (!["action_required", "defaulted"].includes(topup.status)) throw notAllowed();
        if (topup.link_sent_at && Date.parse(topup.link_sent_at) > Date.now() - RESEND_HOURS * 3_600_000) {
          throw new ApiError("rate_limited", 429, "Der Link wurde in den letzten 24 Stunden schon verschickt.");
        }
        const now = new Date().toISOString();
        const t = topup;
        // A defaulted top-up (or one whose deadline has passed) gets the
        // variant without a date: the link still works, a past date would
        // read as if it did not.
        const overdue = t.status === "defaulted" || !t.due_at || Date.parse(t.due_at) <= Date.now();
        await sendTopupMail(admin, t, `topup_link_resend:${t.id}:${now.slice(0, 13)}`, "topup_payment_required",
          (c) => overdue
            ? [c, t.id, t.amount_cents, "", "overdue", t.ride_group_id]
            : [c, t.id, t.amount_cents, berlinDateLabel(t.due_at as string), "failed", t.ride_group_id]);
        await setTopupStatus(admin, t.id, t.status, { link_sent_at: now }, actor);
        return { outcome: "sent" };
      }
      case "extend_deadline": {
        const days = typeof body.days === "number" && Number.isInteger(body.days) ? body.days : 0;
        if (days < 1 || days > 14) throw new ApiError("invalid_days", 400, "Bitte 1 bis 14 Tage angeben.");
        if (topup.status !== "action_required" || !topup.due_at) throw notAllowed();
        const due = new Date(Date.parse(topup.due_at) + days * 86_400_000).toISOString();
        await setTopupStatus(admin, topup.id, topup.status, { due_at: due }, actor);
        return { outcome: "extended", due_at: due };
      }
      case "retry_off_session": {
        if (topup.status !== "action_required") throw notAllowed();
        if (topup.offsession_attempts >= TOPUP_MAX_OFFSESSION_ATTEMPTS) {
          throw new ApiError("attempts_exhausted", 409, "Es gab schon drei Versuche. Bitte den Zahlungslink nutzen.");
        }
        // No merchant-initiated charge against a rider who disputes the ride
        // or the booking charge, or while a receipt objection is open.
        const blocker = await topupChargeBlocker(admin, topup);
        if (blocker) {
          throw new ApiError("charge_blocked", 409,
            "Für diese Fahrt läuft ein Einspruch oder eine Rückbuchung. Erst klären, dann neu abbuchen.", { reason: blocker });
        }
        const res = await setTopupStatus(admin, topup.id, "scheduled", {
          offsession_attempts: topup.offsession_attempts + 1,
        }, actor);
        if (!res.applied) throw notAllowed();
        const fresh = (await readTopup(admin, topup.id)) ?? topup;
        const { routeName, emailCtx } = await loadGroup(admin, topup.ride_group_id);
        const outcome = await chargeTopupOffSession(admin, stripe, fresh, {
          descriptionLabel: `${routeName}, Fahrt am ${emailCtx.departureLabel}`, config: await loadTopupConfig(admin),
        });
        return { outcome };
      }
      case "mark_paid_out_of_band": {
        if (!["action_required", "defaulted"].includes(topup.status)) throw notAllowed();
        if (body.cents !== topup.amount_cents) throw new ApiError("amount_invalid", 400, "Bitte genau den offenen Betrag angeben.");
        const res = await setTopupStatus(admin, topup.id, "succeeded", {
          paid_via: "out_of_band", out_of_band_paid_cents: topup.amount_cents,
        }, actor);
        if (!res.applied) throw notAllowed();
        return { outcome: "paid" };
      }
      case "waive": {
        const reason = typeof body.reason === "string" && WAIVE_REASONS.includes(body.reason) ? body.reason : null;
        if (!reason) throw new ApiError("missing_fields");
        if (!["action_required", "defaulted"].includes(topup.status)) throw notAllowed();
        const res = await setTopupStatus(admin, topup.id, "waived", { waive_reason: reason, waived_by: user.id }, actor);
        if (!res.applied) throw notAllowed();
        return { outcome: "waived" };
      }
      case "reduce_claim":
      case "cancel": {
        if (!["scheduled", "action_required", "defaulted"].includes(topup.status)) throw notAllowed();
        const share = action === "cancel" ? 0 : typeof body.share_cents === "number" ? body.share_cents : -1;
        const fee = action === "cancel" ? 0 : typeof body.fee_cents === "number" ? body.fee_cents : -1;
        if (!Number.isSafeInteger(share) || !Number.isSafeInteger(fee) || share < 0 || fee < 0 ||
            share > topup.share_cents || fee > topup.fee_cents || share + fee >= topup.amount_cents) {
          throw new ApiError("amount_invalid", 400, "Der neue Betrag muss niedriger sein.");
        }
        const { data, error } = await admin.rpc("reduce_topup_claim", {
          p_topup: topup.id, p_new_share: share, p_new_fee: fee, p_admin: user.id, p_expected_version: topup.version,
        });
        if (error) throw new Error(`reduce_topup_claim failed: ${error.message}`);
        const r = data as { applied: boolean; reason?: string };
        if (!r.applied) {
          if (r.reason === "version_conflict") throw conflict();
          if (r.reason === "below_transferred") {
            throw new ApiError("amount_invalid", 400, "So weit geht es nicht: Ein Teil ist schon an den Initiator überwiesen.");
          }
          if (r.reason === "attempts_exhausted") {
            throw new ApiError("attempts_exhausted", 409, "Es gab schon drei Abbuchungsversuche. Bitte erst den Zahlungslink nutzen.");
          }
          throw notAllowed();
        }
        return { outcome: share + fee === 0 ? "closed" : "reduced" };
      }
    }
  });
  if (result === null) throw new ApiError("busy", 409, "Die Nachzahlung wird gerade bearbeitet. Bitte gleich noch einmal.");
  const fresh = await readTopup(admin, topupId);
  return json({ ...result, status: fresh?.status ?? null, version: fresh?.version ?? null });
}));
