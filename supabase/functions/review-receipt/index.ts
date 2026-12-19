// Admin review of a receipt ride (spec E.1 review-receipt, B.3 #10 to #13,
// B.4, G.1 layer 7, G.5, G.6, K.3).
//
// phase blind_read: the admin types what the image shows before seeing any
//   declared value. Stored as receipt_reviews kind blind_read; the content
//   keys (TSE serial + transaction, content_key) go on the receipt, where a
//   unique violation is a duplicate (G.6). Returns the full card.
// phase decide: one decision per call, guarded by expected_version. In manual
//   mode a receipt decision needs the blind read first (blind_read_required).
//   Every open objection is resolved in the same call as an approval.
// drill_id: a red-team receipt (K.3) is graded and never touches a ride.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { type GroupContext, loadGroup } from "../_shared/rides.ts";
import { enqueueEmail, type ResubmitReason, settlementTemplates } from "../_shared/emails.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { moderationAlert, recordWarning } from "../_shared/sanctions.ts";
import { HELD_STATUSES, isChargeDisputedError, type PaymentRow, refundPayment } from "../_shared/money.ts";
import { sha256Hex } from "../_shared/receipt-image.ts";
import {
  ADJUST_REASON_CODES,
  countedFare,
  effectiveReviewMode,
  RECEIPT_TOTAL_MAX_CENTS,
  RECEIPT_TOTAL_MIN_CENTS,
  recommend,
  type SettlementConfig,
  type SettlementStatus,
} from "../_shared/settlement.ts";
import {
  adminAlert,
  deadlineLabel,
  emailsOf,
  heldBookings,
  initiatorPersons,
  isReceiptRide,
  loadSettlement,
  loadSettlementConfig,
  logSettlementEvent,
  previewPlan,
  type ReceiptGroup,
  receiptGroup,
  requireAdmin,
  requireNoConflictOfInterest,
  type SettlementRow,
  termsOf,
  transition,
} from "../_shared/settlement-io.ts";
import {
  type ApprovalDecision,
  applyApproval,
  dissolveReceiptRide,
  initiatorSignals,
  noReceiptCents,
} from "../_shared/settlement-flow.ts";
import {
  activeReceipts,
  blindReadDone,
  blindReads,
  combinedRead,
  declaredShared,
  recheck,
  settlementCard,
  topupsPreviewOf,
} from "../_shared/settlement-card.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECISIONS = [
  "approve", "adjust", "approve_capped", "approve_at_limit", "settle_no_receipt", "resubmit", "dissolve", "reopen", "refund_rider",
  "reclassify_no_show",
] as const;
type Decision = typeof DECISIONS[number];
const REASON_CODES = [
  "as_read", "tip_removed", "typo", "above_cap", "unreadable", "wrong_date", "duplicate", "no_receipt", "alt_proof",
  "detour", "objection_upheld", "objection_rejected", "ride_not_happened", "fraud", "declared_mismatch", "above_limit",
];
const FRAUD_LABELS = ["genuine", "inflated", "reused", "other_trip", "edited_image", "tip_included", "typo", "unknown"];
const STRIKING_LABELS = ["inflated", "reused", "other_trip", "edited_image"];
const RESUBMIT_REASONS: ResubmitReason[] = ["unreadable", "wrong_date", "cut_off", "other"];
const KINDS = ["meter_print_tse", "meter_print", "handwritten_or_stamped", "app_ereceipt", "alt_proof"];
/** Decisions that move the settlement to approved (B.3 #10). */
const APPROVALS: Decision[] = ["approve", "adjust", "approve_capped", "approve_at_limit", "settle_no_receipt"];
/** Amendment 20: the second above-cap approval of one initiator within this many days alerts. */
const TOPUP_PATTERN_DAYS = 180;
/** From where an amount may be decided; 'approved' = change an approved amount before execution. */
const DECIDABLE: SettlementStatus[] = ["in_review", "escalated", "no_receipt_hold", "approved"];
/** § 6 Abs. 7: window in which rejected objections are counted for the admin alert. */
const OBJECTION_PATTERN_DAYS = 180;

const versionConflict = () =>
  new ApiError("version_conflict", 409, "Jemand hat den Fall gerade bearbeitet. Wir haben ihn neu geladen.");
const locked = () => new ApiError("settlement_locked", 409, "Die Abrechnung läuft schon und kann nicht mehr geändert werden.");
const amountRequired = () => new ApiError("amount_required", 400, "Bitte gib den Betrag an.");
const amountInvalid = () => new ApiError("amount_invalid", 400, "Dieser Betrag passt nicht.");

