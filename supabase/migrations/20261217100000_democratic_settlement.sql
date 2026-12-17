-- ============================================================================
-- Demokratische Abrechnung (Beleg-Modell, Regelversion 2)
-- ============================================================================
-- Entscheidungen vom 17.12.2026 (docs/policies.md P9, P10, P13, P15):
--   * Puffer 20 % für neue Fahrten (eingefroren pro Fahrt wie bisher).
--   * Bis zur Obergrenze R_cap = R x (100 + Puffer) / 100 wird der echte
--     Fahrpreis gleich auf alle Plätze verteilt (unverändert).
--   * Darüber teilen sich alle Plätze den Mehrbetrag zu gleichen Teilen, auch
--     die Initiator:in. Die Mitfahrer:innen zahlen ihren Teil (plus 15 %
--     Servicegebühr auf diesen Teil) als Nachbelastung von der beim Checkout
--     gespeicherten Zahlungsart. Verteilt wird höchstens R_max = R x 150 %;
--     jeder Beleg über R_cap braucht eine Admin-Entscheidung.
--   * Scheitert die Nachbelastung: Zahlungslink, Frist, Erinnerungen, danach
--     offene Forderung (sperrt Buchen und Löschen), Strike und auf Wunsch ein
--     Vorschuss der Plattform an die Initiator:in (Konfigurationsschalter).
--
-- Regelversion pro Fahrt (ride_groups.settlement_rules_version): bestehende
-- Beleg-Fahrten bleiben Version 1 (Deckel, Initiator:in trägt den Rest), neue
-- Fahrten bekommen die Version aus settlement_config (Standard 2). Festpreis-
-- Fahrten sind nicht betroffen. receipt_model_enabled bleibt unverändert.
--
-- Wiederholbar: Spalten und Tabellen mit IF NOT EXISTS, benannte Constraints
-- über pg_temp.add_constraint, Funktionen mit CREATE OR REPLACE, Seeds mit
-- ON CONFLICT DO NOTHING, Konfigurationsänderungen nur vom alten Standardwert.
-- Eingefrorene Werte bestehender Fahrten werden nie geändert.
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.add_constraint(p_table regclass, p_name text, p_def text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = p_name AND conrelid = p_table) THEN
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', p_table, p_name, p_def);
  END IF;
END $$;

DO $$ BEGIN
  RAISE NOTICE 'democratic_settlement: % Beleg-Fahrten bleiben Regelversion 1 (nicht abgeschlossen: %)',
    (SELECT count(*) FROM public.ride_groups WHERE settlement_model = 'receipt'),
    (SELECT count(*) FROM public.ride_settlements WHERE status NOT IN ('settled','void'));
END $$;

-- ============================================================================
-- 1. Fahrten: Regelversion und eingefrorene Nachbelastungs-Konditionen
-- ============================================================================
ALTER TABLE public.ride_groups
  ADD COLUMN IF NOT EXISTS settlement_rules_version smallint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS topup_max_pct smallint,
  ADD COLUMN IF NOT EXISTS topup_min_cents integer,
  ADD COLUMN IF NOT EXISTS fare_range_low_cents integer,
  ADD COLUMN IF NOT EXISTS fare_range_high_cents integer;
COMMENT ON COLUMN public.ride_groups.settlement_rules_version IS
  'Regelversion der Beleg-Abrechnung: 1 = Deckel (Initiator:in trägt den Rest), 2 = Nachbelastung (alle teilen). Eingefroren.';
COMMENT ON COLUMN public.ride_groups.topup_max_pct IS 'Höchster verteilter Fahrpreis in % des Richtpreises (R_max), eingefroren.';
COMMENT ON COLUMN public.ride_groups.topup_min_cents IS 'Kleinere Nachbelastungen trägt die Plattform, eingefroren.';
COMMENT ON COLUMN public.ride_groups.fare_range_low_cents IS 'Angezeigte Preisspanne (unten), eingefroren.';
COMMENT ON COLUMN public.ride_groups.fare_range_high_cents IS 'Angezeigte Preisspanne (oben), eingefroren.';

SELECT pg_temp.add_constraint('public.ride_groups', 'ride_groups_rules_version',
  $c$CHECK (settlement_rules_version IN (1, 2))$c$);
SELECT pg_temp.add_constraint('public.ride_groups', 'ride_groups_topup_terms', $c$CHECK (
  settlement_model IS DISTINCT FROM 'receipt' OR settlement_rules_version = 1
  OR (topup_max_pct IS NOT NULL AND topup_max_pct >= 100 + buffer_pct AND topup_max_pct <= 300
      AND topup_min_cents IS NOT NULL AND topup_min_cents >= 0
      AND fare_range_low_cents > 0 AND fare_range_low_cents <= richtpreis_cents
      AND fare_range_high_cents >= richtpreis_cents))$c$);

-- ============================================================================
-- 2. Abrechnung: Regelversion, R_max, Stand der Nachbelastungen
-- ============================================================================
ALTER TABLE public.ride_settlements
  ADD COLUMN IF NOT EXISTS rules_version smallint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS r_max_cents integer,
  ADD COLUMN IF NOT EXISTS topup_total_cents integer,
  ADD COLUMN IF NOT EXISTS topups_open_until timestamptz,
  ADD COLUMN IF NOT EXISTS topups_done_at timestamptz;
COMMENT ON COLUMN public.ride_settlements.topup_total_cents IS 'Summe der Nachbelastungen beim Einfrieren (Info).';
COMMENT ON COLUMN public.ride_settlements.topups_open_until IS 'Späteste Frist einer offenen Nachzahlung (Alarme).';
COMMENT ON COLUMN public.ride_settlements.topups_done_at IS 'Alle Nachbelastungen für die Initiator:in erledigt (Version 2: Pflicht vor settled).';

SELECT pg_temp.add_constraint('public.ride_settlements', 'ride_settlements_rules_version', $c$CHECK (
  rules_version IN (1, 2) AND (rules_version = 1 OR r_max_cents >= r_cap_cents))$c$);
SELECT pg_temp.add_constraint('public.ride_settlements', 'ride_settlements_counted_limit', $c$CHECK (
  counted_amount_cents IS NULL
  OR counted_amount_cents <= CASE WHEN rules_version = 2 THEN r_max_cents ELSE r_cap_cents END)$c$);
SELECT pg_temp.add_constraint('public.ride_settlements', 'ride_settlements_topup_admin', $c$CHECK (
  rules_version = 1 OR counted_amount_cents IS NULL OR counted_amount_cents <= r_cap_cents
  OR decided_by_kind = 'admin')$c$);
SELECT pg_temp.add_constraint('public.ride_settlements', 'ride_settlements_topup_total',
  $c$CHECK (topup_total_cents IS NULL OR topup_total_cents >= 0)$c$);

-- Entscheidungen: approve_at_limit (Beleg über R_max, verteilt wird R_max)
ALTER TABLE public.ride_settlements DROP CONSTRAINT IF EXISTS ride_settlements_decision_check;
ALTER TABLE public.ride_settlements ADD CONSTRAINT ride_settlements_decision_check
  CHECK (decision IN ('approve','adjust','approve_capped','approve_at_limit','settle_no_receipt','resubmit','dissolve'));
ALTER TABLE public.receipt_reviews DROP CONSTRAINT IF EXISTS receipt_reviews_decision_check;
ALTER TABLE public.receipt_reviews ADD CONSTRAINT receipt_reviews_decision_check
  CHECK (decision IN ('approve','adjust','approve_capped','approve_at_limit','settle_no_receipt','resubmit','dissolve',
                      'reopen','refund_rider','reclassify_no_show'));
ALTER TABLE public.receipt_reviews DROP CONSTRAINT IF EXISTS receipt_reviews_recommendation_check;
ALTER TABLE public.receipt_reviews ADD CONSTRAINT receipt_reviews_recommendation_check
  CHECK (recommendation IN ('approve','adjust','approve_capped','approve_at_limit','settle_no_receipt','resubmit',
                            'dissolve','escalate'));
ALTER TABLE public.settlement_events DROP CONSTRAINT IF EXISTS settlement_events_kind_check;
ALTER TABLE public.settlement_events ADD CONSTRAINT settlement_events_kind_check
  CHECK (kind IN ('transition','membership_change','attestation','objection','notice_sent','refund_status',
                  'correction','config','access_refused','topup'));

-- ============================================================================
-- 3. Zahlungen: Nachbelastung beim Einfrieren
-- ============================================================================
-- topup = Nachbelastung (topup_share + topup_fee); topup_waived = Teil, den die
-- Plattform trägt (unter Mindestbetrag, über der Einwilligung, nicht
-- angekündigt). topup_notified = in der Betragsmitteilung genannte
-- Nachbelastung dieser Buchung (Obergrenze beim Einfrieren).
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS topup_cents integer CHECK (topup_cents >= 0),
  ADD COLUMN IF NOT EXISTS topup_share_cents integer CHECK (topup_share_cents >= 0),
  ADD COLUMN IF NOT EXISTS topup_fee_cents integer CHECK (topup_fee_cents >= 0),
  ADD COLUMN IF NOT EXISTS topup_waived_cents integer CHECK (topup_waived_cents >= 0),
  ADD COLUMN IF NOT EXISTS topup_notified_cents integer CHECK (topup_notified_cents >= 0);

-- Geldidentität mit Nachbelastung (Version 1 lässt topup_cents NULL)
SELECT pg_temp.add_constraint('public.payments', 'payments_settlement_parts_v2', $c$CHECK (
  (final_share_cents IS NULL AND final_fee_cents IS NULL AND settlement_refund_cents IS NULL
     AND prior_refunded_cents IS NULL AND platform_absorbed_cents IS NULL AND topup_cents IS NULL)
  OR (final_share_cents IS NOT NULL AND final_fee_cents IS NOT NULL AND settlement_refund_cents IS NOT NULL
     AND prior_refunded_cents IS NOT NULL AND platform_absorbed_cents IS NOT NULL
     AND final_share_cents + final_fee_cents + settlement_refund_cents + prior_refunded_cents
         = amount_cents + platform_absorbed_cents + coalesce(topup_cents, 0)
     AND (topup_cents IS NULL
          OR (topup_share_cents IS NOT NULL AND topup_fee_cents IS NOT NULL AND topup_waived_cents IS NOT NULL
              AND topup_share_cents + topup_fee_cents = topup_cents
              AND topup_share_cents <= final_share_cents
              AND (topup_cents = 0 OR settlement_refund_cents = 0)))))$c$);
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_settlement_parts;

