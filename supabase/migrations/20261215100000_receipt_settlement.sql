-- ============================================================================
-- Abrechnung nach Taxibeleg: Richtpreis + 10 % Puffer, Datenmodell
-- Spec: settlement spec-final, Abschnitte D.1 bis D.8 (Owner-Entscheidungen N
-- vom 12.12.2026 gehen Abschnitt L vor).
--
-- DARK LAUNCH: Diese Migration schaltet nichts ein.
-- - settlement_config.receipt_model_enabled = false, review_mode = 'manual'.
-- - ride_groups.settlement_model hat den Default 'fixed'. Alle bestehenden
--   Fahrten sind und bleiben 'fixed' (Trigger in Abschnitt 9 friert das
--   Modell und die Konditionen ein). 'receipt'-Fahrten entstehen nur über
--   create_ride_with_settlement(), und das verweigert (wie auch ein direkter
--   Insert), solange receipt_model_enabled = false ist.
-- - Festpreis-Fahrten haben keine ride_settlements-Zeile. Buchen, Zahlen,
--   Storno P1 bis P8, No-Show, Übernahme, Meldungen, Auszahlung und Mails
--   laufen unverändert. routes.fixed_price_cents bleibt unangetastet.
--
-- Additiv und wiederholbar: IF NOT EXISTS, Constraints über
-- pg_temp.add_constraint, DROP POLICY/TRIGGER IF EXISTS vor CREATE, Seeds mit
-- ON CONFLICT DO NOTHING bzw. ohne vorhandene Werte zu überschreiben.
--
-- Geld: ganze Cent. Die SQL-Spiegel der Rechenregeln (Abschnitt 5) müssen mit
-- supabase/functions/_shared/settlement.ts übereinstimmen.
--
-- Abschnitte
--  0. Hilfsfunktion pg_temp.add_constraint
--  1. D.1 Strecken, Statistik, Fahrten
--  2. D.2 Abrechnung, Belege, Prüfungen, Bestätigungen, Meldungen, Ereignisse
--  3. D.3 Zahlungen, Korrekturen, Forderungen, Strikes, AGB, Profile
--  4. D.4 Konfiguration
--  5. Rechenregeln als SQL-Spiegel (A.1 bis A.4, B.3, C.3)
--  6. BUGFIX Weiterverkauf spät stornierter Plätze (A.6), auch Festpreis
--  7. D.5 Hilfsfunktionen
--  8. D.7 get_ride_settlement, get_my_settlement_actions
--  9. Trigger
-- 10. D.6 RLS und Rechte
-- 11. D.8 Storage
-- 12. Richtpreise je Richtung (route-calibration vom 12.12.2026)
-- ============================================================================

-- 0. Hilfsfunktion --------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.add_constraint(p_table regclass, p_name text, p_def text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = p_name AND conrelid = p_table) THEN
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', p_table, p_name, p_def);
  END IF;
END $$;

-- ============================================================================
-- 1. D.1 Strecken, Statistik, Fahrten
-- ============================================================================
COMMENT ON COLUMN public.routes.fixed_price_cents IS 'Richtpreis (Fallback für beide Richtungen), Cent.';
ALTER TABLE public.routes
  ADD COLUMN IF NOT EXISTS richtpreis_to_hub_cents   integer CHECK (richtpreis_to_hub_cents > 0),
  ADD COLUMN IF NOT EXISTS richtpreis_from_hub_cents integer CHECK (richtpreis_from_hub_cents > 0),
  ADD COLUMN IF NOT EXISTS large_vehicle_surcharge_cents integer NOT NULL DEFAULT 0 CHECK (large_vehicle_surcharge_cents >= 0),
  ADD COLUMN IF NOT EXISTS fare_low_to_hub_cents    integer CHECK (fare_low_to_hub_cents > 0),
  ADD COLUMN IF NOT EXISTS fare_low_from_hub_cents  integer CHECK (fare_low_from_hub_cents > 0),
  ADD COLUMN IF NOT EXISTS fare_high_to_hub_cents   integer CHECK (fare_high_to_hub_cents > 0),
  ADD COLUMN IF NOT EXISTS fare_high_from_hub_cents integer CHECK (fare_high_from_hub_cents > 0);
COMMENT ON COLUMN public.routes.large_vehicle_surcharge_cents IS
  'Großraum-Zuschlag (ab 5 angebotenen Plätzen Teil des Richtpreises R und damit auch des Deckels R + 10 %), Cent. Höherer Wert beider Richtungen.';
COMMENT ON COLUMN public.routes.fare_low_to_hub_cents IS 'Niedrigster realistischer Fahrpreis zum Flughafen (Betrag ohne Beleg, A.9), Cent.';
COMMENT ON COLUMN public.routes.fare_low_from_hub_cents IS 'Niedrigster realistischer Fahrpreis vom Flughafen (Betrag ohne Beleg, A.9), Cent.';

CREATE TABLE IF NOT EXISTS public.route_fare_stats (     -- nachts neu berechnet (refresh_route_fare_stats)
  route_id uuid NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('to_hub','from_hub')),
  tariff_period text NOT NULL CHECK (tariff_period IN ('day','night')),
  vehicle_class text NOT NULL CHECK (vehicle_class IN ('standard','large')),
  n integer NOT NULL, median_cents integer, mad_cents integer, p25_cents integer, p90_cents integer,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (route_id, direction, tariff_period, vehicle_class)
);

ALTER TABLE public.ride_groups
  ADD COLUMN IF NOT EXISTS settlement_model text NOT NULL DEFAULT 'fixed' CHECK (settlement_model IN ('fixed','receipt')),
  ADD COLUMN IF NOT EXISTS richtpreis_cents integer CHECK (richtpreis_cents > 0),
  ADD COLUMN IF NOT EXISTS fee_pct smallint NOT NULL DEFAULT 15 CHECK (fee_pct BETWEEN 0 AND 50),
  ADD COLUMN IF NOT EXISTS buffer_pct smallint NOT NULL DEFAULT 0 CHECK (buffer_pct BETWEEN 0 AND 30),
  ADD COLUMN IF NOT EXISTS seat_cap_cents integer CHECK (seat_cap_cents > 0),
  ADD COLUMN IF NOT EXISTS vehicle_class text NOT NULL DEFAULT 'standard' CHECK (vehicle_class IN ('standard','large')),
  ADD COLUMN IF NOT EXISTS quoted_fare_cents integer CHECK (quoted_fare_cents > 0),
  ADD COLUMN IF NOT EXISTS quoted_at timestamptz;
SELECT pg_temp.add_constraint('public.ride_groups', 'ride_groups_receipt_terms',
  $c$CHECK (settlement_model = 'fixed' OR (richtpreis_cents IS NOT NULL AND seat_cap_cents IS NOT NULL
     AND seat_cap_cents >= seat_price_cents AND buffer_pct > 0))$c$);
COMMENT ON COLUMN public.ride_groups.settlement_model IS
  'fixed = Festpreis (heute), receipt = Abrechnung nach Taxibeleg. Beim Anlegen eingefroren; Default fixed (Dark Launch).';

-- ============================================================================
-- 2. D.2 Abrechnung, Belege, Prüfungen, Bestätigungen, Meldungen, Ereignisse
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.ride_settlements (
  ride_group_id uuid PRIMARY KEY REFERENCES public.ride_groups(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending_ride' CHECK (status IN (
    'pending_ride','awaiting_receipt','extracting','in_review','escalated','resubmit_requested',
    'no_receipt_hold','approved','executing','settled','void')),
  -- eingefrorene Konditionen (Prüfakte ohne Joins lesbar)
  richtpreis_cents integer NOT NULL, seats_total integer NOT NULL, seat_cap_cents integer NOT NULL,
  r_cap_cents integer NOT NULL, fare_low_cents integer, quoted_fare_cents integer,
  effective_departure_at timestamptz NOT NULL,
  receipt_due_at timestamptz NOT NULL,
  -- Einreichung
  trip_shape text CHECK (trip_shape IN ('single_cab','two_cabs')),
  common_destination boolean,
  declared_total_cents integer, declared_tip_cents integer, declared_private_extra_cents integer,
  no_receipt_declared_reason text CHECK (no_receipt_declared_reason IN ('forgot','driver_no_receipt','app_receipt_pending','other')),
  receipts_count smallint NOT NULL DEFAULT 0,
  submitted_at timestamptz,
  rider_notified_at timestamptz,                       -- Beleg-Mail an Mitfahrer tatsächlich verschickt (E.5)
  amount_notified_at timestamptz, shown_amount_cents integer,
  objection_deadline timestamptz,
  settle_due_at timestamptz,
  hold_started_at timestamptz, hold_backstop_at timestamptz,
  escalation_reasons text[] NOT NULL DEFAULT '{}',
  recommendation jsonb,                                -- {decision, amount_cents, reasons[], rule_set_version}
  -- Entscheidung
  approved_total_cents integer CHECK (approved_total_cents > 0),
  approved_tip_cents integer NOT NULL DEFAULT 0 CHECK (approved_tip_cents >= 0),
  approved_private_extra_cents integer NOT NULL DEFAULT 0 CHECK (approved_private_extra_cents >= 0),
  approved_amount_cents integer CHECK (approved_amount_cents > 0),   -- F (geteilt)
  counted_amount_cents integer,                                       -- F_eff
  final_seat_share_cents integer,
  decision text CHECK (decision IN ('approve','adjust','approve_capped','settle_no_receipt','resubmit','dissolve')),
  decided_by_kind text CHECK (decided_by_kind IN ('admin','rules','ai','backstop')),
  decided_by uuid, decided_at timestamptz, decision_reason_code text, decision_note text,
  -- Ausführung
  execution_started_at timestamptz, refunds_done_at timestamptz, transfers_done_at timestamptz, settled_at timestamptz,
  version integer NOT NULL DEFAULT 0,
  notice_generation integer NOT NULL DEFAULT 0,          -- +1 bei jedem Zurücksetzen der Mitfahrer-Mitteilung (E.5)
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_settlements_status_due ON public.ride_settlements (status, settle_due_at);
CREATE INDEX IF NOT EXISTS idx_settlements_status_receipt_due ON public.ride_settlements (status, receipt_due_at);