function int(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value || isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  await requireAdmin(admin, user.id);
  const body = await req.json().catch(() => ({}));

  if (body?.drill_id != null) return json(await gradeDrill(admin, user.id, body));

  const rawRide = body?.ride_group_id;
  if (typeof rawRide !== "string" || !UUID.test(rawRide)) throw new ApiError("missing_fields");
  const rideId = rawRide.toLowerCase();
  const ctx = await loadGroup(admin, rideId);
  const { group, durationMin } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw new ApiError("group_not_found", 404);
  const settlement = await loadSettlement(admin, rideId);
  if (!settlement) throw new ApiError("group_not_found", 404);
  await requireNoConflictOfInterest(admin, user.id, rideId, group.initiator_id,
    typeof body.phase === "string" ? body.phase.slice(0, 40) : "unknown");
  const config = await loadSettlementConfig(admin);

  if (body.phase === "blind_read") {
    await blindRead(admin, user.id, group, settlement, config, body);
    const fresh = (await loadSettlement(admin, rideId)) ?? settlement;
    return json({ card: await settlementCard(admin, group, ctx.routeName, durationMin, fresh, config) });
  }
  if (body.phase === "informed_otherwise") return json(await informedOtherwise(admin, user.id, settlement, body));
  if (body.phase !== "decide") throw new ApiError("missing_fields");
  return json(await decide(admin, user.id, ctx, group, settlement, config, body));
}));

// ---------------------------------------------------------------------------
// Blind read (G.1 layer 7)
// ---------------------------------------------------------------------------

async function blindRead(
  admin: SupabaseClient,
  adminId: string,
  group: ReceiptGroup,
  settlement: SettlementRow,
  config: SettlementConfig,
  body: Record<string, unknown>,
): Promise<void> {
  if (["executing", "settled", "void"].includes(settlement.status)) throw locked();
  const br = (body.blind_read ?? {}) as Record<string, unknown>;
  const receiptId = typeof br.receipt_id === "string" ? br.receipt_id.toLowerCase() : "";
  const receipts = await activeReceipts(admin, group.id);
  const receipt = receipts.find((r) => r.id === receiptId);
  if (!receipt) throw new ApiError("missing_fields");

  const unreadable = br.unreadable === true;
  let amount: number | null = null;
  let tip: number | null = null;
  if (!unreadable) {
    amount = int(br.amount_total_cents);
    if (br.amount_total_cents == null) throw amountRequired();
    if (amount === null || amount < RECEIPT_TOTAL_MIN_CENTS || amount > RECEIPT_TOTAL_MAX_CENTS) throw amountInvalid();
    if (br.tip_cents != null) {
      tip = int(br.tip_cents);
      if (tip === null || tip < 0 || tip >= amount) throw amountInvalid();
    }
  }
  const at = isoOrNull(br.receipt_datetime);
  const company = text(br.company, 80);
  const taxi = text(br.taxi_number, 20);
  const kind = typeof br.receipt_kind === "string" && KINDS.includes(br.receipt_kind) ? br.receipt_kind : null;
  const rawTse = (br.tse ?? null) as Record<string, unknown> | null;
  const tse = rawTse && typeof rawTse === "object"
    ? {
      serial: text(rawTse.serial, 128),
      tx_number: text(rawTse.tx_number, 64),
      public_key_hash: text(rawTse.public_key_hash, 128),
      start: isoOrNull(rawTse.start),
      end: isoOrNull(rawTse.end),
    }
    : null;

  // Content keys (D.2): a unique violation means the same receipt is active on another ride.
  let duplicateContent: boolean | null = null;
  let collisionWith: string | null = null;
  const keys: Record<string, unknown> = {};
  if (tse?.serial && tse.tx_number) {
    keys.tse_serial = tse.serial;
    keys.tse_tx_number = tse.tx_number;
  }
  if (tse?.public_key_hash) keys.tse_public_key_hash = tse.public_key_hash;
  if (!unreadable && company && taxi && at && amount != null) {
    const minute = at.slice(0, 16);
    keys.content_key = await sha256Hex(new TextEncoder().encode(`${company.toLowerCase()}|${taxi.toLowerCase()}|${minute}|${amount}`));
  }
  if (Object.keys(keys).length > 0) {
    const { error } = await admin.from("receipts").update(keys).eq("id", receipt.id);
    if (error && error.code === "23505") {
      duplicateContent = true;
      // Either key can be the one that collided: look for the other receipt by
      // the TSE tuple first, then by the content key.
      const lookups: Array<Record<string, string>> = [];
      if (keys.tse_serial) lookups.push({ tse_serial: keys.tse_serial as string, tse_tx_number: keys.tse_tx_number as string });
      if (keys.content_key) lookups.push({ content_key: keys.content_key as string });
      for (const match of lookups) {
        const { data: other } = await admin.from("receipts").select("ride_group_id").eq("status", "active")
          .neq("id", receipt.id).match(match).limit(1).maybeSingle();
        collisionWith = (other as { ride_group_id?: string } | null)?.ride_group_id ?? null;
        if (collisionWith) break;
      }
      if (keys.tse_public_key_hash) {
        await admin.from("receipts").update({ tse_public_key_hash: keys.tse_public_key_hash }).eq("id", receipt.id);
      }
      await adminAlert(admin, "duplicate_found", [
        "Ein abgelesener Beleg ist schon bei einer anderen Fahrt aktiv (gleiche TSE-Transaktion oder gleicher Inhalt).",
        collisionWith ? `Andere Fahrt: ${collisionWith}. Beide Fahrten prüfen (G.6).` : "Beide Fahrten prüfen (G.6).",
      ], group.id);
    } else if (error) {
      throw new Error(`receipts key update failed: ${error.message}`);
    } else if (keys.content_key || keys.tse_serial) {
      duplicateContent = false;
    }
  }

  let keySingleSource: boolean | null = null;
  if (tse?.public_key_hash) {
    const { data: rep } = await admin.rpc("tse_key_reputation", { p_key_hash: tse.public_key_hash });
    const row = ((rep ?? []) as Array<{ receipts: number; distinct_initiators: number }>)[0];
    if (row) keySingleSource = row.receipts >= 2 && row.distinct_initiators <= 1;
  }

  const { error: insertError } = await admin.from("receipt_reviews").insert({
    receipt_id: receipt.id,
    ride_group_id: group.id,
    kind: "blind_read",
    blind: true,
    amount_total_cents: amount,
    tip_cents: tip,
    receipt_datetime: at,
    trip_start_at: isoOrNull(br.trip_start_at),
    trip_end_at: isoOrNull(br.trip_end_at),
    taxi_number: taxi,
    company,
    receipt_kind: kind,
    tse_present: !!tse?.serial,
    tse,
    decided_by: "admin",
    decided_by_user: adminId,
    time_to_decision_ms: int(body.time_to_decision_ms),
    rule_set_version: config.rule_set_version,
    note: unreadable ? "unreadable" : null,
    input_snapshot: collisionWith ? { content_key_collision_with: collisionWith } : null,
  });
  if (insertError) throw new Error(`receipt_reviews insert failed: ${insertError.message}`);

  // Checks again with the read (stored on the newest blind read row).
  const reads = await blindReads(admin, group.id, receipts.map((r) => r.id));
  const result = await recheck(admin, group, settlement, config, {
    read: combinedRead(receipts, reads), duplicateContent, tseKeySingleSource: keySingleSource,
  });
  const F = declaredShared(settlement);
  if (result && F != null) {
    const rec = recommend({
      checks: result.checks, sharedFareCents: F, terms: termsOf(settlement, group),
      declaredKind: receipt.declared_kind as Parameters<typeof recommend>[0]["declaredKind"],
      ruleSetVersion: config.rule_set_version,
    });
    const newest = reads.get(receipt.id);
    if (newest) {
      await admin.from("receipt_reviews").update({
        checks: result.checks, recommendation: rec.decision, recommended_amount_cents: rec.amount_cents,
      }).eq("id", newest.id);
    }
  }
}