-- ============================================================================
-- 4. Einwilligung zur Nachbelastung je Buchung (nur Service-Rolle)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payment_mandates (
  payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  stripe_customer_id text NOT NULL,
  stripe_payment_method_id text,                    -- NULL nach Löschung oder Trennung
  pm_type text CHECK (pm_type ~ '^[a-z_]{1,32}$'),
  pm_saved_before boolean NOT NULL DEFAULT false,   -- schon vor diesem Checkout gespeichert: nie trennen
  consent_version text NOT NULL,
  max_topup_cents integer NOT NULL CHECK (max_topup_cents >= 0),
  consented_at timestamptz NOT NULL,
  wallet text CHECK (wallet ~ '^[a-z_]{1,32}$'),
  card_brand text CHECK (card_brand ~ '^[a-z_]{1,32}$'),
  card_last4 text CHECK (card_last4 ~ '^[0-9]{4}$'),
  ended_at timestamptz,                             -- Einwilligung "für diese Fahrt" verbraucht
  detached_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_mandates_user ON public.payment_mandates (user_id);
CREATE INDEX IF NOT EXISTS idx_payment_mandates_pm ON public.payment_mandates (stripe_payment_method_id)
  WHERE stripe_payment_method_id IS NOT NULL;

-- ============================================================================
-- 5. Nachbelastungen (eine Zeile je Buchung mit Nachbelastung)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.settlement_topups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES public.payments(id),
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id),
  user_id uuid NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  share_cents integer NOT NULL CHECK (share_cents >= 0),
  fee_cents integer NOT NULL CHECK (fee_cents >= 0),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN
    ('scheduled','processing','succeeded','action_required','defaulted','waived','canceled')),
  paid_via text CHECK (paid_via IN ('off_session','checkout','out_of_band')),
  failure_code text CHECK (failure_code ~ '^[a-z_]{1,64}$'),     -- nur Stripe-Codes, nie Freitext
  decline_code text CHECK (decline_code ~ '^[a-z_]{1,64}$'),
  offsession_attempts smallint NOT NULL DEFAULT 0 CHECK (offsession_attempts BETWEEN 0 AND 3),
  charge_runs smallint NOT NULL DEFAULT 0 CHECK (charge_runs >= 0),
  checkout_sessions smallint NOT NULL DEFAULT 0 CHECK (checkout_sessions >= 0),
  stripe_payment_intent_id text, stripe_charge_id text, stripe_checkout_session_id text,
  action_required_at timestamptz, due_at timestamptz,
  reminders_sent smallint NOT NULL DEFAULT 0 CHECK (reminders_sent BETWEEN 0 AND 10),
  link_sent_at timestamptz,
  succeeded_at timestamptz, defaulted_at timestamptz,
  waived_at timestamptz, waived_by uuid,
  waive_reason text CHECK (waive_reason IN ('goodwill','uncollectible','dispute_lost','correction','other')),
  out_of_band_paid_cents integer CHECK (out_of_band_paid_cents > 0),
  dispute_status text NOT NULL DEFAULT 'none' CHECK (dispute_status IN ('none','open','won','lost')),
  refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  worker_lease_until timestamptz,
  worker_lease_token uuid,                          -- nur der Inhaber gibt den Lease frei
  -- Vorschuss nach Fristablauf: so viel blieb mangels Budget offen (NULL = nicht
  -- geprüft, 0 = voll vorgestreckt). Gesetzt: für die Initiator:in erledigt.
  advance_shortfall_cents integer CHECK (advance_shortfall_cents >= 0),
  last_event_at timestamptz,
  version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settlement_topups_parts CHECK (share_cents + fee_cents = amount_cents),
  CONSTRAINT settlement_topups_refunded CHECK (refunded_cents <= amount_cents),
  CONSTRAINT settlement_topups_succeeded CHECK (status <> 'succeeded' OR (paid_via IS NOT NULL AND succeeded_at IS NOT NULL)),
  CONSTRAINT settlement_topups_due CHECK (status NOT IN ('action_required','defaulted') OR due_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_topups_charge ON public.settlement_topups (stripe_charge_id)
  WHERE stripe_charge_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_topups_open ON public.settlement_topups (status, due_at)
  WHERE status IN ('scheduled','processing','action_required','defaulted');
CREATE INDEX IF NOT EXISTS idx_topups_user_open ON public.settlement_topups (user_id)
  WHERE status IN ('scheduled','processing','action_required','defaulted');
CREATE INDEX IF NOT EXISTS idx_topups_ride ON public.settlement_topups (ride_group_id);
DROP TRIGGER IF EXISTS update_settlement_topups_updated_at ON public.settlement_topups;
CREATE TRIGGER update_settlement_topups_updated_at
  BEFORE UPDATE ON public.settlement_topups
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================================================
-- 6. Initiator-Seite jeder Nachbelastung (Anteil, Vorschuss, Verzicht)
-- ============================================================================
-- share   = nach Zahlungseingang (source_transaction = Nachbelastungs-Charge)
-- advance = nach Fristablauf aus dem Plattform-Guthaben (bis zum Budget)
-- waive   = Verzicht durch Admin, Rest aus dem Plattform-Guthaben
-- Zeilen werden VOR dem Stripe-Aufruf als 'pending' reserviert
-- (reserve_topup_transfer), damit Anteil und Vorschuss nie mehr als den
-- Anteil ergeben, auch wenn eine späte Zahlung mit dem Vorschuss läuft.
CREATE TABLE IF NOT EXISTS public.settlement_topup_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topup_id uuid NOT NULL REFERENCES public.settlement_topups(id),
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id),
  kind text NOT NULL CHECK (kind IN ('share','advance','waive')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  stripe_transfer_id text UNIQUE,
  source_charge_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','reversed')),
  -- +1 bei jeder neuen Reservierung nach 'failed': eigener Stripe-Schlüssel je Versuch
  attempt smallint NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 50),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settlement_topup_transfers_one_per_kind UNIQUE (topup_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_topup_transfers_ride ON public.settlement_topup_transfers (ride_group_id);

CREATE OR REPLACE FUNCTION public.topup_transfers_within_share() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_share integer;
  v_sum bigint;
BEGIN
  SELECT share_cents INTO v_share FROM public.settlement_topups WHERE id = NEW.topup_id;
  SELECT coalesce(sum(amount_cents), 0) INTO v_sum
  FROM public.settlement_topup_transfers
  WHERE topup_id = NEW.topup_id AND status IN ('pending','paid') AND id <> NEW.id;
  IF NEW.status IN ('pending','paid') AND v_sum + NEW.amount_cents > v_share THEN
    RAISE EXCEPTION 'topup_transfers_exceed_share';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS topup_transfers_within_share ON public.settlement_topup_transfers;
CREATE TRIGGER topup_transfers_within_share
  BEFORE INSERT OR UPDATE ON public.settlement_topup_transfers
  FOR EACH ROW EXECUTE FUNCTION public.topup_transfers_within_share();

-- Erstattungen auf Nachbelastungs-Charges, eine Zeile je Stripe-Refund
-- (doppelte oder gleichzeitige Webhook-Ereignisse zählen nie doppelt);
-- settlement_topups.refunded_cents ist immer die Summe dieser Zeilen.
CREATE TABLE IF NOT EXISTS public.settlement_topup_refunds (
  stripe_refund_id text PRIMARY KEY CHECK (stripe_refund_id ~ '^re_[A-Za-z0-9]{1,250}$'),
  topup_id uuid NOT NULL REFERENCES public.settlement_topups(id),
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  status text NOT NULL CHECK (status IN ('pending','requires_action','succeeded','failed','canceled')),
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{1,64}$'),
  last_event_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_topup_refunds_topup ON public.settlement_topup_refunds (topup_id);

-- ============================================================================
-- 7. Korrekturen: Erstattung aus der Nachbelastungs-Charge (eigene Spalten)
-- ============================================================================
ALTER TABLE public.settlement_corrections
  ADD COLUMN IF NOT EXISTS stripe_topup_refund_id text,
  ADD COLUMN IF NOT EXISTS topup_refund_cents integer CHECK (topup_refund_cents >= 0),
  ADD COLUMN IF NOT EXISTS topup_refund_status text
    CHECK (topup_refund_status IN ('pending','succeeded','failed','canceled','manual_paid')),
  ADD COLUMN IF NOT EXISTS last_topup_refund_event_at timestamptz;

-- ============================================================================
-- 8. Strikes: unbezahlte Nachbelastung (einmal je Fahrt)
-- ============================================================================
ALTER TABLE public.strikes DROP CONSTRAINT IF EXISTS strikes_reason_check;
ALTER TABLE public.strikes ADD CONSTRAINT strikes_reason_check
  CHECK (reason IN ('late_cancel_initiator','no_show_initiator','receipt_fraud','topup_unpaid'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_strikes_topup_per_ride ON public.strikes (user_id, ride_group_id)
  WHERE reason = 'topup_unpaid';

-- ============================================================================
-- 9. Konfiguration
-- ============================================================================
INSERT INTO public.settlement_config (key, value, description) VALUES
  ('settlement_rules_version', '2', 'Regelversion neuer Beleg-Fahrten (1 = Deckel, 2 = Nachbelastung), eingefroren pro Fahrt'),
  ('topup_max_pct', '150', 'Höchster verteilter Fahrpreis in % des Richtpreises (eingefroren pro Fahrt, mindestens 100 + Puffer)'),
  ('topup_min_cents', '50', 'Kleinere Nachbelastungen trägt die Plattform (eingefroren pro Fahrt)'),
  ('topup_payment_days', '7', 'Frist für den Zahlungslink nach gescheiterter Abbuchung (Tage)'),
  ('topup_reminder_days', '[2, 6]', 'Erinnerungen nach gescheiterter Abbuchung (Tage nach dem Link)'),
  ('topup_default_advance_enabled', 'true',
   'Nach Fristablauf zahlt die Plattform der Initiator:in den offenen Anteil vor (bis zur Summe der Gebühren der Fahrt). OWNER-FRAGE'),
  ('topup_default_strike', 'true', 'Strike topup_unpaid nach Fristablauf'),
  ('offsession_consent_version', '"topup-1"', 'Fassung der Einwilligung zur Nachbelastung im Checkout')
ON CONFLICT (key) DO NOTHING;
-- nur der alte Standardwert wird umgestellt (eine bewusst gesetzte Zahl bleibt)
UPDATE public.settlement_config SET value = '20'::jsonb, updated_at = now()
  WHERE key = 'buffer_pct' AND value = '10'::jsonb;
UPDATE public.settlement_config SET value = '"receipt-2"'::jsonb, updated_at = now()
  WHERE key = 'terms_version_receipt' AND value = '"receipt-1"'::jsonb;
UPDATE public.settlement_config SET description = 'Puffer auf neue Fahrten in % (eingefroren pro Fahrt)'
  WHERE key = 'buffer_pct' AND description IS DISTINCT FROM 'Puffer auf neue Fahrten in % (eingefroren pro Fahrt)';

-- ============================================================================
-- 10. Reine Rechenfunktionen (Spiegel von _shared/settlement.ts, Version 2)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.settlement_ceil_div(a bigint, b bigint) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = '' AS $$
BEGIN
  IF b <= 0 THEN RAISE EXCEPTION 'settlement_ceil_div: divisor must be positive'; END IF;
  IF a < 0 THEN RAISE EXCEPTION 'settlement_ceil_div: dividend must not be negative'; END IF;
  RETURN (a + b - 1) / b;
END $$;

-- A.2 Version 2: s = ceil(R / N), R_cap = floor(R (100 + Puffer) / 100),
-- c = ceil(R_cap / N), R_max = floor(R x mu / 100), mu = max(topup_max_pct, 100 + Puffer)
CREATE OR REPLACE FUNCTION public.settlement_terms_v2(
  p_richtpreis integer, p_seats integer, p_fee_pct integer, p_buffer_pct integer, p_topup_max_pct integer)
RETURNS TABLE (seat_share_cents integer, r_cap_cents integer, seat_cap_cents integer, r_max_cents integer, topup_max_pct integer)
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_mu integer;
BEGIN
  IF p_richtpreis IS NULL OR p_richtpreis < 1 OR p_seats IS NULL OR p_seats < 2 OR p_seats > 8
     OR p_fee_pct IS NULL OR p_fee_pct < 0 OR p_buffer_pct IS NULL OR p_buffer_pct < 0 THEN
    RAISE EXCEPTION 'settlement_terms_v2: invalid input';
  END IF;
  v_mu := greatest(coalesce(p_topup_max_pct, 150), 100 + p_buffer_pct);
  IF v_mu > 300 THEN RAISE EXCEPTION 'settlement_terms_v2: topup_max_pct must be <= 300'; END IF;
  seat_share_cents := public.settlement_ceil_div(p_richtpreis, p_seats)::integer;
  r_cap_cents := ((p_richtpreis::bigint * (100 + p_buffer_pct)) / 100)::integer;
  seat_cap_cents := public.settlement_ceil_div(r_cap_cents, p_seats)::integer;
  r_max_cents := ((p_richtpreis::bigint * v_mu) / 100)::integer;
  topup_max_pct := v_mu;
  RETURN NEXT;
END $$;

-- Angezeigte Preisspanne (Spiegel von fareRange): unten fare_low (+ Zuschlag),
-- höchstens R; ohne Recherche R x (200 - Puffer) / 200. Oben fare_high
-- (+ Zuschlag), zwischen R und R_max; ohne Recherche R_cap.
CREATE OR REPLACE FUNCTION public.settlement_fare_range(
  p_route uuid, p_direction text, p_seats integer, p_richtpreis integer, p_buffer_pct integer, p_topup_max_pct integer)
RETURNS TABLE (low_cents integer, high_cents integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_route public.routes%ROWTYPE;
  v_terms record;
  v_add integer := 0;
  v_low integer;
  v_high integer;
BEGIN
  SELECT * INTO v_route FROM public.routes WHERE id = p_route;
  IF NOT FOUND THEN RAISE EXCEPTION 'route_not_found'; END IF;
  SELECT * INTO v_terms FROM public.settlement_terms_v2(p_richtpreis, p_seats, 0, p_buffer_pct, p_topup_max_pct);
  IF p_seats >= 5 THEN v_add := coalesce(v_route.large_vehicle_surcharge_cents, 0); END IF;
  v_low := CASE p_direction WHEN 'to_hub' THEN v_route.fare_low_to_hub_cents ELSE v_route.fare_low_from_hub_cents END;
  v_high := CASE p_direction WHEN 'to_hub' THEN v_route.fare_high_to_hub_cents ELSE v_route.fare_high_from_hub_cents END;
  low_cents := greatest(1, CASE WHEN v_low IS NOT NULL THEN least(p_richtpreis, v_low + v_add)
                                ELSE ((p_richtpreis::bigint * (200 - p_buffer_pct)) / 200)::integer END);
  high_cents := CASE WHEN v_high IS NOT NULL THEN least(greatest(v_high + v_add, p_richtpreis), v_terms.r_max_cents)
                     ELSE v_terms.r_cap_cents END;
  RETURN NEXT;
END $$;

-- A.4 Version 2 (Spiegel von finalCharge mit rulesVersion 2, ohne Einwilligungs-
-- grenze; die wendet cron-payout beim Einfrieren an).
CREATE OR REPLACE FUNCTION public.settlement_final_charge_v2(
  p_amount integer, p_seat_share integer, p_seat_cap integer, p_persons integer, p_resold integer,
  p_fee_pct integer, p_prior_refunded integer, p_topup_min integer)
RETURNS TABLE (final_share_cents integer, final_fee_cents integer, settlement_refund_cents integer,
               platform_absorbed_cents integer, topup_cents integer, topup_share_cents integer,
               topup_fee_cents integer, topup_waived_cents integer)
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_k integer := coalesce(p_resold, 0);
  v_x integer := coalesce(p_prior_refunded, 0);
  v_min integer := coalesce(p_topup_min, 50);
  v_gap bigint;
  v_due bigint;
  v_cap_fee bigint;
  v_fee_due bigint;
  v_share_due bigint;
  v_topup bigint;
BEGIN
  IF p_amount < 0 OR p_seat_share < 0 OR p_persons < 1 OR v_k < 0 OR v_x < 0 OR p_fee_pct < 0 OR v_min < 0 THEN
    RAISE EXCEPTION 'settlement_final_charge_v2: invalid input';
  END IF;
  IF v_k > p_persons THEN RAISE EXCEPTION 'settlement_final_charge_v2: resold persons exceed the booking'; END IF;
  final_share_cents := p_seat_share * (p_persons - v_k);
  final_fee_cents := public.settlement_div_round(p_seat_share::bigint * p_persons * p_fee_pct, 100)::integer;
  v_gap := p_amount::bigint - final_share_cents - final_fee_cents;
  IF v_gap >= 0 THEN
    settlement_refund_cents := greatest(0, v_gap - v_x)::integer;
    platform_absorbed_cents := greatest(0, v_x - v_gap)::integer;
    topup_cents := 0; topup_share_cents := 0; topup_fee_cents := 0; topup_waived_cents := 0;
    RETURN NEXT;
    RETURN;
  END IF;
  IF p_seat_cap IS NULL OR p_seat_cap < 0 THEN RAISE EXCEPTION 'settlement_final_charge_v2: seat cap required'; END IF;
  v_due := -v_gap;
  v_cap_fee := public.settlement_div_round(p_seat_cap::bigint * p_persons * p_fee_pct, 100);
  v_fee_due := least(v_due, greatest(0, final_fee_cents - v_cap_fee));
  v_share_due := v_due - v_fee_due;
  v_topup := CASE WHEN v_due < v_min THEN 0 ELSE v_due END;
  settlement_refund_cents := 0;
  topup_cents := v_topup::integer;
  topup_share_cents := least(v_topup, v_share_due)::integer;
  topup_fee_cents := (v_topup - least(v_topup, v_share_due))::integer;
  topup_waived_cents := (v_due - v_topup)::integer;
  platform_absorbed_cents := (v_x + v_due - v_topup)::integer;
  RETURN NEXT;
END $$;

-- D.1 Zustände einer Nachbelastung (Spiegel von TOPUP_TRANSITIONS);
-- action_required -> scheduled nur für Admins (erneuter Abbuchungsversuch).
CREATE OR REPLACE FUNCTION public.topup_transition_allowed(p_from text, p_to text, p_admin boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_from
    WHEN 'scheduled' THEN p_to IN ('processing','succeeded','action_required','canceled')
    WHEN 'processing' THEN p_to IN ('succeeded','action_required')
    WHEN 'action_required' THEN p_to IN ('succeeded','defaulted','waived','canceled')
                                 OR (p_to = 'scheduled' AND coalesce(p_admin, false))
    WHEN 'defaulted' THEN p_to IN ('succeeded','waived')
    ELSE false
  END;
$$;


-- ============================================================================
-- 11. Ersetzte Funktionen (Körper wie bisher, ergänzt um Regelversion 2)
-- ============================================================================

-- Neue Beleg-Fahrt: Regelversion, R_max, Mindestbetrag und Preisspanne werden
-- eingefroren (Amendment 9 und 23).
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
  v_version integer;
  v_mu integer;
  v_min integer;
  v_range record;
  v_low_cents integer;
  v_high_cents integer;
  v_r_max integer;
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

  v_buffer := public.settlement_config_int('buffer_pct', 20);
  IF v_buffer < 1 OR v_buffer > 30 THEN RAISE EXCEPTION 'invalid_buffer_pct'; END IF;
  -- Regelversion und Nachbelastungs-Konditionen werden pro Fahrt eingefroren
  v_version := public.settlement_config_int('settlement_rules_version', 2);
  IF v_version NOT IN (1, 2) THEN RAISE EXCEPTION 'invalid_rules_version'; END IF;
  SELECT * INTO v_r FROM public.route_richtpreis(p_route, p_direction, p_seats_total);
  IF v_version = 2 THEN
    -- Amendment 23: R_max nie unter der Obergrenze
    v_mu := greatest(public.settlement_config_int('topup_max_pct', 150), 100 + v_buffer);
    IF v_mu > 300 THEN RAISE EXCEPTION 'invalid_topup_max_pct'; END IF;
    v_min := greatest(0, public.settlement_config_int('topup_min_cents', 50));
    SELECT * INTO v_terms FROM public.settlement_terms_v2(v_r.richtpreis_cents, p_seats_total, p_fee_pct, v_buffer, v_mu);
    SELECT * INTO v_range FROM public.settlement_fare_range(p_route, p_direction, p_seats_total, v_r.richtpreis_cents,
                                                            v_buffer, v_mu);
    v_low_cents := v_range.low_cents;
    v_high_cents := v_range.high_cents;
    v_r_max := v_terms.r_max_cents;
  ELSE
    SELECT * INTO v_terms FROM public.settlement_terms(v_r.richtpreis_cents, p_seats_total, p_fee_pct, v_buffer);
  END IF;
  v_fare_low := CASE p_direction WHEN 'to_hub' THEN v_route.fare_low_to_hub_cents ELSE v_route.fare_low_from_hub_cents END;

  INSERT INTO public.ride_groups (
    route_id, direction, departure_at, meeting_point, seats_total, seat_price_cents, initiator_id, status,
    payout_due_at, settlement_model, richtpreis_cents, fee_pct, buffer_pct, seat_cap_cents, vehicle_class,
    settlement_rules_version, topup_max_pct, topup_min_cents, fare_range_low_cents, fare_range_high_cents)
  VALUES (
    p_route, p_direction, p_departure_at, nullif(left(p_meeting_point, 200), ''), p_seats_total,
    v_terms.seat_share_cents, p_initiator, 'open',
    p_payout_due_at, 'receipt', v_r.richtpreis_cents, p_fee_pct, v_buffer, v_terms.seat_cap_cents, v_r.vehicle_class,
    v_version, CASE WHEN v_version = 2 THEN v_mu END, CASE WHEN v_version = 2 THEN v_min END,
    v_low_cents, v_high_cents)
  RETURNING id INTO v_group;

  INSERT INTO public.memberships (ride_group_id, user_id, role, num_persons, status)
  VALUES (v_group, p_initiator, 'initiator', p_persons, 'active');

  INSERT INTO public.ride_settlements (
    ride_group_id, status, richtpreis_cents, seats_total, seat_cap_cents, r_cap_cents, fare_low_cents,
    effective_departure_at, receipt_due_at, rules_version, r_max_cents)
  VALUES (
    v_group, 'pending_ride', v_r.richtpreis_cents, p_seats_total, v_terms.seat_cap_cents, v_terms.r_cap_cents, v_fare_low,
    p_departure_at, p_departure_at + make_interval(hours => public.settlement_config_int('receipt_deadline_hours', 72)),
    v_version, v_r_max);

  INSERT INTO public.settlement_events (ride_group_id, kind, from_status, to_status, actor_kind, actor_id, payload)
  VALUES (v_group, 'transition', NULL, 'pending_ride', 'initiator', p_initiator,
          jsonb_build_object('version', 0, 'richtpreis_cents', v_r.richtpreis_cents,
                             'surcharge_cents', v_r.surcharge_cents, 'vehicle_class', v_r.vehicle_class,
                             'r_cap_cents', v_terms.r_cap_cents, 'seat_cap_cents', v_terms.seat_cap_cents,
                             'fee_pct', p_fee_pct, 'buffer_pct', v_buffer, 'rules_version', v_version)
                  || CASE WHEN v_version = 2 THEN jsonb_build_object(
                       'topup_max_pct', v_mu, 'topup_min_cents', v_min, 'r_max_cents', v_r_max,
                       'fare_range_low_cents', v_low_cents, 'fare_range_high_cents', v_high_cents)
                     ELSE '{}'::jsonb END);
  RETURN v_group;
END $$;

-- Eingefrorene Konditionen: auch die neuen Spalten ändern sich nie.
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
     OR NEW.settlement_rules_version IS DISTINCT FROM OLD.settlement_rules_version
     OR NEW.topup_max_pct IS DISTINCT FROM OLD.topup_max_pct
     OR NEW.topup_min_cents IS DISTINCT FROM OLD.topup_min_cents
     OR NEW.fare_range_low_cents IS DISTINCT FROM OLD.fare_range_low_cents
     OR NEW.fare_range_high_cents IS DISTINCT FROM OLD.fare_range_high_cents
     OR (OLD.settlement_model = 'receipt' AND NEW.seat_price_cents IS DISTINCT FROM OLD.seat_price_cents) THEN
    RAISE EXCEPTION 'settlement_terms_frozen';
  END IF;
  RETURN NEW;
END $$;

-- Einziger Schreiber von ride_settlements.status: zusätzlich Stand der
-- Nachbelastungen; settled erst nach topups_done_at (Version 2); ein
-- verteilter Betrag über der Obergrenze nur durch einen Admin.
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
    'execution_started_at','refunds_done_at','transfers_done_at','settled_at',
    'topup_total_cents','topups_open_until','topups_done_at'];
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

  -- Regelversion 2: abgeschlossen erst, wenn alle Nachbelastungen erledigt sind
  IF p_to = 'settled' AND s.status <> 'settled' AND s.rules_version = 2
     AND s.topups_done_at IS NULL AND NOT (v_patch ? 'topups_done_at' AND v_patch->>'topups_done_at' IS NOT NULL) THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'topups_open', 'status', s.status, 'version', s.version);
  END IF;
  -- Regelversion 2: ein verteilter Betrag über der Obergrenze nur mit Admin
  IF p_to = 'approved' AND s.rules_version = 2 AND p_actor_kind <> 'admin'
     AND (v_patch->>'counted_amount_cents')::bigint > s.r_cap_cents THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'topup_needs_admin', 'status', s.status, 'version', s.version);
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

  -- Amendment 8: eine neue Mitteilungs-Generation macht angekündigte
  -- Nachbelastungen ungültig, bis die neue Mitteilung je Buchung raus ist.
  IF v_bump = 1 THEN
    UPDATE public.payments SET topup_notified_cents = NULL
    WHERE ride_group_id = p_ride AND final_share_cents IS NULL AND topup_notified_cents IS NOT NULL;
  END IF;

  INSERT INTO public.settlement_events (ride_group_id, kind, from_status, to_status, actor_kind, actor_id, payload)
  VALUES (p_ride, 'transition', s.status, p_to, p_actor_kind, p_actor_id,
          jsonb_build_object('version', v_version, 'patch', v_patch - 'decision_note'));

  RETURN jsonb_build_object('applied', true, 'from', s.status, 'status', p_to, 'version', v_version,
                            'notice_generation', v_generation);
END $$;

-- Sicht der Mitglieder: Regelversion, R_max, Preisspanne, eigene Nachbelastung
-- (nur die eigene Buchung) und für die Initiator:in Summen ohne Namen.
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
  v_limit integer;
  v_topup jsonb;
  v_topups jsonb;
  v_exp_topup integer;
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
    v_counted := coalesce(s.counted_amount_cents, least(s.approved_amount_cents,
                   CASE WHEN s.rules_version = 2 THEN s.r_max_cents ELSE s.r_cap_cents END));
  ELSIF s.status IN ('in_review','escalated') AND s.declared_total_cents IS NOT NULL THEN
    SELECT coalesce(bool_or(x.checks @> '[{"severity":"hard","result":"fail"}]'::jsonb), true) INTO v_hard
    FROM (SELECT rr.checks FROM public.receipt_reviews rr
          WHERE rr.ride_group_id = p_group AND rr.kind = 'rules'
          ORDER BY rr.created_at DESC LIMIT 1) x;
    v_shared := s.declared_total_cents - coalesce(s.declared_tip_cents, 0) - coalesce(s.declared_private_extra_cents, 0);
    IF NOT v_hard AND v_shared > 0 THEN
      v_known := true;
      -- Version 2: über der Obergrenze entscheidet immer ein Admin; bis dahin
      -- zeigen wir den Betrag bis zur Obergrenze (die Nachbelastung kommt mit
      -- der Entscheidung und der Betragsmitteilung).
      v_counted := least(v_shared, s.r_cap_cents);
    END IF;
  END IF;
  IF v_known THEN
    v_f := coalesce(s.final_seat_share_cents,
                    CASE WHEN s.rules_version = 2 THEN public.settlement_ceil_div(v_counted, s.seats_total)
                         ELSE public.settlement_div_round(v_counted, s.seats_total) END::integer);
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
        v_exp_topup := v_p.topup_cents;
      ELSIF v_held AND v_known AND v_p.status IN ('paid','retained','transfer_failed') THEN
        BEGIN
          IF s.rules_version = 2 THEN
            SELECT * INTO v_charge FROM public.settlement_final_charge_v2(
              v_p.amount_cents, v_f, s.seat_cap_cents, v_m.num_persons, coalesce(v_k, 0), g.fee_pct,
              coalesce(v_p.prior_refunded_cents, 0), coalesce(g.topup_min_cents, 50));
            v_exp_topup := v_charge.topup_cents;
          ELSE
            SELECT * INTO v_charge FROM public.settlement_final_charge(
              v_p.amount_cents, v_f, v_m.num_persons, coalesce(v_k, 0), g.fee_pct, coalesce(v_p.prior_refunded_cents, 0));
          END IF;
          v_exp_share := v_charge.final_share_cents;
          v_exp_fee := v_charge.final_fee_cents;
          v_exp_refund := v_charge.settlement_refund_cents;
        EXCEPTION WHEN others THEN
          v_exp_share := NULL; v_exp_fee := NULL; v_exp_refund := NULL; v_exp_topup := NULL;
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
        'objection', v_obj,
        'expected_topup_cents', v_exp_topup,
        'topup', (SELECT jsonb_build_object('id', t.id, 'amount_cents', t.amount_cents, 'share_cents', t.share_cents,
                                            'fee_cents', t.fee_cents, 'status', t.status, 'due_at', t.due_at,
                                            'paid_via', t.paid_via,
                                            'failure_code', CASE WHEN t.failure_code = 'not_notified' THEN 'not_notified' END,
                                            'payable', t.status IN ('action_required','defaulted') AND t.dispute_status <> 'open')
                  FROM public.settlement_topups t WHERE t.payment_id = v_p.id));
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
    -- Nachbelastungen ohne Namen: Summe, eingegangen, offen, Vorschuss, noch offen für die Initiator:in
    SELECT CASE WHEN count(*) = 0 THEN NULL ELSE jsonb_build_object(
             'count', count(*),
             'total_cents', coalesce(sum(t.share_cents), 0),
             'collected_cents', coalesce(sum(t.share_cents) FILTER (WHERE t.status = 'succeeded'), 0),
             'open_count', count(*) FILTER (WHERE t.status IN ('scheduled','processing','action_required','defaulted')),
             'open_until', max(t.due_at) FILTER (WHERE t.status IN ('action_required','defaulted')),
             'paid_count', count(*) FILTER (WHERE t.status = 'succeeded'),
             'waived_count', count(*) FILTER (WHERE t.status IN ('waived','canceled')),
             'defaulted_count', count(*) FILTER (WHERE t.status = 'defaulted'),
             'transferred_cents', coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
                                            WHERE x.ride_group_id = p_group AND x.status = 'paid'), 0),
             'advanced_cents', coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
                                         WHERE x.ride_group_id = p_group AND x.kind = 'advance' AND x.status = 'paid'), 0),
             'owed_cents', greatest(0, coalesce(sum(t.share_cents) FILTER (WHERE t.status <> 'canceled'), 0)
                           - coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
                                       WHERE x.ride_group_id = p_group AND x.status = 'paid'), 0)))
           END
    INTO v_topups
    FROM public.settlement_topups t WHERE t.ride_group_id = p_group;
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
      'topups', v_topups,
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
    'rules_version', s.rules_version,
    'r_max_cents', s.r_max_cents,
    'seat_cap_cents', s.seat_cap_cents,
    'seats_total', s.seats_total,
    'fee_pct', g.fee_pct,
    'buffer_pct', g.buffer_pct,
    'topup_min_cents', g.topup_min_cents,
    'fare_range_low_cents', g.fare_range_low_cents,
    'fare_range_high_cents', g.fare_range_high_cents,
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

