// The admin review card of a receipt ride (spec E.1 admin-list-settlements,
// review-receipt). Before the blind read the card holds NO declared values,
// NO checks and NO recommendation (G.1 layer 7: the reader must not be
// anchored by the initiator's numbers); afterwards it holds everything.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import {
  type CheckInput,
  type CheckResult,
  effectiveReviewMode,
  type ReceiptRead,
  recommend,
  rideWindowDates,
  runChecks,
  type SettlementConfig,
} from "./settlement.ts";
import {
  heldBookings,
  initiatorPersons,
  previewPlan,
  type ReceiptGroup,
  type SettlementRow,
  termsOf,
} from "./settlement-io.ts";
import { initiatorSignals, rideCheckContext, tariffPeriod } from "./settlement-flow.ts";

/** Amendment 20: window of the initiator's above-cap history on the card. */
export const ABOVE_CAP_HISTORY_DAYS = 180;

/**
 * Earlier above-cap decisions of this initiator (other rides, decided within
 * ABOVE_CAP_HISTORY_DAYS): settlements whose counted fare exceeded the cap.
 * Null when the lookup fails (the card still renders).
 */
export async function initiatorAboveCapCount(
  admin: SupabaseClient,
  initiatorId: string,
  excludeRideId: string,
  now: Date = new Date(),
): Promise<number | null> {
  const { data: rides, error } = await admin.from("ride_groups").select("id").eq("initiator_id", initiatorId)
    .neq("id", excludeRideId);
  if (error) return null;
  const ids = ((rides ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (ids.length === 0) return 0;
  const since = new Date(now.getTime() - ABOVE_CAP_HISTORY_DAYS * 86_400_000).toISOString();
  const { data, error: sError } = await admin.from("ride_settlements").select("counted_amount_cents, r_cap_cents")
    .in("ride_group_id", ids).gte("decided_at", since);
  if (sError) return null;
  return ((data ?? []) as Array<{ counted_amount_cents: number | null; r_cap_cents: number }>)
    .filter((r) => (r.counted_amount_cents ?? 0) > r.r_cap_cents).length;
}

/** D2 fields of the card both variants carry (rules version, R_max, range). */
export function rulesFields(
  terms: { rulesVersion: number; rMaxCents: number | null },
  group: { fare_range_low_cents?: number | null; fare_range_high_cents?: number | null },
): Record<string, unknown> {
  const v2 = terms.rulesVersion === 2;
  return {
    rules_version: terms.rulesVersion,
    r_max_cents: v2 ? terms.rMaxCents : null,
    fare_range_low_cents: v2 ? group.fare_range_low_cents ?? null : null,
    fare_range_high_cents: v2 ? group.fare_range_high_cents ?? null : null,
  };
}

/** Per-booking top-up preview of a plan (v2, only bookings with a top-up). */
export function topupsPreviewOf(
  plan: { bookings: Array<{ id: string; topup_cents?: number; topup_share_cents?: number; topup_fee_cents?: number }> },
  bookings: Array<{ payment_id: string; num_persons: number }>,
): Array<{ payment_id: string; persons: number; amount_cents: number; share_cents: number; fee_cents: number }> {
  return plan.bookings.filter((b) => (b.topup_cents ?? 0) > 0).map((b) => ({
    payment_id: b.id,
    persons: bookings.find((x) => x.payment_id === b.id)?.num_persons ?? 0,
    amount_cents: b.topup_cents ?? 0,
    share_cents: b.topup_share_cents ?? 0,
    fee_cents: b.topup_fee_cents ?? 0,
  }));
}

export interface ReceiptRow {
  id: string;
  cab_index: number;
  status: string;
  uploaded_at: string;
  sha256: string;
  phash: string | number | null;
  storage_path: string | null;
  declared_kind: string;
  declared_total_cents: number;
  declared_tip_cents: number;
  declared_receipt_date: string;
  declared_taxi_number: string | null;
  exif_time_in_window: boolean | null;
  gps_present: boolean | null;
  c2pa_status: string | null;
  capture_source: string | null;
  tse_public_key_hash: string | null;
  image_deleted_at: string | null;
}

export interface BlindReadRow {
  id: string;
  receipt_id: string;
  amount_total_cents: number | null;
  tip_cents: number | null;
  receipt_datetime: string | null;
  trip_start_at: string | null;
  trip_end_at: string | null;
  taxi_number: string | null;
  company: string | null;
  receipt_kind: string | null;
  tse: { serial?: string | null; tx_number?: string | null; public_key_hash?: string | null; start?: string | null; end?: string | null } | null;
  note: string | null;
  decided_by_user: string | null;
  created_at: string;
}

export async function activeReceipts(admin: SupabaseClient, rideId: string): Promise<ReceiptRow[]> {
  const { data, error } = await admin.from("receipts").select("*").eq("ride_group_id", rideId).eq("status", "active")
    .order("cab_index");
  if (error) throw new Error(`receipts read failed: ${error.message}`);
  return (data ?? []) as ReceiptRow[];
}

/** Latest blind read per active receipt. */
export async function blindReads(admin: SupabaseClient, rideId: string, receiptIds: string[]): Promise<Map<string, BlindReadRow>> {
  if (receiptIds.length === 0) return new Map();
  const { data, error } = await admin.from("receipt_reviews")
    .select("id, receipt_id, amount_total_cents, tip_cents, receipt_datetime, trip_start_at, trip_end_at, taxi_number, company, receipt_kind, tse, note, decided_by_user, created_at")
    .eq("ride_group_id", rideId).eq("kind", "blind_read").in("receipt_id", receiptIds)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`receipt_reviews read failed: ${error.message}`);
  const map = new Map<string, BlindReadRow>();
  for (const row of (data ?? []) as BlindReadRow[]) if (!map.has(row.receipt_id)) map.set(row.receipt_id, row);
  return map;
}

/** Every active receipt has a blind read (nothing to read without receipts). */
export function blindReadDone(receipts: ReceiptRow[], reads: Map<string, BlindReadRow>): boolean {
  return receipts.every((r) => reads.has(r.id));
}

/** The combined read of a submission (both cabs), or null while one is missing. */
export function combinedRead(receipts: ReceiptRow[], reads: Map<string, BlindReadRow>): ReceiptRead | null {
  if (receipts.length === 0 || !blindReadDone(receipts, reads)) return null;
  const rows = receipts.map((r) => reads.get(r.id)!);
  if (rows.some((r) => r.note === "unreadable")) return { source: "blind_read", unreadable: true };
  const amounts = rows.map((r) => r.amount_total_cents);
  const first = rows[0];
  return {
    source: "blind_read",
    unreadable: false,
    amountTotalCents: amounts.every((a) => a != null) ? amounts.reduce((s, a) => s + (a as number), 0) : null,
    tipCents: rows.every((r) => r.tip_cents != null) ? rows.reduce((s, r) => s + (r.tip_cents as number), 0) : null,
    receiptDatetime: first.receipt_datetime,
    tse: first.tse ? { start: first.tse.start ?? null, end: first.tse.end ?? null } : null,
  };
}

/** The CheckInput the rules stored at submit (receipt_reviews kind rules), newest first. */
export async function storedCheckInput(admin: SupabaseClient, rideId: string): Promise<CheckInput | null> {
  const { data } = await admin.from("receipt_reviews").select("input_snapshot")
    .eq("ride_group_id", rideId).eq("kind", "rules").order("created_at", { ascending: false }).limit(1).maybeSingle();
  return ((data as { input_snapshot?: CheckInput } | null)?.input_snapshot ?? null) as CheckInput | null;
}

/** Declared shared fare F of the current submission. */
export function declaredShared(settlement: SettlementRow): number | null {
  if (settlement.declared_total_cents == null) return null;
  return settlement.declared_total_cents - (settlement.declared_tip_cents ?? 0) - (settlement.declared_private_extra_cents ?? 0);
}

/**
 * G.2 again with what is known now: the stored submit input plus the blind
 * read, duplicate findings, current witnesses, objections and initiator.
 */
export async function recheck(
  admin: SupabaseClient,
  group: ReceiptGroup,
  settlement: SettlementRow,
  config: SettlementConfig,
  extra: { read: ReceiptRead | null; duplicateContent?: boolean | null; tseKeySingleSource?: boolean | null },
): Promise<{ checks: CheckResult[]; input: CheckInput } | null> {
  const stored = await storedCheckInput(admin, group.id);
  const F = declaredShared(settlement);
  if (!stored || F == null) return null;
  const ctx = await rideCheckContext(admin, group, settlement, F);
  const input: CheckInput = {
    ...stored,
    read: extra.read,
    duplicates: {
      ...(stored.duplicates ?? {}),
      ...(extra.duplicateContent != null ? { content: extra.duplicateContent } : {}),
    },
    witnesses: ctx.witnesses,
    objectionsOpen: ctx.objectionsOpen,
    initiator: ctx.initiator,
    noShowAfterReceipt: settlement.escalation_reasons.includes("no_show_after_receipt"),
    tse: extra.tseKeySingleSource != null ? { keySingleSource: extra.tseKeySingleSource } : stored.tse,
  };
  return { checks: runChecks(input, config), input };
}

/**
 * The card. `full` = false: only what a blind reader may see (ride facts,
 * receipt ids, deadlines). The caller decides `full` (blind read done, or
 * not manual mode).
 */
export async function settlementCard(
  admin: SupabaseClient,
  group: ReceiptGroup & { routes?: unknown },
  routeName: string,
  durationMin: number,
  settlement: SettlementRow,
  config: SettlementConfig,
): Promise<Record<string, unknown>> {
  const receipts = await activeReceipts(admin, group.id);
  const reads = await blindReads(admin, group.id, receipts.map((r) => r.id));
  const mode = effectiveReviewMode(config.review_mode, config.legal_gate_version, config.required_legal_gate).mode;
  const blindRequired = mode === "manual" && receipts.length > 0 && !blindReadDone(receipts, reads);
  const terms = termsOf(settlement, group);
  const { data: stats } = await admin.from("route_fare_stats").select("n, median_cents, mad_cents, p25_cents, p90_cents")
    .eq("route_id", group.route_id).eq("direction", group.direction).eq("vehicle_class", group.vehicle_class)
    .eq("tariff_period", tariffPeriod(settlement.effective_departure_at)).maybeSingle();

  const base: Record<string, unknown> = {
    ride_group_id: group.id,
    route: routeName,
    direction: group.direction,
    departure_at: group.departure_at,
    effective_departure_at: settlement.effective_departure_at,
    window_dates: rideWindowDates(settlement.effective_departure_at, durationMin),
    duration_min: durationMin,
    seats_total: settlement.seats_total,
    vehicle_class: group.vehicle_class,
    richtpreis_cents: settlement.richtpreis_cents,
    r_cap_cents: settlement.r_cap_cents,
    fare_low_cents: settlement.fare_low_cents,
    quoted_fare_cents: settlement.quoted_fare_cents ?? group.quoted_fare_cents,
    route_stats: stats ?? null,
    status: settlement.status,
    version: settlement.version,
    receipt_due_at: settlement.receipt_due_at,
    objection_deadline: settlement.objection_deadline,
    settle_due_at: settlement.settle_due_at,
    hold_backstop_at: settlement.hold_backstop_at,
    receipts: receipts.map((r) => ({
      id: r.id, cab_index: r.cab_index, uploaded_at: r.uploaded_at,
      has_image: !!r.storage_path && !r.image_deleted_at, blind_read_done: reads.has(r.id),
    })),
    blind_read_required: blindRequired,
    review_mode: mode,
    ...rulesFields(terms, group),
  };
  if (blindRequired) return base;

  // ----- full card -----
  const F = declaredShared(settlement);
  const [attestations, objections, disputes, signals, bookings, persons, aboveCap] = await Promise.all([
    admin.from("rider_attestations").select("*").eq("ride_group_id", group.id),
    admin.from("receipt_objections").select("*").eq("ride_group_id", group.id).order("created_at"),
    admin.from("disputes").select("id, raised_by, reason, status, created_at").eq("ride_group_id", group.id),
    initiatorSignals(admin, group.initiator_id, group.id).catch(() => null),
    heldBookings(admin, group.id),
    initiatorPersons(admin, group.id, group.initiator_id),
    terms.rulesVersion === 2
      ? initiatorAboveCapCount(admin, group.initiator_id, group.id).catch(() => null)
      : Promise.resolve(null),
  ]);
  const similar: unknown[] = [];
  const tseReputation: unknown[] = [];
  for (const r of receipts) {
    if (r.phash == null) continue; // cleared after phash_lookback_days (H.4)
    const { data } = await admin.rpc("find_similar_receipts", {
      p_phash: String(r.phash), p_sha: r.sha256, p_exclude_ride: group.id,
      p_max_distance: config.phash_max_distance,
      p_since: new Date(Date.now() - config.phash_lookback_days * 86_400_000).toISOString(),
    });
    for (const s of (data ?? []) as unknown[]) similar.push({ receipt_id: r.id, ...(s as Record<string, unknown>) });
    if (r.tse_public_key_hash) {
      const { data: rep } = await admin.rpc("tse_key_reputation", { p_key_hash: r.tse_public_key_hash });
      tseReputation.push({ receipt_id: r.id, ...(((rep ?? []) as Record<string, unknown>[])[0] ?? {}) });
    }
  }
  const read = combinedRead(receipts, reads);
  const rechecked = F != null && receipts.length > 0 ? await recheck(admin, group, settlement, config, { read }) : null;
  const checks = rechecked?.checks ?? null;
  const recommendation = checks && F != null
    ? recommend({
      checks, sharedFareCents: F, terms, declaredKind: receipts[0].declared_kind as CheckInput["declared"]["kind"],
      routeMedianCents: (stats as { median_cents?: number | null } | null)?.median_cents ?? null,
      ruleSetVersion: config.rule_set_version,
    })
    : settlement.recommendation;
  const preview = F != null && F > 0
    ? previewPlan(terms, persons, F, bookings, settlement.hold_started_at != null)
    : null;

  return {
    ...base,
    trip_shape: settlement.trip_shape,
    common_destination: settlement.common_destination,
    declared_total_cents: settlement.declared_total_cents,
    declared_tip_cents: settlement.declared_tip_cents,
    declared_private_extra_cents: settlement.declared_private_extra_cents,
    declared_shared_cents: F,
    no_receipt_declared_reason: settlement.no_receipt_declared_reason,
    escalation_reasons: settlement.escalation_reasons,
    receipts: receipts.map((r) => ({
      id: r.id, cab_index: r.cab_index, uploaded_at: r.uploaded_at,
      has_image: !!r.storage_path && !r.image_deleted_at,
      declared_kind: r.declared_kind, declared_total_cents: r.declared_total_cents, declared_tip_cents: r.declared_tip_cents,
      declared_receipt_date: r.declared_receipt_date, declared_taxi_number: r.declared_taxi_number,
      exif_time_in_window: r.exif_time_in_window, gps_present: r.gps_present, c2pa_status: r.c2pa_status,
      capture_source: r.capture_source, blind_read: reads.get(r.id) ?? null,
    })),
    checks,
    recommendation,
    similar_receipts: similar,
    tse_key_reputation: tseReputation,
    attestations: attestations.data ?? [],
    objections: objections.data ?? [],
    disputes: disputes.data ?? [],
    initiator_id: group.initiator_id,
    initiator_signals: signals,
    riders: bookings.map((b) => ({
      user_id: b.user_id, membership_id: b.membership_id, payment_id: b.payment_id, kind: b.kind,
      persons: b.num_persons, payment_status: b.payment_status, amount_cents: b.amount_cents, resold_persons: b.resold_persons,
    })),
    initiator_above_cap_180d: aboveCap,
    topups_preview: terms.rulesVersion === 2 && preview && preview.countedFareCents > terms.rCapCents
      ? topupsPreviewOf(preview, bookings)
      : null,
    preview: preview
      ? {
        label: "voraussichtlich",
        counted_cents: preview.countedFareCents,
        seat_share_cents: preview.seatShareCents,
        transfer_total_cents: preview.transferTotalCents,
        capacity_ok: preview.capacityOk,
        bookings: preview.bookings,
      }
      : null,
    decision: settlement.decision,
    decided_by_kind: settlement.decided_by_kind,
    approved_amount_cents: settlement.approved_amount_cents,
    counted_amount_cents: settlement.counted_amount_cents,
    shown_amount_cents: settlement.shown_amount_cents,
    rider_notified_at: settlement.rider_notified_at,
  };
}
