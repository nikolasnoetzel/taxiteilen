// Hand-maintained schema types (mirror supabase/migrations/, verified against
// the generated types of project bkkvhislnpgfbcnarsls).
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

type TableDef<Row> = {
  Row: Row
  Insert: Partial<Row>
  Update: Partial<Row>
  Relationships: []
}

export type ProfileRow = {
  id: string
  user_id: string
  full_name: string | null
  // email, phone, stripe_customer_id, stripe_connect_account_id,
  // reminder_emails, deleted_at: NOT selectable by anon/authenticated (column
  // grants, migration 20261213100000_account). Read the own values via
  // get_my_account(), the ride group's phone numbers via get_ride_phones().
  email: string | null
  /** E.164 (+49…), normalised by a trigger; client updates with an invalid number fail with 'invalid_phone'. */
  phone: string | null
  terms_accepted_at: string | null
  stripe_customer_id: string | null
  stripe_connect_account_id: string | null
  stripe_connect_onboarding_complete: boolean
  blocked_at: string | null
  is_admin: boolean
  /** false: no reminders/hints (OPTIONAL_MAIL_LABELS); transactional mails always go out. */
  reminder_emails: boolean
  /** Account deleted and anonymised (account-delete). */
  deleted_at: string | null
  // Beleg-Abrechnung: payout_bank_fingerprint und objections_suspended_until
  // liegen in profile_settlement_private (nur service_role, nicht lesbar).
  created_at: string
  updated_at: string
}

/** Profile columns a signed-in client may select (own row and co-members' rows). */
export const PROFILE_CLIENT_COLUMNS =
  "id, user_id, full_name, terms_accepted_at, stripe_connect_onboarding_complete, blocked_at, is_admin, created_at, updated_at" as const

export type ProfileClientRow = Pick<
  ProfileRow,
  | 'id'
  | 'user_id'
  | 'full_name'
  | 'terms_accepted_at'
  | 'stripe_connect_onboarding_complete'
  | 'blocked_at'
  | 'is_admin'
  | 'created_at'
  | 'updated_at'
>

/** Profile columns a signed-in client may update on its own row. */
export type ProfileClientUpdate = Partial<Pick<ProfileRow, 'full_name' | 'phone' | 'terms_accepted_at' | 'reminder_emails'>>

/** Row of get_my_account(): the caller's own profile incl. private columns. */
export type MyAccountRow = {
  user_id: string
  full_name: string | null
  email: string | null
  phone: string | null
  reminder_emails: boolean
  terms_accepted_at: string | null
  created_at: string
  has_payment_customer: boolean
  has_connect_account: boolean
  connect_onboarding_complete: boolean
  initiated_rides: number
}

/**
 * Row of get_ride_phones(p_group): phone numbers of the other confirmed
 * members, only for a confirmed member of the ride and only from 24 h before
 * to 6 h after departure (empty otherwise). Ordered initiator first.
 */
export type RidePhoneRow = {
  user_id: string
  role: 'initiator' | 'rider'
  phone: string
}

export type HubRow = {
  id: string
  code: string
  name: string
  city_name: string
  city_id: string | null
  active: boolean
  created_at: string
}

export type CityRow = {
  id: string
  slug: string
  name: string
  active: boolean
  created_at: string
}

export type RouteRow = {
  id: string
  hub_id: string
  city_id: string
  /** Richtpreis-Fallback für beide Richtungen (Festpreis-Fahrten rechnen weiter damit). */
  fixed_price_cents: number
  duration_min: number
  distance_km: number | null
  active: boolean
  created_at: string
  // Beleg-Abrechnung: Richtpreis und Seed-Spanne je Richtung, Großraum-Zuschlag
  richtpreis_to_hub_cents: number | null
  richtpreis_from_hub_cents: number | null
  large_vehicle_surcharge_cents: number
  fare_low_to_hub_cents: number | null
  fare_low_from_hub_cents: number | null
  fare_high_to_hub_cents: number | null
  fare_high_from_hub_cents: number | null
}

export type VehicleClass = 'standard' | 'large'
export type TariffPeriod = 'day' | 'night'