-- "Zu erledigen": neue Aktion topup_payment (eigene offene Nachzahlung).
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
  tp record;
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
      -- Nachbelastung geht vor: eigene Chips (nie "Erstattet" oder "zurück
      -- erwartet" für Geld, das die Person noch schuldet); amount_cents ist
      -- dann der Betrag der Nachbelastung.
      IF jsonb_typeof(v_my->'topup') = 'object' THEN
        IF v_my->'topup'->>'status' IN ('scheduled','processing') THEN
          chip := 'topup_scheduled'; amount_cents := (v_my->'topup'->>'amount_cents')::integer;
        ELSIF v_my->'topup'->>'status' IN ('action_required','defaulted') THEN
          chip := 'topup_open'; amount_cents := (v_my->'topup'->>'amount_cents')::integer;
        ELSIF v_my->'topup'->>'status' = 'succeeded' THEN
          chip := 'topup_paid'; amount_cents := (v_my->'topup'->>'amount_cents')::integer;
        ELSIF v_my->'topup'->>'status' IN ('waived','canceled') THEN
          chip := 'topup_waived'; amount_cents := NULL;
        END IF;
        -- offene Nachzahlung sperrt Buchen: Aktion mit Frist
        IF (v_my->'topup'->>'payable')::boolean THEN
          action := 'topup_payment'; due_at := (v_my->'topup'->>'due_at')::timestamptz;
        END IF;
      ELSIF coalesce((v_my->>'expected_topup_cents')::integer, 0) > 0 AND r.status IN ('approved','executing','settled') THEN
        chip := 'topup_scheduled'; amount_cents := (v_my->>'expected_topup_cents')::integer;
      END IF;
    END IF;
    RETURN NEXT;
  END LOOP;
  -- Offene Nachzahlungen älterer Fahrten (abgerechnet vor mehr als 30 Tagen)
  FOR tp IN
    SELECT t.ride_group_id, t.amount_cents, t.due_at, s.status
    FROM public.settlement_topups t
    JOIN public.ride_settlements s ON s.ride_group_id = t.ride_group_id
    WHERE t.user_id = v_uid AND t.status IN ('action_required','defaulted') AND t.dispute_status <> 'open'
      AND s.status = 'settled' AND s.settled_at <= now() - interval '30 days'
    ORDER BY t.due_at
  LOOP
    ride_group_id := tp.ride_group_id; role := 'rider'; action := 'topup_payment'; chip := 'topup_open';
    status := tp.status; due_at := tp.due_at; amount_cents := tp.amount_cents;
    RETURN NEXT;
  END LOOP;
END $$;

-- Konto löschen: zusätzlich die Einwilligungen zur Nachbelastung bereinigen.
CREATE OR REPLACE FUNCTION public.anonymize_account(p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  addresses text[];
  placeholder text := 'geloescht-' || lower(p_user::text) || '@taxi-teilen.de';
  queue text;
BEGIN
  -- Profil- und Login-Adresse, bevor sie entfernt werden
  SELECT array_remove(ARRAY[lower(p.email), lower(u.email)], NULL) INTO addresses
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.user_id
  WHERE p.user_id = p_user;

  UPDATE public.profiles
  SET full_name = NULL,
      email = NULL,
      phone = NULL,
      reminder_emails = false,
      blocked_at = coalesce(blocked_at, now()),
      deleted_at = coalesce(deleted_at, now())
  WHERE user_id = p_user;

  UPDATE public.memberships
  SET flight_number = NULL,
      flight_scheduled_at = NULL,
      flight_estimated_at = NULL,
      flight_status = NULL,
      flight_checked_at = NULL
  WHERE user_id = p_user
    AND (flight_number IS NOT NULL OR flight_status IS NOT NULL OR flight_checked_at IS NOT NULL);

  UPDATE public.chat_messages
  SET message = 'Diese Nachricht wurde gelöscht.'
  WHERE user_id = p_user;

  DELETE FROM public.email_change_requests WHERE user_id = p_user;

  -- Beleg-Abrechnung: eigene Freitexte (Meldung, Stellungnahme als Initiator)
  UPDATE public.receipt_objections
  SET note = NULL
  WHERE user_id = p_user AND note IS NOT NULL;

  UPDATE public.receipt_objections o
  SET initiator_response = NULL
  FROM public.ride_groups g
  WHERE g.id = o.ride_group_id
    AND g.initiator_id = p_user
    AND o.initiator_response IS NOT NULL;

  -- Versandprotokoll: Adresse durch den Platzhalter ersetzen (wie
  -- deletedAccountEmail in _shared/account.ts). Die Bestätigung der Löschung
  -- wird schon unter dem Platzhalter protokolliert (enqueueEmail logAs).
  IF coalesce(array_length(addresses, 1), 0) > 0 THEN
    UPDATE public.email_send_log
    SET recipient_email = placeholder
    WHERE lower(recipient_email) = ANY (addresses);

    -- Noch wartende Mails (pgmq-Tabellen q_<queue> und q_<queue>_dlq)
    FOREACH queue IN ARRAY ARRAY['transactional_emails', 'auth_emails'] LOOP
      BEGIN
        IF to_regclass('pgmq.' || quote_ident('q_' || queue)) IS NOT NULL THEN
          EXECUTE format(
            'UPDATE pgmq.%I SET message = message || jsonb_build_object(%L, $1) '
            || 'WHERE lower(message->>%L) = ANY ($2) AND NOT (message ? %L)',
            'q_' || queue, 'log_recipient', 'to', 'log_recipient')
          USING placeholder, addresses;
        END IF;
        IF to_regclass('pgmq.' || quote_ident('q_' || queue || '_dlq')) IS NOT NULL THEN
          EXECUTE format(
            'UPDATE pgmq.%I SET message = (message - %L - %L) || jsonb_build_object(%L, $1, %L, $1) '
            || 'WHERE lower(message->>%L) = ANY ($2)',
            'q_' || queue || '_dlq', 'html', 'text', 'to', 'log_recipient', 'to')
          USING placeholder, addresses;
        END IF;
      EXCEPTION WHEN insufficient_privilege OR undefined_table OR undefined_column THEN
        RAISE WARNING 'anonymize_account: Warteschlange % nicht maskiert: %', queue, SQLERRM;
      END;
    END LOOP;
  END IF;
  -- Nachbelastung: gespeicherte Zahlungsart und Kartendaten entfernen; die
  -- Nachbelastungszeilen bleiben (Buchungsakte wie payments).
  UPDATE public.payment_mandates
  SET stripe_payment_method_id = NULL, card_last4 = NULL, card_brand = NULL, wallet = NULL,
      ended_at = coalesce(ended_at, now())
  WHERE user_id = p_user;
END;
$$;

-- ============================================================================
-- 12. Nachbelastungen: Zustände, Vorschuss-Budget, Sperren, Reservierungen
-- ============================================================================

-- Der einzige Schreiber von settlement_topups.status. Prüft den Übergang,
-- ignoriert veraltete Stripe-Ereignisse (außer dem Übergang nach succeeded:
-- Geld ist da), schreibt nur erlaubte Spalten und protokolliert ein Ereignis
-- ohne Freitext. Gleicher Zustand: nur der Patch (z. B. Checkout-Sitzung).
CREATE OR REPLACE FUNCTION public.set_topup_status(
  p_topup uuid, p_to text, p_patch jsonb DEFAULT '{}'::jsonb, p_actor_kind text DEFAULT 'system',
  p_actor_id uuid DEFAULT NULL, p_event_created timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c_allowed constant text[] := ARRAY[
    'paid_via','failure_code','decline_code','stripe_payment_intent_id','stripe_charge_id',
    'stripe_checkout_session_id','checkout_sessions','offsession_attempts','charge_runs','action_required_at',
    'due_at','reminders_sent','link_sent_at','succeeded_at','defaulted_at','waived_at','waived_by','waive_reason',
    'out_of_band_paid_cents','dispute_status','refunded_cents'];
  t public.settlement_topups%ROWTYPE;
  n public.settlement_topups%ROWTYPE;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_key text;
  v_from text;
BEGIN
  IF p_topup IS NULL OR p_to IS NULL THEN RAISE EXCEPTION 'set_topup_status: missing input'; END IF;
  IF p_actor_kind IS NULL OR p_actor_kind NOT IN ('admin','cron','system') THEN
    RAISE EXCEPTION 'set_topup_status: invalid actor kind %', p_actor_kind;
  END IF;
  IF jsonb_typeof(v_patch) <> 'object' THEN RAISE EXCEPTION 'set_topup_status: patch must be an object'; END IF;
  FOR v_key IN SELECT jsonb_object_keys(v_patch) LOOP
    IF NOT v_key = ANY (c_allowed) THEN RAISE EXCEPTION 'set_topup_status: column % not allowed', v_key; END IF;
  END LOOP;

  SELECT * INTO t FROM public.settlement_topups WHERE id = p_topup FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  v_from := t.status;
  IF t.status <> p_to THEN
    IF t.status IN ('succeeded','waived','canceled') THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'ignored_sticky', 'from', t.status, 'to', p_to, 'version', t.version);
    END IF;
    IF NOT public.topup_transition_allowed(t.status, p_to, p_actor_kind = 'admin') THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'not_allowed', 'from', t.status, 'to', p_to, 'version', t.version);
    END IF;
  END IF;
  IF p_to <> 'succeeded' AND p_event_created IS NOT NULL AND t.last_event_at IS NOT NULL
     AND p_event_created <= t.last_event_at THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'ignored_stale', 'from', t.status, 'to', p_to, 'version', t.version);
  END IF;

  IF p_to = 'succeeded' AND t.status <> 'succeeded' AND NOT v_patch ? 'succeeded_at' THEN
    v_patch := v_patch || jsonb_build_object('succeeded_at', now());
  END IF;
  IF p_to = 'defaulted' AND t.status <> 'defaulted' AND NOT v_patch ? 'defaulted_at' THEN
    v_patch := v_patch || jsonb_build_object('defaulted_at', now());
  END IF;
  IF p_to = 'action_required' AND t.status <> 'action_required' AND NOT v_patch ? 'action_required_at' THEN
    v_patch := v_patch || jsonb_build_object('action_required_at', now());
  END IF;
  IF p_to = 'waived' AND t.status <> 'waived' AND NOT v_patch ? 'waived_at' THEN
    v_patch := v_patch || jsonb_build_object('waived_at', now());
  END IF;

  n := jsonb_populate_record(t, v_patch);
  IF p_to IN ('action_required','defaulted') AND n.due_at IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'due_at_required', 'from', t.status, 'to', p_to, 'version', t.version);
  END IF;
  IF p_to = 'succeeded' AND n.paid_via IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'paid_via_required', 'from', t.status, 'to', p_to, 'version', t.version);
  END IF;

  UPDATE public.settlement_topups SET
    status = p_to,
    paid_via = n.paid_via, failure_code = n.failure_code, decline_code = n.decline_code,
    stripe_payment_intent_id = n.stripe_payment_intent_id, stripe_charge_id = n.stripe_charge_id,
    stripe_checkout_session_id = n.stripe_checkout_session_id, checkout_sessions = n.checkout_sessions,
    offsession_attempts = n.offsession_attempts, charge_runs = n.charge_runs,
    action_required_at = n.action_required_at, due_at = n.due_at, reminders_sent = n.reminders_sent,
    link_sent_at = n.link_sent_at, succeeded_at = n.succeeded_at, defaulted_at = n.defaulted_at,
    waived_at = n.waived_at, waived_by = n.waived_by, waive_reason = n.waive_reason,
    out_of_band_paid_cents = n.out_of_band_paid_cents, dispute_status = n.dispute_status,
    refunded_cents = n.refunded_cents,
    last_event_at = CASE WHEN p_event_created IS NULL THEN t.last_event_at
                         ELSE greatest(coalesce(t.last_event_at, p_event_created), p_event_created) END,
    version = t.version + 1
  WHERE id = p_topup;

  INSERT INTO public.settlement_events (ride_group_id, kind, from_status, to_status, actor_kind, actor_id, payload)
  VALUES (t.ride_group_id, 'topup', v_from, p_to, p_actor_kind, p_actor_id,
          jsonb_strip_nulls(jsonb_build_object(
            'topup_id', t.id, 'payment_id', t.payment_id, 'version', t.version + 1,
            'amount_cents', t.amount_cents, 'paid_via', n.paid_via,
            'failure_code', n.failure_code, 'decline_code', n.decline_code,
            'dispute_status', n.dispute_status, 'waive_reason', n.waive_reason,
            'patch', (SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM jsonb_object_keys(v_patch) k))));
  RETURN jsonb_build_object('applied', true, 'from', v_from, 'to', p_to, 'version', t.version + 1);
