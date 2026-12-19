// Database side of the receipt settlement (Beleg-Abrechnung) for the edge
// functions: config, the one transition RPC, terms, witnesses, rider and
// admin notices. The money math and every rule live in the pure
// ./settlement.ts; this module only reads, writes and mails.
//
// Fixed-price rides never get here: every caller checks
// settlement_model = 'receipt' first (dark launch).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { ApiError } from "./http.ts";
import { cfg, siteUrl } from "./config.ts";
import {
  departureLabel,
  enqueueEmail,
  type RideEmailContext,
  type SettlementAlertKind,
  settlementTemplates,
} from "./emails.ts";
import { SETTLEMENT_NOTICE_TTL_MINUTES } from "./email-queue.ts";
import { sharePersonsOf } from "./pricing.ts";
import {
  parseSettlementConfig,
  planRideSettlement,
  type RideSettlementPlan,
  type SettlementConfig,
  type SettlementStatus,
  type SettlementTerms,
  settlementTerms,
  rulesVersionOf,
  VOIDABLE_STATUSES,
} from "./settlement.ts";
import type { GroupContext } from "./rides.ts";
import { type TopupInfo, topupLimitsOf } from "./settlement-copy.ts";

/** Payment statuses whose money is still on the platform account (money.ts HELD_STATUSES). */
export const HELD_PAYMENT_STATUSES = ["paid", "retained", "transfer_failed"];

// ---------------------------------------------------------------------------
// Config (D.4), cached per isolate for 60 s
// ---------------------------------------------------------------------------

let configCache: { at: number; value: SettlementConfig } | null = null;

/**
 * settlement_config as typed values. A read error falls back to the code
 * defaults, which are the safest values (model off, manual review).
 */
export async function loadSettlementConfig(admin: SupabaseClient, maxAgeMs = 60_000): Promise<SettlementConfig> {
  if (configCache && Date.now() - configCache.at < maxAgeMs) return configCache.value;
  const { data, error } = await admin.from("settlement_config").select("key, value");
  if (error) {
    console.error("settlement_config read failed, using safe defaults", { error: error.message });
    return parseSettlementConfig([]);
  }
  const value = parseSettlementConfig(data as Array<{ key: string; value: unknown }>);
  configCache = { at: Date.now(), value };
  return value;
}