CREATE TABLE IF NOT EXISTS public.receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id) ON DELETE CASCADE,
  cab_index smallint NOT NULL DEFAULT 1 CHECK (cab_index IN (1,2)),
  uploaded_by uuid NOT NULL,
  storage_path text UNIQUE,                            -- neu kodiertes JPEG; NULL nach Löschfrist
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/webp','image/png')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  width integer, height integer,
  sha256 text NOT NULL,
  phash bigint,                                        -- 64-bit dHash des entzerrten Belegs (weiches Signal); nach phash_lookback_days geleert (H.4)
  original_sha256 text, original_mime text,
  exif_datetime timestamptz, exif_time_in_window boolean, gps_present boolean, gps_near_route_end boolean,
  c2pa_status text CHECK (c2pa_status IN ('absent','valid','invalid','unsupported')),
  capture_source text CHECK (capture_source IN ('camera','library','digital')),   -- nur Telemetrie, nie Prüfeingang
  client_captured_at timestamptz,                      -- nur Telemetrie
  declared_kind text NOT NULL CHECK (declared_kind IN ('meter_print_tse','meter_print','handwritten_or_stamped','app_ereceipt','alt_proof')),
  declared_total_cents integer NOT NULL CHECK (declared_total_cents > 0),
  declared_tip_cents integer NOT NULL DEFAULT 0 CHECK (declared_tip_cents >= 0),
  declared_receipt_date date NOT NULL,
  declared_taxi_number text CHECK (char_length(declared_taxi_number) <= 20),
  tse_serial text, tse_tx_number text, tse_public_key_hash text,
  content_key text,                                    -- sha256(company|taxi_no|Zeit auf Minute|Betrag)
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','rejected')),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  image_deleted_at timestamptz, retention_until timestamptz,
  CHECK (declared_tip_cents < declared_total_cents)
);
ALTER TABLE public.receipts ALTER COLUMN phash DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_receipts_ride ON public.receipts (ride_group_id, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_sha ON public.receipts (sha256);
CREATE INDEX IF NOT EXISTS idx_receipts_uploader ON public.receipts (uploaded_by, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_tse_key ON public.receipts (tse_public_key_hash) WHERE tse_public_key_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_tse_tx ON public.receipts (tse_serial, tse_tx_number)
  WHERE tse_serial IS NOT NULL AND tse_tx_number IS NOT NULL AND status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_content_key ON public.receipts (content_key)
  WHERE content_key IS NOT NULL AND status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_ride_cab_active ON public.receipts (ride_group_id, cab_index) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.receipt_reviews (    -- eine Zeile je Prüfschritt; Trainings-/Evaluationsakte
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid REFERENCES public.receipts(id) ON DELETE SET NULL,
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('rules','blind_read','ai_extraction','admin_decision','backstop')),
  blind boolean NOT NULL DEFAULT false,
  amount_total_cents integer, tip_cents integer,
  receipt_datetime timestamptz, trip_start_at timestamptz, trip_end_at timestamptz,
  taxi_number text, company text, receipt_kind text, distance_km numeric(6,1),
  tse_present boolean, tse jsonb,
  checks jsonb NOT NULL DEFAULT '[]',
  recommendation text CHECK (recommendation IN ('approve','adjust','approve_capped','settle_no_receipt','resubmit','dissolve','escalate')),
  recommended_amount_cents integer,
  decision text CHECK (decision IN ('approve','adjust','approve_capped','settle_no_receipt','resubmit','dissolve','reopen','refund_rider','reclassify_no_show')),
  reason_code text CHECK (reason_code IN ('as_read','tip_removed','typo','above_cap','unreadable','wrong_date',
    'duplicate','no_receipt','alt_proof','detour','objection_upheld','objection_rejected','ride_not_happened','fraud')),
  fraud_label text CHECK (fraud_label IN ('genuine','inflated','reused','other_trip','edited_image','tip_included','typo','unknown')),
  ground_truth_amount_cents integer,
  decided_by text CHECK (decided_by IN ('admin','rules','ai','backstop')),
  decided_by_user uuid,
  time_to_decision_ms integer,
  input_snapshot jsonb,
  input_sha256 text,
  rule_set_version text NOT NULL,
  model text, model_version text, prompt_version text, confidence numeric(4,3), field_confidence jsonb,
  raw_output jsonb,
  latency_ms integer,
  note text,
  drill_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_receipt_reviews_ride ON public.receipt_reviews (ride_group_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.rider_attestations (   -- eine aktuelle Antwort je Mitfahrer und Fahrt
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  membership_status_at_answer text NOT NULL,
  witness boolean NOT NULL,
  linked_to_initiator boolean NOT NULL DEFAULT false,
  ride_happened text CHECK (ride_happened IN ('yes','no','not_there')),
  receipt_answer text CHECK (receipt_answer IN ('confirm','deny','did_not_see')),
  confirmed_amount_cents integer,
  seen_amount_cents integer,
  in_cab_until_end boolean,
  meter_photo_path text,
  answered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_group_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.receipt_objections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id) ON DELETE CASCADE,
  receipt_id uuid REFERENCES public.receipts(id) ON DELETE SET NULL,
  user_id uuid NOT NULL,
  phase text NOT NULL DEFAULT 'pre_settlement' CHECK (phase IN ('pre_settlement','post_settlement')),
  reason_code text NOT NULL CHECK (reason_code IN ('amount_wrong','date_wrong','not_our_taxi','detour','other_taxi','other')),
  witness boolean NOT NULL, linked_to_initiator boolean NOT NULL DEFAULT false,
  seen_amount_cents integer CHECK (seen_amount_cents > 0),
  in_cab_until_end boolean,
  meter_photo_path text,
  note text CHECK (char_length(note) <= 1000),
  initiator_response text CHECK (char_length(initiator_response) <= 1000),
  initiator_responded_at timestamptz,
  recommendation jsonb,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','upheld','rejected','withdrawn')),
  resolved_by uuid, resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_objections_one_open ON public.receipt_objections (ride_group_id, user_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_objections_user ON public.receipt_objections (user_id, resolved_at DESC);

-- Abweichung von D.2: ride_group_id ist für kind = 'config' NULL (eine
-- Konfigurationsänderung gehört zu keiner Fahrt); für alle anderen Arten Pflicht.
CREATE TABLE IF NOT EXISTS public.settlement_events (    -- nur anhängen; inkl. Mitgliedschaftsänderungen (8b)
  id bigserial PRIMARY KEY,
  ride_group_id uuid REFERENCES public.ride_groups(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('transition','membership_change','attestation','objection','notice_sent','refund_status','correction','config','access_refused')),
  from_status text, to_status text,
  actor_kind text NOT NULL CHECK (actor_kind IN ('initiator','rider','admin','rules','ai','cron','system','backstop')),
  actor_id uuid,
  payload jsonb NOT NULL DEFAULT '{}',                 -- nur Codes und Beträge, kein Freitext
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settlement_events_ride_required CHECK (kind = 'config' OR ride_group_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_settlement_events_ride ON public.settlement_events (ride_group_id, id);

CREATE TABLE IF NOT EXISTS public.review_drills (       -- Red-Team-Belege in der Admin-Liste (K.3)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  image_path text NOT NULL, ride_context jsonb NOT NULL, truth jsonb NOT NULL,
  created_by uuid NOT NULL, shown_at timestamptz, answered_at timestamptz, answer jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. D.3 Zahlungen, Korrekturen, Forderungen, Strikes, AGB, Profile
-- ============================================================================
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS buffer_cents integer NOT NULL DEFAULT 0 CHECK (buffer_cents >= 0),
  ADD COLUMN IF NOT EXISTS final_share_cents integer CHECK (final_share_cents >= 0),
  ADD COLUMN IF NOT EXISTS final_fee_cents integer CHECK (final_fee_cents >= 0),
  ADD COLUMN IF NOT EXISTS settlement_refund_cents integer CHECK (settlement_refund_cents >= 0),
  ADD COLUMN IF NOT EXISTS prior_refunded_cents integer CHECK (prior_refunded_cents >= 0),
  ADD COLUMN IF NOT EXISTS platform_absorbed_cents integer CHECK (platform_absorbed_cents >= 0),
  ADD COLUMN IF NOT EXISTS resold_persons smallint CHECK (resold_persons >= 0),
  ADD COLUMN IF NOT EXISTS settlement_refund_status text,
  ADD COLUMN IF NOT EXISTS stripe_settlement_refund_id text,
  ADD COLUMN IF NOT EXISTS settlement_refunded_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_refund_event_at timestamptz,
  ADD COLUMN IF NOT EXISTS out_of_band_paid_cents integer CHECK (out_of_band_paid_cents >= 0),
  ADD COLUMN IF NOT EXISTS tos_accepted_via_checkout boolean;
-- not_needed_refunded: die ganze Zahlung wurde außerhalb der Abrechnung (von
-- Hand im Dashboard) erstattet, bevor unsere Erstattung angelegt war.
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_settlement_refund_status_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_settlement_refund_status_check CHECK (settlement_refund_status IN
  ('none','pending','succeeded','failed','canceled','manual_paid','blocked_chargeback','not_needed_chargeback',
   'not_needed_refunded'));
-- Der Karten-Fingerabdruck (G.4) liegt nicht in payments: über die bestehende
-- Regel "Initiators view group payment status" könnten Initiator:innen ihn
-- sonst für jede Mitfahrer:in lesen. Eigene Tabelle nur für service_role.
DROP INDEX IF EXISTS public.idx_payments_card_fp;
ALTER TABLE public.payments DROP COLUMN IF EXISTS card_fingerprint;
CREATE TABLE IF NOT EXISTS public.payment_signals (
  payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  card_fingerprint text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_signals_card_fp ON public.payment_signals (card_fingerprint, user_id)
  WHERE card_fingerprint IS NOT NULL;

-- amount = share + fee + buffer. Bestandszeilen haben buffer 0 und (join-ride
-- schreibt riderCharge) amount = share + fee. Gibt es Abweichler, bricht die
-- Migration mit einer Liste ab, statt Daten still zu ändern.
DO $$
DECLARE
  violators text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE conname = 'payments_amount_parts' AND conrelid = 'public.payments'::regclass) THEN
    RETURN;
  END IF;
  SELECT string_agg(format('payment=%s amount=%s share=%s fee=%s buffer=%s',
                           id, amount_cents, share_cents, fee_cents, buffer_cents), E'\n' ORDER BY created_at, id)
  INTO violators
  FROM public.payments
  WHERE amount_cents <> share_cents + fee_cents + buffer_cents;
  IF violators IS NOT NULL THEN
    RAISE EXCEPTION 'receipt_settlement: Zahlungen mit amount_cents <> share_cents + fee_cents gefunden, Migration abgebrochen.'
      USING DETAIL = violators,
            HINT = 'Die Zeilen von Hand prüfen (Stripe-Betrag ist maßgeblich) und korrigieren, dann die Migration erneut ausführen.';
  END IF;
  ALTER TABLE public.payments ADD CONSTRAINT payments_amount_parts
    CHECK (amount_cents = share_cents + fee_cents + buffer_cents);
END $$;

SELECT pg_temp.add_constraint('public.payments', 'payments_settlement_parts', $c$CHECK (
  (final_share_cents IS NULL AND final_fee_cents IS NULL AND settlement_refund_cents IS NULL
     AND prior_refunded_cents IS NULL AND platform_absorbed_cents IS NULL)
  OR (final_share_cents IS NOT NULL AND final_fee_cents IS NOT NULL AND settlement_refund_cents IS NOT NULL
     AND prior_refunded_cents IS NOT NULL AND platform_absorbed_cents IS NOT NULL
     AND final_share_cents + final_fee_cents + settlement_refund_cents + prior_refunded_cents
         = amount_cents + platform_absorbed_cents))$c$);
CREATE INDEX IF NOT EXISTS idx_payments_settlement_refund ON public.payments (settlement_refund_status)
  WHERE settlement_refund_status IN ('pending','failed','canceled','blocked_chargeback');

CREATE TABLE IF NOT EXISTS public.settlement_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id),
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  reason_code text NOT NULL CHECK (reason_code IN ('objection_upheld_late','duplicate_found','fraud','other')),
  stripe_refund_id text, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','canceled','manual_paid')),
  last_refund_event_at timestamptz, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.initiator_receivables (   -- mit künftigen Auszahlungen der Initiator:in verrechnet
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  source_ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id),
  correction_id uuid REFERENCES public.settlement_corrections(id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  recovered_cents integer NOT NULL DEFAULT 0 CHECK (recovered_cents >= 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','recovered','written_off')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (recovered_cents <= amount_cents)
);
CREATE INDEX IF NOT EXISTS idx_receivables_user_open ON public.initiator_receivables (user_id) WHERE status = 'open';
-- B.6: höchstens eine offene Korrektur je Zahlung (serialisiert parallele
-- Anfragen; eine verlorene Stripe-Antwort bleibt 'pending' und wird mit
-- demselben Schlüssel fortgesetzt) und höchstens eine Forderung je Korrektur.
CREATE UNIQUE INDEX IF NOT EXISTS uq_corrections_one_pending ON public.settlement_corrections (payment_id)
  WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS uq_receivables_correction ON public.initiator_receivables (correction_id);
CREATE TABLE IF NOT EXISTS public.receivable_recoveries (
  receivable_id uuid NOT NULL REFERENCES public.initiator_receivables(id),
  payment_id uuid NOT NULL REFERENCES public.payments(id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  PRIMARY KEY (receivable_id, payment_id)
);

-- Strikes: neuer Grund receipt_fraud (sperrt sofort, Abschnitt 9)
ALTER TABLE public.strikes DROP CONSTRAINT IF EXISTS strikes_reason_check;
ALTER TABLE public.strikes ADD CONSTRAINT strikes_reason_check
  CHECK (reason IN ('late_cancel_initiator','no_show_initiator','receipt_fraud'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_strikes_receipt_fraud_per_ride ON public.strikes (user_id, ride_group_id)
  WHERE reason = 'receipt_fraud';

CREATE TABLE IF NOT EXISTS public.terms_acceptances (
  user_id uuid NOT NULL, version text NOT NULL, accepted_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('signup','terms_gate','checkout','takeover','create_ride')),
  PRIMARY KEY (user_id, version)
);

-- Nicht in die von Nutzern schreibbaren Spalten aus
-- 20260826181000_profiles_column_grants.sql aufgenommen.
-- Prüfwerte zu Personen (G.5, G.6) nicht in profiles: die bestehende Regel
-- "Users can view profiles of ride group members" gibt Mitfahrenden jede
-- Spalte. Eigene Tabelle, nur service_role (keine Policy für Nutzer).
ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS payout_bank_fingerprint,
  DROP COLUMN IF EXISTS objections_suspended_until;
CREATE TABLE IF NOT EXISTS public.profile_settlement_private (
  user_id uuid PRIMARY KEY,
  payout_bank_fingerprint text,              -- aus dem Connect-Auszahlungskonto
  objections_suspended_until timestamptz,    -- G.5: keine Meldungen bis dahin
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_profile_private_bank_fp ON public.profile_settlement_private (payout_bank_fingerprint)
  WHERE payout_bank_fingerprint IS NOT NULL;

-- ============================================================================
-- 4. D.4 Konfiguration
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.settlement_config (
  key text PRIMARY KEY, value jsonb NOT NULL, description text,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.settlement_config (key, value, description) VALUES
  ('receipt_model_enabled',      'false',          'Neue Fahrten mit Beleg-Abrechnung anlegen'),
  ('review_mode',                '"manual"',       'manual | rules | rules_and_ai'),
  ('ai_shadow',                  'false',          'KI liest mit, entscheidet nie'),
  ('ai_extraction_enabled',      'false',          'Status extracting nutzen'),
  ('legal_gate_version',         '0',              'Erhöhen nach AGB/Datenschutz/DSFA-Freigabe'),
  ('required_legal_gate',        '{"manual":0,"rules":1,"rules_and_ai":2,"ai_shadow":2}', ''),
  ('blind_read_pct',             '100',            'Anteil Blind-Lesung (100 im manual-Modus erzwungen)'),
  ('buffer_pct',                 '10',             'Puffer auf neue Fahrten (eingefroren pro Fahrt)'),
  ('band_low_pct',               '70',             'weiches Signal: unter x % vom Richtpreis'),
  ('plausible_mad_factor',       '3',              'Median ± 3·MAD'),
  ('plausible_min_n',            '20',             'darunter Seed-Spanne fare_low..fare_high'),
  ('quote_tolerance_pct',        '5',              'Beleg über Zusage + 5 % eskaliert'),
  ('receipt_nudge_minutes',      '30',             'Hinweis vor Abfahrt'),
  ('receipt_reminder_hours',     '[2, 24]',        'Erinnerungen nach effektiver Abfahrt'),
  ('receipt_deadline_hours',     '72',             'Danach no_receipt_hold'),
  ('hold_backstop_hours',        '120',            'Danach entscheidet die Regel'),
  ('objection_window_hours',     '48',             'ab tatsächlichem Versand der Mitfahrer-Mail'),
  ('post_settlement_complaint_days','30',          'Korrekturweg'),
  ('resubmit_hours',             '48',             'Frist für neues Foto'),
  ('receipt_replace_max',        '1',              'Ersetzungen pro Fahrt'),
  ('upload_after_arrival_factor','0.6',            'frühester Upload: Abfahrt + 0,6 · Fahrzeit'),
  ('receipt_time_tolerance_min', '{"before": 60, "after": 360}', 'Belegzeit relativ zur effektiven Abfahrt'),
  ('phash_max_distance',         '6',              'weiches Signal'),
  ('phash_lookback_days',        '365',            ''),
  ('rules_sample_pct',           '10',             'Stichprobe, die trotzdem zum Admin geht'),
  ('ai_min_confidence',          '0.9',            ''),
  ('amount_read_tolerance_cents','100',            'gelesen vs. angegeben'),
  ('drift_threshold_pct',        '8',              'Initiator-Drift über Median'),
  ('drift_min_rides',            '3',              ''),
  ('no_receipt_repeat_pct',      '80',             'zweiter Fall ohne Beleg in 180 Tagen'),
  ('objection_rejected_limit',   '2',              'danach nur noch P8 für 180 Tage'),
  ('objection_auto_resolve',     'false',          'Empfehlung automatisch übernehmen'),
  ('evidence_rank',              '["meter_print_tse_consistent","rider_meter_photo","meter_print","app_ereceipt","alt_proof","rider_statement","handwritten_or_stamped"]', 'G.5'),
  ('admin_digest_hours',         '[8, 13, 19]',    'Europe/Berlin'),
  ('ai_provider',                'null',           'Phase 3'),
  ('image_retention_days',       '180',            'bis Steuerberater entscheidet (H.5)'),
  ('rule_set_version',           '"2026-12-r2"',   ''),
  -- Ergänzung zu D.4: TERMS_VERSION_RECEIPT (H.3) als Konfigurationswert, damit
  -- can_upload_receipt() die Annahme der Beleg-AGB prüfen kann.
  ('terms_version_receipt',      '"receipt-1"',    'AGB-Version mit § 5 Abrechnung nach Beleg (H.3)')
ON CONFLICT (key) DO NOTHING;

-- Interne Leser (Fallback = Code-Default, also der sichere Wert)
CREATE OR REPLACE FUNCTION public.settlement_config_int(p_key text, p_default integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT CASE WHEN jsonb_typeof(c.value) = 'number' THEN round((c.value #>> '{}')::numeric)::integer END
     FROM public.settlement_config c WHERE c.key = p_key),
    p_default)
$$;
CREATE OR REPLACE FUNCTION public.settlement_config_bool(p_key text, p_default boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT CASE WHEN jsonb_typeof(c.value) = 'boolean' THEN (c.value #>> '{}')::boolean END
     FROM public.settlement_config c WHERE c.key = p_key),
    p_default)
$$;
CREATE OR REPLACE FUNCTION public.settlement_config_text(p_key text, p_default text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT CASE WHEN jsonb_typeof(c.value) = 'string' THEN c.value #>> '{}' END
     FROM public.settlement_config c WHERE c.key = p_key),
    p_default)
$$;

-- ============================================================================
-- 5. Rechenregeln als SQL-Spiegel von supabase/functions/_shared/settlement.ts
--    (divRound, settlementTerms, upfrontCharge, finalCharge, routeRichtpreis,
--    canTransition, nextRefundStatus). Der Test-Harness vergleicht beide.
-- ============================================================================

-- A.1 divRound: a/b kaufmännisch gerundet (halbe Cent aufwärts), a >= 0, b > 0
CREATE OR REPLACE FUNCTION public.settlement_div_round(a bigint, b bigint) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = '' AS $$
BEGIN
  IF a < 0 OR b <= 0 THEN RAISE EXCEPTION 'settlement_div_round: invalid input %/%', a, b; END IF;
  RETURN (2 * a + b) / (2 * b);
END $$;

-- A.2 Konditionen der Fahrt: s, R_cap, c
CREATE OR REPLACE FUNCTION public.settlement_terms(p_richtpreis integer, p_seats integer, p_fee_pct integer, p_buffer_pct integer)
RETURNS TABLE (seat_share_cents integer, r_cap_cents integer, seat_cap_cents integer)
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_cap bigint;
BEGIN
  IF p_richtpreis IS NULL OR p_richtpreis < 1 THEN RAISE EXCEPTION 'settlement_terms: Richtpreis must be >= 1'; END IF;
  IF p_seats IS NULL OR p_seats < 2 OR p_seats > 8 THEN RAISE EXCEPTION 'settlement_terms: seats must be 2..8'; END IF;
  IF p_fee_pct IS NULL OR p_fee_pct < 0 OR p_buffer_pct IS NULL OR p_buffer_pct < 0 THEN
    RAISE EXCEPTION 'settlement_terms: fee_pct and buffer_pct must be >= 0';
  END IF;
  v_cap := (p_richtpreis::bigint * (100 + p_buffer_pct)) / 100;   -- floor
  seat_share_cents := public.settlement_div_round(p_richtpreis, p_seats)::integer;
  r_cap_cents := v_cap::integer;
  seat_cap_cents := public.settlement_div_round(v_cap, p_seats)::integer;
  RETURN NEXT;
END $$;

-- A.3 Vorab-Betrag einer Buchung mit p Personen (= Kosten bei Fahrpreis R_cap)
CREATE OR REPLACE FUNCTION public.settlement_upfront(p_seat_share integer, p_seat_cap integer, p_fee_pct integer, p_persons integer)
RETURNS TABLE (share_cents integer, fee_cents integer, buffer_cents integer, amount_cents integer)
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_cap_share bigint;
BEGIN
  IF p_persons IS NULL OR p_persons < 1 OR p_persons > 7 THEN RAISE EXCEPTION 'settlement_upfront: num_persons must be 1..7'; END IF;
  share_cents := p_seat_share * p_persons;
  fee_cents := public.settlement_div_round(p_seat_share::bigint * p_persons * p_fee_pct, 100)::integer;
  v_cap_share := p_seat_cap::bigint * p_persons;
  amount_cents := (v_cap_share + public.settlement_div_round(v_cap_share * p_fee_pct, 100))::integer;
  buffer_cents := amount_cents - share_cents - fee_cents;
  IF buffer_cents < 0 THEN RAISE EXCEPTION 'settlement_upfront: seat cap below seat share'; END IF;
  RETURN NEXT;
END $$;

-- A.4 Endbeträge einer Buchung. Wirft, wenn der Endbetrag den Vorab-Betrag
-- übersteigen würde (nie mehr abbuchen als vorab bezahlt).
CREATE OR REPLACE FUNCTION public.settlement_final_charge(
  p_amount integer, p_seat_share integer, p_persons integer, p_resold integer, p_fee_pct integer, p_prior_refunded integer)
RETURNS TABLE (final_share_cents integer, final_fee_cents integer, settlement_refund_cents integer, platform_absorbed_cents integer)
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_k integer := coalesce(p_resold, 0);
  v_x integer := coalesce(p_prior_refunded, 0);
  v_gap bigint;
BEGIN
  IF p_amount < 0 OR p_seat_share < 0 OR p_persons < 1 OR v_k < 0 OR v_x < 0 OR p_fee_pct < 0 THEN
    RAISE EXCEPTION 'settlement_final_charge: invalid input';
  END IF;
  IF v_k > p_persons THEN RAISE EXCEPTION 'settlement_final_charge: resold persons exceed the booking'; END IF;
  final_share_cents := p_seat_share * (p_persons - v_k);
  final_fee_cents := public.settlement_div_round(p_seat_share::bigint * p_persons * p_fee_pct, 100)::integer;
  v_gap := p_amount::bigint - final_share_cents - final_fee_cents;
  IF v_gap < 0 THEN RAISE EXCEPTION 'never_charge_more: final amount exceeds the upfront amount'; END IF;
  settlement_refund_cents := greatest(0, v_gap - v_x)::integer;
  platform_absorbed_cents := greatest(0, v_x - v_gap)::integer;
  RETURN NEXT;
END $$;

-- A.2 Richtpreis R einer neuen Fahrt: je Richtung (Fallback fixed_price_cents),
-- ab 5 Plätzen plus Großraum-Zuschlag. Der Zuschlag ist Teil von R und damit
-- auch des Deckels R_cap = R + 10 % (München 96 € + 10 € = 106 €, Deckel 116,60 €).
CREATE OR REPLACE FUNCTION public.route_richtpreis(p_route uuid, p_direction text, p_seats integer)
RETURNS TABLE (richtpreis_cents integer, base_cents integer, surcharge_cents integer, vehicle_class text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.routes%ROWTYPE;
BEGIN
  IF p_direction NOT IN ('to_hub','from_hub') THEN RAISE EXCEPTION 'route_richtpreis: invalid direction %', p_direction; END IF;
  SELECT * INTO r FROM public.routes WHERE id = p_route;
  IF NOT FOUND THEN RAISE EXCEPTION 'route_not_found'; END IF;
  base_cents := coalesce(CASE p_direction WHEN 'to_hub' THEN r.richtpreis_to_hub_cents ELSE r.richtpreis_from_hub_cents END,
                         r.fixed_price_cents);
  vehicle_class := CASE WHEN p_seats >= 5 THEN 'large' ELSE 'standard' END;
  surcharge_cents := CASE WHEN vehicle_class = 'large' THEN r.large_vehicle_surcharge_cents ELSE 0 END;
  richtpreis_cents := base_cents + surcharge_cents;
  RETURN NEXT;
END $$;

-- B.3 erlaubte Übergänge (ohne #1, den Insert). Gleicher Status = Patch,
-- erlaubt außer in settled/void. extracting -> void ergänzt (B.5: Auflösen
-- muss in jedem Status vor executing möglich sein).
CREATE OR REPLACE FUNCTION public.settlement_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_from IS NULL OR p_to IS NULL THEN false
    WHEN p_from = p_to THEN p_from = ANY (ARRAY['pending_ride','awaiting_receipt','extracting','in_review','escalated',
                                                 'resubmit_requested','no_receipt_hold','approved','executing'])
    ELSE p_to = ANY (CASE p_from
      WHEN 'pending_ride'       THEN ARRAY['awaiting_receipt','void']
      WHEN 'awaiting_receipt'   THEN ARRAY['in_review','escalated','approved','extracting','no_receipt_hold','void']
      WHEN 'extracting'         THEN ARRAY['in_review','escalated','approved','void']
      WHEN 'in_review'          THEN ARRAY['escalated','approved','resubmit_requested','void']
      WHEN 'escalated'          THEN ARRAY['approved','resubmit_requested','void']
      WHEN 'resubmit_requested' THEN ARRAY['in_review','escalated','approved','extracting','no_receipt_hold','void']
      WHEN 'no_receipt_hold'    THEN ARRAY['escalated','approved','resubmit_requested','void']
      WHEN 'approved'           THEN ARRAY['escalated','in_review','executing','void']
      WHEN 'executing'          THEN ARRAY['settled']
      ELSE ARRAY[]::text[]
    END)
  END
$$;

-- C.3 Erstattungsstatus: erlaubte Übergänge
CREATE OR REPLACE FUNCTION public.settlement_refund_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(p_to = ANY (CASE p_from
    WHEN 'pending'            THEN ARRAY['succeeded','failed','canceled','blocked_chargeback','not_needed_refunded']
    WHEN 'succeeded'          THEN ARRAY['failed','canceled']
    WHEN 'failed'             THEN ARRAY['manual_paid']
    WHEN 'canceled'           THEN ARRAY['manual_paid']
    WHEN 'blocked_chargeback' THEN ARRAY['pending','not_needed_chargeback']
    ELSE ARRAY[]::text[]
  END), false)
$$;

-- ============================================================================
-- 6. BUGFIX: Weiterverkauf spät stornierter Plätze (A.6, M1), auch Festpreis
--
-- Fehler: reserve_membership (20260707100000_v2_rebuild.sql) zählt nur
-- pending_payment/active-Plätze. Ein Platz, der < 24 h vor Abfahrt storniert
-- wurde (cancelled_late, Zahlung retained), wird bis 60 min vor Abfahrt neu
-- verkauft. Heute (Festpreis) bekommt die Initiator:in dann den Anteil des
-- Stornierenden UND des Nachbuchers: mehr als ihren Kostenanteil (verletzt
-- "die Initiator:in verdient nie").
--
-- Entscheidung der Spec (M1): Plätze bleiben verkäuflich (reserve_membership
-- bleibt deshalb bewusst unverändert, Festpreis-Buchungen laufen wie heute);
-- stattdessen wird der Überhang bei der Auszahlung gekappt:
--   P_held = Summe der Personen über active-, no_show- und einbehaltene
--            cancelled_late-Buchungen (Initiator:in ausgenommen),
--   K      = seats_total - Personen der aktuellen Initiator:in,
--   E      = max(0, P_held - K) geht an die cancelled_late-Buchungen, früheste
--            Stornierung zuerst (Gleichstand: Zahlungs-ID), je k = min(E_rest, p).
-- Belegfahrten: final_share = f * (p - k) (A.4). Festpreis: Buchung mit k > 0
-- wird ganz erstattet (planPayout in _shared/money.ts, folgende Stufe).
-- unassigned_excess > 0 ist eine Invariantenverletzung (capacity_invariant).
--
-- ride_resale_allocation() ist die einzige Stelle, die k berechnet; Spiegel
-- von allocateResoldPersons() in _shared/settlement.ts.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.ride_resale_allocation(p_group uuid)
RETURNS TABLE (
  membership_id uuid, payment_id uuid, user_id uuid, kind text, num_persons integer,
  cancelled_at timestamptz, payment_status text, resold_persons integer,
  capacity integer, held_persons integer, unassigned_excess integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH g AS (
    SELECT rg.id, rg.seats_total, rg.initiator_id,
           coalesce((SELECT m.num_persons FROM public.memberships m
                     WHERE m.ride_group_id = rg.id AND m.user_id = rg.initiator_id AND m.status = 'active'
                     ORDER BY m.joined_at DESC LIMIT 1), 1) AS initiator_persons
    FROM public.ride_groups rg
    WHERE rg.id = p_group
  ),
  held AS (
    SELECT m.id AS membership_id, p.id AS payment_id, m.user_id, m.status AS kind, m.num_persons,
           m.cancelled_at, p.status AS payment_status
    FROM g
    JOIN public.memberships m ON m.ride_group_id = g.id
    JOIN public.payments p ON p.membership_id = m.id
    WHERE m.role = 'rider' AND m.user_id <> g.initiator_id
      AND (   (m.status IN ('active','no_show') AND p.status IN ('paid','retained','transfer_failed','transferred'))
           OR (m.status = 'cancelled_late'      AND p.status IN ('retained','transfer_failed','transferred')))
  ),
  totals AS (
    SELECT (g.seats_total - g.initiator_persons)::integer AS capacity,
           coalesce((SELECT sum(h.num_persons) FROM held h), 0)::integer AS held_persons,
           coalesce((SELECT sum(h.num_persons) FROM held h WHERE h.kind = 'cancelled_late'), 0)::integer AS late_persons
    FROM g
  ),
  late AS (
    SELECT h.membership_id,
           coalesce(sum(h.num_persons) OVER (ORDER BY h.cancelled_at ASC NULLS LAST, h.payment_id ASC
                                             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)::integer AS before
    FROM held h
    WHERE h.kind = 'cancelled_late'
  )
  SELECT h.membership_id, h.payment_id, h.user_id, h.kind, h.num_persons, h.cancelled_at, h.payment_status,
         CASE WHEN h.kind = 'cancelled_late'
              THEN greatest(0, least(h.num_persons, greatest(0, t.held_persons - t.capacity) - l.before))
              ELSE 0 END::integer,
         t.capacity, t.held_persons,
         greatest(0, greatest(0, t.held_persons - t.capacity) - t.late_persons)::integer
  FROM held h
  CROSS JOIN totals t
  LEFT JOIN late l ON l.membership_id = h.membership_id
  ORDER BY h.cancelled_at ASC NULLS FIRST, h.payment_id
$$;
COMMENT ON FUNCTION public.ride_resale_allocation(uuid) IS
  'A.6: weiterverkaufte Personen k je gehaltener Buchung (Bugfix Weiterverkauf spät stornierter Plätze, Festpreis und Beleg).';

-- ============================================================================
-- 7. D.5 Hilfsfunktionen
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_admin(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce((SELECT is_admin FROM public.profiles WHERE user_id = p_user), false) $$;
COMMENT ON FUNCTION public.is_admin(uuid) IS
  'Nur service_role. Policies und Lesefunktionen nutzen current_user_is_admin(), damit niemand fremde Konten auf Adminrechte abfragen kann.';

-- Adminprüfung nur für die eigene Sitzung (Policies, Lesefunktionen)
CREATE OR REPLACE FUNCTION public.current_user_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT auth.uid() IS NOT NULL AND coalesce((SELECT p.is_admin FROM public.profiles p WHERE p.user_id = auth.uid()), false) $$;

CREATE OR REPLACE FUNCTION public.receipt_ride_id(p_name text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN RETURN split_part(p_name, '/', 1)::uuid; EXCEPTION WHEN others THEN RETURN NULL; END $$;

-- Initiator:in darf ein Belegfoto hochladen (Storage-Policy)
CREATE OR REPLACE FUNCTION public.can_upload_receipt(p_ride uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  g record;
  s record;
  v_objects integer;
  v_replaced integer;
BEGIN
  IF v_uid IS NULL OR p_ride IS NULL THEN RETURN false; END IF;
  SELECT rg.status, rg.departure_at, rg.initiator_id, rg.settlement_model INTO g
  FROM public.ride_groups rg WHERE rg.id = p_ride;
  IF NOT FOUND OR g.settlement_model <> 'receipt' OR g.initiator_id <> v_uid
     OR g.status <> 'locked' OR g.departure_at > now() THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.terms_acceptances t
                 WHERE t.user_id = v_uid
                   AND t.version = public.settlement_config_text('terms_version_receipt', 'receipt-1')) THEN
    RETURN false;
  END IF;
  SELECT rs.status, rs.objection_deadline INTO s FROM public.ride_settlements rs WHERE rs.ride_group_id = p_ride;
  IF NOT FOUND THEN RETURN false; END IF;
  IF s.status IN ('in_review','escalated','approved') THEN
    -- Ersatzbeleg (B.3 #6): höchstens receipt_replace_max, vor Ablauf der Meldefrist
    SELECT count(*) INTO v_replaced FROM public.receipts r
    WHERE r.ride_group_id = p_ride AND r.status = 'superseded';
    IF v_replaced >= public.settlement_config_int('receipt_replace_max', 1)
       OR (s.objection_deadline IS NOT NULL AND now() >= s.objection_deadline) THEN
      RETURN false;
    END IF;
  ELSIF s.status NOT IN ('pending_ride','awaiting_receipt','resubmit_requested','no_receipt_hold') THEN
    RETURN false;
  END IF;
  SELECT count(*) INTO v_objects FROM storage.objects o
  WHERE o.bucket_id IN ('receipts','receipt-originals')
    AND o.name LIKE p_ride::text || '/%'
    AND split_part(o.name, '/', 2) <> 'witness';
  RETURN v_objects < 8;
END $$;

-- Mitfahrer:in (aktiv bei Abfahrt) darf ein Taxameter-Foto hochladen
CREATE OR REPLACE FUNCTION public.can_upload_witness_photo(p_ride uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v record;
  v_objects integer;
BEGIN
  IF v_uid IS NULL OR p_ride IS NULL THEN RETURN false; END IF;
  SELECT rs.status, rs.objection_deadline, rg.departure_at, rg.initiator_id INTO v
  FROM public.ride_settlements rs JOIN public.ride_groups rg ON rg.id = rs.ride_group_id
  WHERE rs.ride_group_id = p_ride;
  IF NOT FOUND OR v.status IN ('executing','settled','void') OR v.departure_at > now()
     OR (v.objection_deadline IS NOT NULL AND now() >= v.objection_deadline) THEN
    RETURN false;
  END IF;
  IF v.initiator_id = v_uid OR NOT EXISTS (
       SELECT 1 FROM public.memberships m
       WHERE m.ride_group_id = p_ride AND m.user_id = v_uid AND m.role = 'rider' AND m.status = 'active') THEN
    RETURN false;
  END IF;
  SELECT count(*) INTO v_objects FROM storage.objects o
  WHERE o.bucket_id = 'receipts' AND o.name LIKE p_ride::text || '/witness/%';
  RETURN v_objects < 16;
END $$;

-- Wer ein Objekt hochgeladen hat. Storage list() liefert den owner nicht,
-- die Functions prüfen ihn hierüber (nur service_role).
CREATE OR REPLACE FUNCTION public.storage_object_owner(p_bucket text, p_name text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(o.owner_id, o.owner::text) FROM storage.objects o
  WHERE o.bucket_id = p_bucket AND o.name = p_name
  LIMIT 1
$$;

-- Initiator:in, Admin oder bei Abfahrt aktives Mitglied darf das Belegbild sehen
CREATE OR REPLACE FUNCTION public.can_view_receipt_image(p_ride uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND p_ride IS NOT NULL AND (
       public.current_user_is_admin()
    OR EXISTS (SELECT 1 FROM public.ride_groups g WHERE g.id = p_ride AND g.initiator_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.memberships m
               WHERE m.ride_group_id = p_ride AND m.user_id = auth.uid() AND m.status = 'active'))
$$;

-- B.2 effektive Abfahrt T0' (Spiegel von effectiveDepartureAt)
CREATE OR REPLACE FUNCTION public.compute_effective_departure(p_ride uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN g.direction <> 'from_hub' THEN g.departure_at
    ELSE greatest(g.departure_at,
                  least(g.departure_at + interval '12 hours',
                        coalesce((SELECT max(m.flight_estimated_at) FROM public.memberships m
                                  WHERE m.ride_group_id = g.id AND m.status = 'active'), g.departure_at)))
  END
  FROM public.ride_groups g WHERE g.id = p_ride
$$;

-- B.3: einziger Schreiber von ride_settlements.status.
-- Ergebnis: {applied, reason?, status, version}. Gründe ohne Änderung:
-- not_found, unchanged, settlement_executing, status_mismatch, version_conflict,
-- ride_not_locked, not_departed, not_due, open_dispute, open_objection,
-- initiator_blocked. Ungültiger Übergang oder Patch-Schlüssel = Programmierfehler
-- -> Exception.
-- p_ride_statuses (nur für 'void'): die Fahrt muss unter der Sperre noch in
-- einem dieser Status sein, sonst 'ride_status_mismatch' (B.5: erst
-- Abrechnung auflösen, dann Fahrt; eine Übernahme, die dazwischen die Fahrt
-- wieder öffnet, lässt die Abrechnung lebendig).
DROP FUNCTION IF EXISTS public.settlement_transition(uuid, text[], text, jsonb, text, uuid, integer);
CREATE OR REPLACE FUNCTION public.settlement_transition(
  p_ride uuid,
  p_from text[],
  p_to text,
  p_patch jsonb DEFAULT '{}'::jsonb,
  p_actor_kind text DEFAULT 'system',
  p_actor_id uuid DEFAULT NULL,
  p_expected_version integer DEFAULT NULL,
  p_ride_statuses text[] DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c_allowed constant text[] := ARRAY[
    'effective_departure_at','receipt_due_at','quoted_fare_cents','fare_low_cents',
    'trip_shape','common_destination','declared_total_cents','declared_tip_cents','declared_private_extra_cents',
    'no_receipt_declared_reason','receipts_count','submitted_at','rider_notified_at','amount_notified_at',
    'shown_amount_cents','objection_deadline','settle_due_at','hold_started_at','hold_backstop_at',
    'escalation_reasons','recommendation','approved_total_cents','approved_tip_cents',
    'approved_private_extra_cents','approved_amount_cents','counted_amount_cents','final_seat_share_cents',
    'decision','decided_by_kind','decided_by','decided_at','decision_reason_code','decision_note',
    'execution_started_at','refunds_done_at','transfers_done_at','settled_at'];
  s public.ride_settlements%ROWTYPE;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_ride record;
  v_key text;
  v_set text := '';
  v_reasons text[];
  v_reason text;
  v_version integer;
  v_generation integer;
  v_bump integer := 0;
BEGIN
  IF p_to IS NULL OR p_from IS NULL OR cardinality(p_from) = 0 THEN
    RAISE EXCEPTION 'settlement_transition: p_from and p_to are required';
  END IF;
  IF p_actor_kind IS NULL OR p_actor_kind NOT IN ('initiator','rider','admin','rules','ai','cron','system','backstop') THEN
    RAISE EXCEPTION 'settlement_transition: invalid actor kind %', p_actor_kind;
  END IF;
  IF jsonb_typeof(v_patch) <> 'object' THEN RAISE EXCEPTION 'settlement_transition: patch must be an object'; END IF;

  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;

  -- B.5: Auflösen und Ausführung sperren zusätzlich die Fahrt (Reihenfolge:
  -- erst Abrechnung, dann Fahrt). FOR NO KEY UPDATE schließt jedes UPDATE der
  -- Fahrt (z. B. dissolveRide) aus, blockiert aber keine FK-Inserts.
  IF p_to IN ('executing','void') THEN
    SELECT rg.status, rg.departure_at, rg.initiator_id INTO v_ride
    FROM public.ride_groups rg WHERE rg.id = p_ride FOR NO KEY UPDATE;
  END IF;

  IF s.status = p_to AND s.status IN ('settled','void') THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'unchanged', 'status', s.status, 'version', s.version);
  END IF;
  IF p_to = 'void' AND s.status IN ('executing','settled') THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'settlement_executing', 'status', s.status, 'version', s.version);
  END IF;
  IF NOT (s.status = ANY (p_from)) THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'status_mismatch', 'status', s.status, 'version', s.version);
  END IF;
  IF p_expected_version IS NOT NULL AND p_expected_version <> s.version THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'version_conflict', 'status', s.status, 'version', s.version);
  END IF;
  -- Auflösen nur, solange die Fahrt im erwarteten Status ist (unter der
  -- Fahrt-Sperre oben): eine Übernahme, die zwischen Lesen und Auflösen
  -- gewinnt, lässt die Abrechnung lebendig (v_ride ist nur für void gesetzt).
  IF p_to = 'void' AND p_ride_statuses IS NOT NULL THEN
    IF NOT (v_ride.status = ANY (p_ride_statuses)) THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'ride_status_mismatch', 'status', s.status, 'version', s.version,
                                'ride_status', v_ride.status);
    END IF;
  END IF;
  IF NOT public.settlement_transition_allowed(s.status, p_to) THEN
    RAISE EXCEPTION 'settlement_transition: invalid transition % -> %', s.status, p_to;
  END IF;

  -- Wächter (B.3)
  IF p_to = 'awaiting_receipt' AND s.status = 'pending_ride' THEN
    SELECT rg.status, rg.departure_at INTO v_ride FROM public.ride_groups rg WHERE rg.id = p_ride;
    IF v_ride.status <> 'locked' THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'ride_not_locked', 'status', s.status, 'version', s.version);
    END IF;
    IF v_ride.departure_at > now() THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'not_departed', 'status', s.status, 'version', s.version);
    END IF;
  END IF;
  IF p_to = 'executing' AND s.status <> 'executing' THEN
    IF v_ride.status <> 'locked' THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'ride_not_locked', 'status', s.status, 'version', s.version);
    END IF;
    IF s.settle_due_at IS NULL OR s.settle_due_at > now() THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'not_due', 'status', s.status, 'version', s.version);
    END IF;
    IF EXISTS (SELECT 1 FROM public.disputes d WHERE d.ride_group_id = p_ride AND d.status = 'open') THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'open_dispute', 'status', s.status, 'version', s.version);
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt_objections o WHERE o.ride_group_id = p_ride AND o.status = 'open') THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'open_objection', 'status', s.status, 'version', s.version);
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.user_id = v_ride.initiator_id AND pr.blocked_at IS NOT NULL) THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'initiator_blocked', 'status', s.status, 'version', s.version);
    END IF;
  END IF;
  IF p_to = 'approved' AND s.status <> 'approved'
     AND EXISTS (SELECT 1 FROM public.receipt_objections o WHERE o.ride_group_id = p_ride AND o.status = 'open') THEN
    -- B.3 #10: jede offene Meldung wird mit der Entscheidung erledigt
    RETURN jsonb_build_object('applied', false, 'reason', 'open_objection', 'status', s.status, 'version', s.version);
  END IF;

  -- Zeitstempel, die zum Übergang gehören (überschreibbar per Patch)
  IF p_to = 'no_receipt_hold' AND s.status <> 'no_receipt_hold' THEN
    IF NOT v_patch ? 'hold_started_at' THEN v_patch := v_patch || jsonb_build_object('hold_started_at', now()); END IF;
    IF NOT v_patch ? 'hold_backstop_at' THEN
      v_patch := v_patch || jsonb_build_object('hold_backstop_at',
        (v_patch->>'hold_started_at')::timestamptz
          + make_interval(hours => public.settlement_config_int('hold_backstop_hours', 120)));
    END IF;
  END IF;
  IF p_to = 'approved' AND s.status <> 'approved' AND NOT v_patch ? 'decided_at' THEN
    v_patch := v_patch || jsonb_build_object('decided_at', now());
  END IF;
  IF p_to = 'executing' AND s.status <> 'executing' AND NOT v_patch ? 'execution_started_at' THEN
    v_patch := v_patch || jsonb_build_object('execution_started_at', now());
  END IF;
  IF p_to = 'settled' AND NOT v_patch ? 'settled_at' THEN
    v_patch := v_patch || jsonb_build_object('settled_at', now());
  END IF;

  -- Patch nur über die Whitelist
  FOR v_key IN SELECT jsonb_object_keys(v_patch) LOOP
    IF v_key IN ('add_escalation_reasons','escalation_reasons') THEN CONTINUE; END IF;
    IF NOT v_key = ANY (c_allowed) THEN
      RAISE EXCEPTION 'settlement_transition: invalid patch key %', v_key;
    END IF;
    v_set := v_set || format(', %I = r.%I', v_key, v_key);
  END LOOP;

  v_reasons := s.escalation_reasons;
  IF v_patch ? 'escalation_reasons' THEN
    v_reasons := ARRAY(SELECT jsonb_array_elements_text(v_patch->'escalation_reasons'));
  END IF;
  IF v_patch ? 'add_escalation_reasons' THEN
    FOR v_reason IN SELECT jsonb_array_elements_text(v_patch->'add_escalation_reasons') LOOP
      IF NOT v_reason = ANY (v_reasons) THEN v_reasons := v_reasons || v_reason; END IF;
    END LOOP;
  END IF;

  -- E.5: notices queued before a reset belong to an older generation
  IF v_patch ? 'rider_notified_at' AND v_patch->>'rider_notified_at' IS NULL THEN v_bump := 1; END IF;

  EXECUTE format(
    'UPDATE public.ride_settlements t SET status = $1, version = t.version + 1, escalation_reasons = $2,
            notice_generation = t.notice_generation + $5%s
     FROM jsonb_populate_record(NULL::public.ride_settlements, $3) r
     WHERE t.ride_group_id = $4
     RETURNING t.version, t.notice_generation', v_set)
  INTO v_version, v_generation
  USING p_to, v_reasons, v_patch, p_ride, v_bump;

  INSERT INTO public.settlement_events (ride_group_id, kind, from_status, to_status, actor_kind, actor_id, payload)
  VALUES (p_ride, 'transition', s.status, p_to, p_actor_kind, p_actor_id,
          jsonb_build_object('version', v_version, 'patch', v_patch - 'decision_note'));

  RETURN jsonb_build_object('applied', true, 'from', s.status, 'status', p_to, 'version', v_version,
                            'notice_generation', v_generation);
END $$;

-- C.3 Erstattungsstatus (Spiegel von nextRefundStatus). Ergebnis: applied,
-- unchanged, ignored_stale, ignored_sticky, not_allowed, not_found.
CREATE OR REPLACE FUNCTION public.set_settlement_refund_status(
  p_payment uuid, p_to text, p_event_created timestamptz DEFAULT NULL, p_out_of_band_paid_cents integer DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  p public.payments%ROWTYPE;
  v_outcome text;
BEGIN
  IF p_to IS NULL OR p_to NOT IN ('none','pending','succeeded','failed','canceled','manual_paid','blocked_chargeback',
                                  'not_needed_chargeback','not_needed_refunded') THEN
    RAISE EXCEPTION 'set_settlement_refund_status: invalid status %', p_to;
  END IF;
  SELECT * INTO p FROM public.payments WHERE id = p_payment FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;

  IF p.settlement_refund_status IS NULL THEN
    v_outcome := 'not_allowed';
  ELSIF p_event_created IS NOT NULL AND p.last_refund_event_at IS NOT NULL AND p_event_created <= p.last_refund_event_at THEN
    v_outcome := 'ignored_stale';
  ELSIF p.settlement_refund_status = p_to THEN
    v_outcome := 'unchanged';
  ELSIF p.settlement_refund_status IN ('failed','canceled','manual_paid','not_needed_chargeback','not_needed_refunded')
        AND p_to IN ('succeeded','pending') THEN
    v_outcome := 'ignored_sticky';
  ELSIF public.settlement_refund_transition_allowed(p.settlement_refund_status, p_to) THEN
    v_outcome := 'applied';
  ELSE
    v_outcome := 'not_allowed';
  END IF;

  IF v_outcome IN ('applied','unchanged') THEN
    UPDATE public.payments SET
      settlement_refund_status = p_to,
      last_refund_event_at = CASE WHEN p_event_created IS NULL THEN last_refund_event_at
                                  ELSE greatest(coalesce(last_refund_event_at, p_event_created), p_event_created) END,
      settlement_refunded_at = CASE WHEN p_to = 'succeeded' THEN coalesce(settlement_refunded_at, now()) ELSE settlement_refunded_at END,
      out_of_band_paid_cents = CASE WHEN p_to = 'manual_paid' AND v_outcome = 'applied'
                                    THEN coalesce(p_out_of_band_paid_cents, settlement_refund_cents)
                                    ELSE out_of_band_paid_cents END,
      updated_at = now()
    WHERE id = p_payment;
  END IF;
  IF v_outcome = 'applied' THEN
    INSERT INTO public.settlement_events (ride_group_id, kind, from_status, to_status, actor_kind, payload)
    VALUES (p.ride_group_id, 'refund_status', p.settlement_refund_status, p_to, 'system',
            jsonb_build_object('payment_id', p.id, 'event_created', p_event_created));
  END IF;
  RETURN v_outcome;
END $$;

-- B.2 Meldefrist und Ausführungszeitpunkt neu berechnen (Spiegel von
-- objectionDeadline/settleDueAt). Sperrt die Abrechnung; ändert keinen Status.
CREATE OR REPLACE FUNCTION public.settlement_refresh_due(p_ride uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.ride_settlements%ROWTYPE;
  v_payout_due timestamptz;
  v_latest timestamptz;
  v_deadline timestamptz;
  v_settle timestamptz;
  v_held integer;
BEGIN
  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT payout_due_at INTO v_payout_due FROM public.ride_groups WHERE id = p_ride;
  IF s.rider_notified_at IS NOT NULL THEN
    v_latest := greatest(s.rider_notified_at, coalesce(s.amount_notified_at, s.rider_notified_at));
    v_deadline := greatest(v_latest + make_interval(hours => public.settlement_config_int('objection_window_hours', 48)),
                           v_payout_due);
  END IF;
  SELECT count(*) INTO v_held FROM public.ride_resale_allocation(p_ride) a
  WHERE a.payment_status IN ('paid','retained','transfer_failed');
  IF v_held = 0 THEN
    v_settle := v_payout_due;
  ELSIF s.shown_amount_cents IS NULL
        OR (s.counted_amount_cents IS NOT NULL AND s.counted_amount_cents > s.shown_amount_cents) THEN
    v_settle := NULL;                    -- Mitfahrer haben den Betrag noch nicht gesehen
  ELSIF v_deadline IS NULL THEN
    v_settle := NULL;
  ELSE
    v_settle := greatest(v_deadline, v_payout_due);
  END IF;
  UPDATE public.ride_settlements
  SET objection_deadline = v_deadline, settle_due_at = v_settle
  WHERE ride_group_id = p_ride;
  RETURN jsonb_build_object('objection_deadline', v_deadline, 'settle_due_at', v_settle);
END $$;

-- E.5: Mail an Mitfahrer tatsächlich verschickt (Aufruf aus process-email-queue
-- je erfolgreich versandter Nachricht). Mehrfachaufrufe derselben Mitteilung
-- (eine Mail je Mitfahrer) ändern nichts; ein höherer Betrag startet die Frist
-- neu, ein niedrigerer nie.
-- p_generation: notice_generation beim Einreihen der Mail. Eine Mail aus
-- einer älteren Generation (Beleg ersetzt, neu angefordert) startet nichts.
DROP FUNCTION IF EXISTS public.mark_settlement_notice_sent(uuid, text, integer);
CREATE OR REPLACE FUNCTION public.mark_settlement_notice_sent(p_ride uuid, p_kind text, p_shown_amount_cents integer DEFAULT NULL,
                                                              p_generation integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.ride_settlements%ROWTYPE;
  v_restart boolean := false;
  v_shown integer;
  v_due jsonb;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('receipt','amount') THEN
    RAISE EXCEPTION 'mark_settlement_notice_sent: invalid kind %', p_kind;
  END IF;
  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  IF s.status IN ('executing','settled','void') THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'too_late', 'status', s.status);
  END IF;
  IF p_generation IS NOT NULL AND p_generation <> s.notice_generation THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'stale_notice', 'status', s.status);
  END IF;

  v_shown := s.shown_amount_cents;
  IF p_kind = 'receipt' THEN
    v_restart := s.rider_notified_at IS NULL
                 OR (p_shown_amount_cents IS NOT NULL AND (v_shown IS NULL OR p_shown_amount_cents > v_shown));
  ELSE
    v_restart := s.amount_notified_at IS NULL OR v_shown IS NULL
                 OR (p_shown_amount_cents IS NOT NULL AND p_shown_amount_cents > v_shown);
  END IF;
  -- Ein später zugestelltes älteres Schreiben senkt den gezeigten Betrag nie.
  IF p_shown_amount_cents IS NOT NULL THEN v_shown := greatest(coalesce(s.shown_amount_cents, 0), p_shown_amount_cents); END IF;

  UPDATE public.ride_settlements SET
    rider_notified_at = CASE WHEN p_kind = 'receipt' AND v_restart THEN now() ELSE rider_notified_at END,
    amount_notified_at = CASE WHEN p_kind = 'amount' AND v_restart THEN now() ELSE amount_notified_at END,
    shown_amount_cents = v_shown
  WHERE ride_group_id = p_ride;
  v_due := public.settlement_refresh_due(p_ride);

  IF v_restart OR v_shown IS DISTINCT FROM s.shown_amount_cents THEN
    INSERT INTO public.settlement_events (ride_group_id, kind, actor_kind, payload)
    VALUES (p_ride, 'notice_sent', 'system',
            jsonb_build_object('kind', p_kind, 'shown_amount_cents', v_shown, 'restarted', v_restart));
  END IF;
  RETURN jsonb_build_object('applied', v_restart OR v_shown IS DISTINCT FROM s.shown_amount_cents,
                            'restarted', v_restart) || coalesce(v_due, '{}'::jsonb);
END $$;

-- Weiches Signal: ähnliche Belegbilder (lineare Suche im Zeitfenster)
CREATE OR REPLACE FUNCTION public.find_similar_receipts(
  p_phash bigint, p_sha text, p_exclude_ride uuid,
  p_max_distance integer DEFAULT 6, p_since timestamptz DEFAULT (now() - interval '365 days'))
RETURNS TABLE (receipt_id uuid, ride_group_id uuid, uploaded_by uuid, uploaded_at timestamptz,
               status text, distance integer, same_sha boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.id, r.ride_group_id, r.uploaded_by, r.uploaded_at, r.status,
         bit_count((r.phash # p_phash)::bit(64))::integer AS distance,
         r.sha256 = p_sha AS same_sha
  FROM public.receipts r
  WHERE r.uploaded_at >= coalesce(p_since, now() - interval '365 days')
    AND (p_exclude_ride IS NULL OR r.ride_group_id <> p_exclude_ride)
    AND (r.sha256 = p_sha
         OR (r.phash IS NOT NULL AND p_phash IS NOT NULL
             AND bit_count((r.phash # p_phash)::bit(64)) <= coalesce(p_max_distance, 6)))
  ORDER BY 6, r.uploaded_at DESC
  LIMIT 20
$$;

-- TSE-Schlüssel: bei wie vielen Initiator:innen und Unternehmen gesehen
CREATE OR REPLACE FUNCTION public.tse_key_reputation(p_key_hash text)
RETURNS TABLE (receipts integer, distinct_initiators integer, distinct_companies integer,
               first_seen timestamptz, last_seen timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::integer,
         count(DISTINCT r.uploaded_by)::integer,
         (SELECT count(DISTINCT lower(rv.company))::integer
          FROM public.receipt_reviews rv JOIN public.receipts r2 ON r2.id = rv.receipt_id
          WHERE r2.tse_public_key_hash = p_key_hash AND rv.company IS NOT NULL),
         min(r.uploaded_at), max(r.uploaded_at)
  FROM public.receipts r
  WHERE r.tse_public_key_hash = p_key_hash
$$;

-- G.2-Eingaben zur Initiator:in (Vorgeschichte, Drift, Häufigkeit)
-- p_exclude_ride: the ride being decided. Its own earlier decision (reopen,
-- refund_rider, objection) is not a previous case (A.9 "already had", N.3).
DROP FUNCTION IF EXISTS public.initiator_signals(uuid);
CREATE OR REPLACE FUNCTION public.initiator_signals(p_user uuid, p_exclude_ride uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'blocked', coalesce((SELECT pr.blocked_at IS NOT NULL FROM public.profiles pr WHERE pr.user_id = p_user), false),
    'receipts_30d', (SELECT count(*) FROM public.receipts r
                     WHERE r.uploaded_by = p_user AND r.uploaded_at > now() - interval '30 days'),
    'no_receipt_180d', (SELECT count(*) FROM public.ride_settlements s JOIN public.ride_groups g ON g.id = s.ride_group_id
                        WHERE g.initiator_id = p_user AND s.decision = 'settle_no_receipt'
                          AND s.ride_group_id IS DISTINCT FROM p_exclude_ride
                          AND s.decided_at > now() - interval '180 days'),
    'upheld_objections_180d', (SELECT count(*) FROM public.receipt_objections o JOIN public.ride_groups g ON g.id = o.ride_group_id
                               WHERE g.initiator_id = p_user AND o.status = 'upheld'
                                 AND o.ride_group_id IS DISTINCT FROM p_exclude_ride
                                 AND o.resolved_at > now() - interval '180 days'),
    'fraud_labels_180d', (SELECT count(DISTINCT rv.ride_group_id) FROM public.receipt_reviews rv
                          JOIN public.ride_groups g ON g.id = rv.ride_group_id
                          WHERE g.initiator_id = p_user
                            AND rv.ride_group_id IS DISTINCT FROM p_exclude_ride
                            AND rv.fraud_label IN ('inflated','reused','other_trip','edited_image')
                            AND rv.created_at > now() - interval '180 days'),
    'settled_receipt_rides', (SELECT count(*) FROM public.ride_settlements s JOIN public.ride_groups g ON g.id = s.ride_group_id
                              WHERE g.initiator_id = p_user AND s.status = 'settled'),
    'recent_fares', (SELECT coalesce(jsonb_agg(jsonb_build_object('amount_cents', x.amount_cents,
                                                                  'median_cents', x.median_cents)
                                               ORDER BY x.decided_at DESC), '[]'::jsonb)
                     FROM (SELECT s.approved_amount_cents AS amount_cents,
                                  coalesce(st.median_cents, s.richtpreis_cents) AS median_cents,
                                  s.decided_at
                           FROM public.ride_settlements s
                           JOIN public.ride_groups g ON g.id = s.ride_group_id
                           LEFT JOIN public.route_fare_stats st
                             ON st.route_id = g.route_id AND st.direction = g.direction
                            AND st.vehicle_class = g.vehicle_class AND st.tariff_period = 'day'
                           WHERE g.initiator_id = p_user
                             AND s.ride_group_id IS DISTINCT FROM p_exclude_ride
                             AND s.decision IN ('approve','adjust','approve_capped')
                             AND s.approved_amount_cents IS NOT NULL
                           ORDER BY s.decided_at DESC
                           LIMIT 10) x)
  )
$$;

-- B.3 #1: Fahrt mit Beleg-Abrechnung anlegen (Fahrt, Initiator-Mitgliedschaft
-- und Abrechnung in einer Transaktion). Verweigert, solange
-- receipt_model_enabled = false ist (Dark Launch).
CREATE OR REPLACE FUNCTION public.create_ride_with_settlement(
  p_route uuid, p_direction text, p_departure_at timestamptz, p_meeting_point text,
  p_seats_total integer, p_initiator uuid, p_persons integer, p_payout_due_at timestamptz,
  p_fee_pct integer DEFAULT 15
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_route public.routes%ROWTYPE;
  v_r record;
  v_terms record;
  v_buffer integer;
  v_group uuid;
  v_fare_low integer;
BEGIN
  IF NOT public.settlement_config_bool('receipt_model_enabled', false) THEN
    RAISE EXCEPTION 'receipt_model_disabled';
  END IF;
  IF p_direction IS NULL OR p_direction NOT IN ('to_hub','from_hub') THEN RAISE EXCEPTION 'invalid_direction'; END IF;
  IF p_seats_total IS NULL OR p_seats_total < 2 OR p_seats_total > 8 THEN RAISE EXCEPTION 'invalid_seats'; END IF;
  IF p_persons IS NULL OR p_persons < 1 OR p_persons >= p_seats_total THEN RAISE EXCEPTION 'invalid_persons'; END IF;
  IF p_initiator IS NULL OR p_departure_at IS NULL OR p_payout_due_at IS NULL THEN RAISE EXCEPTION 'invalid_input'; END IF;
  SELECT * INTO v_route FROM public.routes WHERE id = p_route AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'route_not_found'; END IF;

  v_buffer := public.settlement_config_int('buffer_pct', 10);
  IF v_buffer < 1 OR v_buffer > 30 THEN RAISE EXCEPTION 'invalid_buffer_pct'; END IF;
  SELECT * INTO v_r FROM public.route_richtpreis(p_route, p_direction, p_seats_total);
  SELECT * INTO v_terms FROM public.settlement_terms(v_r.richtpreis_cents, p_seats_total, p_fee_pct, v_buffer);
  v_fare_low := CASE p_direction WHEN 'to_hub' THEN v_route.fare_low_to_hub_cents ELSE v_route.fare_low_from_hub_cents END;

  INSERT INTO public.ride_groups (
    route_id, direction, departure_at, meeting_point, seats_total, seat_price_cents, initiator_id, status,
    payout_due_at, settlement_model, richtpreis_cents, fee_pct, buffer_pct, seat_cap_cents, vehicle_class)
  VALUES (
    p_route, p_direction, p_departure_at, nullif(left(p_meeting_point, 200), ''), p_seats_total,
    v_terms.seat_share_cents, p_initiator, 'open',
    p_payout_due_at, 'receipt', v_r.richtpreis_cents, p_fee_pct, v_buffer, v_terms.seat_cap_cents, v_r.vehicle_class)
  RETURNING id INTO v_group;

  INSERT INTO public.memberships (ride_group_id, user_id, role, num_persons, status)
  VALUES (v_group, p_initiator, 'initiator', p_persons, 'active');

  INSERT INTO public.ride_settlements (
    ride_group_id, status, richtpreis_cents, seats_total, seat_cap_cents, r_cap_cents, fare_low_cents,
    effective_departure_at, receipt_due_at)
  VALUES (
    v_group, 'pending_ride', v_r.richtpreis_cents, p_seats_total, v_terms.seat_cap_cents, v_terms.r_cap_cents, v_fare_low,
    p_departure_at, p_departure_at + make_interval(hours => public.settlement_config_int('receipt_deadline_hours', 72)));

  INSERT INTO public.settlement_events (ride_group_id, kind, from_status, to_status, actor_kind, actor_id, payload)
  VALUES (v_group, 'transition', NULL, 'pending_ride', 'initiator', p_initiator,
          jsonb_build_object('version', 0, 'richtpreis_cents', v_r.richtpreis_cents,
                             'surcharge_cents', v_r.surcharge_cents, 'vehicle_class', v_r.vehicle_class,
                             'r_cap_cents', v_terms.r_cap_cents, 'seat_cap_cents', v_terms.seat_cap_cents,
                             'fee_pct', p_fee_pct, 'buffer_pct', v_buffer));
  RETURN v_group;
END $$;

-- Nachts: Fahrpreis-Statistik je Strecke, Richtung, Tag/Nacht und Fahrzeugklasse
-- aus freigegebenen Belegen mit Blind- oder KI-Lesung (letzte 365 Tage, ohne
-- Betrugsfälle). Nacht = 22 bis 6 Uhr Europe/Berlin.
CREATE OR REPLACE FUNCTION public.refresh_route_fare_stats() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_rows integer;
BEGIN
  WITH src AS (
    SELECT g.route_id, g.direction,
           CASE WHEN extract(hour FROM (rv.receipt_datetime AT TIME ZONE 'Europe/Berlin')) >= 22
                  OR extract(hour FROM (rv.receipt_datetime AT TIME ZONE 'Europe/Berlin')) < 6
                THEN 'night' ELSE 'day' END AS tariff_period,
           g.vehicle_class,
           rv.amount_total_cents - coalesce(rv.tip_cents, 0) AS fare
    FROM public.ride_settlements s
    JOIN public.ride_groups g ON g.id = s.ride_group_id
    JOIN LATERAL (
      SELECT x.amount_total_cents, x.tip_cents, x.receipt_datetime
      FROM public.receipt_reviews x
      WHERE x.ride_group_id = s.ride_group_id AND x.kind IN ('blind_read','ai_extraction')
        AND x.amount_total_cents IS NOT NULL AND x.receipt_datetime IS NOT NULL
      ORDER BY (x.kind = 'blind_read') DESC, x.created_at DESC
      LIMIT 1
    ) rv ON true
    WHERE s.status IN ('approved','executing','settled')
      AND s.decision IN ('approve','adjust','approve_capped')
      AND coalesce(s.trip_shape, 'single_cab') = 'single_cab'
      AND s.decided_at > now() - interval '365 days'
      AND rv.amount_total_cents - coalesce(rv.tip_cents, 0) > 0
      AND NOT EXISTS (SELECT 1 FROM public.receipt_reviews f
                      WHERE f.ride_group_id = s.ride_group_id
                        AND f.fraud_label IS NOT NULL
                        AND f.fraud_label NOT IN ('genuine','tip_included','typo'))
  ),
  agg AS (
    SELECT route_id, direction, tariff_period, vehicle_class, count(*)::integer AS n,
           percentile_disc(0.5)  WITHIN GROUP (ORDER BY fare) AS median,
           percentile_disc(0.25) WITHIN GROUP (ORDER BY fare) AS p25,
           percentile_disc(0.9)  WITHIN GROUP (ORDER BY fare) AS p90
    FROM src GROUP BY 1, 2, 3, 4
  ),
  stats AS (
    SELECT a.*, (SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY abs(x.fare - a.median))
                 FROM src x
                 WHERE x.route_id = a.route_id AND x.direction = a.direction
                   AND x.tariff_period = a.tariff_period AND x.vehicle_class = a.vehicle_class) AS mad
    FROM agg a
  ),
  removed AS (
    DELETE FROM public.route_fare_stats st
    WHERE NOT EXISTS (SELECT 1 FROM stats x
                      WHERE x.route_id = st.route_id AND x.direction = st.direction
                        AND x.tariff_period = st.tariff_period AND x.vehicle_class = st.vehicle_class)
    RETURNING 1
  )
  INSERT INTO public.route_fare_stats (route_id, direction, tariff_period, vehicle_class, n,
                                       median_cents, mad_cents, p25_cents, p90_cents, computed_at)
  SELECT x.route_id, x.direction, x.tariff_period, x.vehicle_class, x.n, x.median, x.mad, x.p25, x.p90, now()
  FROM stats x
  WHERE (SELECT count(*) FROM removed) >= 0
  ON CONFLICT (route_id, direction, tariff_period, vehicle_class) DO UPDATE
    SET n = EXCLUDED.n, median_cents = EXCLUDED.median_cents, mad_cents = EXCLUDED.mad_cents,
        p25_cents = EXCLUDED.p25_cents, p90_cents = EXCLUDED.p90_cents, computed_at = EXCLUDED.computed_at;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;

-- C.7 Abgleich je Zahlung (nur service_role / Admin-Functions)
CREATE OR REPLACE VIEW public.settlement_reconciliation WITH (security_invoker = true) AS
SELECT p.id AS payment_id, p.ride_group_id, s.status AS settlement_status, s.settled_at,
       p.status AS payment_status, p.settlement_refund_status,
       p.amount_cents, p.final_share_cents, p.final_fee_cents, p.settlement_refund_cents,
       p.prior_refunded_cents, p.platform_absorbed_cents, p.out_of_band_paid_cents, p.resold_persons,
       (p.final_share_cents + p.final_fee_cents + p.settlement_refund_cents + p.prior_refunded_cents
          - p.platform_absorbed_cents) = p.amount_cents AS identity_ok,
       coalesce((SELECT sum(t.amount_cents) FROM public.transfers t WHERE t.payment_id = p.id), 0)::integer AS transferred_cents,
       coalesce((SELECT sum(c.amount_cents) FROM public.settlement_corrections c
                 WHERE c.payment_id = p.id AND c.status IN ('succeeded','manual_paid')), 0)::integer AS corrected_cents
FROM public.payments p
JOIN public.ride_settlements s ON s.ride_group_id = p.ride_group_id
WHERE p.final_share_cents IS NOT NULL;

-- ============================================================================
-- 8. D.7 Sicht der Mitglieder (Rideseite und Dashboard)
-- ============================================================================
-- Ergebnis für Festpreis-Fahrten: {"model":"fixed"}. Nicht-Mitglieder: NULL.
-- Liefert nur Werte der eigenen Buchung und Summen, nie Daten anderer Mitfahrer.
CREATE OR REPLACE FUNCTION public.get_ride_settlement(p_group uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  g public.ride_groups%ROWTYPE;
  s public.ride_settlements%ROWTYPE;
  v_is_initiator boolean;
  v_view boolean;
  v_receipts jsonb;
  v_known boolean := false;
  v_hard boolean;
  v_shared integer;
  v_counted integer;
  v_f integer;
  v_m record;
  v_p public.payments%ROWTYPE;
  v_k integer;
  v_held boolean;
  v_charge record;
  v_exp_share integer;
  v_exp_fee integer;
  v_exp_refund integer;
  v_att jsonb;
  v_obj jsonb;
  v_can_object boolean;
  v_my jsonb := NULL;
  v_init jsonb := NULL;
  v_payout bigint;
  v_can_upload boolean;
  v_hold boolean;
BEGIN
  IF v_uid IS NULL OR p_group IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.ride_groups WHERE id = p_group;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_is_initiator := g.initiator_id = v_uid;
  -- Mitfahrer:innen sehen die Abrechnung nur mit einer Buchung, die an der
  -- Fahrt hängt (aktiv, No-Show, spät storniert) und bezahlt war. Abgelaufene
  -- oder kostenlos stornierte Buchungen bleiben draußen.
  IF NOT v_is_initiator AND NOT public.current_user_is_admin()
     AND NOT EXISTS (SELECT 1 FROM public.memberships m JOIN public.payments p ON p.membership_id = m.id
                     WHERE m.ride_group_id = p_group AND m.user_id = v_uid
                       AND m.status IN ('active','no_show','cancelled_late')
                       AND p.status IN ('paid','retained','transfer_failed','transferred','refunded')) THEN
    RETURN NULL;
  END IF;
  IF g.settlement_model <> 'receipt' THEN RETURN jsonb_build_object('model', 'fixed'); END IF;
  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_group;
  IF NOT FOUND THEN RETURN jsonb_build_object('model', 'receipt', 'status', NULL); END IF;
  v_hold := s.status = 'no_receipt_hold'
    OR (s.status = 'escalated' AND s.receipts_count = 0 AND 'no_receipt_declared' = ANY(s.escalation_reasons));

  v_view := public.can_view_receipt_image(p_group);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'cab_index', r.cab_index,
           'image_available', v_view AND r.storage_path IS NOT NULL AND r.image_deleted_at IS NULL,
           'uploaded_at', r.uploaded_at) ORDER BY r.cab_index), '[]'::jsonb)
  INTO v_receipts
  FROM public.receipts r WHERE r.ride_group_id = p_group AND r.status = 'active';

  -- Betrag bekannt? Mit Entscheidung immer; davor nur, wenn die letzte
  -- Regelprüfung keinen harten Befund hat (sonst null, F.5).
  IF s.approved_amount_cents IS NOT NULL AND s.status IN ('approved','executing','settled') THEN
    v_known := true;
    v_shared := s.approved_amount_cents;
    v_counted := coalesce(s.counted_amount_cents, least(s.approved_amount_cents, s.r_cap_cents));
  ELSIF s.status IN ('in_review','escalated') AND s.declared_total_cents IS NOT NULL THEN
    SELECT coalesce(bool_or(x.checks @> '[{"severity":"hard","result":"fail"}]'::jsonb), true) INTO v_hard
    FROM (SELECT rr.checks FROM public.receipt_reviews rr
          WHERE rr.ride_group_id = p_group AND rr.kind = 'rules'
          ORDER BY rr.created_at DESC LIMIT 1) x;
    v_shared := s.declared_total_cents - coalesce(s.declared_tip_cents, 0) - coalesce(s.declared_private_extra_cents, 0);
    IF NOT v_hard AND v_shared > 0 THEN
      v_known := true;
      v_counted := least(v_shared, s.r_cap_cents);
    END IF;
  END IF;
  IF v_known THEN
    v_f := coalesce(s.final_seat_share_cents, public.settlement_div_round(v_counted, s.seats_total)::integer);
  END IF;

  -- eigene Buchung (Mitfahrer:in)
  IF NOT v_is_initiator THEN
    SELECT m.id, m.num_persons, m.status INTO v_m
    FROM public.memberships m JOIN public.payments p ON p.membership_id = m.id
    WHERE m.ride_group_id = p_group AND m.user_id = v_uid
    ORDER BY (p.status IN ('paid','retained','transfer_failed','transferred')) DESC, m.joined_at DESC
    LIMIT 1;
    IF FOUND THEN
      SELECT * INTO v_p FROM public.payments WHERE membership_id = v_m.id;
      SELECT a.resold_persons INTO v_k FROM public.ride_resale_allocation(p_group) a WHERE a.membership_id = v_m.id;
      v_held := FOUND;
      IF v_p.final_share_cents IS NOT NULL THEN
        v_exp_share := v_p.final_share_cents;
        v_exp_fee := v_p.final_fee_cents;
        v_exp_refund := v_p.settlement_refund_cents;
      ELSIF v_held AND v_known AND v_p.status IN ('paid','retained','transfer_failed') THEN
        BEGIN
          SELECT * INTO v_charge FROM public.settlement_final_charge(
            v_p.amount_cents, v_f, v_m.num_persons, coalesce(v_k, 0), g.fee_pct, coalesce(v_p.prior_refunded_cents, 0));
          v_exp_share := v_charge.final_share_cents;
          v_exp_fee := v_charge.final_fee_cents;
          v_exp_refund := v_charge.settlement_refund_cents;
        EXCEPTION WHEN others THEN
          v_exp_share := NULL; v_exp_fee := NULL; v_exp_refund := NULL;
        END;
      END IF;
      SELECT jsonb_build_object('ride_happened', a.ride_happened, 'receipt_answer', a.receipt_answer,
                                'confirmed_amount_cents', a.confirmed_amount_cents, 'answered_at', a.answered_at)
      INTO v_att FROM public.rider_attestations a WHERE a.ride_group_id = p_group AND a.user_id = v_uid;
      SELECT jsonb_build_object('id', o.id, 'status', o.status, 'reason_code', o.reason_code, 'phase', o.phase,
                                'created_at', o.created_at, 'resolved_at', o.resolved_at)
      INTO v_obj FROM public.receipt_objections o
      WHERE o.ride_group_id = p_group AND o.user_id = v_uid
      ORDER BY (o.status = 'open') DESC, o.created_at DESC LIMIT 1;
      v_can_object := v_held AND v_p.status IN ('paid','retained','transfer_failed')
        AND s.status IN ('in_review','escalated','approved')
        AND s.rider_notified_at IS NOT NULL AND s.objection_deadline IS NOT NULL AND now() < s.objection_deadline
        AND NOT EXISTS (SELECT 1 FROM public.receipt_objections o
                        WHERE o.ride_group_id = p_group AND o.user_id = v_uid AND o.status = 'open')
        AND NOT EXISTS (SELECT 1 FROM public.profile_settlement_private pr
                        WHERE pr.user_id = v_uid AND pr.objections_suspended_until > now());
      v_my := jsonb_build_object(
        'amount_cents', v_p.amount_cents,
        'buffer_cents', v_p.buffer_cents,
        'expected_share_cents', v_exp_share,
        'expected_fee_cents', v_exp_fee,
        'expected_refund_cents', v_exp_refund,
        'refund_status', v_p.settlement_refund_status,
        'refunded_cents', CASE v_p.settlement_refund_status
                            WHEN 'succeeded' THEN v_p.settlement_refund_cents
                            WHEN 'manual_paid' THEN coalesce(v_p.out_of_band_paid_cents, v_p.settlement_refund_cents)
                          END,
        'witness', v_m.status = 'active',
        'attestation', v_att,
        'can_object', coalesce(v_can_object, false),
        'objection', v_obj);
    END IF;
  END IF;

  -- Initiator:in
  IF v_is_initiator THEN
    IF v_known OR s.status IN ('executing','settled') THEN
      SELECT sum(CASE WHEN p.final_share_cents IS NOT NULL THEN p.final_share_cents
                      ELSE v_f * (a.num_persons - a.resold_persons) END)
      INTO v_payout
      FROM public.ride_resale_allocation(p_group) a JOIN public.payments p ON p.id = a.payment_id;
      v_payout := coalesce(v_payout, 0);
    END IF;
    v_can_upload := public.can_upload_receipt(p_group);
    v_init := jsonb_build_object(
      'expected_payout_cents', v_payout,
      'expected_label', CASE WHEN s.status = 'settled' THEN 'ausgezahlt' ELSE 'voraussichtlich' END,
      -- mit offenen Forderungen verrechnet (G.6): so viel weniger kommt an
      'netted_cents', (SELECT coalesce(sum(rr.amount_cents), 0)::integer
                       FROM public.receivable_recoveries rr JOIN public.payments p ON p.id = rr.payment_id
                       WHERE p.ride_group_id = p_group),
      'objections_open', (SELECT count(*) FROM public.receipt_objections o
                          WHERE o.ride_group_id = p_group AND o.status = 'open'),
      'can_upload', v_can_upload,
      'next_action', CASE
        WHEN v_can_upload AND (s.status IN ('pending_ride','awaiting_receipt','resubmit_requested','no_receipt_hold')
                               OR v_hold)
          THEN 'upload_receipt'
        WHEN EXISTS (SELECT 1 FROM public.receipt_objections o
                     WHERE o.ride_group_id = p_group AND o.status = 'open' AND o.initiator_response IS NULL)
          THEN 'respond_objection'
      END);
  END IF;

  RETURN jsonb_build_object(
    'model', 'receipt',
    'status', s.status,
    'richtpreis_cents', s.richtpreis_cents,
    'r_cap_cents', s.r_cap_cents,
    'quoted_fare_cents', coalesce(g.quoted_fare_cents, s.quoted_fare_cents),
    'receipts', v_receipts,
    'amount_final', v_known,
    'shared_amount_cents', CASE WHEN v_known THEN v_shared END,
    'final_seat_share_cents', CASE WHEN v_known THEN v_f END,
    'objection_deadline', s.objection_deadline,
    -- Regeln ohne Beleg gelten (B.4 4b): Sperre, oder "kein Beleg" erklärt und
    -- noch kein Beleg da. Gleiche Regel wie inNoReceiptHold (settlement.ts).
    'no_receipt_hold', v_hold,
    'settle_due_at', s.settle_due_at,
    'receipt_due_at', s.receipt_due_at,
    'effective_departure_at', s.effective_departure_at,
    'is_initiator', v_is_initiator,
    'my', v_my,
    'initiator', v_init);
END $$;

-- F.8 "Zu erledigen" und Chips: eine Zeile je Belegfahrt der Aufrufer:in mit
-- offener Aktion oder Chip (abgerechnete Fahrten 30 Tage lang). Nur Codes:
--   action: upload_receipt | check_receipt | attest_ride | respond_objection | NULL
--   chip:   Initiator:in receipt_missing | resubmit_needed | receipt_in_review
--           | payout_expected | paid_out
--           Mitfahrer:in waiting_for_receipt | in_review | refund_expected | refund_delayed | refunded
CREATE OR REPLACE FUNCTION public.get_my_settlement_actions()
RETURNS TABLE (ride_group_id uuid, role text, action text, chip text, status text,
               due_at timestamptz, amount_cents integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  r record;
  v jsonb;
  v_my jsonb;
  v_init jsonb;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  FOR r IN
    SELECT g.id, g.initiator_id = v_uid AS is_initiator, g.departure_at, s.status, s.receipt_due_at,
           s.decided_at, s.hold_backstop_at, s.settle_due_at
    FROM public.ride_groups g
    JOIN public.ride_settlements s ON s.ride_group_id = g.id
    WHERE g.settlement_model = 'receipt'
      AND s.status <> 'void'
      AND (s.status <> 'settled' OR s.settled_at > now() - interval '30 days')
      AND (g.initiator_id = v_uid
           OR EXISTS (SELECT 1 FROM public.memberships m JOIN public.payments p ON p.membership_id = m.id
                      WHERE m.ride_group_id = g.id AND m.user_id = v_uid
                        AND p.status IN ('paid','retained','transfer_failed','transferred')))
    ORDER BY g.departure_at
  LOOP
    IF r.status = 'pending_ride' AND r.departure_at > now() THEN CONTINUE; END IF;
    v := public.get_ride_settlement(r.id);
    IF v IS NULL THEN CONTINUE; END IF;
    ride_group_id := r.id;
    status := r.status;
    action := NULL; chip := NULL; due_at := NULL; amount_cents := NULL;
    IF r.is_initiator THEN
      v_init := v->'initiator';
      role := 'initiator';
      action := v_init->>'next_action';
      IF r.status IN ('pending_ride','awaiting_receipt') THEN
        chip := 'receipt_missing'; due_at := r.receipt_due_at;
      ELSIF (v->>'no_receipt_hold')::boolean THEN
        chip := 'receipt_missing'; due_at := r.hold_backstop_at;
      ELSIF r.status = 'resubmit_requested' THEN
        chip := 'resubmit_needed';
        due_at := r.decided_at + make_interval(hours => public.settlement_config_int('resubmit_hours', 48));
      ELSIF r.status IN ('extracting','in_review','escalated') THEN
        chip := 'receipt_in_review';
      ELSIF r.status IN ('approved','executing') THEN
        chip := 'payout_expected'; due_at := r.settle_due_at;
        amount_cents := (v_init->>'expected_payout_cents')::integer;
      ELSIF r.status = 'settled' THEN
        chip := 'paid_out';
        amount_cents := (v_init->>'expected_payout_cents')::integer - coalesce((v_init->>'netted_cents')::integer, 0);
      END IF;
    ELSE
      v_my := v->'my';
      IF v_my IS NULL OR jsonb_typeof(v_my) <> 'object' THEN CONTINUE; END IF;
      role := 'rider';
      IF r.status IN ('pending_ride','awaiting_receipt','resubmit_requested','no_receipt_hold')
         OR (v->>'no_receipt_hold')::boolean THEN
        chip := 'waiting_for_receipt';
        IF (v->>'no_receipt_hold')::boolean AND (v_my->>'witness')::boolean
           AND (jsonb_typeof(v_my->'attestation') <> 'object' OR v_my->'attestation'->>'ride_happened' IS NULL) THEN
          action := 'attest_ride'; due_at := r.hold_backstop_at;
        END IF;
      ELSIF r.status = 'settled' AND v_my->>'refunded_cents' IS NOT NULL THEN
        chip := 'refunded'; amount_cents := (v_my->>'refunded_cents')::integer;
      ELSIF r.status = 'settled' AND coalesce((v_my->>'expected_refund_cents')::integer, 0) > 0
            AND v_my->>'refund_status' IN ('failed','canceled','blocked_chargeback') THEN
        -- Erstattung hängt: nie "Erstattet" zeigen, solange nichts zurück ist
        chip := 'refund_delayed'; amount_cents := (v_my->>'expected_refund_cents')::integer;
      ELSIF r.status = 'settled' AND coalesce((v_my->>'expected_refund_cents')::integer, 0) > 0 THEN
        chip := 'refund_expected'; amount_cents := (v_my->>'expected_refund_cents')::integer;
      ELSIF r.status = 'settled' THEN
        chip := 'refunded'; amount_cents := 0;
      ELSIF (v->>'amount_final')::boolean OR r.status = 'executing' THEN
        chip := 'refund_expected'; amount_cents := (v_my->>'expected_refund_cents')::integer;
      ELSE
        chip := 'in_review';
      END IF;
      IF (v_my->>'can_object')::boolean AND jsonb_typeof(v_my->'attestation') <> 'object' THEN
        action := 'check_receipt'; due_at := (v->>'objection_deadline')::timestamptz;
      END IF;
    END IF;
    RETURN NEXT;
  END LOOP;
END $$;

-- ============================================================================
-- 9. Trigger
-- ============================================================================

-- 9a. Dark Launch und eingefrorene Konditionen: 'receipt' nur bei
--     eingeschaltetem Modell; Modell und Konditionen ändern sich nach dem
--     Anlegen nie (bestehende Fahrten bleiben 'fixed').
CREATE OR REPLACE FUNCTION public.ride_groups_settlement_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.settlement_model = 'receipt' AND NOT public.settlement_config_bool('receipt_model_enabled', false) THEN
      RAISE EXCEPTION 'receipt_model_disabled';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.settlement_model IS DISTINCT FROM OLD.settlement_model
     OR NEW.richtpreis_cents IS DISTINCT FROM OLD.richtpreis_cents
     OR NEW.fee_pct IS DISTINCT FROM OLD.fee_pct
     OR NEW.buffer_pct IS DISTINCT FROM OLD.buffer_pct
     OR NEW.seat_cap_cents IS DISTINCT FROM OLD.seat_cap_cents
     OR NEW.vehicle_class IS DISTINCT FROM OLD.vehicle_class
     OR (OLD.settlement_model = 'receipt' AND NEW.seat_price_cents IS DISTINCT FROM OLD.seat_price_cents) THEN
    RAISE EXCEPTION 'settlement_terms_frozen';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ride_groups_settlement_guard ON public.ride_groups;
CREATE TRIGGER ride_groups_settlement_guard
  BEFORE INSERT OR UPDATE ON public.ride_groups
  FOR EACH ROW EXECUTE FUNCTION public.ride_groups_settlement_guard();

-- 9b. updated_at
DROP TRIGGER IF EXISTS update_ride_settlements_updated_at ON public.ride_settlements;
CREATE TRIGGER update_ride_settlements_updated_at
  BEFORE UPDATE ON public.ride_settlements
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 9c. Mitgliedschaftsänderungen von Belegfahrten protokollieren (8b).
--     Festpreis-Fahrten haben keine Abrechnungszeile: kein Ereignis.
CREATE OR REPLACE FUNCTION public.memberships_settlement_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ride_settlements s WHERE s.ride_group_id = NEW.ride_group_id) THEN
    INSERT INTO public.settlement_events (ride_group_id, kind, from_status, to_status, actor_kind, payload)
    VALUES (NEW.ride_group_id, 'membership_change', NULL, NULL, 'system',
            jsonb_build_object('membership_id', NEW.id, 'role', NEW.role, 'num_persons', NEW.num_persons,
                               'from', OLD.status, 'to', NEW.status));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS memberships_settlement_event ON public.memberships;
CREATE TRIGGER memberships_settlement_event
  AFTER UPDATE OF status ON public.memberships
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.memberships_settlement_event();

-- 9d. Strikes: receipt_fraud sperrt sofort (G.6). Für alle anderen Gründe
--     unverändert: Sperre ab dem dritten Strike.
CREATE OR REPLACE FUNCTION public.block_after_three_strikes()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.reason = 'receipt_fraud' THEN
    UPDATE public.profiles SET blocked_at = now()
    WHERE user_id = NEW.user_id AND blocked_at IS NULL;
    RETURN NEW;
  END IF;
  IF (SELECT count(*) FROM public.strikes WHERE user_id = NEW.user_id) >= 3 THEN
    UPDATE public.profiles SET blocked_at = now()
    WHERE user_id = NEW.user_id AND blocked_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 9e. Initiator:in gesperrt (D.3/B.5): Abrechnungen außer executing/settled/void
--     -> escalated mit initiator_blocked. Noch nicht abgefahrene Fahrten
--     (pending_ride) bekommen nur den Grund; die Übernahme (P4) für offene
--     Fahrten bleibt Aufgabe der Edge Functions (eigene Stufe).
CREATE OR REPLACE FUNCTION public.profiles_blocked_settlements() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.ride_group_id, s.status
    FROM public.ride_settlements s JOIN public.ride_groups g ON g.id = s.ride_group_id
    WHERE g.initiator_id = NEW.user_id AND s.status NOT IN ('executing','settled','void')
  LOOP
    PERFORM public.settlement_transition(
      r.ride_group_id, ARRAY[r.status],
      CASE WHEN r.status = 'pending_ride' THEN 'pending_ride' ELSE 'escalated' END,
      jsonb_build_object('add_escalation_reasons', jsonb_build_array('initiator_blocked')),
      'system', NULL, NULL);
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS profiles_blocked_settlements ON public.profiles;
CREATE TRIGGER profiles_blocked_settlements
  AFTER UPDATE OF blocked_at ON public.profiles
  FOR EACH ROW WHEN (OLD.blocked_at IS NULL AND NEW.blocked_at IS NOT NULL)
  EXECUTE FUNCTION public.profiles_blocked_settlements();

-- 9f. Jede Konfigurationsänderung landet in settlement_events (kind config),
--     auch Änderungen von Hand im SQL-Editor. set-settlement-config schreibt
--     deshalb kein eigenes Ereignis.
CREATE OR REPLACE FUNCTION public.settlement_config_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.value IS NOT DISTINCT FROM NEW.value THEN RETURN NULL; END IF;
  v_by := CASE WHEN TG_OP = 'DELETE' THEN OLD.updated_by ELSE NEW.updated_by END;
  INSERT INTO public.settlement_events (ride_group_id, kind, actor_kind, actor_id, payload)
  VALUES (NULL, 'config', CASE WHEN v_by IS NULL THEN 'system' ELSE 'admin' END, v_by,
          jsonb_build_object('op', lower(TG_OP),
                             'key', CASE WHEN TG_OP = 'DELETE' THEN OLD.key ELSE NEW.key END,
                             'old', CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.value END,
                             'new', CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.value END));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS settlement_config_audit ON public.settlement_config;
CREATE TRIGGER settlement_config_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.settlement_config
  FOR EACH ROW EXECUTE FUNCTION public.settlement_config_audit();

-- ============================================================================
-- 10. D.6 RLS und Rechte
-- ============================================================================
ALTER TABLE public.ride_settlements      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipts              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_reviews       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_attestations    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_objections    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_events     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_config     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.route_fare_stats      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_drills         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.initiator_receivables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receivable_recoveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terms_acceptances     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_signals       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_settlement_private ENABLE ROW LEVEL SECURITY;
-- Nur service_role: keine Policy, kein Recht für anon/authenticated.
REVOKE ALL ON public.payment_signals, public.profile_settlement_private FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.payment_signals, public.profile_settlement_private TO service_role;

REVOKE ALL ON public.ride_settlements, public.receipts, public.receipt_reviews, public.rider_attestations,
  public.receipt_objections, public.settlement_events, public.settlement_config, public.route_fare_stats,
  public.review_drills, public.settlement_corrections, public.initiator_receivables,
  public.receivable_recoveries, public.terms_acceptances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ride_settlements, public.receipts, public.receipt_reviews, public.rider_attestations,
  public.receipt_objections, public.settlement_events, public.settlement_config, public.route_fare_stats,
  public.review_drills, public.settlement_corrections, public.initiator_receivables,
  public.receivable_recoveries, public.terms_acceptances TO authenticated;
GRANT ALL ON public.ride_settlements, public.receipts, public.receipt_reviews, public.rider_attestations,
  public.receipt_objections, public.settlement_events, public.settlement_config, public.route_fare_stats,
  public.review_drills, public.settlement_corrections, public.initiator_receivables,
  public.receivable_recoveries, public.terms_acceptances TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.settlement_events_id_seq TO service_role;

REVOKE ALL ON public.settlement_reconciliation FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.settlement_reconciliation TO service_role;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ride_settlements','receipts','receipt_reviews','rider_attestations',
    'receipt_objections','settlement_events','settlement_config','route_fare_stats','review_drills',
    'settlement_corrections','initiator_receivables','receivable_recoveries','terms_acceptances']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Admins read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Admins read" ON public.%I FOR SELECT TO authenticated USING (public.current_user_is_admin())', t);
  END LOOP;
END $$;
-- Eigene Meldungen und Antworten liest man über get_ride_settlement; die
-- Tabellen enthalten Prüfdaten (linked_to_initiator, initiator_response,
-- recommendation), die nur Admins sehen.
DROP POLICY IF EXISTS "Users read own objections" ON public.receipt_objections;
DROP POLICY IF EXISTS "Users read own attestations" ON public.rider_attestations;
DROP POLICY IF EXISTS "Users read own terms" ON public.terms_acceptances;
CREATE POLICY "Users read own terms" ON public.terms_acceptances FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Funktionen: Supabase gibt neuen Funktionen EXECUTE für anon/authenticated
-- (Default Privileges). Alles zuerst entziehen, dann gezielt vergeben.
REVOKE ALL ON FUNCTION
  public.settlement_config_int(text, integer),
  public.settlement_config_bool(text, boolean),
  public.settlement_config_text(text, text),
  public.settlement_div_round(bigint, bigint),
  public.settlement_terms(integer, integer, integer, integer),
  public.settlement_upfront(integer, integer, integer, integer),
  public.settlement_final_charge(integer, integer, integer, integer, integer, integer),
  public.route_richtpreis(uuid, text, integer),
  public.settlement_transition_allowed(text, text),
  public.settlement_refund_transition_allowed(text, text),
  public.ride_resale_allocation(uuid),
  public.is_admin(uuid),
  public.current_user_is_admin(),
  public.storage_object_owner(text, text),
  public.receipt_ride_id(text),
  public.can_upload_receipt(uuid),
  public.can_upload_witness_photo(uuid),
  public.can_view_receipt_image(uuid),
  public.compute_effective_departure(uuid),
  public.settlement_transition(uuid, text[], text, jsonb, text, uuid, integer, text[]),
  public.set_settlement_refund_status(uuid, text, timestamptz, integer),
  public.settlement_refresh_due(uuid),
  public.mark_settlement_notice_sent(uuid, text, integer, integer),
  public.find_similar_receipts(bigint, text, uuid, integer, timestamptz),
  public.tse_key_reputation(text),
  public.initiator_signals(uuid, uuid),
  public.create_ride_with_settlement(uuid, text, timestamptz, text, integer, uuid, integer, timestamptz, integer),
  public.refresh_route_fare_stats(),
  public.get_ride_settlement(uuid),
  public.get_my_settlement_actions(),
  public.ride_groups_settlement_guard(),
  public.memberships_settlement_event(),
  public.profiles_blocked_settlements(),
  public.settlement_config_audit()
FROM PUBLIC, anon, authenticated;

-- Für eingeloggte Nutzer (Policies, Storage, Rideseite, Dashboard)
GRANT EXECUTE ON FUNCTION
  public.current_user_is_admin(),
  public.receipt_ride_id(text),
  public.can_upload_receipt(uuid),
  public.can_upload_witness_photo(uuid),
  public.can_view_receipt_image(uuid),
  public.get_ride_settlement(uuid),
  public.get_my_settlement_actions()
TO authenticated, service_role;

-- Nur Edge Functions (service_role)
GRANT EXECUTE ON FUNCTION
  public.is_admin(uuid),
  public.storage_object_owner(text, text),
  public.settlement_config_int(text, integer),
  public.settlement_config_bool(text, boolean),
  public.settlement_config_text(text, text),
  public.settlement_div_round(bigint, bigint),
  public.settlement_terms(integer, integer, integer, integer),
  public.settlement_upfront(integer, integer, integer, integer),
  public.settlement_final_charge(integer, integer, integer, integer, integer, integer),
  public.route_richtpreis(uuid, text, integer),
  public.settlement_transition_allowed(text, text),
  public.settlement_refund_transition_allowed(text, text),
  public.ride_resale_allocation(uuid),
  public.compute_effective_departure(uuid),
  public.settlement_transition(uuid, text[], text, jsonb, text, uuid, integer, text[]),
  public.set_settlement_refund_status(uuid, text, timestamptz, integer),
  public.settlement_refresh_due(uuid),
  public.mark_settlement_notice_sent(uuid, text, integer, integer),
  public.find_similar_receipts(bigint, text, uuid, integer, timestamptz),
  public.tse_key_reputation(text),
  public.initiator_signals(uuid, uuid),
  public.create_ride_with_settlement(uuid, text, timestamptz, text, integer, uuid, integer, timestamptz, integer),
  public.refresh_route_fare_stats()
TO service_role;

-- ============================================================================
-- 11. D.8 Storage: private Buckets, Uploads nur über Policies, keine
--     SELECT-Policy (Bilder nur über kurzlebige signierte URLs der Functions)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('receipts', 'receipts', false, 8388608, ARRAY['image/jpeg','image/webp','image/png']),
       ('receipt-originals', 'receipt-originals', false, 26214400,
        ARRAY['image/jpeg','image/png','image/webp','image/heic','image/heif'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
DROP POLICY IF EXISTS "Initiator uploads receipt" ON storage.objects;
CREATE POLICY "Initiator uploads receipt" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id IN ('receipts','receipt-originals') AND public.can_upload_receipt(public.receipt_ride_id(name))
              AND split_part(name, '/', 2) <> 'witness');
DROP POLICY IF EXISTS "Witness uploads meter photo" ON storage.objects;
CREATE POLICY "Witness uploads meter photo" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'receipts' AND split_part(name, '/', 2) = 'witness'
              AND public.can_upload_witness_photo(public.receipt_ride_id(name)));

-- ============================================================================
-- 12. Richtpreise je Richtung, niedrigster realistischer Preis, p90-Seed und
--     Großraum-Zuschlag für alle 28 Strecken (route-calibration 12.12.2026,
--     Owner-Entscheidung N.4; Kiel ohne 150-€-Override). Zuordnung über
--     Hub-Code + Stadt-Slug wie 20261212160000_route_prices_official.sql.
--     Vorhandene Werte werden nicht überschrieben (wiederholbar, Änderungen
--     von Hand bleiben). routes.fixed_price_cents bleibt unverändert.
-- ============================================================================
CREATE TEMP TABLE IF NOT EXISTS receipt_settlement_route_seed (
  hub_code text, city_slug text,
  rp_to integer, rp_from integer, low_to integer, low_from integer, high_to integer, high_from integer,
  surcharge integer);
DELETE FROM receipt_settlement_route_seed;
INSERT INTO receipt_settlement_route_seed VALUES
  ('BER', 'berlin',        7000,   6500,   5800,   5460,   7500,   7000,   600),
  ('BER', 'potsdam',      11500,  10500,   9500,   8940,  11800,  11300,   600),
  ('BRE', 'bremen',        2500,   2500,   1885,   1931,   2600,   2600,   850),
  ('BRE', 'oldenburg',    14500,  12500,  12705,  11800,  15000,  13600,   850),
  ('CGN', 'bonn',          7000,   8500,   6590,   7090,   7400,   9300,   750),
  ('CGN', 'koeln',         6000,   5500,   5304,   5188,   6100,   6000,   600),
  ('DRS', 'dresden',       4800,   4800,   3887,   3335,   4800,   4800,   700),
  ('DTM', 'dortmund',      4000,   4000,   3596,   3420,   4200,   4200,   600),
  ('DUS', 'duesseldorf',   4000,   4000,   3200,   3200,   4000,   4100,   900),
  ('DUS', 'duisburg',      6500,   8000,   6065,   7000,   7000,   8500,   900),
  ('DUS', 'essen',         8000,   9000,   7765,   8300,   8700,   9700,   900),
  ('FRA', 'darmstadt',     7000,   7000,   5372,   5728,   7300,   7300,   800),
  ('FRA', 'frankfurt',     4000,   4500,   3000,   3072,   4500,   4800,   700),
  ('FRA', 'mainz',         7000,   9000,   6200,   6572,   7500,   9800,   700),
  ('FRA', 'wiesbaden',     6500,   8500,   5400,   5400,   7200,   9200,  1000),
  ('HAJ', 'hannover',      4500,   4500,   3940,   3940,   4600,   4600,   600),
  ('HAM', 'hamburg',       4000,   4000,   3346,   3222,   4100,   4000,   800),
  ('HAM', 'kiel',         16000,  21000,  14900,  15900,  17000,  23000,  3000),
  ('HAM', 'luebeck',      16500,  16500,  16070,  14938,  17100,  17900,   800),
  ('LEJ', 'halle-saale',   7000,   7000,   5760,   5780,   7000,   7300,  1000),
  ('LEJ', 'leipzig',       5500,   5500,   4170,   4540,   5400,   5600,  1000),
  ('MUC', 'augsburg',     19000,  23000,  18150,  21670,  19200,  24000,  1000),
  ('MUC', 'landshut',      9000,  10500,   8590,   9985,   9500,  11200,  1000),
  ('MUC', 'muenchen',      9600,   9600,   9600,   9600,  10600,  10600,  1000),
  ('NUE', 'erlangen',      5000,   5000,   4712,   4734,   5400,   5400,   750),
  ('NUE', 'nuernberg',     3000,   3000,   2600,   2622,   3200,   3200,   300),
  ('STR', 'stuttgart',     4500,   4500,   4145,   3945,   4700,   4700,   700),
  ('STR', 'tuebingen',    10500,   9000,  10112,   8795,  10900,   9500,  1000);

UPDATE public.routes r
SET richtpreis_to_hub_cents   = coalesce(r.richtpreis_to_hub_cents, v.rp_to),
    richtpreis_from_hub_cents = coalesce(r.richtpreis_from_hub_cents, v.rp_from),
    fare_low_to_hub_cents     = coalesce(r.fare_low_to_hub_cents, v.low_to),
    fare_low_from_hub_cents   = coalesce(r.fare_low_from_hub_cents, v.low_from),
    fare_high_to_hub_cents    = coalesce(r.fare_high_to_hub_cents, v.high_to),
    fare_high_from_hub_cents  = coalesce(r.fare_high_from_hub_cents, v.high_from),
    large_vehicle_surcharge_cents = CASE WHEN r.large_vehicle_surcharge_cents = 0 THEN v.surcharge
                                         ELSE r.large_vehicle_surcharge_cents END
FROM receipt_settlement_route_seed v, public.hubs h, public.cities c
WHERE r.hub_id = h.id AND r.city_id = c.id
  AND h.code = v.hub_code AND c.slug = v.city_slug;

DO $$
DECLARE
  missing text;
  unseeded text;
BEGIN
  SELECT string_agg(v.hub_code || ':' || v.city_slug, ', ' ORDER BY v.hub_code, v.city_slug) INTO missing
  FROM receipt_settlement_route_seed v
  WHERE NOT EXISTS (SELECT 1 FROM public.routes r JOIN public.hubs h ON h.id = r.hub_id JOIN public.cities c ON c.id = r.city_id
                    WHERE h.code = v.hub_code AND c.slug = v.city_slug);
  IF missing IS NOT NULL THEN
    RAISE NOTICE 'receipt_settlement: Strecken aus der Kalibrierung nicht gefunden (nicht gesetzt): %', missing;
  END IF;
  SELECT string_agg(h.code || ':' || c.slug, ', ' ORDER BY h.code, c.slug) INTO unseeded
  FROM public.routes r JOIN public.hubs h ON h.id = r.hub_id JOIN public.cities c ON c.id = r.city_id
  WHERE r.active AND (r.richtpreis_to_hub_cents IS NULL OR r.richtpreis_from_hub_cents IS NULL);
  IF unseeded IS NOT NULL THEN
    RAISE NOTICE 'receipt_settlement: aktive Strecken ohne Richtpreis je Richtung (Fallback fixed_price_cents): %', unseeded;
  END IF;
END $$;
DROP TABLE IF EXISTS receipt_settlement_route_seed;
