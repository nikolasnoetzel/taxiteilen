// Request and response shapes of the receipt-settlement edge functions
// (supabase/functions/submit-receipt, review-receipt, admin-list-settlements).
// Kept here because src/ must not import the Deno modules that build them.
import type { ObjectionReasonCode, SettlementStatus } from "@/integrations/supabase/types";

export type { ObjectionReasonCode };

export type NoReceiptReason = "forgot" | "driver_no_receipt" | "app_receipt_pending" | "other";
export type ReceiptKind = "meter_print_tse" | "meter_print" | "handwritten_or_stamped" | "app_ereceipt" | "alt_proof";

export interface SubmitReceiptPart {
  cab_index: 1 | 2;
  storage_path: string;
  original_path: string | null;
  kind: ReceiptKind;
  total_cents: number;
  tip_cents: number;
  receipt_date: string;
  taxi_number?: string | null;
}

export interface SubmitReceiptInput {
  ride_group_id: string;
  receipts: SubmitReceiptPart[];
  trip_shape: "single_cab" | "two_cabs";
  common_destination: boolean;
  private_extra_cents: number;
  capture: { source: "camera" | "library" | "digital"; client_captured_at: string };
  confirm_original: true;
}

export interface SubmitReceiptResult {
  receipt_ids: string[];
  settlement_status: SettlementStatus;
  objection_deadline: string | null;
  settle_due_at: string | null;
  repeated?: boolean;
  preview?: {
    shared_amount_cents: number;
    seat_share_cents: number;
    expected_payout_cents: number;
    label: string;
  } | null;
}

export interface BlindReadInput {
  receipt_id: string;
  amount_total_cents: number | null;
  tip_cents?: number | null;
  receipt_datetime?: string | null;
  trip_start_at?: string | null;
  trip_end_at?: string | null;
  company?: string | null;
  taxi_number?: string | null;
  receipt_kind?: ReceiptKind | null;
  tse?: { serial?: string | null; tx_number?: string | null } | null;
  unreadable?: boolean;
}

export type ReviewDecision =
  | "approve"
  | "adjust"
  | "approve_capped"
  | "approve_at_limit"
  | "settle_no_receipt"
  | "resubmit"
  | "dissolve"
  | "reopen"
  | "refund_rider"
  | "reclassify_no_show";

export type FraudLabel = "genuine" | "inflated" | "reused" | "other_trip" | "edited_image" | "tip_included" | "typo" | "unknown";

export interface ReviewDecisionInput {
  ride_group_id: string;
  expected_version: number;
  decision: ReviewDecision;
  amount_total_cents?: number;
  tip_cents?: number;
  private_extra_cents?: number;
  reason_code?: string;
  fraud_label?: FraudLabel;
  objections?: { id: string; outcome: "upheld" | "rejected" }[];
  rider_user_id?: string;
  strike_initiator?: "none" | "receipt_fraud" | "no_show_initiator";
  resubmit_reason?: "unreadable" | "wrong_date" | "cut_off" | "other";
  note?: string;
  time_to_decision_ms?: number;
  /** D2: required for approve/adjust when the counted fare is above the cap (else 422 topup_confirmation_required) */
  confirm_topup?: boolean;
  /** D2 amendment 20: checklist "Datum, Uhrzeit, Start und Ziel auf dem Beleg passen zur Fahrt" (required with confirm_topup) */
  trip_matches?: boolean;
}

/** D2: per-booking top-up preview returned with 422 topup_confirmation_required. */
export interface TopupPreviewRow {
  payment_id: string;
  persons: number;
  amount_cents: number;
  share_cents?: number;
  fee_cents?: number;
}

export interface AdminCheck {
  code: string;
  result: "pass" | "fail" | "unknown" | "skip" | string;
  severity: "hard" | "soft" | "auto" | string;
  source?: string;
  observed?: unknown;
  expected?: unknown;
}

export interface AdminBlindRead {
  id: string;
  receipt_id: string;
  amount_total_cents: number | null;
  tip_cents: number | null;
  receipt_datetime: string | null;
  taxi_number: string | null;
  company: string | null;
  receipt_kind: string | null;
  note: string | null;
}

export interface AdminReceipt {
  id: string;
  cab_index: number;
  uploaded_at: string;
  has_image: boolean;
  blind_read_done?: boolean;
  declared_kind?: string | null;
  declared_total_cents?: number | null;
  declared_tip_cents?: number | null;
  declared_receipt_date?: string | null;
  declared_taxi_number?: string | null;
  exif_time_in_window?: boolean | null;
  gps_present?: boolean | null;
  c2pa_status?: string | null;
  capture_source?: string | null;
  blind_read?: AdminBlindRead | null;
}

export interface AdminObjection {
  id: string;
  user_id: string;
  reason_code: ObjectionReasonCode;
  status: string;
  phase: string;
  witness: boolean;
  seen_amount_cents: number | null;
  in_cab_until_end: boolean | null;
  meter_photo_path: string | null;
  note: string | null;
  initiator_response: string | null;
  recommendation: { outcome?: string; reason?: string } | null;
  created_at: string;
}

export interface AdminAttestation {
  user_id: string;
  ride_happened: string | null;
  receipt_answer: string | null;
  confirmed_amount_cents: number | null;
  seen_amount_cents?: number | null;
  meter_photo_path?: string | null;
  witness?: boolean;
}

