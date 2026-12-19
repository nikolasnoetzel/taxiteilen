// Initiator submits the taxi receipt of a receipt ride (spec E.1, B.3 #4/#5/#6,
// B.4, D.8, G.2). The photos were uploaded by the browser straight into the
// private buckets (storage policies: only the current initiator, only this
// ride's folder); this function checks them, reads the original's EXIF and
// deletes it, hashes the stored JPEG, runs the rules and moves the settlement
// in ONE transaction (settlement_submit_receipts). Never says which check
// failed (G.1 layer 11).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import jpeg from "npm:jpeg-js@0.4.4";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { enqueueEmail, settlementTemplates } from "../_shared/emails.ts";
import {
  cropGray,
  dHash64,
  exifInstant,
  exifTimeInWindow,
  isReceiptPath,
  jpegSize,
  phashToSigned,
  readExif,
  receiptCrop,
  sha256Hex,
  sniffImageMime,
  toGray,
} from "../_shared/receipt-image.ts";
import {
  canTransition,
  type CheckInput,
  type DeclaredReceiptKind,
  effectiveReviewMode,
  RECEIPT_TOTAL_MAX_CENTS,
  RECEIPT_TOTAL_MIN_CENTS,
  recommend,
  REPLACE_STATUSES,
  routeReceipt,
  rideWindowDates,
  runChecks,
  type SettlementStatus,
} from "../_shared/settlement.ts";
import {
  adminAlert,
  deadlineLabel,
  emailsOf,
  hasAcceptedRideTerms,
  HELD_PAYMENT_STATUSES,
  heldBookings,
  initiatorPersons,
  isReceiptRide,
  loadSettlement,
  loadSettlementConfig,
  notifyRidersFigures,
  notifyRidersPresent,
  openIfDeparted,
  previewPlan,
  receiptGroup,
  storageObjectOwner,
  termsOf,
} from "../_shared/settlement-io.ts";
import { rideCheckContext } from "../_shared/settlement-flow.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS: DeclaredReceiptKind[] = ["meter_print_tse", "meter_print", "handwritten_or_stamped", "app_ereceipt", "alt_proof"];
const MAX_STORED_BYTES = 8 * 1024 * 1024;
const MAX_ORIGINAL_BYTES = 25 * 1024 * 1024;

interface ReceiptInput {
  cab_index: 1 | 2;
  storage_path: string;
  original_path: string | null;
  kind: DeclaredReceiptKind;
  total_cents: number;
  tip_cents: number;
  receipt_date: string;
  taxi_number: string | null;
}