END $$;

-- A.5 Vorschuss-Budget einer Fahrt: Summe der Servicegebühren der Fahrt minus
-- nicht eingenommene Gebührenteile von Nachbelastungen, minus von der
-- Plattform getragene Beträge, minus schon reservierte Vorschüsse und
-- Verzichte. Verlorene Rückbuchungen gelten als nicht eingenommen; ein schon
-- an die Initiator:in überwiesener Anteil einer verlorenen Rückbuchung ist
-- ein Verlust der Plattform und mindert das Budget ebenfalls (die Plattform
-- verliert an einer Fahrt nie mehr als ihre Gebühren).
CREATE OR REPLACE FUNCTION public.topup_advance_budget(p_ride uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT greatest(0,
      coalesce((SELECT sum(p.final_fee_cents) FROM public.payments p
                WHERE p.ride_group_id = p_ride AND p.final_fee_cents IS NOT NULL), 0)
    - coalesce((SELECT sum(t.fee_cents) FROM public.settlement_topups t
                WHERE t.ride_group_id = p_ride
                  AND (t.status <> 'succeeded' OR t.dispute_status = 'lost')), 0)
    - coalesce((SELECT sum(p.platform_absorbed_cents) FROM public.payments p
                WHERE p.ride_group_id = p_ride AND p.platform_absorbed_cents IS NOT NULL), 0)
    - coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
                WHERE x.ride_group_id = p_ride AND x.kind IN ('advance','waive') AND x.status IN ('pending','paid')), 0)
    - coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
                JOIN public.settlement_topups t ON t.id = x.topup_id
                WHERE x.ride_group_id = p_ride AND x.kind = 'share' AND x.status IN ('pending','paid')
                  AND t.dispute_status = 'lost'), 0)
  )::integer;