export interface AdminSettlementCard {
  ride_group_id: string;
  route: string;
  direction: "to_hub" | "from_hub";
  departure_at: string;
  effective_departure_at: string;
  window_dates: string[];
  duration_min: number;
  seats_total: number;
  vehicle_class: string;
  richtpreis_cents: number;
  r_cap_cents: number;
  /** D2: rules version of the ride (1 capped, 2 top-up up to r_max_cents) */
  rules_version?: number;
  r_max_cents?: number | null;
  fare_range_low_cents?: number | null;
  fare_range_high_cents?: number | null;
  /** D2: earlier above-cap approvals of this initiator within 180 days */
  initiator_above_cap_180d?: number | null;
  fare_low_cents: number | null;
  quoted_fare_cents: number | null;
  route_stats: { n: number; median_cents: number | null; p25_cents: number | null; p90_cents: number | null } | null;
  status: SettlementStatus;
  version: number;
  receipt_due_at: string;
  objection_deadline: string | null;
  settle_due_at: string | null;
  hold_backstop_at: string | null;
  receipts: AdminReceipt[];
  blind_read_required: boolean;
  review_mode: string;
  // only after the blind read
  trip_shape?: string | null;
  common_destination?: boolean | null;
  declared_total_cents?: number | null;
  declared_tip_cents?: number | null;
  declared_private_extra_cents?: number | null;
  declared_shared_cents?: number | null;
  no_receipt_declared_reason?: string | null;
  escalation_reasons?: string[];
  checks?: AdminCheck[] | null;
  recommendation?: { decision?: string; amount_cents?: number | null; reasons?: string[]; rule_set_version?: string } | null;
  similar_receipts?: Record<string, unknown>[];
  tse_key_reputation?: Record<string, unknown>[];
  attestations?: AdminAttestation[];
  objections?: AdminObjection[];
  disputes?: { id: string; raised_by: string; reason: string; status: string; created_at: string }[];
  initiator_id?: string;
  initiator_signals?: Record<string, unknown> | null;
  riders?: {
    user_id: string;
    membership_id: string;
    payment_id: string;
    kind: string;
    persons: number;
    payment_status: string;
    amount_cents: number;
    resold_persons: number;
  }[];
  preview?: {
    label: string;
    counted_cents: number;
    seat_share_cents: number;
    transfer_total_cents: number;
    capacity_ok: boolean;
  } | null;
  decision?: string | null;
  decided_by_kind?: string | null;
  approved_amount_cents?: number | null;
  counted_amount_cents?: number | null;
  shown_amount_cents?: number | null;
  rider_notified_at?: string | null;
  /** D2: top-up preview per booking (when counted > cap) */
  topups_preview?: TopupPreviewRow[] | null;
}

export interface AdminSettlementList {
  items: AdminSettlementCard[];
  counts: Record<string, number>;
  next_cursor: string | null;
  truncated?: boolean;
  /** D2: open top-ups, ordered by due date */
  topups?: AdminTopupRow[];
  /** Payout decoupling: platform balance (last cron-payout snapshot) and items waiting for platform money */
  money?: AdminPlatformMoney | null;
}

export type MoneyWaitKind = "settlement_refund" | "settlement_transfer" | "topup_advance" | "topup_waive" | "topup_share";
export type MoneyWaitReason = "platform_balance" | "stripe_balance_refused" | "stripe_refund_pending";

/** admin-list-settlements section "money" */
export interface AdminPlatformMoney {
  available_cents: number | null;
  reserved_cents: number | null;
  free_cents: number | null;
  checked_at: string | null;
  waits: AdminMoneyWait[];
}

export interface AdminMoneyWait {
  id: string;
  item_kind: MoneyWaitKind;
  item_id: string;
  ride_group_id: string;
  route_label: string | null;
  departure_at: string | null;
  reason: MoneyWaitReason;
  amount_cents: number;
  expected_at: string | null;
  since: string;
  checks: number;
}

// ---------------------------------------------------------------------------
// Nachbelastung (D2): rider page, Checkout link, admin actions
// ---------------------------------------------------------------------------

/** admin-list-settlements section "topups" (D.4) */
export interface AdminTopupRow {
  id: string;
  ride_group_id: string;
  route: string;
  departure_at: string;
  rider_name: string | null;
  amount_cents: number;
  share_cents: number;
  fee_cents: number;
  status: "scheduled" | "processing" | "action_required" | "defaulted" | string;
  failure_code: string | null;
  decline_code: string | null;
  offsession_attempts: number;
  due_at: string | null;
  reminders_sent: number;
  link_sent_at: string | null;
  dispute_status: "none" | "open" | "won" | "lost" | string;
  owed_to_initiator_cents: number;
  version: number;
}

export type AdminTopupAction =
  | { action: "resend_link" }
  | { action: "extend_deadline"; days: number }
  | { action: "retry_off_session" }
  /** cents must equal the open amount */
  | { action: "mark_paid_out_of_band"; cents: number }
  | { action: "waive"; reason: "goodwill" | "uncollectible" | "dispute_lost" | "correction" | "other" }
  /** new share and fee of the claim (amendment 18), both below the current ones */
  | { action: "reduce_claim"; share_cents: number; fee_cents: number }
  | { action: "cancel" };

export type AdminTopupActionInput = AdminTopupAction & { topup_id: string; expected_version: number; note?: string };

/** topup-checkout: POST { topup_id } -> { url } */
export interface TopupCheckoutResult {
  url: string;
}