/** Forget the cached config (set-settlement-config). */
export function resetSettlementConfigCache(): void {
  configCache = null;
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface SettlementRow {
  ride_group_id: string;
  status: SettlementStatus;
  richtpreis_cents: number;
  seats_total: number;
  seat_cap_cents: number;
  r_cap_cents: number;
  /** democratic settlement: rules version frozen per ride (1 = cap, 2 = top-up); absent on old rows = 1 */
  rules_version?: number | null;
  r_max_cents?: number | null;
  topup_total_cents?: number | null;
  topups_open_until?: string | null;
  topups_done_at?: string | null;
  fare_low_cents: number | null;
  quoted_fare_cents: number | null;
  effective_departure_at: string;
  receipt_due_at: string;
  trip_shape: "single_cab" | "two_cabs" | null;
  common_destination: boolean | null;
  declared_total_cents: number | null;
  declared_tip_cents: number | null;
  declared_private_extra_cents: number | null;
  no_receipt_declared_reason: string | null;
  receipts_count: number;
  submitted_at: string | null;
  rider_notified_at: string | null;
  amount_notified_at: string | null;
  shown_amount_cents: number | null;
  notice_generation?: number;
  objection_deadline: string | null;
  settle_due_at: string | null;
  hold_started_at: string | null;
  hold_backstop_at: string | null;
  escalation_reasons: string[];
  recommendation: Record<string, unknown> | null;
  approved_total_cents: number | null;
  approved_tip_cents: number;
  approved_private_extra_cents: number;
  approved_amount_cents: number | null;
  counted_amount_cents: number | null;
  final_seat_share_cents: number | null;
  decision: string | null;
  decided_by_kind: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_reason_code: string | null;
  execution_started_at: string | null;
  refunds_done_at: string | null;
  transfers_done_at: string | null;
  settled_at: string | null;
  version: number;
}

/** The settlement columns of ride_groups (loadGroup selects *). */
export interface ReceiptGroupFields {
  settlement_model: "fixed" | "receipt";
  richtpreis_cents: number | null;
  fee_pct: number;
  buffer_pct: number;
  seat_cap_cents: number | null;
  vehicle_class: "standard" | "large";
  quoted_fare_cents: number | null;
  quoted_at: string | null;
  /** democratic settlement (frozen per ride; absent = version 1) */
  settlement_rules_version?: number | null;
  topup_max_pct?: number | null;
  topup_min_cents?: number | null;
  fare_range_low_cents?: number | null;
  fare_range_high_cents?: number | null;
  /** AGB version when the ride was created (frozen; AGB § 15 Abs. 2). Absent before 20261220120000. */
  terms_version?: string | null;
  created_at?: string;
}

export type ReceiptGroup = GroupContext["group"] & ReceiptGroupFields;

/** The ride with its settlement columns and the route duration (minutes). */
export function receiptGroup(ctx: GroupContext): { group: ReceiptGroup; durationMin: number } {
  const group = ctx.group as ReceiptGroup;
  const route = (ctx.group as unknown as { routes?: { duration_min?: number | null } }).routes;
  return { group, durationMin: Math.max(0, Math.round(Number(route?.duration_min ?? 0))) };
}

export function isReceiptRide(group: { settlement_model?: string | null }): boolean {
  return group.settlement_model === "receipt";
}

export async function loadSettlement(admin: SupabaseClient, rideId: string): Promise<SettlementRow | null> {
  const { data, error } = await admin.from("ride_settlements").select("*").eq("ride_group_id", rideId).maybeSingle();
  if (error) throw new Error(`ride_settlements read failed: ${error.message}`);
  return (data as SettlementRow | null) ?? null;
}

/** Terms frozen on the ride (A.2), from the settlement row and the ride. */
export function termsOf(
  settlement: SettlementRow,
  group: Pick<ReceiptGroupFields, "fee_pct" | "buffer_pct"> & Partial<ReceiptGroupFields>,
): SettlementTerms {
  // The version is frozen on the settlement row (and the ride); rows from before
  // the democratic settlement have none and are version 1.
  const rulesVersion = rulesVersionOf(settlement.rules_version ?? group.settlement_rules_version);
  const terms = settlementTerms(settlement.richtpreis_cents, settlement.seats_total, group.fee_pct, group.buffer_pct, {
    rulesVersion,
    topupMaxPct: group.topup_max_pct ?? undefined,
    topupMinCents: group.topup_min_cents ?? undefined,
  });
  // The frozen values win over a recomputation (they are what riders paid against).
  return {
    ...terms,
    rCapCents: settlement.r_cap_cents,
    seatCapCents: settlement.seat_cap_cents,
    rMaxCents: rulesVersion === 2 ? settlement.r_max_cents ?? terms.rMaxCents : null,
  };
}

/**
 * Puffergrenze and Höchstbetrag der Nachzahlung of a booking of `persons`
 * for the rider mails (AGB § 5 Abs. 8, § 8 Abs. 1), from the terms frozen on
 * the ride row (loadGroup selects *), computed like join-ride does for the
 * Checkout. null for fixed and version 1 rides (no top-up). undefined when a
 * version 2 row cannot be read: the mail then names the limits without
 * numbers, it never fails over them.
 */
export function rideTopupLimits(
  group: Partial<ReceiptGroupFields> & { seats_total?: number | null; seat_price_cents?: number | null },
  persons: number | null | undefined,
): TopupInfo {
  if (!isReceiptRide(group)) return null;
  try {
    if (rulesVersionOf(group.settlement_rules_version ?? 1) !== 2) return null;
    if (!group.richtpreis_cents || !group.seat_cap_cents || !group.seat_price_cents || !group.seats_total || !persons) {
      return undefined;
    }
    const terms = settlementTerms(Number(group.richtpreis_cents), Number(group.seats_total), Number(group.fee_pct ?? 15),
      Number(group.buffer_pct), {
        rulesVersion: 2,
        topupMaxPct: group.topup_max_pct ?? undefined,
        topupMinCents: group.topup_min_cents ?? undefined,
      });
    const limits = topupLimitsOf(
      { ...terms, seatShareCents: Number(group.seat_price_cents), seatCapCents: Number(group.seat_cap_cents) },
      Number(persons),
    );
    return limits ?? undefined;
  } catch (err) {
    console.warn("rideTopupLimits: terms not readable, mail without top-up numbers", { error: (err as Error).message });
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// The one writer of ride_settlements.status (B.3)
// ---------------------------------------------------------------------------

export interface TransitionResult {
  applied: boolean;
  reason?: string;
  from?: SettlementStatus;
  status?: SettlementStatus;
  version?: number;
  /** E.5: generation of the rider notices after this transition */
  notice_generation?: number;
  /** with reason 'ride_status_mismatch' */
  ride_status?: string;
}

export type ActorKind = "initiator" | "rider" | "admin" | "rules" | "ai" | "cron" | "system" | "backstop";

export async function transition(
  admin: SupabaseClient,
  rideId: string,
  from: readonly SettlementStatus[],
  to: SettlementStatus,
  patch: Record<string, unknown> = {},
  actor: { kind: ActorKind; id?: string | null } = { kind: "system" },
  expectedVersion: number | null = null,
  /** 'void' only: the ride must still be in one of these statuses (checked under the ride lock) */
  rideStatuses: readonly string[] | null = null,
): Promise<TransitionResult> {
  const { data, error } = await admin.rpc("settlement_transition", {
    p_ride: rideId,
    p_from: from,
    p_to: to,
    p_patch: patch,
    p_actor_kind: actor.kind,
    p_actor_id: actor.id ?? null,
    p_expected_version: expectedVersion,
    ...(rideStatuses ? { p_ride_statuses: rideStatuses } : {}),
  });
  if (error) throw new Error(`settlement_transition ${from.join("|")} -> ${to} failed: ${error.message}`);
  return data as TransitionResult;
}

/**
 * B.3 #2 lazily: a pending_ride settlement opens once the ride departed and is
 * locked (submit-receipt, declare-no-receipt, attest-ride; cron-settlement
 * does the same every 10 minutes). Returns the current row.
 */
export async function openIfDeparted(admin: SupabaseClient, settlement: SettlementRow): Promise<SettlementRow> {
  if (settlement.status !== "pending_ride") return settlement;
  const result = await transition(admin, settlement.ride_group_id, ["pending_ride"], "awaiting_receipt", {}, { kind: "system" });
  if (!result.applied && result.reason !== "status_mismatch") return settlement;
  return (await loadSettlement(admin, settlement.ride_group_id)) ?? settlement;
}

/**
 * B.5: void the settlement BEFORE a receipt ride is dissolved, so a dissolve
 * can never race an execution. Fixed rides and rides without a settlement row
 * pass through. Throws settlement_locked once money moves.
 */
export interface VoidOptions {
  /**
   * The ride statuses the caller is about to dissolve from. A ride that left
   * them (a takeover landed in between) keeps its settlement: 'ride_moved'.
   * 'cancelled' is always accepted (a retry finishing a dissolve).
   */
  rideStatuses?: readonly string[];
  /** Admin actions (B.5): the loser of two concurrent decisions gets version_conflict. */
  expectedVersion?: number | null;
}

export async function voidSettlementFirst(
  admin: SupabaseClient,
  rideId: string,
  actor: { kind: ActorKind; id?: string | null },
  opts: VoidOptions = {},
): Promise<"voided" | "already_void" | "no_settlement" | "ride_moved"> {
  const rideStatuses = opts.rideStatuses ? [...new Set([...opts.rideStatuses, "cancelled"])] : null;
  const result = await transition(admin, rideId, VOIDABLE_STATUSES, "void", {}, actor, opts.expectedVersion ?? null, rideStatuses);
  if (result.applied) return "voided";
  if (result.reason === "not_found") return "no_settlement";
  if (result.reason === "unchanged") return "already_void";
  if (result.reason === "ride_status_mismatch") return "ride_moved";
  if (result.reason === "version_conflict") {
    throw new ApiError("version_conflict", 409, "Jemand hat den Fall gerade bearbeitet. Wir haben ihn neu geladen.");
  }
  // settlement_executing, or status_mismatch from executing/settled
  throw new ApiError("settlement_locked", 409, "Die Abrechnung läuft schon und kann nicht mehr geändert werden.");
}

// ---------------------------------------------------------------------------
// Terms (H.3)
// ---------------------------------------------------------------------------

export async function hasAcceptedTerms(admin: SupabaseClient, userId: string, version: string): Promise<boolean> {
  const { data, error } = await admin
    .from("terms_acceptances")
    .select("version")
    .eq("user_id", userId)
    .eq("version", version)
    .maybeSingle();
  if (error) throw new Error(`terms_acceptances read failed: ${error.message}`);
  return !!data;
}

/**
 * Pure rule of public.has_accepted_ride_terms (20261220120000_terms_per_ride):
 * for a ride, the terms that apply to it count (AGB § 15 Abs. 2, 3), not only
 * the current ones. Accepted: the ride's version, the current version, or any
 * acceptance after the ride was created (whoever takes a ride over accepts the
 * then current version, § 8 Abs. 4).
 */
export function rideTermsAccepted(
  acceptances: { version: string; accepted_at: string }[],
  ride: { terms_version?: string | null; created_at?: string | null },
  currentVersion: string,
): boolean {
  const rideVersion = ride.terms_version ?? currentVersion;
  const createdAt = ride.created_at ? Date.parse(ride.created_at) : NaN;
  return acceptances.some((a) =>
    a.version === rideVersion || a.version === currentVersion ||
    (Number.isFinite(createdAt) && Date.parse(a.accepted_at) >= createdAt)
  );
}

/** Receipt upload and "no receipt" (P7): has the user accepted the terms that apply to this ride? */
export async function hasAcceptedRideTerms(
  admin: SupabaseClient,
  userId: string,
  ride: { terms_version?: string | null; created_at?: string | null },
  currentVersion: string,
): Promise<boolean> {
  const { data, error } = await admin.from("terms_acceptances").select("version, accepted_at").eq("user_id", userId);
  if (error) throw new Error(`terms_acceptances read failed: ${error.message}`);
  return rideTermsAccepted((data ?? []) as { version: string; accepted_at: string }[], ride, currentVersion);
}

export type TermsSource = "signup" | "terms_gate" | "checkout" | "takeover" | "create_ride";

/** Server-side proof of acceptance (H.3). A repeat keeps the first row. */
export async function recordTermsAcceptance(admin: SupabaseClient, userId: string, version: string, source: TermsSource): Promise<void> {
  const { error } = await admin
    .from("terms_acceptances")
    .upsert({ user_id: userId, version, source }, { onConflict: "user_id,version", ignoreDuplicates: true });
  if (error) throw new Error(`terms_acceptances insert failed: ${error.message}`);
}

/**
 * create-ride / takeover-initiator of a receipt ride: the caller must have
 * accepted the current terms (a row, or `accepted_terms_version` sent now with
 * the checkbox) and the receipt duty.
 */
export async function requireReceiptTerms(
  admin: SupabaseClient,
  userId: string,
  config: SettlementConfig,
  body: { accepted_terms_version?: unknown; receipt_duty_accepted?: unknown },
  source: TermsSource,
): Promise<void> {
  const version = config.terms_version_receipt;
  if (body.receipt_duty_accepted !== true) {
    throw new ApiError("receipt_duty_required", 400, "Bitte bestätige, dass du eine Quittung vom Taxameter verlangst.");
  }
  if (await hasAcceptedTerms(admin, userId, version)) return;
  if (body.accepted_terms_version === version) {
    await recordTermsAcceptance(admin, userId, version, source);
    return;
  }
  throw new ApiError("terms_update_required", 409, "Unsere AGB haben sich geändert. Bitte lies und bestätige sie, dann geht es weiter.");
}

// ---------------------------------------------------------------------------
// Riders, witnesses, linked accounts (G.4)
// ---------------------------------------------------------------------------

export interface HeldBookingRow {
  membership_id: string;
  payment_id: string;
  user_id: string;
  kind: "active" | "no_show" | "cancelled_late";
  num_persons: number;
  cancelled_at: string | null;
  payment_status: string;
  resold_persons: number;
  capacity: number;
  held_persons: number;
  unassigned_excess: number;
  amount_cents: number;
}

/** Held bookings of a ride (ride_resale_allocation) with the paid amounts. */
export async function heldBookings(admin: SupabaseClient, rideId: string): Promise<HeldBookingRow[]> {
  const { data, error } = await admin.rpc("ride_resale_allocation", { p_group: rideId });
  if (error) throw new Error(`ride_resale_allocation failed: ${error.message}`);
  const rows = (data ?? []) as Omit<HeldBookingRow, "amount_cents">[];
  if (rows.length === 0) return [];
  const { data: payments, error: payError } = await admin
    .from("payments")
    .select("id, amount_cents")
    .in("id", rows.map((r) => r.payment_id));
  if (payError) throw new Error(`payments read failed: ${payError.message}`);
  const amounts = new Map((payments ?? []).map((p: { id: string; amount_cents: number }) => [p.id, p.amount_cents]));
  return rows.map((r) => ({ ...r, amount_cents: amounts.get(r.payment_id) ?? 0 }));
}

/** Persons of the current initiator's own seat(s). */
export async function initiatorPersons(admin: SupabaseClient, rideId: string, initiatorId: string): Promise<number> {
  const { data } = await admin
    .from("memberships")
    .select("num_persons")
    .eq("ride_group_id", rideId)
    .eq("user_id", initiatorId)
    .eq("status", "active")
    .order("joined_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return Math.max(1, Number(data?.num_persons ?? 1));
}

/**
 * A.4 to A.6 preview for a shared fare: amounts per held booking. Labelled
 * "voraussichtlich" everywhere: prior manual refunds (X) are only known at
 * the freeze step in cron-payout.
 */
export function previewPlan(
  terms: SettlementTerms,
  persons: number,
  sharedFareCents: number,
  bookings: HeldBookingRow[],
  lateFromHold = false,
): RideSettlementPlan {
  return planRideSettlement({
    terms,
    initiatorPersons: Math.min(persons, terms.seats - 1),
    sharedFareCents,
    lateFromHold,
    bookings: bookings.map((b) => ({
      id: b.payment_id,
      persons: b.num_persons,
      kind: b.kind,
      cancelledAt: b.cancelled_at,
      paymentId: b.payment_id,
      amountCents: b.amount_cents,
    })),
  });
}

export interface WitnessFlags {
  /** rider membership active at departure (G.4) */
  witness: boolean;
  /** same card as the initiator, or >= 3 rides with this initiator in 90 days */
  linked: boolean;
  /** the rider's current membership status on this ride, or null */
  membershipStatus: string | null;
  /** the rider holds a held or retained payment on this ride */
  hasHeldPayment: boolean;
}

export async function witnessFlags(
  admin: SupabaseClient,
  group: { id: string; departure_at: string; initiator_id: string },
  userId: string,
): Promise<WitnessFlags> {
  const { data: memberships, error } = await admin
    .from("memberships")
    .select("id, status, role, joined_at")
    .eq("ride_group_id", group.id)
    .eq("user_id", userId)
    .eq("role", "rider")
    .order("joined_at", { ascending: false });
  if (error) throw new Error(`memberships read failed: ${error.message}`);
  const rows = (memberships ?? []) as Array<{ id: string; status: string; joined_at: string }>;
  const current = rows.find((m) => ["active", "no_show", "cancelled_late"].includes(m.status)) ?? rows[0] ?? null;
  if (!current) return { witness: false, linked: false, membershipStatus: null, hasHeldPayment: false };

  const { data: payment } = await admin
    .from("payments")
    .select("id, status")
    .eq("membership_id", current.id)
    .maybeSingle();
  const hasHeldPayment = HELD_PAYMENT_STATUSES.includes(payment?.status ?? "");
  // A no-show (marked after departure) or a cancelled seat was not in the cab.
  const witness = current.status === "active" && new Date(current.joined_at).getTime() <= new Date(group.departure_at).getTime();

  let linked = false;
  // The card fingerprint lives in payment_signals (service role only).
  const { data: signal } = payment?.id
    ? await admin.from("payment_signals").select("card_fingerprint").eq("payment_id", payment.id).maybeSingle()
    : { data: null };
  const fp = (signal as { card_fingerprint?: string | null } | null)?.card_fingerprint ?? null;
  if (fp) {
    const { count } = await admin
      .from("payment_signals")
      .select("payment_id", { count: "exact", head: true })
      .eq("user_id", group.initiator_id)
      .eq("card_fingerprint", fp);
    linked = (count ?? 0) > 0;
  }
  if (!linked) {
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const { data: rides } = await admin
      .from("ride_groups")
      .select("id")
      .eq("initiator_id", group.initiator_id)
      .gte("departure_at", since)
      .limit(500);
    const ids = (rides ?? []).map((r: { id: string }) => r.id);
    if (ids.length >= 3) {
      const { count } = await admin
        .from("memberships")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("role", "rider")
        .in("status", ["active", "no_show"])
        .in("ride_group_id", ids);
      linked = (count ?? 0) >= 3;
    }
  }
  return { witness, linked, membershipStatus: current.status, hasHeldPayment };
}

// ---------------------------------------------------------------------------
// Once-only markers (ride_group_events)
// ---------------------------------------------------------------------------

/** true when this call set the marker (the caller then sends), false when it existed. */
export async function markOnce(admin: SupabaseClient, rideId: string, event: string): Promise<boolean> {
  const { error } = await admin.from("ride_group_events").insert({ ride_group_id: rideId, event });
  if (!error) return true;
  if (error.code === "23505") return false;
  throw new Error(`ride_group_events insert failed: ${error.message}`);
}

/** Undo a marker after the mail could not be queued, so the next run retries. */
export async function unmark(admin: SupabaseClient, rideId: string, event: string): Promise<void> {
  await admin.from("ride_group_events").delete().eq("ride_group_id", rideId).eq("event", event);
}

// ---------------------------------------------------------------------------
// Mails
// ---------------------------------------------------------------------------

export function deadlineLabel(at: string | Date | null | undefined): string | null {
  if (!at) return null;
  return departureLabel(new Date(at).toISOString());
}

/** E-mail addresses by user id (profiles.email). */
export async function emailsOf(admin: SupabaseClient, userIds: string[]): Promise<Map<string, { email: string | null; name: string | null }>> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return new Map();
  const { data, error } = await admin.from("profiles").select("user_id, email, full_name").in("user_id", unique);
  if (error) console.error("profiles read failed (settlement mail)", { error: error.message });
  return new Map((data ?? []).map((p: { user_id: string; email: string | null; full_name: string | null }) =>
    [p.user_id, { email: p.email, name: p.full_name }]));
}

/**
 * The figures to every rider with a held payment (receipt_submitted_rider),
 * as a settlement notice (E.5): `kind` 'receipt' for the first notice of a
 * receipt, 'amount' after a decision. Only sent mails start the window.
 */
export async function notifyRidersFigures(
  admin: SupabaseClient,
  ctx: RideEmailContext,
  rideId: string,
  plan: RideSettlementPlan,
  input: {
    kind: "receipt" | "amount";
    totalCents: number | null;
    sharedCents: number;
    rCapCents: number;
    bookings: HeldBookingRow[];
    objectionDeadline: string | null;
    basis?: "receipt" | "no_receipt";
    /** false: an information mail without notice metadata (amount lowered, B.2) */
    asNotice?: boolean;
    /** ride_settlements.notice_generation the figures belong to */
    generation?: number | null;
    /** v2: rules version, buffer, R_max and the earliest charge date of top-ups */
    rulesVersion?: 1 | 2;
    bufferPct?: number;
    rMaxCents?: number | null;
    chargeDateLabel?: string | null;
    /** ride_groups.fee_pct (label of the fee line, AGB § 7 Abs. 7) */
    feePct?: number;
  },
): Promise<number> {
  const held = input.bookings.filter((b) => HELD_PAYMENT_STATUSES.includes(b.payment_status));
  const people = await emailsOf(admin, held.map((b) => b.user_id));
  let sent = 0;
  for (const b of held) {
    const to = people.get(b.user_id)?.email;
    const amounts = plan.bookings.find((p) => p.id === b.payment_id);
    if (!to || !amounts) continue;
    const mail = settlementTemplates.receipt_submitted_rider(ctx, rideId, {
      totalCents: input.totalCents,
      sharedCents: input.sharedCents,
      countedCents: plan.countedFareCents,
      rCapCents: input.rCapCents,
      shareCents: amounts.final_share_cents,
      feeCents: amounts.final_fee_cents,
      refundCents: amounts.settlement_refund_cents,
      deadlineLabel: deadlineLabel(input.objectionDeadline),
      witness: b.kind === "active",
      basis: input.basis,
      rulesVersion: input.rulesVersion,
      bufferPct: input.bufferPct,
      topupCents: amounts.topup_cents ?? 0,
      topupShareCents: amounts.topup_share_cents ?? 0,
      topupFeeCents: amounts.topup_fee_cents ?? 0,
      upfrontCents: b.amount_cents,
      rMaxCents: input.rMaxCents ?? null,
      chargeDateLabel: input.chargeDateLabel ?? null,
      sharePersons: sharePersonsOf(amounts.final_share_cents, plan.seatShareCents),
      feePct: input.feePct,
    });
    const v2 = input.rulesVersion === 2;
    await enqueueEmail(admin, to, mail, "receipt_submitted_rider", input.asNotice === false ? {} : {
      ttlMinutes: SETTLEMENT_NOTICE_TTL_MINUTES,
      notice: {
        ride_group_id: rideId, kind: input.kind, shown_amount_cents: plan.countedFareCents, generation: input.generation ?? null,
        // amendment 8: the top-up THIS rider was told (process-email-queue -> mark_topup_notice_sent)
        ...(v2 ? { payment_id: b.payment_id, topup_cents: amounts.topup_cents ?? 0 } : {}),
      },
    });
    sent++;
  }
  return sent;
}

/** receipt_present_rider (no figures): a notice of kind 'receipt' without an amount. */
export async function notifyRidersPresent(
  admin: SupabaseClient,
  ctx: RideEmailContext,
  rideId: string,
  initiatorName: string,
  bookings: HeldBookingRow[],
  generation: number | null = null,
): Promise<number> {
  const held = bookings.filter((b) => HELD_PAYMENT_STATUSES.includes(b.payment_status));
  const people = await emailsOf(admin, held.map((b) => b.user_id));
  let sent = 0;
  for (const b of held) {
    const to = people.get(b.user_id)?.email;
    if (!to) continue;
    await enqueueEmail(admin, to, settlementTemplates.receipt_present_rider(ctx, rideId, initiatorName, b.kind === "active"),
      "receipt_present_rider", {
        ttlMinutes: SETTLEMENT_NOTICE_TTL_MINUTES,
        notice: { ride_group_id: rideId, kind: "receipt", shown_amount_cents: null, generation },
      });
    sent++;
  }
  return sent;
}

/** Where admin alerts go (Vault key ADMIN_ALERT_EMAIL); null logs instead. */
export function adminAlertAddress(): string | null {
  const value = cfg("ADMIN_ALERT_EMAIL");
  return value && value.includes("@") ? value : null;
}

export function adminSettlementUrl(rideId?: string): string {
  return `${siteUrl()}/admin?tab=belege${rideId ? `&fahrt=${rideId}` : ""}`;
}

/** admin_settlement_urgent. Never throws: an alert must not undo the action that raised it. */
export async function adminAlert(
  admin: SupabaseClient,
  kind: SettlementAlertKind,
  lines: string[],
  rideId?: string,
): Promise<void> {
  try {
    const to = adminAlertAddress();
    if (!to) {
      console.warn("ADMIN_ALERT_EMAIL not configured, settlement alert only logged", { kind, rideId, lines });
      return;
    }
    await enqueueEmail(admin, to, settlementTemplates.admin_settlement_urgent(kind, lines, adminSettlementUrl(rideId)),
      `admin_settlement_${kind}`);
  } catch (err) {
    console.error("admin alert failed", { kind, rideId, error: (err as Error).message });
  }
}

/** settlement_events row for an action that is not a transition (codes and amounts only). */
export async function logSettlementEvent(
  admin: SupabaseClient,
  rideId: string,
  kind: "attestation" | "objection" | "correction" | "notice_sent" | "access_refused",
  actor: { kind: ActorKind; id?: string | null },
  payload: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin.from("settlement_events").insert({
    ride_group_id: rideId, kind, actor_kind: actor.kind, actor_id: actor.id ?? null, payload,
  });
  if (error) console.error("settlement_events insert failed", { rideId, kind, error: error.message });
}

/**
 * Separation of duties: an admin never reviews, decides or corrects a ride they
 * are on themselves (as initiator or with any membership). In manual review the
 * admin's decision is the only control, so such a case goes to another admin.
 * The refusal is logged in settlement_events.
 */
export async function requireNoConflictOfInterest(
  admin: SupabaseClient,
  adminId: string,
  rideId: string,
  initiatorId: string,
  action: string,
): Promise<void> {
  let involved = adminId === initiatorId;
  if (!involved) {
    const { data, error } = await admin.from("memberships").select("id")
      .eq("ride_group_id", rideId).eq("user_id", adminId).limit(1);
    if (error) throw new Error(`memberships read failed: ${error.message}`);
    involved = (data ?? []).length > 0;
  }
  if (!involved) return;
  await logSettlementEvent(admin, rideId, "access_refused", { kind: "admin", id: adminId },
    { reason: "conflict_of_interest", action });
  throw new ApiError("conflict_of_interest", 403, "Diese Fahrt betrifft dich selbst. Die Prüfung macht ein anderer Admin.");
}

/** Admin check for the admin endpoints (E.3). */
export async function requireAdmin(admin: SupabaseClient, userId: string): Promise<void> {
  const { data } = await admin.from("profiles").select("is_admin").eq("user_id", userId).maybeSingle();
  if (!data?.is_admin) throw new ApiError("forbidden", 403);
}

/** Parse a euro amount in cents from a request field. */
export function centsField(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) ? n : NaN;
}

/**
 * Who uploaded a storage object (storage.objects owner), or null. Storage
 * list() never returns the owner, so this reads it through a service-role RPC.
 */
export async function storageObjectOwner(admin: SupabaseClient, bucket: string, path: string): Promise<string | null> {
  const { data, error } = await admin.rpc("storage_object_owner", { p_bucket: bucket, p_name: path });
  if (error) throw new Error(`storage_object_owner failed: ${error.message}`);
  return typeof data === "string" && data ? data : null;
}

/**
 * A storage object by full path, or null. `owner` (the uploader's user id)
 * must match when given: storage policies let only the right person upload,
 * this re-checks it server-side. An object without an owner (written by the
 * service role) never counts as the caller's upload.
 */
export async function statStorageObject(
  admin: SupabaseClient,
  bucket: string,
  path: string,
  owner: string | null,
): Promise<{ name: string; size: number | null } | null> {
  const cut = path.lastIndexOf("/");
  const folder = path.slice(0, cut);
  const name = path.slice(cut + 1);
  const { data, error } = await admin.storage.from(bucket).list(folder, { search: name, limit: 10 });
  if (error) throw new Error(`storage list failed: ${error.message}`);
  const object = (data ?? []).find((o) => o.name === name) as
    | { name: string; metadata?: { size?: number } | null }
    | undefined;
  if (!object) return null;
  if (owner && (await storageObjectOwner(admin, bucket, path)) !== owner) return null;
  return { name: object.name, size: object.metadata?.size ?? null };
}