$$;

-- Offene Nachzahlungen einer Person. Buchen, Anlegen und Übernehmen sperren nur
-- action_required und defaulted (eine laufende Abbuchung ist nicht ihre
-- Schuld); das Löschen des Kontos sperren alle offenen Zustände.
CREATE OR REPLACE FUNCTION public.user_open_topups(p_user uuid, p_all_open boolean DEFAULT false) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::integer FROM public.settlement_topups t
  WHERE t.user_id = p_user
    AND t.status = ANY (CASE WHEN coalesce(p_all_open, false)
                             THEN ARRAY['scheduled','processing','action_required','defaulted']
                             ELSE ARRAY['action_required','defaulted'] END);
$$;

-- Ein Arbeiter je Nachbelastung (Abbuchung, Frist, Überweisungen): 5 Minuten.
-- Der Aufrufer gibt ein Token mit; nur mit demselben Token wird der Lease
-- wieder freigegeben (ein abgelaufener und neu vergebener Lease bleibt beim
-- neuen Inhaber).
DROP FUNCTION IF EXISTS public.claim_topup_lease(uuid, integer);
DROP FUNCTION IF EXISTS public.release_topup_lease(uuid);
CREATE OR REPLACE FUNCTION public.claim_topup_lease(p_topup uuid, p_seconds integer DEFAULT 300, p_token uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.settlement_topups
  SET worker_lease_until = now() + make_interval(secs => greatest(30, least(coalesce(p_seconds, 300), 900))),
      worker_lease_token = p_token
  WHERE id = p_topup AND (worker_lease_until IS NULL OR worker_lease_until < now())
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END $$;

CREATE OR REPLACE FUNCTION public.release_topup_lease(p_topup uuid, p_token uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.settlement_topups SET worker_lease_until = NULL, worker_lease_token = NULL
  WHERE id = p_topup AND worker_lease_token IS NOT DISTINCT FROM p_token
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END $$;

-- Reserviert die Überweisung an die Initiator:in VOR dem Stripe-Aufruf
-- (unter Sperre der Nachbelastung). share: offener Anteil nach Zahlung;
-- advance: min(offener Anteil, Budget) nach Fristablauf oder verlorener
-- Rückbuchung; waive: offener Anteil nach Verzicht. Eine bestehende
-- pending/paid-Zeile derselben Art wird zurückgegeben (gleicher Stripe-Schlüssel).
-- Eine 'failed'-Zeile wird mit attempt + 1 neu reserviert (neuer Schlüssel,
-- der Betrag kann sich geändert haben). advance: was mangels Budget offen
-- bleibt, steht in advance_shortfall_cents (für die Initiator:in erledigt).
CREATE OR REPLACE FUNCTION public.reserve_topup_transfer(p_topup uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.settlement_topups%ROWTYPE;
  x public.settlement_topup_transfers%ROWTYPE;
  v_other bigint;
  v_owed integer;
  v_amount integer;
BEGIN
  IF p_kind NOT IN ('share','advance','waive') THEN RAISE EXCEPTION 'reserve_topup_transfer: invalid kind'; END IF;
  SELECT * INTO t FROM public.settlement_topups WHERE id = p_topup FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('reserved', false, 'reason', 'not_found'); END IF;
  SELECT * INTO x FROM public.settlement_topup_transfers WHERE topup_id = p_topup AND kind = p_kind;
  IF FOUND AND x.status IN ('pending','paid') THEN
    RETURN jsonb_build_object('reserved', true, 'created', false, 'id', x.id, 'amount_cents', x.amount_cents,
                              'status', x.status, 'stripe_transfer_id', x.stripe_transfer_id, 'attempt', x.attempt);
  END IF;
  IF p_kind = 'share' AND (t.status <> 'succeeded' OR t.dispute_status IN ('open','lost')) THEN
    RETURN jsonb_build_object('reserved', false, 'reason', 'not_collected');
  END IF;
  IF p_kind = 'advance' AND NOT (t.status = 'defaulted' OR (t.status = 'succeeded' AND t.dispute_status = 'lost')) THEN
    RETURN jsonb_build_object('reserved', false, 'reason', 'not_defaulted');
  END IF;
  IF p_kind = 'waive' AND t.status <> 'waived' THEN
    RETURN jsonb_build_object('reserved', false, 'reason', 'not_waived');
  END IF;
  SELECT coalesce(sum(amount_cents), 0) INTO v_other FROM public.settlement_topup_transfers
  WHERE topup_id = p_topup AND kind <> p_kind AND status IN ('pending','paid');
  v_owed := greatest(0, t.share_cents - v_other)::integer;
  v_amount := CASE WHEN p_kind = 'advance' THEN least(v_owed, public.topup_advance_budget(t.ride_group_id)) ELSE v_owed END;
  IF p_kind = 'advance' THEN
    -- D2.D1: kein (volles) Budget mehr: Fehlbetrag festhalten, die Nachbelastung
    -- hält die Abrechnung dann nicht länger auf.
    UPDATE public.settlement_topups SET advance_shortfall_cents = greatest(0, v_owed - greatest(v_amount, 0))
    WHERE id = p_topup AND advance_shortfall_cents IS DISTINCT FROM greatest(0, v_owed - greatest(v_amount, 0));
  END IF;
  IF v_amount <= 0 THEN
    RETURN jsonb_build_object('reserved', false, 'reason', CASE WHEN v_owed <= 0 THEN 'nothing_owed' ELSE 'no_budget' END,
                              'owed_cents', v_owed);
  END IF;
  IF x.id IS NOT NULL THEN
    UPDATE public.settlement_topup_transfers
    SET amount_cents = v_amount, status = 'pending', stripe_transfer_id = NULL, attempt = least(x.attempt + 1, 50),
        source_charge_id = CASE WHEN p_kind = 'share' AND t.paid_via <> 'out_of_band' THEN t.stripe_charge_id END
    WHERE id = x.id
    RETURNING * INTO x;
  ELSE
    INSERT INTO public.settlement_topup_transfers (topup_id, ride_group_id, kind, amount_cents, source_charge_id, status)
    VALUES (p_topup, t.ride_group_id, p_kind, v_amount,
            CASE WHEN p_kind = 'share' AND t.paid_via <> 'out_of_band' THEN t.stripe_charge_id END, 'pending')
    RETURNING * INTO x;
  END IF;
  RETURN jsonb_build_object('reserved', true, 'created', true, 'id', x.id, 'amount_cents', v_amount, 'status', 'pending',
                            'owed_cents', v_owed, 'attempt', x.attempt);
END $$;

-- Abschluss einer Reservierung. p_amount: Betrag der tatsächlichen Stripe-
-- Überweisung, wenn eine bestehende übernommen wird (verlorene Antwort).
-- 'failed' -> 'paid'/'reversed' nur mit Stripe-Überweisung (sie gab es doch).
DROP FUNCTION IF EXISTS public.finish_topup_transfer(uuid, text, text);
CREATE OR REPLACE FUNCTION public.finish_topup_transfer(
  p_transfer uuid, p_status text, p_stripe_transfer_id text DEFAULT NULL, p_amount integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  x public.settlement_topup_transfers%ROWTYPE;
BEGIN
  IF p_status NOT IN ('paid','failed','reversed') THEN RAISE EXCEPTION 'finish_topup_transfer: invalid status'; END IF;
  IF p_amount IS NOT NULL AND p_amount <= 0 THEN RAISE EXCEPTION 'finish_topup_transfer: invalid amount'; END IF;
  SELECT * INTO x FROM public.settlement_topup_transfers WHERE id = p_transfer FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  IF NOT ((x.status = 'pending' AND p_status IN ('paid','failed','reversed'))
          OR (x.status = 'paid' AND p_status = 'reversed')
          OR (x.status = 'failed' AND p_status IN ('paid','reversed') AND p_stripe_transfer_id IS NOT NULL)
          OR x.status = p_status) THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'not_allowed', 'status', x.status);
  END IF;
  UPDATE public.settlement_topup_transfers
  SET status = p_status, stripe_transfer_id = coalesce(p_stripe_transfer_id, stripe_transfer_id),
      amount_cents = coalesce(p_amount, amount_cents)
  WHERE id = p_transfer;
  RETURN jsonb_build_object('applied', true, 'status', p_status, 'amount_cents', coalesce(p_amount, x.amount_cents));
END $$;

-- Amendment 8: Nachbelastung dieser Buchung wurde in der Betragsmitteilung
-- genannt (Rückmeldung von process-email-queue). Veraltete Mitteilungen
-- (ältere Generation) zählen nicht.
CREATE OR REPLACE FUNCTION public.mark_topup_notice_sent(p_payment uuid, p_topup_cents integer, p_generation integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ride uuid;
  v_gen integer;
BEGIN
  IF p_payment IS NULL OR p_topup_cents IS NULL OR p_topup_cents < 0 THEN
    RAISE EXCEPTION 'mark_topup_notice_sent: invalid input';
  END IF;
  SELECT p.ride_group_id INTO v_ride FROM public.payments p WHERE p.id = p_payment;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  SELECT s.notice_generation INTO v_gen FROM public.ride_settlements s WHERE s.ride_group_id = v_ride;
  IF p_generation IS NOT NULL AND v_gen IS NOT NULL AND p_generation <> v_gen THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'stale_generation');
  END IF;
  UPDATE public.payments SET topup_notified_cents = p_topup_cents
  WHERE id = p_payment AND final_share_cents IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'frozen'); END IF;
  RETURN jsonb_build_object('applied', true);
END $$;

-- Amendment 18: Admin senkt die offene Forderung (z. B. Korrektur des Fahr-
-- preises). Senkt Nachbelastung und eingefrorenen Anteil/Gebühr gleich stark,
-- damit die Geldidentität hält; 0 schließt die Forderung (canceled bzw.
-- waived nach Fristablauf). Nur ohne laufende oder erfolgte Abbuchung, nie
-- unter einen schon gezahlten oder reservierten Vorschuss. Eine geplante
-- Abbuchung, die schon versucht wurde, bekommt einen neuen Versuch (neuer
-- Stripe-Schlüssel für den neuen Betrag).
CREATE OR REPLACE FUNCTION public.reduce_topup_claim(
  p_topup uuid, p_new_share integer, p_new_fee integer, p_admin uuid, p_expected_version integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.settlement_topups%ROWTYPE;
  v_ds integer;
  v_df integer;
  v_new integer;
  v_res jsonb;
  v_advanced bigint;
  v_attempts integer;
BEGIN
  IF p_new_share IS NULL OR p_new_fee IS NULL OR p_new_share < 0 OR p_new_fee < 0 OR p_admin IS NULL THEN
    RAISE EXCEPTION 'reduce_topup_claim: invalid input';
  END IF;
  SELECT * INTO t FROM public.settlement_topups WHERE id = p_topup FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  IF p_expected_version IS NOT NULL AND p_expected_version <> t.version THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'version_conflict', 'version', t.version);
  END IF;
  IF t.status NOT IN ('scheduled','action_required','defaulted') THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'not_reducible', 'status', t.status);
  END IF;
  IF EXISTS (SELECT 1 FROM public.settlement_topup_transfers x
             WHERE x.topup_id = p_topup AND x.status IN ('pending','paid') AND x.kind <> 'advance') THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'transfer_started');
  END IF;
  v_ds := t.share_cents - p_new_share;
  v_df := t.fee_cents - p_new_fee;
  v_new := p_new_share + p_new_fee;
  IF v_ds < 0 OR v_df < 0 OR v_new >= t.amount_cents THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'not_a_reduction');
  END IF;
  SELECT coalesce(sum(x.amount_cents), 0) INTO v_advanced FROM public.settlement_topup_transfers x
  WHERE x.topup_id = p_topup AND x.status IN ('pending','paid');
  IF p_new_share < v_advanced THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'below_transferred', 'transferred_cents', v_advanced);
  END IF;
  v_attempts := t.offsession_attempts;
  IF t.status = 'scheduled' AND t.charge_runs > 0 AND v_new > 0 THEN
    IF t.offsession_attempts >= 3 THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'attempts_exhausted');
    END IF;
    v_attempts := t.offsession_attempts + 1;
  END IF;
  UPDATE public.payments
  SET final_share_cents = final_share_cents - v_ds, final_fee_cents = final_fee_cents - v_df,
      topup_cents = v_new, topup_share_cents = p_new_share, topup_fee_cents = p_new_fee
  WHERE id = t.payment_id;
  IF v_new > 0 THEN
    UPDATE public.settlement_topups
    SET amount_cents = v_new, share_cents = p_new_share, fee_cents = p_new_fee, offsession_attempts = v_attempts,
        charge_runs = CASE WHEN v_attempts <> t.offsession_attempts THEN 0 ELSE charge_runs END, version = version + 1
    WHERE id = p_topup;
    INSERT INTO public.settlement_events (ride_group_id, kind, from_status, to_status, actor_kind, actor_id, payload)
    VALUES (t.ride_group_id, 'topup', t.status, t.status, 'admin', p_admin,
            jsonb_build_object('topup_id', t.id, 'action', 'reduce_claim', 'from_cents', t.amount_cents, 'to_cents', v_new));
    RETURN jsonb_build_object('applied', true, 'status', t.status, 'amount_cents', v_new);
  END IF;
  -- auf 0: Forderung schließen (Zeile behält den ursprünglichen Betrag als Akte)
  v_res := public.set_topup_status(p_topup, CASE WHEN t.status = 'defaulted' THEN 'waived' ELSE 'canceled' END,
             CASE WHEN t.status = 'defaulted' THEN jsonb_build_object('waived_by', p_admin, 'waive_reason', 'correction')
                  ELSE '{}'::jsonb END, 'admin', p_admin, NULL);
  RETURN v_res || jsonb_build_object('amount_cents', 0);