export type RouteFareStatsRow = {
  route_id: string
  direction: RideDirection
  tariff_period: TariffPeriod
  vehicle_class: VehicleClass
  n: number
  median_cents: number | null
  mad_cents: number | null
  p25_cents: number | null
  p90_cents: number | null
  computed_at: string
}

export type TaxiCompanyRow = {
  id: string
  city_id: string
  name: string
  phone: string
  description: string | null
  active: boolean
  created_at: string
}

export type RouteTaxiCompanyRow = {
  route_id: string
  taxi_company_id: string
  priority: number
}

export type RideGroupStatus = 'open' | 'initiator_needed' | 'locked' | 'completed' | 'cancelled'
export type RideDirection = 'to_hub' | 'from_hub'
export type SettlementModel = 'fixed' | 'receipt'

export type RideGroupRow = {
  id: string
  route_id: string
  direction: RideDirection
  departure_at: string
  meeting_point: string | null
  seats_total: number
  seat_price_cents: number
  initiator_id: string
  status: RideGroupStatus
  cancel_reason: string | null
  takeover_deadline: string | null
  locked_at: string | null
  payout_due_at: string
  created_at: string
  updated_at: string
  // Beleg-Abrechnung: beim Anlegen eingefroren (Default 'fixed', Dark Launch)
  settlement_model: SettlementModel
  richtpreis_cents: number | null
  fee_pct: number
  buffer_pct: number
  seat_cap_cents: number | null
  vehicle_class: VehicleClass
  quoted_fare_cents: number | null
  quoted_at: string | null
  // Demokratische Abrechnung (D2): Regelversion und Nachbelastungsgrenzen, eingefroren
  settlement_rules_version?: number
  topup_max_pct?: number | null
  topup_min_cents?: number | null
  fare_range_low_cents?: number | null
  fare_range_high_cents?: number | null
  // AGB-Fassung beim Anlegen (20261220120000_terms_per_ride, eingefroren; nur Beleg-Fahrten)
  terms_version?: string | null
}

export type MembershipStatus =
  | 'pending_payment'
  | 'active'
  | 'cancelled_free'
  | 'cancelled_late'
  | 'no_show'
  | 'expired'

export type MembershipRow = {
  id: string
  ride_group_id: string
  user_id: string
  role: 'initiator' | 'rider'
  num_persons: number
  status: MembershipStatus
  pending_expires_at: string | null
  joined_at: string
  cancelled_at: string | null
  // flight_*: NOT selectable by anon/authenticated (column grants, migration
  // 20261210130000_flight_privacy) — clients read them via get_ride_flights().
  flight_number: string | null
  flight_scheduled_at: string | null
  flight_estimated_at: string | null
  flight_status: string | null
  flight_checked_at: string | null
}

/** Row of get_ride_flights(p_group): flight data the caller may see. */
export type RideFlightRow = {
  membership_id: string
  flight_number: string | null
  flight_scheduled_at: string | null
  flight_estimated_at: string | null
  flight_status: string | null
  flight_checked_at: string | null
}

export type PaymentStatus =
  | 'requires_payment'
  | 'paid'
  | 'failed'
  | 'refunded'
  | 'retained'
  | 'transferred'
  | 'transfer_failed'

export type SettlementRefundStatus =
  | 'none'
  | 'pending'
  | 'succeeded'
  | 'failed'
  | 'canceled'
  | 'manual_paid'
  | 'blocked_chargeback'
  | 'not_needed_chargeback'
  | 'not_needed_refunded'

export type PaymentRow = {
  id: string
  membership_id: string
  ride_group_id: string
  user_id: string
  stripe_checkout_session_id: string | null
  stripe_payment_intent_id: string | null
  stripe_charge_id: string | null
  share_cents: number
  fee_cents: number
  /** amount_cents = share_cents + fee_cents + buffer_cents (Festpreis: buffer 0). */
  buffer_cents: number
  amount_cents: number
  currency: string
  status: PaymentStatus
  stripe_refund_id: string | null
  paid_at: string | null
  refunded_at: string | null
  created_at: string
  updated_at: string
  // Beleg-Abrechnung: beim Einfrieren (C.2) gemeinsam gesetzt, sonst alle null
  final_share_cents: number | null
  final_fee_cents: number | null
  settlement_refund_cents: number | null
  prior_refunded_cents: number | null
  platform_absorbed_cents: number | null
  resold_persons: number | null
  settlement_refund_status: SettlementRefundStatus | null
  stripe_settlement_refund_id: string | null
  settlement_refunded_at: string | null
  last_refund_event_at: string | null
  out_of_band_paid_cents: number | null
  // card_fingerprint liegt in payment_signals (nur service_role)
  tos_accepted_via_checkout: boolean | null
}