function intField(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Exactly one object of this name in the bucket, uploaded by the caller. */
async function statObject(admin: SupabaseClient, bucket: string, path: string, userId: string) {
  const [folder, name] = [path.slice(0, path.lastIndexOf("/")), path.slice(path.lastIndexOf("/") + 1)];
  const { data, error } = await admin.storage.from(bucket).list(folder, { search: name, limit: 10 });
  if (error) throw new Error(`storage list failed: ${error.message}`);
  const object = (data ?? []).find((o) => o.name === name);
  if (!object) return null;
  // list() never carries the owner; read it from storage.objects.
  if ((await storageObjectOwner(admin, bucket, path)) !== userId) {
    throw new ApiError("receipt_file_invalid", 400, "Das Foto konnten wir nicht lesen. Bitte mach ein neues Foto.");
  }
  return object;
}

async function download(admin: SupabaseClient, bucket: string, path: string, maxBytes: number): Promise<Uint8Array> {
  const { data, error } = await admin.storage.from(bucket).download(path);
  if (error || !data) throw new ApiError("receipt_file_missing", 400, "Das Foto ist nicht angekommen. Bitte lade es noch einmal hoch.");
  if (data.size > maxBytes) throw new ApiError("receipt_file_invalid", 400, "Das Foto konnten wir nicht lesen. Bitte mach ein neues Foto.");
  return new Uint8Array(await data.arrayBuffer());
}

const fileInvalid = () => new ApiError("receipt_file_invalid", 400, "Das Foto konnten wir nicht lesen. Bitte mach ein neues Foto.");

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));

  const rawRide = body?.ride_group_id;
  if (typeof rawRide !== "string" || !UUID.test(rawRide) || !Array.isArray(body?.receipts)) throw new ApiError("missing_fields");
  const rideId = rawRide.toLowerCase();

  const ctx = await loadGroup(admin, rideId);
  const { group, durationMin } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");
  if (group.initiator_id !== user.id) {
    throw new ApiError("not_initiator", 403, "Nur wer die Fahrt organisiert, kann den Beleg hochladen.");
  }
  const config = await loadSettlementConfig(admin);
  // AGB § 15 Abs. 2, 3: the terms of the ride, not the current ones (P7)
  if (!(await hasAcceptedRideTerms(admin, user.id, group, config.terms_version_receipt))) {
    throw new ApiError("terms_update_required", 409, "Unsere AGB haben sich geändert. Bitte lies und bestätige sie, dann geht es weiter.");
  }
  let settlement = await loadSettlement(admin, rideId);
  if (!settlement || group.status !== "locked" || Date.now() < new Date(group.departure_at).getTime()) {
    throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");
  }
  settlement = await openIfDeparted(admin, settlement);

  // --- which transition (B.3 #4, #5, #6) ---
  const status = settlement.status;
  const declaredNoReceipt = status === "escalated" && settlement.receipts_count === 0 &&
    settlement.escalation_reasons.includes("no_receipt_declared");
  let replacement = false;
  if (["executing", "settled", "void"].includes(status)) {
    throw new ApiError("receipt_upload_closed", 409, "Für diese Fahrt ist die Abrechnung schon abgeschlossen.");
  }
  if (!["awaiting_receipt", "resubmit_requested", "no_receipt_hold"].includes(status) && !declaredNoReceipt) {
    if (!(REPLACE_STATUSES as readonly string[]).includes(status)) {
      throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");
    }
    replacement = true;
    if (settlement.objection_deadline && Date.now() >= new Date(settlement.objection_deadline).getTime()) {
      throw new ApiError("receipt_upload_closed", 409, "Für diese Fahrt ist die Abrechnung schon abgeschlossen.");
    }
    const { count } = await admin.from("receipts").select("id", { count: "exact", head: true })
      .eq("ride_group_id", rideId).eq("status", "superseded");
    if ((count ?? 0) >= config.receipt_replace_max) {
      throw new ApiError("receipt_replace_limit", 409, "Du hast den Beleg schon ersetzt. Schreib uns, wenn noch etwas nicht stimmt.");
    }
  }

  // --- validate (E.1) ---
  if (body.confirm_original !== true) throw new ApiError("confirm_required", 400, "Bitte bestätige, dass das der Originalbeleg ist.");
  const tripShape = body.trip_shape;
  if (tripShape !== "single_cab" && tripShape !== "two_cabs") throw new ApiError("missing_fields");
  const parts = tripShape === "two_cabs" ? 2 : 1;
  if (body.receipts.length !== parts) {
    throw new ApiError("receipt_parts_invalid", 400, "Bei zwei Taxis brauchen wir zwei Belege.");
  }
  if (typeof body.common_destination !== "boolean") throw new ApiError("missing_fields");
  const privateExtra = body.private_extra_cents == null ? 0 : intField(body.private_extra_cents);
  if (privateExtra === null || privateExtra < 0) {
    throw new ApiError("receipt_amount_invalid", 400, "Bitte gib den Betrag so ein, wie er auf dem Beleg steht.");
  }

  const windowDates = rideWindowDates(settlement.effective_departure_at, durationMin);
  const allowedDates = new Set([addDays(windowDates[0], -1), ...windowDates, addDays(windowDates[windowDates.length - 1], 1)]);
  const receipts: ReceiptInput[] = [];
  for (const [i, raw] of (body.receipts as Array<Record<string, unknown>>).entries()) {
    const cab = intField(raw?.cab_index) ?? i + 1;
    if (cab !== 1 && cab !== 2 || receipts.some((r) => r.cab_index === cab)) {
      throw new ApiError("receipt_parts_invalid", 400, "Bei zwei Taxis brauchen wir zwei Belege.");
    }
    if (!isReceiptPath(raw?.storage_path, rideId, ["jpg", "jpeg"])) throw fileInvalid();
    const original = raw?.original_path == null || raw.original_path === "" ? null : raw.original_path;
    if (original !== null && !isReceiptPath(original, rideId, ["jpg", "jpeg", "png", "webp", "heic", "heif"])) throw fileInvalid();
    const kind = raw?.kind as DeclaredReceiptKind;
    if (!KINDS.includes(kind)) throw new ApiError("missing_fields");
    const total = intField(raw?.total_cents);
    if (total === null || total < RECEIPT_TOTAL_MIN_CENTS || total > RECEIPT_TOTAL_MAX_CENTS) {
      throw new ApiError("receipt_amount_invalid", 400, "Bitte gib den Betrag so ein, wie er auf dem Beleg steht.");
    }
    const tip = raw?.tip_cents == null ? 0 : intField(raw.tip_cents);
    if (tip === null || tip < 0 || tip >= total) {
      throw new ApiError("receipt_tip_invalid", 400, "Das Trinkgeld kann nicht höher sein als der Betrag.");
    }
    const date = raw?.receipt_date;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !allowedDates.has(date)) {
      throw new ApiError("receipt_date_invalid", 400, "Das Datum passt nicht zu eurer Fahrt. Bitte prüf das Datum auf dem Beleg.");
    }
    const taxi = typeof raw?.taxi_number === "string" ? raw.taxi_number.trim().slice(0, 20) || null : null;
    receipts.push({
      cab_index: cab as 1 | 2, storage_path: raw.storage_path as string, original_path: original as string | null,
      kind, total_cents: total, tip_cents: tip, receipt_date: date, taxi_number: taxi,
    });
  }
  receipts.sort((a, b) => a.cab_index - b.cab_index);
  const totalCents = receipts.reduce((s, r) => s + r.total_cents, 0);
  const tipCents = receipts.reduce((s, r) => s + r.tip_cents, 0);
  if (privateExtra >= totalCents - tipCents) {
    throw new ApiError("receipt_amount_invalid", 400, "Bitte gib den Betrag so ein, wie er auf dem Beleg steht.");
  }
  const sharedFareCents = totalCents - tipCents - privateExtra;

  // Repeat of the same submission (network retry): answer with the stored receipts.
  const { data: existing } = await admin.from("receipts").select("id")
    .eq("ride_group_id", rideId).in("storage_path", receipts.map((r) => r.storage_path));
  if (existing && existing.length > 0) {
    return json({ receipt_ids: existing.map((r: { id: string }) => r.id), settlement_status: status, repeated: true });
  }

  // --- files (D.8): original -> provenance, then deleted; stored JPEG -> hashes ---
  const effective = new Date(settlement.effective_departure_at);
  const rows: Record<string, unknown>[] = [];
  let exifInWindow: boolean | null = null;
  for (const r of receipts) {
    const stored = await statObject(admin, "receipts", r.storage_path, user.id);
    if (!stored) throw new ApiError("receipt_file_missing", 400, "Das Foto ist nicht angekommen. Bitte lade es noch einmal hoch.");
    const bytes = await download(admin, "receipts", r.storage_path, MAX_STORED_BYTES);
    if (sniffImageMime(bytes) !== "image/jpeg") throw fileInvalid();
    const size = jpegSize(bytes);
    if (!size || size.width < 320 || size.height < 320 || size.width * size.height > 30_000_000) throw fileInvalid();
    let phash: string;
    try {
      const decoded = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 30, maxMemoryUsageInMB: 512 });
      const gray = toGray(decoded.data as Uint8Array, decoded.width, decoded.height);
      phash = phashToSigned(dHash64(cropGray(gray, receiptCrop(gray))));
    } catch {
      throw fileInvalid();
    }
    const sha256 = await sha256Hex(bytes);

    let original: Record<string, unknown> = {};
    if (r.original_path) {
      const origObject = await statObject(admin, "receipt-originals", r.original_path, user.id);
      if (origObject) {
        const origBytes = await download(admin, "receipt-originals", r.original_path, MAX_ORIGINAL_BYTES);
        const exif = readExif(origBytes);
        const captured = exifInstant(exif);
        const inWindow = exifTimeInWindow(captured, effective, config.receipt_time_tolerance_min);
        if (inWindow !== null) exifInWindow = exifInWindow === false ? false : inWindow;
        original = {
          original_sha256: await sha256Hex(origBytes),
          original_mime: sniffImageMime(origBytes),
          exif_datetime: captured?.toISOString() ?? null,
          exif_time_in_window: inWindow,
          gps_present: exif.gps !== null,
          // No coordinates of hubs and cities in the data model yet: unverified.
          gps_near_route_end: null,
          // No Deno-compatible C2PA verifier available (D.8).
          c2pa_status: "unsupported",
        };
        // Keep only the derived values: the original goes now (cron-receipt-retention sweeps leftovers).
        const { error: removeError } = await admin.storage.from("receipt-originals").remove([r.original_path]);
        if (removeError) console.warn("submit-receipt: original not deleted yet", { ride: rideId, error: removeError.message });
      }
    }
    const capture = body.capture as { source?: unknown; client_captured_at?: unknown } | undefined;
    const source = ["camera", "library", "digital"].includes(capture?.source as string) ? capture!.source : null;
    const clientAt = typeof capture?.client_captured_at === "string" && !isNaN(Date.parse(capture.client_captured_at))
      ? new Date(capture.client_captured_at).toISOString() : null;
    rows.push({
      cab_index: r.cab_index,
      storage_path: r.storage_path,
      mime_type: "image/jpeg",
      size_bytes: bytes.length,
      width: size.width,
      height: size.height,
      sha256,
      phash,
      ...original,
      capture_source: source,
      client_captured_at: clientAt,
      declared_kind: r.kind,
      declared_total_cents: r.total_cents,
      declared_tip_cents: r.tip_cents,
      declared_receipt_date: r.receipt_date,
      declared_taxi_number: r.taxi_number,
    });
  }

  // --- checks (G.2) ---
  const terms = termsOf(settlement, group);
  const rideCtx = await rideCheckContext(admin, group, settlement, sharedFareCents);
  let exactSha = false;
  let nearDistance: number | null = null;
  for (const row of rows) {
    const { data: similar, error: simError } = await admin.rpc("find_similar_receipts", {
      p_phash: row.phash, p_sha: row.sha256, p_exclude_ride: rideId,
      p_max_distance: config.phash_max_distance,
      p_since: new Date(Date.now() - config.phash_lookback_days * 86_400_000).toISOString(),
    });
    if (simError) throw new Error(`find_similar_receipts failed: ${simError.message}`);
    for (const s of (similar ?? []) as Array<{ ride_group_id: string; distance: number; same_sha: boolean }>) {
      if (s.same_sha) exactSha = true;
      nearDistance = nearDistance === null ? s.distance : Math.min(nearDistance, s.distance);
    }
  }
  const bookings = await heldBookings(admin, rideId);
  const persons = await initiatorPersons(admin, rideId, group.initiator_id);
  const lateFromHold = status === "no_receipt_hold" || declaredNoReceipt;
  const plan = previewPlan(terms, persons, sharedFareCents, bookings, lateFromHold);
  const statusAtUpload: SettlementStatus = declaredNoReceipt ? "no_receipt_hold" : status;
  const dueAt = status === "resubmit_requested" && settlement.decided_at
    ? new Date(new Date(settlement.decided_at).getTime() + config.resubmit_hours * 3_600_000).toISOString()
    : settlement.receipt_due_at;
  const input: CheckInput = {
    ride: {
      richtpreisCents: terms.richtpreisCents,
      rCapCents: terms.rCapCents,
      rMaxCents: terms.rMaxCents ?? null,
      durationMin,
      effectiveDepartureAt: settlement.effective_departure_at,
      quotedFareCents: settlement.quoted_fare_cents ?? group.quoted_fare_cents,
    },
    upload: {
      uploadedAt: new Date().toISOString(),
      dueAt,
      statusAtUpload,
      receiptsCount: settlement.receipts_count + receipts.length,
      parts,
    },
    declared: {
      tripShape,
      commonDestination: body.common_destination,
      totalCents,
      tipCents,
      privateExtraCents: privateExtra,
      kind: receipts.some((r) => r.kind === "handwritten_or_stamped") ? "handwritten_or_stamped" : receipts[0].kind,
      receiptDate: receipts[0].receipt_date,
    },
    read: null,
    duplicates: { exactSha, content: null, nearDistance },
    stats: rideCtx.stats,
    seed: rideCtx.seed,
    witnesses: rideCtx.witnesses,
    objectionsOpen: rideCtx.objectionsOpen,
    noShowAfterReceipt: settlement.escalation_reasons.includes("no_show_after_receipt"),
    initiator: rideCtx.initiator,
    tse: { keySingleSource: null },
    provenance: { exifTimeInWindow: exifInWindow, gpsNearRouteEnd: null },
    capacityOk: plan.capacityOk,
  };
  const checks = runChecks(input, config);
  const mode = effectiveReviewMode(config.review_mode, config.legal_gate_version, config.required_legal_gate);
  if (mode.downgraded) {
    await adminAlert(admin, "review_mode_downgraded", [
      `Prüfmodus ${config.review_mode} ist eingestellt, die rechtliche Freigabe fehlt. Belege laufen manuell.`,
    ]);
  }
  const extracting = mode.mode === "rules_and_ai" && config.ai_extraction_enabled && !!config.ai_provider;
  const routing = extracting
    ? { status: "extracting" as const, escalationReasons: [] }
    : routeReceipt({
      mode: mode.mode, checks, sharedFareCents, terms, rideId,
      sampledPct: config.rules_sample_pct, legalGateMet: !mode.downgraded, readSource: null,
    });
  // B.3 #4 to #6: a replacement or a late receipt always ends in escalated
  // (replaced_receipt / late_upload are hard checks); never an illegal move.
  let target: SettlementStatus = routing.status;
  if (target !== status && !canTransition(status, target)) target = "escalated";
  const recommendation = recommend({
    checks, sharedFareCents, terms, declaredKind: input.declared.kind,
    routeMedianCents: rideCtx.stats?.medianCents ?? null, ruleSetVersion: config.rule_set_version,
  });

  const patch: Record<string, unknown> = {
    trip_shape: tripShape,
    common_destination: body.common_destination,
    declared_total_cents: totalCents,
    declared_tip_cents: tipCents,
    declared_private_extra_cents: privateExtra,
    recommendation,
  };
  if (routing.escalationReasons.length) patch.add_escalation_reasons = routing.escalationReasons;
  if (replacement) {
    // B.3 #6: the objection window restarts with the next rider notice.
    Object.assign(patch, { rider_notified_at: null, amount_notified_at: null, shown_amount_cents: null, objection_deadline: null, settle_due_at: null });
  }
  if (target === "approved" && routing.status === "approved" && routing.decision) {
    Object.assign(patch, {
      approved_total_cents: totalCents,
      approved_tip_cents: tipCents,
      approved_private_extra_cents: privateExtra,
      approved_amount_cents: sharedFareCents,
      counted_amount_cents: plan.countedFareCents,
      final_seat_share_cents: plan.seatShareCents,
      decision: routing.decision,
      decided_by_kind: routing.decidedByKind ?? "rules",
      decision_reason_code: routing.decision === "approve_capped" ? "above_cap" : "as_read",
      decided_at: new Date().toISOString(),
    });
  }
  const snapshot = JSON.parse(JSON.stringify(input));
  const snapshotSha = await sha256Hex(new TextEncoder().encode(JSON.stringify(snapshot)));
  const { data: submitted, error: submitError } = await admin.rpc("settlement_submit_receipts", {
    p_ride: rideId,
    p_user: user.id,
    p_expected_version: settlement.version,
    p_from: [status],
    p_receipts: rows,
    p_review: {
      checks,
      recommendation: recommendation.decision,
      recommended_amount_cents: recommendation.amount_cents,
      decided_by: target === "approved" ? "rules" : null,
      input_snapshot: snapshot,
      input_sha256: snapshotSha,
      rule_set_version: config.rule_set_version,
    },
    p_to: target,
    p_patch: patch,
  });
  if (submitError) {
    if (/settlement_submit_refused/.test(submitError.message)) {
      throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");
    }
    throw new Error(`settlement_submit_receipts failed: ${submitError.message}`);
  }
  const outcome = submitted as { applied: boolean; reason?: string; receipt_ids?: string[]; status?: string; notice_generation?: number };
  const generation = outcome.notice_generation ?? null;
  if (!outcome.applied) {
    if (outcome.reason === "duplicate") {
      return json({ receipt_ids: outcome.receipt_ids ?? [], settlement_status: outcome.status, repeated: true });
    }
    if (outcome.reason === "not_initiator") {
      throw new ApiError("not_initiator", 403, "Nur wer die Fahrt organisiert, kann den Beleg hochladen.");
    }
    throw new ApiError("settlement_not_open", 409, "Gerade kannst du keinen Beleg hochladen.");
  }

  // --- mails (E.4); the settlement is moved, a mail problem is only logged ---
  try {
    const initiator = (await emailsOf(admin, [user.id])).get(user.id);
    const heldRiders = bookings.filter((b) => HELD_PAYMENT_STATUSES.includes(b.payment_status));
    if (target === "escalated" || target === "extracting") {
      if (initiator?.email) {
        await enqueueEmail(admin, initiator.email, settlementTemplates.receipt_in_check_initiator(ctx.emailCtx, rideId), "receipt_in_check_initiator");
      }
      if (target === "escalated") {
        await notifyRidersPresent(admin, ctx.emailCtx, rideId, initiator?.name?.split(" ")[0] ?? "", bookings, generation);
      }
    } else {
      // Approved: settles at payout_due_at, or after the riders' window (48 h after their notice).
      const expectedDue = target !== "approved" ? null : heldRiders.length === 0
        ? group.payout_due_at
        : new Date(Math.max(new Date(group.payout_due_at).getTime(), Date.now() + config.objection_window_hours * 3_600_000)).toISOString();
      if (initiator?.email) {
        await enqueueEmail(admin, initiator.email, settlementTemplates.receipt_submitted_initiator(ctx.emailCtx, rideId, {
          totalCents, countedCents: plan.countedFareCents, payoutCents: plan.transferTotalCents,
          settleDateLabel: deadlineLabel(expectedDue),
        }), "receipt_submitted_initiator");
        if (target === "approved" && routing.status === "approved" && routing.decision === "approve_capped") {
          await enqueueEmail(admin, initiator.email, settlementTemplates.settlement_capped_initiator(ctx.emailCtx, rideId, terms.rCapCents),
            "settlement_capped_initiator");
        }
      }
      await notifyRidersFigures(admin, ctx.emailCtx, rideId, plan, {
        kind: "receipt", totalCents, sharedCents: sharedFareCents, rCapCents: terms.rCapCents, bookings,
        objectionDeadline: null, generation,
        rulesVersion: terms.rulesVersion, bufferPct: terms.bufferPct, rMaxCents: terms.rMaxCents ?? null,
        feePct: terms.feePct,
      });
    }
    if (exactSha) {
      await adminAlert(admin, "duplicate_found", [
        `Eine Belegdatei für ${ctx.routeName} (${ctx.emailCtx.departureLabel}) wurde schon bei einer anderen Fahrt eingereicht.`,
        "Die frühere Fahrt prüfen (G.6).",
      ], rideId);
    }
  } catch (err) {
    console.error("submit-receipt: notifications failed", { ride: rideId, error: (err as Error).message });
  }
  if (target === "approved") {
    const { error: dueError } = await admin.rpc("settlement_refresh_due", { p_ride: rideId });
    if (dueError) console.error("settlement_refresh_due failed", { ride: rideId, error: dueError.message });
  }

  const fresh = await loadSettlement(admin, rideId);
  return json({
    receipt_ids: outcome.receipt_ids ?? [],
    settlement_status: fresh?.status ?? target,
    objection_deadline: fresh?.objection_deadline ?? null,
    settle_due_at: fresh?.settle_due_at ?? null,
    preview: {
      shared_amount_cents: plan.countedFareCents,
      seat_share_cents: plan.seatShareCents,
      expected_payout_cents: plan.transferTotalCents,
      label: "voraussichtlich",
    },
  });
}));