END $$;

-- Eine Erstattung auf einer Nachbelastungs-Charge festhalten (Webhook, eigene
-- Erstattungen). Schlüssel ist die Stripe-Refund-ID: doppelte und
-- gleichzeitige Ereignisse zählen nie doppelt, ältere Ereignisse ändern den
-- Stand nicht zurück (außer zu succeeded). refunded_cents = Summe der
-- erfolgreichen Erstattungen, berechnet unter Sperre der Nachbelastung.
CREATE OR REPLACE FUNCTION public.record_topup_refund(
  p_topup uuid, p_refund_id text, p_amount integer, p_status text, p_kind text, p_event_created timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.settlement_topups%ROWTYPE;
  r public.settlement_topup_refunds%ROWTYPE;
  v_sum bigint;
BEGIN
  IF p_topup IS NULL OR p_refund_id IS NULL OR p_amount IS NULL OR p_amount < 0 OR p_status IS NULL THEN
    RAISE EXCEPTION 'record_topup_refund: invalid input';
  END IF;
  SELECT * INTO t FROM public.settlement_topups WHERE id = p_topup FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  SELECT * INTO r FROM public.settlement_topup_refunds WHERE stripe_refund_id = p_refund_id FOR UPDATE;
  IF FOUND THEN
    IF r.topup_id <> p_topup THEN RETURN jsonb_build_object('applied', false, 'reason', 'other_topup'); END IF;
    IF r.status = 'succeeded' AND p_status <> 'succeeded' AND p_status <> 'failed' THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'ignored_sticky', 'refunded_cents', t.refunded_cents);
    END IF;
    IF p_status <> 'succeeded' AND p_event_created IS NOT NULL AND r.last_event_at IS NOT NULL
       AND p_event_created < r.last_event_at THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'ignored_stale', 'refunded_cents', t.refunded_cents);
    END IF;
    UPDATE public.settlement_topup_refunds
    SET amount_cents = p_amount, status = p_status, updated_at = now(),
        last_event_at = coalesce(greatest(r.last_event_at, p_event_created), p_event_created, r.last_event_at)
    WHERE stripe_refund_id = p_refund_id;
  ELSE
    INSERT INTO public.settlement_topup_refunds (stripe_refund_id, topup_id, amount_cents, status, kind, last_event_at)
    VALUES (p_refund_id, p_topup, p_amount, p_status, coalesce(p_kind, 'other'), p_event_created);
  END IF;
  SELECT coalesce(sum(amount_cents), 0) INTO v_sum FROM public.settlement_topup_refunds
  WHERE topup_id = p_topup AND status = 'succeeded';
  UPDATE public.settlement_topups SET refunded_cents = least(v_sum, t.amount_cents)::integer, version = version + 1
  WHERE id = p_topup AND refunded_cents IS DISTINCT FROM least(v_sum, t.amount_cents)::integer;
  RETURN jsonb_build_object('applied', true, 'refunded_cents', least(v_sum, t.amount_cents));