/**
 * One own payment as "Mein Konto → Bezahlen" reads it (usePaymentHistory):
 * the payment with its seat status and ride embedded (FKs membership_id and
 * ride_group_id; RLS "Users view own payments").
 */
export type MyPaymentRow = Pick<
  PaymentRow,
  'id' | 'status' | 'amount_cents' | 'paid_at' | 'refunded_at' | 'created_at'
> & {
  memberships: { status: MembershipStatus } | null
  ride_groups: Pick<RideGroupRow, 'id' | 'route_id' | 'direction' | 'departure_at'> | null
}

export type TransferRow = {
  id: string
  payment_id: string
  ride_group_id: string
  stripe_transfer_id: string | null
  destination_account: string
  amount_cents: number
  status: 'pending' | 'paid' | 'failed' | 'reversed'
  created_at: string
}

export type StrikeReason = 'late_cancel_initiator' | 'no_show_initiator' | 'receipt_fraud' | 'topup_unpaid'

// Verwarnung (AGB § 12). Zählt 12 Monate und nur, solange sie nicht
// zurückgenommen ist (revoked_at, Migration 20261220100000).
export type StrikeRow = {
  id: string
  user_id: string
  ride_group_id: string | null
  reason: StrikeReason
  created_at: string
  revoked_at: string | null
  revoked_by: string | null
  revoke_reason: string | null
}

export type DisputeRow = {
  id: string
  ride_group_id: string
  raised_by: string
  reason: string
  status: 'open' | 'resolved_refund' | 'resolved_payout' | 'resolved_dissolve'
  resolution_note: string | null
  resolved_by: string | null
  resolved_at: string | null
  created_at: string
}

// ---------------------------------------------------------------------------
// Beleg-Abrechnung (20261215100000_receipt_settlement). Tabellen sind für
// authenticated nur über RLS lesbar (Admins, eigene Meldungen/Bestätigungen/
// AGB-Zustimmungen); geschrieben wird ausschließlich mit service_role.
// Mitglieder lesen ihre Sicht über get_ride_settlement().
// ---------------------------------------------------------------------------
export type SettlementStatus =
  | 'pending_ride'
  | 'awaiting_receipt'
  | 'extracting'
  | 'in_review'
  | 'escalated'
  | 'resubmit_requested'
  | 'no_receipt_hold'
  | 'approved'
  | 'executing'
  | 'settled'
  | 'void'

export type SettlementDecision =
  | 'approve'
  | 'adjust'
  | 'approve_capped'
  | 'approve_at_limit'
  | 'settle_no_receipt'
  | 'resubmit'
  | 'dissolve'

export type DecidedByKind = 'admin' | 'rules' | 'ai' | 'backstop'

export type RideSettlementRow = {
  ride_group_id: string
  status: SettlementStatus
  richtpreis_cents: number
  seats_total: number
  seat_cap_cents: number
  r_cap_cents: number
  fare_low_cents: number | null
  quoted_fare_cents: number | null
  effective_departure_at: string
  receipt_due_at: string
  trip_shape: 'single_cab' | 'two_cabs' | null
  common_destination: boolean | null
  declared_total_cents: number | null
  declared_tip_cents: number | null
  declared_private_extra_cents: number | null
  no_receipt_declared_reason: 'forgot' | 'driver_no_receipt' | 'app_receipt_pending' | 'other' | null
  receipts_count: number
  submitted_at: string | null
  rider_notified_at: string | null
  amount_notified_at: string | null
  shown_amount_cents: number | null
  objection_deadline: string | null
  settle_due_at: string | null
  hold_started_at: string | null
  hold_backstop_at: string | null
  escalation_reasons: string[]
  recommendation: Json | null
  approved_total_cents: number | null
  approved_tip_cents: number
  approved_private_extra_cents: number
  approved_amount_cents: number | null
  counted_amount_cents: number | null
  final_seat_share_cents: number | null
  decision: SettlementDecision | null
  decided_by_kind: DecidedByKind | null
  decided_by: string | null
  decided_at: string | null
  decision_reason_code: string | null
  decision_note: string | null
  execution_started_at: string | null
  refunds_done_at: string | null
  transfers_done_at: string | null
  settled_at: string | null
  version: number
  created_at: string
  updated_at: string
}