// ---------------------------------------------------------------------------
// Decide
// ---------------------------------------------------------------------------

interface DecideResult {
  settlement_status: string;
  version: number | null;
  approved_amount_cents: number | null;
  settle_due_at: string | null;
  new_objection_window: boolean;
  /** v2: the top-up per booking (preview for the confirmation dialog, or what was approved) */
  topups?: Array<{ payment_id: string; persons: number; amount_cents: number }>;
}

async function decide(
  admin: SupabaseClient,
  adminId: string,
  ctx: GroupContext,
  group: ReceiptGroup,
  settlement: SettlementRow,
  config: SettlementConfig,
  body: Record<string, unknown>,
): Promise<DecideResult> {
  const decision = body.decision as Decision;
  if (!DECISIONS.includes(decision)) throw new ApiError("missing_fields");
  const expected = int(body.expected_version);
  if (expected === null) throw new ApiError("missing_fields");
  if (expected !== settlement.version) throw versionConflict();
  if (["executing", "settled", "void"].includes(settlement.status)) throw locked();

  const reasonCode = typeof body.reason_code === "string" && REASON_CODES.includes(body.reason_code) ? body.reason_code : null;
  const fraudLabel = typeof body.fraud_label === "string" && FRAUD_LABELS.includes(body.fraud_label) ? body.fraud_label : null;
  const strike = body.strike_initiator === "receipt_fraud" || body.strike_initiator === "no_show_initiator"
    ? body.strike_initiator as "receipt_fraud" | "no_show_initiator"
    : null;
  const note = text(body.note, 1000);
  if (fraudLabel && STRIKING_LABELS.includes(fraudLabel) && strike !== "receipt_fraud" && !note) {
    throw new ApiError("label_required", 400, "Bei Betrug bitte eine Verwarnung setzen oder begründen, warum nicht.");
  }
  const groundTruth = body.ground_truth_amount_cents == null ? null : int(body.ground_truth_amount_cents);

  const receipts = await activeReceipts(admin, group.id);
  const reads = await blindReads(admin, group.id, receipts.map((r) => r.id));
  const mode = effectiveReviewMode(config.review_mode, config.legal_gate_version, config.required_legal_gate).mode;
  const receiptDecision = decision === "approve" || decision === "adjust" || decision === "approve_capped" ||
    decision === "approve_at_limit";
  if (receiptDecision && mode === "manual" && !blindReadDone(receipts, reads)) {
    throw new ApiError("blind_read_required", 409, "Bitte lies zuerst den Beleg ab.");
  }

  let out: DecideResult;
  if (APPROVALS.includes(decision)) {
    out = await approveDecision(admin, adminId, ctx, group, settlement, config, body, decision as ApprovalDecision, {
      receipts, reads, reasonCode, note,
    });
  } else if (decision === "resubmit") {
    out = await resubmitDecision(admin, adminId, ctx, group, settlement, config, body, note);
  } else if (decision === "dissolve") {
    out = await dissolveDecision(admin, adminId, group, settlement, reasonCode);
  } else if (decision === "reopen") {
    out = await reopen(admin, adminId, settlement, note);
  } else {
    out = await riderDecision(admin, adminId, group, settlement, decision as "refund_rider" | "reclassify_no_show", body);
  }

  if (strike) await strikeInitiator(admin, group, strike);

  const snapshot = {
    decision, version_before: settlement.version, status_before: settlement.status,
    amount_total_cents: body.amount_total_cents ?? null, tip_cents: body.tip_cents ?? null,
    private_extra_cents: body.private_extra_cents ?? null, objections: body.objections ?? null,
    rider_user_id: body.rider_user_id ?? null, strike_initiator: strike, mode,
  };
  const { error } = await admin.from("receipt_reviews").insert({
    receipt_id: receipts[0]?.id ?? null,
    ride_group_id: group.id,
    kind: "admin_decision",
    decision,
    reason_code: reasonCode,
    fraud_label: fraudLabel,
    ground_truth_amount_cents: groundTruth,
    amount_total_cents: int(body.amount_total_cents),
    tip_cents: int(body.tip_cents),
    recommended_amount_cents: out.approved_amount_cents,
    decided_by: "admin",
    decided_by_user: adminId,
    time_to_decision_ms: int(body.time_to_decision_ms),
    input_snapshot: snapshot,
    input_sha256: await sha256Hex(new TextEncoder().encode(JSON.stringify(snapshot))),
    rule_set_version: config.rule_set_version,
    note,
  });
  if (error) console.error("review-receipt: decision review row failed", { ride: group.id, error: error.message });
  return out;
}