END $$;

-- Arbeitsliste des Nachbelastungs-Takts (cron-settlement): nur Zeilen, für die
-- noch etwas zu tun ist, dringendste zuerst. Überweisungen nach später
-- Zahlung oder Verzicht vor allem anderen; endgültig offene Forderungen mit
-- Vorschuss oder festgehaltenem Fehlbetrag kommen nicht mehr vor.
CREATE OR REPLACE FUNCTION public.topup_tick_candidates(p_limit integer DEFAULT 100, p_advance boolean DEFAULT true)
RETURNS TABLE (id uuid, ride_group_id uuid, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH x AS (
    SELECT t.id, t.ride_group_id, t.status, t.due_at, t.updated_at, t.share_cents, t.dispute_status,
           t.advance_shortfall_cents,
           coalesce((SELECT sum(r.amount_cents) FROM public.settlement_topup_transfers r
                     WHERE r.topup_id = t.id AND r.status IN ('pending','paid')), 0) AS moved,
           EXISTS (SELECT 1 FROM public.settlement_topup_transfers r
                   WHERE r.topup_id = t.id AND r.status = 'pending') AS has_pending
    FROM public.settlement_topups t
    WHERE t.status IN ('action_required','defaulted','succeeded','waived')
  ), c AS (
    SELECT x.id, x.ride_group_id, x.due_at, x.updated_at,
      CASE
        WHEN x.has_pending THEN 'pending_transfer'
        WHEN x.status = 'action_required' THEN 'open'
        WHEN x.status = 'defaulted' AND coalesce(p_advance, true) AND x.advance_shortfall_cents IS NULL
             AND x.moved < x.share_cents THEN 'advance'
        WHEN x.status = 'succeeded' AND x.dispute_status = 'lost' AND coalesce(p_advance, true)
             AND x.advance_shortfall_cents IS NULL AND x.moved < x.share_cents THEN 'advance'
        WHEN x.status = 'succeeded' AND x.dispute_status IN ('none','won') AND x.moved < x.share_cents THEN 'share'
        WHEN x.status = 'waived' AND x.moved < x.share_cents THEN 'waive'
      END AS reason
    FROM x
  )
  SELECT c.id, c.ride_group_id, c.reason FROM c
  WHERE c.reason IS NOT NULL
  ORDER BY CASE c.reason WHEN 'share' THEN 0 WHEN 'waive' THEN 1 WHEN 'pending_transfer' THEN 2 WHEN 'open' THEN 3 ELSE 4 END,
           c.due_at NULLS LAST, c.updated_at
  LIMIT greatest(1, least(coalesce(p_limit, 100), 500));
$$;

-- Amendment 15: Einwilligungen "für diese Fahrt", deren Zweck erledigt ist:
-- keine offene Nachbelastung der Buchung und die Buchung erstattet oder
-- gescheitert, die Fahrt abgesagt oder die Abrechnung abgeschlossen/void.
CREATE OR REPLACE FUNCTION public.mandates_to_end(p_limit integer DEFAULT 100)
RETURNS TABLE (payment_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.payment_id
  FROM public.payment_mandates m
  JOIN public.payments p ON p.id = m.payment_id
  JOIN public.ride_groups g ON g.id = p.ride_group_id
  LEFT JOIN public.ride_settlements s ON s.ride_group_id = g.id
  WHERE m.ended_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.settlement_topups t
                    WHERE t.payment_id = m.payment_id
                      AND t.status IN ('scheduled','processing','action_required','defaulted'))
    AND (p.status IN ('refunded','failed') OR g.status = 'cancelled' OR s.status IN ('settled','void'))
  ORDER BY m.created_at
  LIMIT greatest(1, least(coalesce(p_limit, 100), 500));
$$;

-- ============================================================================
-- 13. Lesesicht für Mitfahrer:innen
-- ============================================================================
-- Eigene Nachzahlung (Seite /nachzahlung/:id). Nur die eigene Zeile.
CREATE OR REPLACE FUNCTION public.get_my_topup(p_topup uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  t public.settlement_topups%ROWTYPE;
  g record;
BEGIN
  IF v_uid IS NULL OR p_topup IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO t FROM public.settlement_topups WHERE id = p_topup AND user_id = v_uid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT rg.id, rg.departure_at, rg.direction, h.name AS hub_name, h.code AS hub_code, c.name AS city_name,
         c.slug AS city_slug
  INTO g
  FROM public.ride_groups rg
  LEFT JOIN public.routes r ON r.id = rg.route_id
  LEFT JOIN public.hubs h ON h.id = r.hub_id
  LEFT JOIN public.cities c ON c.id = r.city_id
  WHERE rg.id = t.ride_group_id;
  RETURN jsonb_build_object(
    'id', t.id,
    'ride_group_id', t.ride_group_id,
    'amount_cents', t.amount_cents,
    'share_cents', t.share_cents,
    'fee_cents', t.fee_cents,
    'status', t.status,
    'due_at', t.due_at,
    'paid_via', t.paid_via,
    'failure_code', CASE WHEN t.failure_code = 'not_notified' THEN 'not_notified' END,
    'succeeded_at', t.succeeded_at,
    'hub_name', g.hub_name,
    'hub_code', g.hub_code,
    'city_name', g.city_name,
    'city_slug', g.city_slug,
    'direction', g.direction,
    'departure_at', g.departure_at,
    'payable', t.status IN ('action_required','defaulted') AND t.dispute_status <> 'open');
END $$;

CREATE OR REPLACE FUNCTION public.get_settlement_public_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'receipt_model_enabled', public.settlement_config_bool('receipt_model_enabled', false),
    'terms_version_receipt', public.settlement_config_text('terms_version_receipt', 'receipt-2'),
    'buffer_pct', public.settlement_config_int('buffer_pct', 20),
    'topup_max_pct', greatest(public.settlement_config_int('topup_max_pct', 150),
                              100 + public.settlement_config_int('buffer_pct', 20)),
    'topup_min_cents', public.settlement_config_int('topup_min_cents', 50),
    'settlement_rules_version', public.settlement_config_int('settlement_rules_version', 2),
    'topup_default_advance_enabled', public.settlement_config_bool('topup_default_advance_enabled', true));
$$;

-- Abgleich: gleiche Spalten wie bisher (ältere Migrationen bleiben wiederholbar),
-- Identität mit Nachbelastung; Nachbelastungen in einer eigenen Sicht.
CREATE OR REPLACE VIEW public.settlement_reconciliation WITH (security_invoker = true) AS
SELECT p.id AS payment_id, p.ride_group_id, s.status AS settlement_status, s.settled_at,
       p.status AS payment_status, p.settlement_refund_status,
       p.amount_cents, p.final_share_cents, p.final_fee_cents, p.settlement_refund_cents,
       p.prior_refunded_cents, p.platform_absorbed_cents, p.out_of_band_paid_cents, p.resold_persons,
       (p.final_share_cents + p.final_fee_cents + p.settlement_refund_cents + p.prior_refunded_cents
          - p.platform_absorbed_cents - coalesce(p.topup_cents, 0)) = p.amount_cents AS identity_ok,
       coalesce((SELECT sum(t.amount_cents) FROM public.transfers t WHERE t.payment_id = p.id), 0)::integer AS transferred_cents,
       coalesce((SELECT sum(c.amount_cents) FROM public.settlement_corrections c
                 WHERE c.payment_id = p.id AND c.status IN ('succeeded','manual_paid')), 0)::integer AS corrected_cents
FROM public.payments p
JOIN public.ride_settlements s ON s.ride_group_id = p.ride_group_id
WHERE p.final_share_cents IS NOT NULL;

CREATE OR REPLACE VIEW public.settlement_topup_reconciliation WITH (security_invoker = true) AS
SELECT t.id AS topup_id, t.payment_id, t.ride_group_id, t.status, t.paid_via, t.dispute_status,
       t.amount_cents, t.share_cents, t.fee_cents, t.refunded_cents,
       p.topup_cents AS payment_topup_cents,
       (p.topup_cents = t.amount_cents AND p.topup_share_cents = t.share_cents AND p.topup_fee_cents = t.fee_cents)
         AS matches_payment,
       CASE WHEN t.status = 'succeeded' THEN t.amount_cents - t.refunded_cents ELSE 0 END AS collected_cents,
       coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
                 WHERE x.topup_id = t.id AND x.status = 'paid'), 0)::integer AS transferred_cents,
       coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
                 WHERE x.topup_id = t.id AND x.status = 'paid' AND x.kind = 'advance'), 0)::integer AS advanced_cents,
       coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
                 WHERE x.topup_id = t.id AND x.status IN ('pending','paid')), 0) <= t.share_cents AS within_share