export type ReceiptDeclaredKind =
  | 'meter_print_tse'
  | 'meter_print'
  | 'handwritten_or_stamped'
  | 'app_ereceipt'
  | 'alt_proof'

export type ReceiptRow = {
  id: string
  ride_group_id: string
  cab_index: number
  uploaded_by: string
  storage_path: string | null
  mime_type: 'image/jpeg' | 'image/webp' | 'image/png'
  size_bytes: number
  width: number | null
  height: number | null
  sha256: string
  /** bigint (64-bit dHash): PostgREST liefert ihn als Zahl, Präzision nicht garantiert. */
  phash: number | null
  original_sha256: string | null
  original_mime: string | null
  exif_datetime: string | null
  exif_time_in_window: boolean | null
  gps_present: boolean | null
  gps_near_route_end: boolean | null
  c2pa_status: 'absent' | 'valid' | 'invalid' | 'unsupported' | null
  capture_source: 'camera' | 'library' | 'digital' | null
  client_captured_at: string | null
  declared_kind: ReceiptDeclaredKind
  declared_total_cents: number
  declared_tip_cents: number
  declared_receipt_date: string
  declared_taxi_number: string | null
  tse_serial: string | null
  tse_tx_number: string | null
  tse_public_key_hash: string | null
  content_key: string | null
  status: 'active' | 'superseded' | 'rejected'
  uploaded_at: string
  image_deleted_at: string | null
  retention_until: string | null
}

export type ReceiptReviewKind = 'rules' | 'blind_read' | 'ai_extraction' | 'admin_decision' | 'backstop'

export type ReceiptReviewRow = {
  id: string
  receipt_id: string | null
  ride_group_id: string
  kind: ReceiptReviewKind
  blind: boolean
  amount_total_cents: number | null
  tip_cents: number | null
  receipt_datetime: string | null
  trip_start_at: string | null
  trip_end_at: string | null
  taxi_number: string | null
  company: string | null
  receipt_kind: string | null
  distance_km: number | null
  tse_present: boolean | null
  tse: Json | null
  checks: Json
  recommendation: SettlementDecision | 'escalate' | null
  recommended_amount_cents: number | null
  decision: SettlementDecision | 'reopen' | 'refund_rider' | 'reclassify_no_show' | null
  reason_code: string | null
  fraud_label: 'genuine' | 'inflated' | 'reused' | 'other_trip' | 'edited_image' | 'tip_included' | 'typo' | 'unknown' | null
  ground_truth_amount_cents: number | null
  decided_by: DecidedByKind | null
  decided_by_user: string | null
  time_to_decision_ms: number | null
  input_snapshot: Json | null
  input_sha256: string | null
  rule_set_version: string
  model: string | null
  model_version: string | null
  prompt_version: string | null
  confidence: number | null
  field_confidence: Json | null
  raw_output: Json | null
  latency_ms: number | null
  note: string | null
  drill_id: string | null
  created_at: string
}

export type RiderAttestationRow = {
  ride_group_id: string
  user_id: string
  membership_status_at_answer: string
  witness: boolean
  linked_to_initiator: boolean
  ride_happened: 'yes' | 'no' | 'not_there' | null
  receipt_answer: 'confirm' | 'deny' | 'did_not_see' | null
  confirmed_amount_cents: number | null
  seen_amount_cents: number | null
  in_cab_until_end: boolean | null
  meter_photo_path: string | null
  answered_at: string
}

export type ObjectionReasonCode = 'amount_wrong' | 'date_wrong' | 'not_our_taxi' | 'detour' | 'other_taxi' | 'other'
export type ObjectionStatus = 'open' | 'upheld' | 'rejected' | 'withdrawn'