/** B.3 #10: approve, adjust, approve_capped, settle_no_receipt. */
async function approveDecision(
  admin: SupabaseClient,
  adminId: string,
  ctx: GroupContext,
  group: ReceiptGroup,
  settlement: SettlementRow,
  config: SettlementConfig,
  body: Record<string, unknown>,
  decision: ApprovalDecision,
  known: {
    receipts: Awaited<ReturnType<typeof activeReceipts>>;
    reads: Awaited<ReturnType<typeof blindReads>>;
    reasonCode: string | null;
    note: string | null;
  },
): Promise<DecideResult> {
  if (!DECIDABLE.includes(settlement.status)) throw locked();
  const terms = termsOf(settlement, group);
  let total: number | null = null;
  let tip = 0;
  let extra = 0;
  let shared: number;

  if (decision === "settle_no_receipt") {
    // A.9 / N.3: only with a rider who sat in the cab confirming the ride.
    const { data: atts } = await admin.from("rider_attestations").select("witness, ride_happened").eq("ride_group_id", group.id);
    if (!(atts ?? []).some((a: { witness: boolean; ride_happened: string | null }) => a.witness && a.ride_happened === "yes")) {
      throw new ApiError("attestation_required", 409, "Ohne Bestätigung eines Mitfahrers geht das nicht.");
    }
    const signals = await initiatorSignals(admin, group.initiator_id, group.id).catch(() => null);
    shared = noReceiptCents(settlement, signals, config);
  } else {
    if (known.receipts.length === 0) throw amountRequired();
    extra = settlement.declared_private_extra_cents ?? 0;
    if (decision === "adjust") {
      if (!(ADJUST_REASON_CODES as readonly string[]).includes(known.reasonCode ?? "")) {
        throw new ApiError("adjust_reason_required", 400, "Bitte wähle den Grund für die Abweichung (§ 6 Abs. 4 AGB, Buchstaben a bis i).");
      }
      total = int(body.amount_total_cents);
      if (body.amount_total_cents == null) throw amountRequired();
      tip = body.tip_cents == null ? settlement.declared_tip_cents ?? 0 : int(body.tip_cents) ?? -1;
      if (body.private_extra_cents != null) extra = int(body.private_extra_cents) ?? -1;
    } else {
      // approve / approve_capped: the blind read (manual), else the declared values.
      const read = combinedRead(known.receipts, known.reads);
      if (read?.unreadable) throw amountRequired();
      total = read?.amountTotalCents ?? settlement.declared_total_cents;
      tip = read?.tipCents ?? settlement.declared_tip_cents ?? 0;
    }
    if (total === null || total < RECEIPT_TOTAL_MIN_CENTS || total > RECEIPT_TOTAL_MAX_CENTS) throw amountInvalid();
    if (tip < 0 || tip >= total || extra < 0 || extra >= total - tip) throw amountInvalid();
    shared = total - tip - extra;
    if (decision === "approve_capped" && shared <= terms.rCapCents) throw amountInvalid();
  }
  const v2 = terms.rulesVersion === 2;
  // D2.D4: v2 settles above the cap with a top-up (approve / adjust), never capped.
  if (v2 && decision === "approve_capped") {
    throw new ApiError("decision_not_allowed", 422, "Bei dieser Fahrt teilen alle den Mehrbetrag. Bitte normal freigeben.");
  }
  if (!v2 && decision === "approve_at_limit") throw new ApiError("decision_not_allowed", 422, "Das geht nur bei Fahrten mit Nachbelastung.");
  if (decision === "approve_at_limit" && (terms.rMaxCents == null || shared <= terms.rMaxCents)) throw amountInvalid();
  const lateFromHold = settlement.hold_started_at != null;
  let topups: DecideResult["topups"];
  if (v2 && decision !== "settle_no_receipt" && countedFare(shared, terms, { lateFromHold }) > terms.rCapCents) {
    const bookings = await heldBookings(admin, group.id);
    const persons = await initiatorPersons(admin, group.id, group.initiator_id);
    const plan = previewPlan(terms, persons, shared, bookings, lateFromHold);
    topups = topupsPreviewOf(plan, bookings);
    // Amendment 20: explicit confirmation with the checklist item.
    if (body.confirm_topup !== true || body.trip_matches !== true) {
      throw new ApiError("topup_confirmation_required", 422,
        "Bitte bestätige die Nachbelastung und prüfe, ob Datum, Uhrzeit, Start und Ziel auf dem Beleg zur Fahrt passen.",
        { topups, counted_amount_cents: plan.countedFareCents, r_cap_cents: terms.rCapCents, r_max_cents: terms.rMaxCents ?? null });
    }
  }

  // Every open objection is decided in the same call (B.3 #10).
  const { data: open } = await admin.from("receipt_objections").select("id, user_id")
    .eq("ride_group_id", group.id).eq("status", "open").eq("phase", "pre_settlement");
  const outcomes = new Map<string, "upheld" | "rejected">();
  for (const o of (Array.isArray(body.objections) ? body.objections : []) as Array<{ id?: unknown; outcome?: unknown }>) {
    if (typeof o?.id === "string" && (o.outcome === "upheld" || o.outcome === "rejected")) outcomes.set(o.id.toLowerCase(), o.outcome);
  }
  const openRows = (open ?? []) as Array<{ id: string; user_id: string }>;
  if (openRows.some((o) => !outcomes.has(o.id))) {
    throw new ApiError("objections_unresolved", 409, "Bitte entscheide zuerst jede offene Meldung.");
  }
  const resolvedAt = new Date().toISOString();
  for (const o of openRows) {
    await admin.from("receipt_objections")
      .update({ status: outcomes.get(o.id), resolved_by: adminId, resolved_at: resolvedAt })
      .eq("id", o.id).eq("status", "open");
  }

  const approval = await applyApproval(admin, {
    ctx, group, settlement,
    from: DECIDABLE,
    decision,
    totalCents: total,
    tipCents: tip,
    privateExtraCents: extra,
    sharedCents: shared,
    lateFromHold,
    decidedByKind: "admin",
    decidedBy: adminId,
    reasonCode: known.reasonCode ??
      (decision === "settle_no_receipt" ? "no_receipt" : decision === "approve_capped" || topups ? "above_cap" : "as_read"),
    note: known.note,
    expectedVersion: settlement.version,
    actor: { kind: "admin", id: adminId },
  });
  if (!approval.result.applied) {
    // Undo the objection decisions of this call: the approval did not happen.
    for (const o of openRows) {
      await admin.from("receipt_objections").update({ status: "open", resolved_by: null, resolved_at: null })
        .eq("id", o.id).eq("resolved_at", resolvedAt);
    }
    if (approval.result.reason === "open_objection") {
      throw new ApiError("objections_unresolved", 409, "Bitte entscheide zuerst jede offene Meldung.");
    }
    if (approval.result.reason === "status_mismatch" &&
        ["executing", "settled", "void"].includes(approval.result.status ?? "")) {
      throw locked();
    }
    throw versionConflict();
  }

  await flagRepeatObjectors(admin, openRows.filter((o) => outcomes.get(o.id) === "rejected").map((o) => o.user_id), config);
  try {
    const initiator = (await emailsOf(admin, [group.initiator_id])).get(group.initiator_id);
    if (initiator?.email && decision === "approve_capped") {
      await enqueueEmail(admin, initiator.email, settlementTemplates.settlement_capped_initiator(ctx.emailCtx, group.id, terms.rCapCents),
        "settlement_capped_initiator");
    } else if (initiator?.email && topups) {
      // v2 with a Nachbelastung: what comes now, and per seat once the top-ups are paid.
      const bookings = await heldBookings(admin, group.id);
      const persons = await initiatorPersons(admin, group.id, group.initiator_id);
      const plan = previewPlan(terms, persons, shared, bookings, lateFromHold);
      const collectedNow = plan.bookings.reduce((sum, b) => sum + b.final_share_cents - (b.topup_share_cents ?? 0), 0);
      await enqueueEmail(admin, initiator.email, settlementTemplates.settlement_topup_initiator(ctx.emailCtx, group.id, {
        collectedNowCents: collectedNow,
        topupShareCents: Math.max(0, plan.seatShareCents - (terms.seatCapCents ?? plan.seatShareCents)),
        riders: topups.length,
        atLimit: decision === "approve_at_limit",
        rMaxCents: terms.rMaxCents ?? null,
        advanceEnabled: await topupAdvanceEnabled(admin),
        topupMaxPct: terms.topupMaxPct,
      }), "settlement_topup_initiator");
    } else if (initiator?.email && decision !== "settle_no_receipt" && settlement.status !== "approved") {
      const bookings = await heldBookings(admin, group.id);
      const persons = await initiatorPersons(admin, group.id, group.initiator_id);
      const plan = previewPlan(terms, persons, shared, bookings, settlement.hold_started_at != null);
      await enqueueEmail(admin, initiator.email, settlementTemplates.receipt_submitted_initiator(ctx.emailCtx, group.id, {
        totalCents: total ?? shared, countedCents: approval.countedCents, payoutCents: plan.transferTotalCents,
        settleDateLabel: deadlineLabel(approval.settleDueAt),
      }), "receipt_submitted_initiator");
    }
  } catch (err) {
    console.error("review-receipt: initiator mail failed", { ride: group.id, error: (err as Error).message });
  }
  if (topups) await alertTopupPattern(admin, group);
  return {
    settlement_status: "approved",
    version: approval.result.version ?? null,
    approved_amount_cents: shared,
    settle_due_at: approval.settleDueAt,
    new_objection_window: approval.newWindow,
    ...(topups ? { topups } : {}),
  };
}