FROM public.settlement_topups t
JOIN public.payments p ON p.id = t.payment_id;
REVOKE ALL ON public.settlement_topup_reconciliation FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.settlement_topup_reconciliation TO service_role;


-- ============================================================================
-- 14. Zugriff: neue Tabellen nur für die Service-Rolle; Lesen über Funktionen
-- ============================================================================
ALTER TABLE public.payment_mandates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_topups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_topup_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_topup_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_mandates, public.settlement_topups, public.settlement_topup_transfers,
  public.settlement_topup_refunds FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.payment_mandates, public.settlement_topups, public.settlement_topup_transfers,
  public.settlement_topup_refunds TO service_role;

REVOKE EXECUTE ON FUNCTION public.settlement_ceil_div(bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.settlement_terms_v2(integer, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.settlement_fare_range(uuid, text, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.settlement_final_charge_v2(integer, integer, integer, integer, integer, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.topup_transition_allowed(text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.set_topup_status(uuid, text, jsonb, text, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.topup_advance_budget(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.user_open_topups(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_topup_lease(uuid, integer, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_topup_lease(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.record_topup_refund(uuid, text, integer, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.topup_tick_candidates(integer, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mandates_to_end(integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reserve_topup_transfer(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.finish_topup_transfer(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mark_topup_notice_sent(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reduce_topup_claim(uuid, integer, integer, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.topup_transfers_within_share() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_my_topup(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.create_ride_with_settlement(uuid, text, timestamptz, text, integer, uuid, integer, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.settlement_transition(uuid, text[], text, jsonb, text, uuid, integer, text[])
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.anonymize_account(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.settlement_ceil_div(bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.settlement_terms_v2(integer, integer, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.settlement_fare_range(uuid, text, integer, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.settlement_final_charge_v2(integer, integer, integer, integer, integer, integer, integer, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.topup_transition_allowed(text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_topup_status(uuid, text, jsonb, text, uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.topup_advance_budget(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.user_open_topups(uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_topup_lease(uuid, integer, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_topup_lease(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_topup_refund(uuid, text, integer, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.topup_tick_candidates(integer, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.mandates_to_end(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_topup_transfer(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_topup_transfer(uuid, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_topup_notice_sent(uuid, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.reduce_topup_claim(uuid, integer, integer, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_ride_with_settlement(uuid, text, timestamptz, text, integer, uuid, integer, timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.settlement_transition(uuid, text[], text, jsonb, text, uuid, integer, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.anonymize_account(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_my_topup(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_ride_settlement(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_settlement_actions() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_settlement_public_config() TO anon, authenticated, service_role;