export type ReceiptObjectionRow = {
  id: string
  ride_group_id: string
  receipt_id: string | null
  user_id: string
  phase: 'pre_settlement' | 'post_settlement'
  reason_code: ObjectionReasonCode
  witness: boolean
  linked_to_initiator: boolean
  seen_amount_cents: number | null
  in_cab_until_end: boolean | null
  meter_photo_path: string | null
  note: string | null
  initiator_response: string | null
  initiator_responded_at: string | null
  recommendation: Json | null
  status: ObjectionStatus
  resolved_by: string | null
  resolved_at: string | null
  created_at: string
}

export type SettlementEventKind =
  | 'transition'
  | 'membership_change'
  | 'attestation'
  | 'objection'
  | 'notice_sent'
  | 'refund_status'
  | 'correction'
  | 'config'

export type SettlementActorKind = 'initiator' | 'rider' | 'admin' | 'rules' | 'ai' | 'cron' | 'system' | 'backstop'

export type SettlementEventRow = {
  id: number
  /** null nur für kind = 'config' */
  ride_group_id: string | null
  kind: SettlementEventKind
  from_status: string | null
  to_status: string | null
  actor_kind: SettlementActorKind
  actor_id: string | null
  payload: Json
  created_at: string
}

export type ReviewDrillRow = {
  id: string
  image_path: string
  ride_context: Json
  truth: Json
  created_by: string
  shown_at: string | null
  answered_at: string | null
  answer: Json | null
  created_at: string
}

export type SettlementCorrectionRow = {
  id: string
  payment_id: string
  ride_group_id: string
  amount_cents: number
  reason_code: 'objection_upheld_late' | 'duplicate_found' | 'fraud' | 'other'
  stripe_refund_id: string | null
  status: 'pending' | 'succeeded' | 'failed' | 'canceled' | 'manual_paid'
  last_refund_event_at: string | null
  created_by: string
  created_at: string
}

export type InitiatorReceivableRow = {
  id: string
  user_id: string
  source_ride_group_id: string
  correction_id: string | null
  amount_cents: number
  recovered_cents: number
  status: 'open' | 'recovered' | 'written_off'
  created_at: string
}

export type ReceivableRecoveryRow = {
  receivable_id: string
  payment_id: string
  amount_cents: number
}

export type TermsAcceptanceRow = {
  user_id: string
  version: string
  accepted_at: string
  source: 'signup' | 'terms_gate' | 'checkout' | 'takeover' | 'create_ride'
}

export type SettlementConfigRow = {
  key: string
  value: Json
  description: string | null
  updated_by: string | null
  updated_at: string
}

/** Zeile der View settlement_reconciliation (nur service_role). */
export type SettlementReconciliationRow = {
  payment_id: string
  ride_group_id: string
  settlement_status: SettlementStatus
  settled_at: string | null
  payment_status: PaymentStatus
  settlement_refund_status: SettlementRefundStatus | null
  amount_cents: number
  final_share_cents: number
  final_fee_cents: number
  settlement_refund_cents: number
  prior_refunded_cents: number
  platform_absorbed_cents: number
  out_of_band_paid_cents: number | null
  resold_persons: number | null
  identity_ok: boolean
  transferred_cents: number
  corrected_cents: number
}

/** Rückgabe von get_ride_settlement(p_group) für eine Belegfahrt (D.7). */
export type RideSettlementMine = {
  amount_cents: number
  buffer_cents: number
  expected_share_cents: number | null
  expected_fee_cents: number | null
  expected_refund_cents: number | null
  refund_status: SettlementRefundStatus | null
  refunded_cents: number | null
  witness: boolean
  attestation: {
    ride_happened: 'yes' | 'no' | 'not_there' | null
    receipt_answer: 'confirm' | 'deny' | 'did_not_see' | null
    confirmed_amount_cents: number | null
    answered_at: string
  } | null
  can_object: boolean
  /** v2: vorausgesagte Nachbelastung (Anteil + Gebühr), wenn der Betrag über der Puffergrenze liegt */
  expected_topup_cents?: number | null
  /** v2: die Nachbelastung dieser Buchung, sobald es sie gibt */
  topup?: MyTopupSummary | null
  objection: {
    id: string
    status: ObjectionStatus
    reason_code: ObjectionReasonCode
    phase: 'pre_settlement' | 'post_settlement'
    created_at: string
    resolved_at: string | null
  } | null
}