/** settlement_config.topup_default_advance_enabled (default on). */
async function topupAdvanceEnabled(admin: SupabaseClient): Promise<boolean> {
  const { data } = await admin.from("settlement_config").select("value").eq("key", "topup_default_advance_enabled").maybeSingle();
  const value = (data as { value?: unknown } | null)?.value;
  return value !== false && value !== "false";
}

/** Amendment 20: the 2nd above-cap approval of one initiator within 180 days alerts the admins. */
async function alertTopupPattern(admin: SupabaseClient, group: ReceiptGroup): Promise<void> {
  try {
    const since = new Date(Date.now() - TOPUP_PATTERN_DAYS * 86_400_000).toISOString();
    const { data: rides } = await admin.from("ride_groups").select("id").eq("initiator_id", group.initiator_id);
    const ids = ((rides ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (ids.length < 2) return;
    const { data } = await admin.from("ride_settlements").select("ride_group_id, counted_amount_cents, r_cap_cents")
      .in("ride_group_id", ids).gte("decided_at", since);
    const above = ((data ?? []) as Array<{ counted_amount_cents: number | null; r_cap_cents: number }>)
      .filter((r) => (r.counted_amount_cents ?? 0) > r.r_cap_cents).length;
    if (above >= 2) {
      await adminAlert(admin, "topup_initiator_pattern", [
        `Die Initiator:in dieser Fahrt hat in ${TOPUP_PATTERN_DAYS} Tagen ${above} Belege über der Puffergrenze eingereicht.`,
        "Belege und Fahrten gemeinsam prüfen (Missbrauch, Amendment 20).",
      ], group.id);
    }
  } catch (err) {
    console.error("review-receipt: topup pattern check failed", { ride: group.id, error: (err as Error).message });
  }
}

/** B.3 #11: ask for a new photo (unreadable, cut off, wrong date). */
async function resubmitDecision(
  admin: SupabaseClient,
  adminId: string,
  ctx: GroupContext,
  group: ReceiptGroup,
  settlement: SettlementRow,
  config: SettlementConfig,
  body: Record<string, unknown>,
  note: string | null,
): Promise<DecideResult> {
  if (!["in_review", "escalated", "no_receipt_hold"].includes(settlement.status)) throw locked();
  const reason = RESUBMIT_REASONS.includes(body.resubmit_reason as ResubmitReason) ? body.resubmit_reason as ResubmitReason : "unreadable";
  const decidedAt = new Date();
  const result = await transition(admin, group.id, [settlement.status], "resubmit_requested", {
    decision: "resubmit",
    decided_by_kind: "admin",
    decided_by: adminId,
    decided_at: decidedAt.toISOString(),
    decision_reason_code: reason === "wrong_date" ? "wrong_date" : "unreadable",
    decision_note: note,
    // A new receipt means new figures: the riders' window restarts with the next notice.
    rider_notified_at: null, amount_notified_at: null, shown_amount_cents: null, objection_deadline: null, settle_due_at: null,
  }, { kind: "admin", id: adminId }, settlement.version);
  if (!result.applied) throw versionConflict();
  await admin.from("receipts").update({ status: "rejected" }).eq("ride_group_id", group.id).eq("status", "active");

  const due = new Date(decidedAt.getTime() + config.resubmit_hours * 3_600_000);
  try {
    const initiator = (await emailsOf(admin, [group.initiator_id])).get(group.initiator_id);
    if (initiator?.email) {
      await enqueueEmail(admin, initiator.email,
        settlementTemplates.receipt_resubmit(ctx.emailCtx, group.id, reason, deadlineLabel(due) ?? ""), "receipt_resubmit");
    }
  } catch (err) {
    console.error("review-receipt: resubmit mail failed", { ride: group.id, error: (err as Error).message });
  }
  return { settlement_status: "resubmit_requested", version: result.version ?? null, approved_amount_cents: null, settle_due_at: null, new_objection_window: false };
}

/** B.3 #12 (P7): settlement void first, then the ride is dissolved with full refunds. */
async function dissolveDecision(
  admin: SupabaseClient,
  adminId: string,
  group: ReceiptGroup,
  settlement: SettlementRow,
  reasonCode: string | null,
): Promise<DecideResult> {
  const stripe = await stripeClient();
  // B.5: a concurrent approval (or any other admin decision) wins over a
  // dissolve started on the older version: version_conflict, nothing voided.
  const result = await dissolveReceiptRide(admin, stripe, group.id, "platform_dissolved", { kind: "admin", id: adminId },
    { checkTransfers: true }, settlement.version);
  if (result.blockedBy === "completed") throw new ApiError("payout_already_done", 409);
  if (result.blockedBy) {
    throw new ApiError("group_not_dissolvable", 409, `Die Fahrt kann im Status „${result.blockedBy}“ nicht aufgelöst werden.`);
  }
  if (result.alreadyTransferred.length > 0) {
    throw new ApiError("transfer_exists_check_by_hand", 409,
      "Ein Anteil ist schon beim Initiator. Bitte im Stripe-Dashboard prüfen und den Transfer zurückbuchen.");
  }
  // Riders get everything back: their objections are answered by that.
  await admin.from("receipt_objections").update({ status: "upheld", resolved_by: adminId, resolved_at: new Date().toISOString() })
    .eq("ride_group_id", group.id).eq("status", "open");
  await logSettlementEvent(admin, group.id, "objection", { kind: "admin", id: adminId }, { dissolved: true, reason_code: reasonCode });
  const fresh = await loadSettlement(admin, group.id);
  return { settlement_status: fresh?.status ?? "void", version: fresh?.version ?? null, approved_amount_cents: null, settle_due_at: null, new_objection_window: false };
}

/** B.3 #13: approved -> in_review (not yet executing). */
async function reopen(admin: SupabaseClient, adminId: string, settlement: SettlementRow, note: string | null): Promise<DecideResult> {
  if (settlement.status !== "approved") throw locked();
  const result = await transition(admin, settlement.ride_group_id, ["approved"], "in_review",
    { settle_due_at: null, decision_note: note }, { kind: "admin", id: adminId }, settlement.version);
  if (!result.applied) {
    if (result.reason === "status_mismatch") throw locked();
    throw versionConflict();
  }
  return { settlement_status: "in_review", version: result.version ?? null, approved_amount_cents: null, settle_due_at: null, new_objection_window: false };
}

/**
 * Per-rider decisions (B.3 note): refund_rider refunds that rider's payment in
 * full (as P8 resolved_refund) so execution skips it; reclassify_no_show
 * switches no_show <-> active. After approved the settlement reopens first.
 */
async function riderDecision(
  admin: SupabaseClient,
  adminId: string,
  group: ReceiptGroup,
  settlement: SettlementRow,
  decision: "refund_rider" | "reclassify_no_show",
  body: Record<string, unknown>,
): Promise<DecideResult> {
  const riderId = typeof body.rider_user_id === "string" ? body.rider_user_id.toLowerCase() : "";
  if (!UUID.test(riderId) || riderId === group.initiator_id) throw new ApiError("missing_fields");
  if (!["awaiting_receipt", "in_review", "escalated", "no_receipt_hold", "resubmit_requested", "approved"].includes(settlement.status)) {
    throw locked();
  }
  let version = settlement.version;
  let status: SettlementStatus = settlement.status;
  if (settlement.status === "approved") {
    const reopened = await transition(admin, group.id, ["approved"], "in_review", { settle_due_at: null },
      { kind: "admin", id: adminId }, settlement.version);
    if (!reopened.applied) throw versionConflict();
    version = reopened.version ?? version;
    status = "in_review";
  }

  if (decision === "refund_rider") {
    const { data: payments, error } = await admin.from("payments").select("*")
      .eq("ride_group_id", group.id).eq("user_id", riderId).in("status", HELD_STATUSES);
    if (error) throw new Error(`payments read failed: ${error.message}`);
    if (!payments || payments.length === 0) throw new ApiError("not_a_member", 404);
    const stripe = await stripeClient();
    for (const payment of payments as PaymentRow[]) {
      try {
        const result = await refundPayment(admin, stripe, payment, { checkTransfers: true });
        if (result.outcome === "already_transferred") {
          throw new ApiError("transfer_exists_check_by_hand", 409,
            "Ein Anteil ist schon beim Initiator. Bitte im Stripe-Dashboard prüfen und den Transfer zurückbuchen.");
        }
      } catch (err) {
        if (isChargeDisputedError(err)) {
          throw new ApiError("chargeback_open", 409, "Für diese Zahlung läuft eine Kartenrückbuchung. Entscheide sie zuerst.");
        }
        throw err;
      }
    }
    await admin.from("receipt_objections").update({ status: "upheld", resolved_by: adminId, resolved_at: new Date().toISOString() })
      .eq("ride_group_id", group.id).eq("user_id", riderId).eq("status", "open");
  } else {
    const { data: rows } = await admin.from("memberships").select("id, status")
      .eq("ride_group_id", group.id).eq("user_id", riderId).eq("role", "rider").in("status", ["active", "no_show"]);
    const membership = (rows ?? [])[0] as { id: string; status: string } | undefined;
    if (!membership) throw new ApiError("not_a_member", 404);
    const to = membership.status === "no_show" ? "active" : "no_show";
    const { data: changed } = await admin.from("memberships").update({ status: to })
      .eq("id", membership.id).eq("status", membership.status).select("id");
    if (!changed || changed.length === 0) throw versionConflict();
    // The payment follows the seat (mark-no-show: paid <-> retained).
    await admin.from("payments").update({ status: to === "no_show" ? "retained" : "paid" })
      .eq("membership_id", membership.id).eq("status", to === "no_show" ? "paid" : "retained");
  }
  await logSettlementEvent(admin, group.id, "objection", { kind: "admin", id: adminId }, { decision, rider_user_id: riderId });
  return { settlement_status: status, version, approved_amount_cents: null, settle_due_at: null, new_objection_window: false };
}

/**
 * Warning for the initiator (AGB § 12 Abs. 1 Buchstaben b and d), decided by
 * the admin: recordWarning sends the warning mail; a receipt fraud bans at
 * once (§ 12 Abs. 4) and the ban dissolves the initiator's future rides.
 */
async function strikeInitiator(admin: SupabaseClient, group: ReceiptGroup, reason: "receipt_fraud" | "no_show_initiator"): Promise<void> {
  await recordWarning(admin, { userId: group.initiator_id, rideGroupId: group.id, reason, automated: false, stripe: await stripeClient() });
}

/**
 * § 6 Abs. 7: an objection lock only after a warning mail and only by an
 * admin (admin-moderation). At objection_rejected_limit rejected objections
 * in 180 days the admin is alerted to look at the pattern; nothing is locked
 * automatically.
 */
async function flagRepeatObjectors(admin: SupabaseClient, userIds: string[], config: SettlementConfig): Promise<void> {
  const since = new Date(Date.now() - OBJECTION_PATTERN_DAYS * 86_400_000).toISOString();
  for (const userId of [...new Set(userIds)]) {
    const { count } = await admin.from("receipt_objections").select("id", { count: "exact", head: true })
      .eq("user_id", userId).eq("status", "rejected").gte("resolved_at", since);
    if ((count ?? 0) >= config.objection_rejected_limit) {
      await moderationAlert(admin, "objection_pattern", [
        `Nutzer ${userId.slice(0, 8)}: ${count} abgelehnte Einsprüche in ${OBJECTION_PATTERN_DAYS} Tagen.`,
        "Keine automatische Sperre (AGB § 6 Abs. 7). Waren sie offensichtlich unbegründet, zuerst die Warn-Mail schicken, erst danach ist eine Einspruchssperre möglich (Admin, Moderation).",
      ]);
    }
  }
}

/**
 * E.5: "Mitfahrer anders informiert". The admin told the riders the amount
 * another way (phone, chat) after the mail did not go out; this counts as the
 * notice and starts the objection window like a sent mail.
 */
async function informedOtherwise(
  admin: SupabaseClient,
  adminId: string,
  settlement: SettlementRow,
  body: Record<string, unknown>,
): Promise<DecideResult> {
  const expected = int(body.expected_version);
  if (expected === null) throw new ApiError("missing_fields");
  if (expected !== settlement.version) throw versionConflict();
  if (["executing", "settled", "void"].includes(settlement.status)) throw locked();
  if (settlement.receipts_count === 0 && settlement.counted_amount_cents == null) throw amountRequired();
  const kind = settlement.rider_notified_at ? "amount" : "receipt";
  const shown = settlement.counted_amount_cents ?? declaredShared(settlement);
  const { data, error } = await admin.rpc("mark_settlement_notice_sent", {
    p_ride: settlement.ride_group_id, p_kind: kind, p_shown_amount_cents: shown,
  });
  if (error) throw new Error(`mark_settlement_notice_sent failed: ${error.message}`);
  // settlement_events is append-only and never purged (retention clears
  // notes elsewhere): codes and amounts only, never the admin's free text.
  await logSettlementEvent(admin, settlement.ride_group_id, "notice_sent", { kind: "admin", id: adminId },
    { informed_otherwise: true, kind, shown_amount_cents: shown, has_note: text(body.note, 300) !== null });
  const fresh = await loadSettlement(admin, settlement.ride_group_id);
  return {
    settlement_status: fresh?.status ?? settlement.status,
    version: fresh?.version ?? null,
    approved_amount_cents: fresh?.approved_amount_cents ?? null,
    settle_due_at: (data as { settle_due_at?: string | null } | null)?.settle_due_at ?? fresh?.settle_due_at ?? null,
    new_objection_window: Boolean((data as { restarted?: boolean } | null)?.restarted),
  };
}

// ---------------------------------------------------------------------------
// Drills (K.3)
// ---------------------------------------------------------------------------

async function gradeDrill(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const id = typeof body.drill_id === "string" ? body.drill_id.toLowerCase() : "";
  if (!UUID.test(id)) throw new ApiError("missing_fields");
  const { data: drill } = await admin.from("review_drills").select("id, truth, answered_at").eq("id", id).maybeSingle();
  if (!drill) throw new ApiError("group_not_found", 404);
  const truth = (drill.truth ?? {}) as { decision?: string; amount_total_cents?: number; fraud_label?: string };
  const answer = {
    decision: body.decision ?? null,
    amount_total_cents: (body.blind_read as { amount_total_cents?: unknown } | undefined)?.amount_total_cents ?? body.amount_total_cents ?? null,
    fraud_label: body.fraud_label ?? null,
    time_to_decision_ms: int(body.time_to_decision_ms),
    answered_by: adminId,
  };
  const correct = (truth.decision == null || truth.decision === answer.decision) &&
    (truth.amount_total_cents == null || truth.amount_total_cents === answer.amount_total_cents) &&
    (truth.fraud_label == null || truth.fraud_label === answer.fraud_label);
  await admin.from("review_drills").update({ answer: { ...answer, correct }, answered_at: new Date().toISOString() }).eq("id", id);
  return { drill: true, correct, truth };
}