export type RideSettlementInitiator = {
  expected_payout_cents: number | null
  expected_label: 'voraussichtlich' | 'ausgezahlt'
  /** mit offenen Forderungen verrechnet (G.6); Auszahlung = expected_payout_cents - netted_cents */
  netted_cents?: number
  objections_open: number
  can_upload: boolean
  /** v2: Nachbelastungen der Mitfahrer, ohne Namen (D.7) */
  topups?: InitiatorTopupSummary | null
  next_action: 'upload_receipt' | 'respond_objection' | null
}

// ---------------------------------------------------------------------------
// Nachbelastung (D2): settlement_topups, nur über Funktionen lesbar
// ---------------------------------------------------------------------------

export type TopupStatus = 'scheduled' | 'processing' | 'succeeded' | 'action_required' | 'defaulted' | 'waived' | 'canceled'
export type TopupPaidVia = 'off_session' | 'checkout' | 'out_of_band'

/** my.topup in get_ride_settlement */
export type MyTopupSummary = {
  id: string
  amount_cents: number
  share_cents: number
  fee_cents: number
  status: TopupStatus
  due_at: string | null
  paid_via: TopupPaidVia | null
  /** 'not_notified': the amount notice never went out, nothing was charged */
  failure_code?: 'not_notified' | null
  payable: boolean
}

/** initiator.topups in get_ride_settlement (Summen, keine Namen) */
export type InitiatorTopupSummary = {
  count: number
  total_cents: number
  collected_cents: number
  open_count: number
  open_until: string | null
  /** paid top-ups (succeeded) */
  paid_count?: number
  /** waived or canceled (not paid, nothing owed any more) */
  waived_count?: number
  defaulted_count?: number
  transferred_cents: number
  advanced_cents: number
  owed_cents: number
}

/** Rückgabe von get_my_topup(p_topup) für /nachzahlung/:id */
export type MyTopupView = MyTopupSummary & {
  ride_group_id: string
  succeeded_at: string | null
  hub_name: string | null
  hub_code: string | null
  city_name: string | null
  city_slug: string | null
  direction: RideDirection | null
  departure_at: string | null
}

/** Rückgabe von get_settlement_public_config() */
export type SettlementPublicConfig = {
  receipt_model_enabled: boolean
  terms_version_receipt: string
  buffer_pct: number
  topup_max_pct: number
  topup_min_cents: number
  settlement_rules_version: number
  topup_default_advance_enabled: boolean
}

export type RideSettlementView =
  | { model: 'fixed' }
  | {
      model: 'receipt'
      status: SettlementStatus | null
      richtpreis_cents?: number
      r_cap_cents?: number
      /** D2: 1 = alte Regeln (Deckel), 2 = Nachbelastung bis r_max_cents */
      rules_version?: number
      r_max_cents?: number | null
      seat_cap_cents?: number
      seats_total?: number
      fee_pct?: number
      buffer_pct?: number
      topup_min_cents?: number | null
      fare_range_low_cents?: number | null
      fare_range_high_cents?: number | null
      quoted_fare_cents?: number | null
      receipts?: { id: string; cab_index: number; image_available: boolean; uploaded_at: string }[]
      amount_final?: boolean
      shared_amount_cents?: number | null
      final_seat_share_cents?: number | null
      objection_deadline?: string | null
      /** Regeln ohne Beleg gelten (Sperre, oder "kein Beleg" erklärt und noch kein Beleg) */
      no_receipt_hold?: boolean
      settle_due_at?: string | null
      receipt_due_at?: string
      effective_departure_at?: string
      is_initiator?: boolean
      my?: RideSettlementMine | null
      initiator?: RideSettlementInitiator | null
    }

/** Zeile von get_my_settlement_actions() (Dashboard "Zu erledigen" und Chips, F.8). */
export type SettlementActionRow = {
  ride_group_id: string
  role: 'initiator' | 'rider'
  action: 'upload_receipt' | 'check_receipt' | 'attest_ride' | 'respond_objection' | 'topup_payment' | null
  chip:
    | 'receipt_missing'
    | 'resubmit_needed'
    | 'receipt_in_review'
    | 'payout_expected'
    | 'paid_out'
    | 'waiting_for_receipt'
    | 'in_review'
    | 'refund_expected'
    | 'refund_delayed'
    | 'refunded'
    | 'topup_scheduled'
    | 'topup_open'
    | 'topup_paid'
    | 'topup_waived'
    | null
  status: SettlementStatus
  due_at: string | null
  amount_cents: number | null
}

/** Zeile von ride_resale_allocation(p_group) (A.6, nur service_role). */
export type RideResaleAllocationRow = {
  membership_id: string
  payment_id: string
  user_id: string
  kind: 'active' | 'no_show' | 'cancelled_late'
  num_persons: number
  cancelled_at: string | null
  payment_status: PaymentStatus
  resold_persons: number
  capacity: number
  held_persons: number
  unassigned_excess: number
}

export type SettlementTransitionResult = {
  applied: boolean
  reason?:
    | 'not_found'
    | 'unchanged'
    | 'settlement_executing'
    | 'status_mismatch'
    | 'version_conflict'
    | 'ride_not_locked'
    | 'not_departed'
    | 'not_due'
    | 'open_dispute'
    | 'open_objection'
    | 'initiator_blocked'
  from: SettlementStatus | null
  status: SettlementStatus | null
  version: number | null
}

export type ChatMessageRow = {
  id: string
  ride_group_id: string
  user_id: string
  message: string
  created_at: string
  // Von einem Admin entfernt (AGB § 11 Abs. 5); message trägt dann nur noch
  // den Hinweistext. Beim Schreiben nie gesetzt (RLS "Members send chat").
  removed_at?: string | null
  removed_by?: string | null
}

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      profiles: TableDef<ProfileRow>
      hubs: TableDef<HubRow>
      cities: TableDef<CityRow>
      routes: TableDef<RouteRow>
      taxi_companies: TableDef<TaxiCompanyRow>
      route_taxi_companies: TableDef<RouteTaxiCompanyRow>
      ride_groups: TableDef<RideGroupRow>
      memberships: TableDef<MembershipRow>
      payments: TableDef<PaymentRow>
      transfers: TableDef<TransferRow>
      strikes: TableDef<StrikeRow>
      disputes: TableDef<DisputeRow>
      chat_messages: TableDef<ChatMessageRow>
      route_fare_stats: TableDef<RouteFareStatsRow>
      ride_settlements: TableDef<RideSettlementRow>
      receipts: TableDef<ReceiptRow>
      receipt_reviews: TableDef<ReceiptReviewRow>
      rider_attestations: TableDef<RiderAttestationRow>
      receipt_objections: TableDef<ReceiptObjectionRow>
      settlement_events: TableDef<SettlementEventRow>
      review_drills: TableDef<ReviewDrillRow>
      settlement_corrections: TableDef<SettlementCorrectionRow>
      initiator_receivables: TableDef<InitiatorReceivableRow>
      receivable_recoveries: TableDef<ReceivableRecoveryRow>
      terms_acceptances: TableDef<TermsAcceptanceRow>
      settlement_config: TableDef<SettlementConfigRow>
    }
    Views: {
      settlement_reconciliation: {
        Row: SettlementReconciliationRow
        Relationships: []
      }
    }
    Functions: {
      get_ride_flights: {
        Args: { p_group: string }
        Returns: RideFlightRow[]
      }
      get_ride_phones: {
        Args: { p_group: string }
        Returns: RidePhoneRow[]
      }
      get_my_account: {
        Args: Record<PropertyKey, never>
        Returns: MyAccountRow[]
      }
      // Beleg-Abrechnung: für authenticated freigegeben
      get_ride_settlement: {
        Args: { p_group: string }
        Returns: RideSettlementView | null
      }
      get_my_settlement_actions: {
        Args: Record<PropertyKey, never>
        Returns: SettlementActionRow[]
      }
      is_admin: {
        Args: { p_user: string }
        Returns: boolean
      }
      receipt_ride_id: {
        Args: { p_name: string }
        Returns: string | null
      }
      can_upload_receipt: {
        Args: { p_ride: string }
        Returns: boolean
      }
      can_upload_witness_photo: {
        Args: { p_ride: string }
        Returns: boolean
      }
      can_view_receipt_image: {
        Args: { p_ride: string }
        Returns: boolean
      }
      // Beleg-Abrechnung: nur service_role (Edge Functions)
      settlement_config_int: {
        Args: { p_key: string; p_default: number }
        Returns: number
      }
      settlement_config_bool: {
        Args: { p_key: string; p_default: boolean }
        Returns: boolean
      }
      settlement_config_text: {
        Args: { p_key: string; p_default: string }
        Returns: string
      }
      settlement_div_round: {
        Args: { a: number; b: number }
        Returns: number
      }
      settlement_terms: {
        Args: { p_richtpreis: number; p_seats: number; p_fee_pct: number; p_buffer_pct: number }
        Returns: { seat_share_cents: number; r_cap_cents: number; seat_cap_cents: number }[]
      }
      settlement_upfront: {
        Args: { p_seat_share: number; p_seat_cap: number; p_fee_pct: number; p_persons: number }
        Returns: { share_cents: number; fee_cents: number; buffer_cents: number; amount_cents: number }[]
      }
      settlement_final_charge: {
        Args: {
          p_amount: number
          p_seat_share: number
          p_persons: number
          p_resold: number
          p_fee_pct: number
          p_prior_refunded: number
        }
        Returns: {
          final_share_cents: number
          final_fee_cents: number
          settlement_refund_cents: number
          platform_absorbed_cents: number
        }[]
      }
      route_richtpreis: {
        Args: { p_route: string; p_direction: RideDirection; p_seats: number }
        Returns: { richtpreis_cents: number; base_cents: number; surcharge_cents: number; vehicle_class: VehicleClass }[]
      }
      settlement_transition_allowed: {
        Args: { p_from: string; p_to: string }
        Returns: boolean
      }
      settlement_refund_transition_allowed: {
        Args: { p_from: string; p_to: string }
        Returns: boolean
      }
      ride_resale_allocation: {
        Args: { p_group: string }
        Returns: RideResaleAllocationRow[]
      }
      compute_effective_departure: {
        Args: { p_ride: string }
        Returns: string
      }
      settlement_transition: {
        Args: {
          p_ride: string
          p_from: SettlementStatus[]
          p_to: SettlementStatus
          p_patch?: Json
          p_actor_kind?: SettlementActorKind
          p_actor_id?: string | null
          p_expected_version?: number | null
        }
        Returns: SettlementTransitionResult
      }
      set_settlement_refund_status: {
        Args: {
          p_payment: string
          p_to: SettlementRefundStatus
          p_event_created?: string | null
          p_out_of_band_paid_cents?: number | null
        }
        Returns: 'applied' | 'unchanged' | 'ignored_stale' | 'ignored_sticky' | 'not_allowed' | 'not_found'
      }
      settlement_refresh_due: {
        Args: { p_ride: string }
        Returns: Json
      }
      mark_settlement_notice_sent: {
        Args: { p_ride: string; p_kind: 'receipt' | 'amount'; p_shown_amount_cents?: number | null }
        Returns: Json
      }
      find_similar_receipts: {
        Args: {
          p_phash: number
          p_sha: string
          p_exclude_ride: string | null
          p_max_distance?: number
          p_since?: string
        }
        Returns: {
          receipt_id: string
          ride_group_id: string
          uploaded_by: string
          uploaded_at: string
          status: ReceiptRow['status']
          distance: number
          same_sha: boolean
        }[]
      }
      tse_key_reputation: {
        Args: { p_key_hash: string }
        Returns: {
          receipts: number
          distinct_initiators: number
          distinct_companies: number
          first_seen: string | null
          last_seen: string | null
        }[]
      }
      initiator_signals: {
        Args: { p_user: string; p_exclude_ride?: string | null }
        Returns: Json
      }
      create_ride_with_settlement: {
        Args: {
          p_route: string
          p_direction: RideDirection
          p_departure_at: string
          p_meeting_point: string | null
          p_seats_total: number
          p_initiator: string
          p_persons: number
          p_payout_due_at: string
          p_fee_pct?: number
        }
        Returns: string
      }
      refresh_route_fare_stats: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      get_my_topup: {
        Args: { p_topup: string }
        Returns: MyTopupView | null
      }
      get_settlement_public_config: {
        Args: Record<PropertyKey, never>
        Returns: SettlementPublicConfig
      }
      user_open_topups: {
        Args: { p_user: string; p_all_open?: boolean }
        Returns: number
      }
    }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}

export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row']
