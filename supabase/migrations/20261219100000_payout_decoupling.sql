-- ============================================================================
-- Auszahlung vom verfügbaren Plattform-Guthaben entkoppeln (19.12.2026)
-- ============================================================================
-- Bisher startete cron-payout eine Abrechnung erst, wenn das verfügbare
-- Stripe-Guthaben alle laufenden Abrechnungen deckte. Zahlungen mit
-- Kartenzahlung sind bei Stripe aber bis zu 7 Tage "pending": Erstattungen an
-- Mitfahrer:innen und die Auszahlung an die Initiator:in warteten deshalb
-- tagelang. Neu:
--   * Erstattungen und Transfers mit source_transaction warten nie auf das
--     Guthaben. Lehnt Stripe trotzdem ab, wartet nur dieser eine Posten.
--   * Nur Geld aus dem Plattform-Guthaben (Transfers ohne Quelle, Vorschuss,
--     Verzicht, Anteil einer außerhalb von Stripe bezahlten Nachzahlung) wird
--     vorher geprüft: frei = verfügbar - gebunden, unter einem globalen Lease.
--   * gebunden = Geld von Mitfahrer:innen und Initiator:innen, das schon im
--     verfügbaren Guthaben liegt und es noch verlassen muss
--     (platform_funds_reserved_cents, Grundlage payments.charge_available_on).
--   * money_waits: je wartendem Posten eine offene Zeile (statt des
--     fahrtweiten waiting_for_balance).
--   * Review: ein von Stripe abgelehnter Vorschuss gilt nicht mehr als
--     erledigt (finish_topup_transfer setzt den Fehlbetrag zurück), und
--     get_ride_settlement_extra behält settled_without_receipt aus
--     20261218120000_e2e_fixes.sql. Reihenfolge: e2e_fixes vor dieser Datei.
--
-- Wiederholbar: Spalten und Tabellen mit IF NOT EXISTS, benannte Constraints
-- über pg_temp.add_constraint, Funktionen mit CREATE OR REPLACE, der eine
-- Seed mit ON CONFLICT DO NOTHING. Schaltet nichts um und ändert keine
-- bestehende Zeile (kein Trigger feuert, payments.updated_at bleibt).
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.add_constraint(p_table regclass, p_name text, p_def text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = p_name AND conrelid = p_table) THEN
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', p_table, p_name, p_def);
  END IF;
END $$;

-- ============================================================================
-- 1. payments: wann die Charge verfügbar wird, Erstattungsversuch, Wartegrund
-- ============================================================================
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS charge_available_on timestamptz,
  -- letzter Leseversuch der Verfügbarkeit (Erfolg oder Fehler): ohne
  -- Kopfblockade, Fehler höchstens alle 6 Stunden erneut
  ADD COLUMN IF NOT EXISTS charge_available_checked_at timestamptz,
  -- +1 nach einer eindeutigen Ablehnung wegen Guthaben: neuer Stripe-Schlüssel
  ADD COLUMN IF NOT EXISTS settlement_refund_attempt smallint NOT NULL DEFAULT 1,
  -- pending_reason der gespeicherten Stripe-Erstattung (NULL = nicht pending)
  ADD COLUMN IF NOT EXISTS settlement_refund_pending_reason text,
  -- letzter Abgleich einer hängenden Erstattung mit Stripe (refunds.retrieve)
  ADD COLUMN IF NOT EXISTS settlement_refund_checked_at timestamptz;
SELECT pg_temp.add_constraint('public.payments', 'payments_settlement_refund_attempt_check',
  'CHECK (settlement_refund_attempt BETWEEN 1 AND 1000)');
SELECT pg_temp.add_constraint('public.payments', 'payments_settlement_refund_pending_reason_check',
  $c$CHECK (settlement_refund_pending_reason IS NULL
         OR settlement_refund_pending_reason IN ('charge_pending','insufficient_funds','processing'))$c$);

-- ============================================================================
-- 2. Posten, die auf Plattform-Guthaben warten (je Posten höchstens eine offene Zeile)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.money_waits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_kind text NOT NULL CHECK (item_kind IN
    ('settlement_refund','settlement_transfer','topup_advance','topup_waive','topup_share')),
  item_id uuid NOT NULL,
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id),
  reason text NOT NULL CHECK (reason IN ('platform_balance','stripe_balance_refused','stripe_refund_pending')),
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  expected_at timestamptz,
  since timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  checks integer NOT NULL DEFAULT 1 CHECK (checks >= 1),
  last_available_cents bigint,
  last_reserved_cents bigint,
  resolved_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_money_waits_open ON public.money_waits (item_kind, item_id) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_money_waits_ride_open ON public.money_waits (ride_group_id) WHERE resolved_at IS NULL;
ALTER TABLE public.money_waits ENABLE ROW LEVEL SECURITY;          -- keine Policy: nur service_role
REVOKE ALL ON public.money_waits FROM anon, authenticated;

-- ============================================================================
-- 3. Plattform-Guthaben: ein Lease für Geld aus dem Plattform-Guthaben, letzter Stand für /admin
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.platform_funds_state (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  lease_until timestamptz,
  lease_token uuid,
  last_available_cents bigint,
  last_reserved_cents bigint,
  last_checked_at timestamptz
);
INSERT INTO public.platform_funds_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.platform_funds_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_funds_state FROM anon, authenticated;

-- ============================================================================
-- 4. Lease (nicht blockierend; nur der Inhaber gibt ihn mit seinem Token frei)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.claim_platform_funds_lease(p_token uuid, p_seconds integer DEFAULT 600)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id smallint;
BEGIN
  IF p_token IS NULL THEN RAISE EXCEPTION 'claim_platform_funds_lease: token required'; END IF;
  INSERT INTO public.platform_funds_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  UPDATE public.platform_funds_state
  SET lease_until = now() + make_interval(secs => greatest(30, least(coalesce(p_seconds, 600), 600))),
      lease_token = p_token
  WHERE id = 1 AND (lease_until IS NULL OR lease_until < now())
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END $$;

CREATE OR REPLACE FUNCTION public.release_platform_funds_lease(p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id smallint;
BEGIN
  UPDATE public.platform_funds_state SET lease_until = NULL, lease_token = NULL
  WHERE id = 1 AND lease_token IS NOT DISTINCT FROM p_token AND p_token IS NOT NULL
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END $$;

-- ============================================================================
-- 5. Gebundenes Guthaben: Geld Dritter, das schon verfügbar ist und noch rausgeht
-- ============================================================================
-- Spiegel in TypeScript: reservedPlatformCentsOf (_shared/settlement.ts).
-- Unbekannte Verfügbarkeit zählt als verfügbar (vorsichtig). Bruttobeträge,
-- nicht Stripe-netto: vorsichtig um die Stripe-Gebühr. p_exclude_payment
-- nimmt nur den Grundanteil dieser Zahlung heraus (ihre Erstattung gehört der
-- Mitfahrer:in und bleibt gebunden). Rückbuchungen (blocked_chargeback) hat
-- Stripe schon abgezogen. Stornoerstattungen (status refunded) zählen nicht.
CREATE OR REPLACE FUNCTION public.platform_funds_reserved_cents(
  p_exclude_payment uuid DEFAULT NULL, p_exclude_topup_transfer uuid DEFAULT NULL
) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH avail AS (            -- Buchungen, deren Geld schon im verfügbaren Guthaben liegt (oder unbekannt)
    SELECT p.* FROM public.payments p
    WHERE p.status IN ('paid','retained','transfer_failed','transferred')
      AND (p.charge_available_on IS NULL OR p.charge_available_on <= now())
      AND (p.status <> 'transferred' OR p.settlement_refund_status = 'pending')
  )
  SELECT (
    coalesce((SELECT sum(
        -- jede offene Abrechnungs-Erstattung (mit oder ohne Stripe-Id, jeder Grund)
        CASE WHEN a.settlement_refund_status = 'pending' THEN coalesce(a.settlement_refund_cents, 0) ELSE 0 END
        -- Rest der Buchung, der noch an Initiator:in oder Mitfahrer:in geht
      + CASE WHEN a.status = 'transferred' OR a.id = p_exclude_payment THEN 0
             WHEN a.final_share_cents IS NULL THEN greatest(0, a.amount_cents - coalesce(a.prior_refunded_cents, 0))
             ELSE greatest(0, a.final_share_cents - coalesce(a.topup_share_cents, 0)) END)
      FROM avail a), 0)
    -- bezahlte Nachbelastungen, deren Anteil noch nicht überwiesen ist (Verfügbarkeit unbekannt: zählt)
  + coalesce((SELECT sum(greatest(0, t.share_cents - coalesce((SELECT sum(x.amount_cents)
                  FROM public.settlement_topup_transfers x
                  WHERE x.topup_id = t.id AND x.status IN ('pending','paid')), 0)))
              FROM public.settlement_topups t
              WHERE t.status = 'succeeded' AND t.dispute_status NOT IN ('open','lost')
                AND t.paid_via IN ('off_session','checkout')), 0)
    -- Überweisungen aus dem Plattform-Guthaben mit offenem Ausgang (Antwort verloren)
  + coalesce((SELECT sum(x.amount_cents) FROM public.settlement_topup_transfers x
              WHERE x.status = 'pending' AND x.source_charge_id IS NULL
                AND x.id IS DISTINCT FROM p_exclude_topup_transfer), 0)
    -- laufende Korrekturen
  + coalesce((SELECT sum(c.amount_cents) FROM public.settlement_corrections c WHERE c.status = 'pending'), 0)
  )::bigint;
$$;

CREATE OR REPLACE FUNCTION public.record_platform_balance(p_available bigint, p_reserved bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.platform_funds_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  UPDATE public.platform_funds_state
  SET last_available_cents = p_available, last_reserved_cents = p_reserved, last_checked_at = now()
  WHERE id = 1;
END $$;

-- ============================================================================
-- 6. Wartende Posten
-- ============================================================================
CREATE OR REPLACE FUNCTION public.note_money_wait(
  p_kind text, p_item uuid, p_ride uuid, p_reason text, p_amount integer,
  p_expected_at timestamptz DEFAULT NULL, p_available bigint DEFAULT NULL, p_reserved bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_created boolean;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('settlement_refund','settlement_transfer','topup_advance','topup_waive','topup_share') THEN
    RAISE EXCEPTION 'note_money_wait: invalid kind %', p_kind;
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('platform_balance','stripe_balance_refused','stripe_refund_pending') THEN
    RAISE EXCEPTION 'note_money_wait: invalid reason %', p_reason;
  END IF;
  IF p_item IS NULL OR p_ride IS NULL THEN RAISE EXCEPTION 'note_money_wait: item and ride required'; END IF;
  INSERT INTO public.money_waits AS w (item_kind, item_id, ride_group_id, reason, amount_cents, expected_at,
                                       last_available_cents, last_reserved_cents)
  VALUES (p_kind, p_item, p_ride, p_reason, greatest(0, coalesce(p_amount, 0)), p_expected_at, p_available, p_reserved)
  ON CONFLICT (item_kind, item_id) WHERE resolved_at IS NULL DO UPDATE SET
    reason = EXCLUDED.reason,
    amount_cents = EXCLUDED.amount_cents,
    expected_at = EXCLUDED.expected_at,
    last_checked_at = now(),
    checks = w.checks + 1,
    last_available_cents = EXCLUDED.last_available_cents,
    last_reserved_cents = EXCLUDED.last_reserved_cents
  RETURNING w.id, (w.xmax = 0) INTO v_id, v_created;
  RETURN jsonb_build_object('created', v_created, 'id', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.resolve_money_wait(p_kind text, p_item uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.money_waits SET resolved_at = now()
  WHERE item_kind = p_kind AND item_id = p_item AND resolved_at IS NULL
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END $$;

-- Wartezustand einer Abrechnungs-Erstattung aus der Zahlungszeile (nie aus
-- einem Ereignis): offen genau dann, wenn Stripe die gespeicherte Erstattung
-- mangels Guthaben zurückhält. Eine Erstattung ohne Stripe-Id (Ablehnung
-- wegen Guthaben, neuer Versuch im nächsten Lauf) bleibt, wie sie ist.
-- Antwort: {open, created}; created = neue Zeile (für den Alarm).
CREATE OR REPLACE FUNCTION public.sync_settlement_refund_wait(p_payment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  p public.payments%ROWTYPE;
  v_note jsonb;
BEGIN
  SELECT * INTO p FROM public.payments WHERE id = p_payment FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('open', false, 'created', false); END IF;
  IF p.settlement_refund_status = 'pending' AND p.stripe_settlement_refund_id IS NULL THEN
    RETURN jsonb_build_object('open', EXISTS (SELECT 1 FROM public.money_waits w
      WHERE w.item_kind = 'settlement_refund' AND w.item_id = p.id AND w.resolved_at IS NULL), 'created', false);
  END IF;
  IF p.settlement_refund_status = 'pending' AND p.settlement_refund_pending_reason = 'insufficient_funds' THEN
    v_note := public.note_money_wait('settlement_refund', p.id, p.ride_group_id, 'stripe_refund_pending',
                                     coalesce(p.settlement_refund_cents, 0), NULL, NULL, NULL);
    RETURN jsonb_build_object('open', true, 'created', coalesce((v_note->>'created')::boolean, false));
  END IF;
  PERFORM public.resolve_money_wait('settlement_refund', p.id);
  RETURN jsonb_build_object('open', false, 'created', false);
END $$;

-- Selbstheilung (jeder cron-payout-Lauf): schließt offene Zeilen, deren Posten
-- kein Geld mehr braucht (Absturz zwischen Stripe und DB, Wettlauf zwischen
-- Webhook und Cron). Antwort: Zahl der geschlossenen Zeilen.
CREATE OR REPLACE FUNCTION public.reconcile_money_waits() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.money_waits w SET resolved_at = now()
  WHERE w.resolved_at IS NULL AND (
    (w.item_kind = 'settlement_refund' AND NOT EXISTS (
       SELECT 1 FROM public.payments p WHERE p.id = w.item_id AND p.settlement_refund_status = 'pending'
         AND (p.stripe_settlement_refund_id IS NULL OR p.settlement_refund_pending_reason = 'insufficient_funds')))
    OR (w.item_kind = 'settlement_transfer' AND NOT EXISTS (
       SELECT 1 FROM public.payments p WHERE p.id = w.item_id AND p.status IN ('paid','retained','transfer_failed')))
    OR (w.item_kind IN ('topup_advance','topup_waive','topup_share') AND (
       EXISTS (SELECT 1 FROM public.settlement_topup_transfers x
               WHERE x.topup_id = w.item_id AND x.status = 'paid' AND x.kind = substr(w.item_kind, 7))
       OR NOT EXISTS (SELECT 1 FROM public.settlement_topups t WHERE t.id = w.item_id AND (
            -- Vorschuss: offen, solange er noch nicht entschieden ist (kein
            -- Fehlbetrag festgehalten) oder eine Reservierung unterwegs ist.
            -- Ein festgehaltener Fehlbetrag allein schließt nicht: eine
            -- abgelehnte Überweisung setzt ihn zurück (finish_topup_transfer).
            (w.item_kind = 'topup_advance'
               AND (t.advance_shortfall_cents IS NULL
                    OR EXISTS (SELECT 1 FROM public.settlement_topup_transfers x
                               WHERE x.topup_id = t.id AND x.kind = 'advance' AND x.status = 'pending'))
               AND (t.status = 'defaulted' OR (t.status = 'succeeded' AND t.dispute_status = 'lost')))
         OR (w.item_kind = 'topup_waive' AND t.status = 'waived')
         OR (w.item_kind = 'topup_share' AND t.status = 'succeeded' AND t.dispute_status NOT IN ('open','lost')))))));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- ============================================================================
-- 6b. finish_topup_transfer: ein von Stripe abgelehnter Vorschuss ist wieder
--     offen (Review 19.12.2026). reserve_topup_transfer('advance') hält beim
--     Reservieren den Fehlbetrag fest (0 bei vollem Budget). Lehnt Stripe die
--     Überweisung danach ab (Guthaben, gesperrtes Connect-Konto), galt der
--     Vorschuss bisher als erledigt: kein neuer Versuch, die Abrechnung lief
--     durch. Jetzt setzt 'failed' für einen Vorschuss den Fehlbetrag zurück,
--     der nächste Lauf reserviert neu (attempt + 1, neuer Stripe-Schlüssel).
--     Sperrfolge wie reserve_topup_transfer: erst die Nachbelastung, dann die
--     Überweisung. Sonst unverändert (20261217100000_democratic_settlement.sql).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.finish_topup_transfer(
  p_transfer uuid, p_status text, p_stripe_transfer_id text DEFAULT NULL, p_amount integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  x public.settlement_topup_transfers%ROWTYPE;
  v_topup uuid;
BEGIN
  IF p_status NOT IN ('paid','failed','reversed') THEN RAISE EXCEPTION 'finish_topup_transfer: invalid status'; END IF;
  IF p_amount IS NOT NULL AND p_amount <= 0 THEN RAISE EXCEPTION 'finish_topup_transfer: invalid amount'; END IF;
  SELECT topup_id INTO v_topup FROM public.settlement_topup_transfers WHERE id = p_transfer;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  PERFORM 1 FROM public.settlement_topups WHERE id = v_topup FOR UPDATE;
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
  IF x.kind = 'advance' AND x.status = 'pending' AND p_status = 'failed' THEN
    UPDATE public.settlement_topups SET advance_shortfall_cents = NULL
    WHERE id = x.topup_id AND advance_shortfall_cents IS NOT NULL;
  END IF;
  RETURN jsonb_build_object('applied', true, 'status', p_status, 'amount_cents', coalesce(p_amount, x.amount_cents));
END $$;
REVOKE EXECUTE ON FUNCTION public.finish_topup_transfer(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_topup_transfer(uuid, text, text, integer) TO service_role;

-- ============================================================================
-- 7. get_ride_settlement_extra: plus my_refund (Mitfahrer:in) und
--    payout_available_on und payout_transferred_cents (Initiator:in).
--    Grundlage ist der Stand aus 20261218120000_e2e_fixes.sql (mit
--    settled_without_receipt); bestehende Schlüssel unverändert. Diese
--    Migration muss NACH 20261218120000_e2e_fixes.sql laufen.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_ride_settlement_extra(p_group uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  g public.ride_groups%ROWTYPE;
  s public.ride_settlements%ROWTYPE;
  v_is_initiator boolean;
  v_is_admin boolean;
  v_objections jsonb := '[]'::jsonb;
  v_known boolean := false;
  v_hard boolean;
  v_p public.payments%ROWTYPE;
  v_waiting boolean;
  v_my_refund jsonb := NULL;
  v_payout_on timestamptz;
  v_payout_cents bigint := NULL;
BEGIN
  IF v_uid IS NULL OR p_group IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.ride_groups WHERE id = p_group;
  IF NOT FOUND OR g.settlement_model <> 'receipt' THEN RETURN NULL; END IF;
  v_is_initiator := g.initiator_id = v_uid;
  v_is_admin := public.current_user_is_admin();
  -- Zugriff wie get_ride_settlement: Mitfahrer:innen nur mit einer bezahlten
  -- Buchung, die an der Fahrt hängt (nicht abgelaufen, nicht kostenlos storniert).
  IF NOT v_is_initiator AND NOT v_is_admin
     AND NOT EXISTS (SELECT 1 FROM public.memberships m JOIN public.payments p ON p.membership_id = m.id
                     WHERE m.ride_group_id = p_group AND m.user_id = v_uid
                       AND m.status IN ('active','no_show','cancelled_late')
                       AND p.status IN ('paid','retained','transfer_failed','transferred','refunded')) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_group;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Derselbe Freigabe-Grundsatz wie get_ride_settlement (D.7): Mitfahrer:innen
  -- sehen den Betrag auf dem Beleg erst, wenn auch der verteilte Betrag
  -- feststeht oder die letzte Regelprüfung keinen harten Befund hat.
  IF s.approved_amount_cents IS NOT NULL AND s.status IN ('approved','executing','settled') THEN
    v_known := true;
  ELSIF s.status IN ('in_review','escalated') AND s.declared_total_cents IS NOT NULL THEN
    SELECT coalesce(bool_or(x.checks @> '[{"severity":"hard","result":"fail"}]'::jsonb), true) INTO v_hard
    FROM (SELECT rr.checks FROM public.receipt_reviews rr
          WHERE rr.ride_group_id = p_group AND rr.kind = 'rules'
          ORDER BY rr.created_at DESC LIMIT 1) x;
    v_known := NOT v_hard AND s.declared_total_cents - coalesce(s.declared_tip_cents, 0)
                                - coalesce(s.declared_private_extra_cents, 0) > 0;
  END IF;

  IF v_is_initiator THEN
    -- 24 Stunden wie in respond-objection (RESPONSE_HOURS)
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', o.id,
             'reason_code', o.reason_code,
             'created_at', o.created_at,
             'respond_until', o.created_at + interval '24 hours',
             'responded', o.initiator_responded_at IS NOT NULL) ORDER BY o.created_at), '[]'::jsonb)
    INTO v_objections
    FROM public.receipt_objections o
    WHERE o.ride_group_id = p_group AND o.status = 'open';
    -- Tag, an dem Stripe das überwiesene Geld der Initiator:in freigibt
    -- (spätestes available_on der überwiesenen Zahlungen; nur in der Zukunft)
    SELECT max(p.charge_available_on) INTO v_payout_on
    FROM public.payments p
    WHERE p.ride_group_id = p_group AND p.status = 'transferred'
      AND EXISTS (SELECT 1 FROM public.transfers t WHERE t.payment_id = p.id AND t.status = 'paid' AND t.amount_cents > 0);
    -- schon überwiesen: nur die Grundanteile aus den Buchungen. Anteile aus
    -- Nachbelastungen gehen getrennt raus (settlement_topup_transfers, eigene
    -- Mail); die Karte nennt sie deshalb nicht in dieser Zeile.
    SELECT coalesce(sum(t.amount_cents), 0) INTO v_payout_cents
    FROM public.transfers t WHERE t.ride_group_id = p_group AND t.status = 'paid';
  ELSE
    -- eigene Buchung, gewählt wie in get_ride_settlement
    SELECT p.* INTO v_p
    FROM public.memberships m JOIN public.payments p ON p.membership_id = m.id
    WHERE m.ride_group_id = p_group AND m.user_id = v_uid
    ORDER BY (p.status IN ('paid','retained','transfer_failed','transferred')) DESC, m.joined_at DESC
    LIMIT 1;
    IF FOUND THEN
      v_waiting := v_p.settlement_refund_status = 'pending' AND (
        (v_p.stripe_settlement_refund_id IS NULL AND EXISTS (SELECT 1 FROM public.money_waits w
           WHERE w.item_kind = 'settlement_refund' AND w.item_id = v_p.id AND w.resolved_at IS NULL))
        OR coalesce(v_p.settlement_refund_pending_reason IN ('charge_pending','insufficient_funds'), false));
      v_waiting := coalesce(v_waiting, false);
      v_my_refund := jsonb_build_object(
        'created', v_p.stripe_settlement_refund_id IS NOT NULL
                   OR coalesce(v_p.settlement_refund_status IN ('succeeded','manual_paid'), false),
        'waiting', v_waiting,
        'expected_on', CASE WHEN v_waiting AND v_p.charge_available_on > now()
                            THEN to_char(v_p.charge_available_on AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD') END);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'hold_backstop_at', s.hold_backstop_at,
    'resubmit_due_at', CASE WHEN s.status = 'resubmit_requested' AND s.decided_at IS NOT NULL
      THEN s.decided_at + make_interval(hours => public.settlement_config_int('resubmit_hours', 48)) END,
    'resubmit_reason', CASE WHEN s.status = 'resubmit_requested' THEN s.decision_reason_code END,
    'no_receipt_declared', s.no_receipt_declared_reason IS NOT NULL,
    'settled_at', s.settled_at,
    -- Abgerechnet ohne Beleg (Entscheidung settle_no_receipt): die Karte zeigt
    -- dann "Abgerechnet ohne Beleg" statt "Taxipreis laut Beleg".
    'settled_without_receipt', s.status IN ('approved','executing','settled')
                                AND coalesce(s.decision = 'settle_no_receipt', false),
    -- Betrag auf dem Beleg inkl. Trinkgeld ("Taxipreis laut Beleg", F.5); das
    -- Frontend zeigt ihn nur zusammen mit dem verteilten Betrag aus
    -- get_ride_settlement, also nie vor dessen Freigaberegel.
    'receipt_total_cents', CASE
      WHEN s.status IN ('in_review','escalated','approved','executing','settled')
           AND (v_known OR v_is_initiator OR v_is_admin)
      THEN coalesce(s.approved_total_cents, s.declared_total_cents) END,
    -- Verteilter Betrag nach Obergrenze (min(F, R_cap)), nur wenn freigegeben
    'counted_amount_cents', CASE
      WHEN s.status IN ('approved','executing','settled') AND s.approved_amount_cents IS NOT NULL
      THEN coalesce(s.counted_amount_cents, least(s.approved_amount_cents, s.r_cap_cents)) END,
    'open_objections', v_objections,
    'my_refund', v_my_refund,
    'payout_available_on', CASE WHEN v_payout_on > now()
      THEN to_char(v_payout_on AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD') END,
    'payout_transferred_cents', v_payout_cents);
END $$;

-- ============================================================================
-- 8. Rechte: alles Neue nur für service_role
-- ============================================================================
REVOKE ALL ON FUNCTION
  public.claim_platform_funds_lease(uuid, integer),
  public.release_platform_funds_lease(uuid),
  public.platform_funds_reserved_cents(uuid, uuid),
  public.record_platform_balance(bigint, bigint),
  public.note_money_wait(text, uuid, uuid, text, integer, timestamptz, bigint, bigint),
  public.resolve_money_wait(text, uuid),
  public.sync_settlement_refund_wait(uuid),
  public.reconcile_money_waits()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.claim_platform_funds_lease(uuid, integer),
  public.release_platform_funds_lease(uuid),
  public.platform_funds_reserved_cents(uuid, uuid),
  public.record_platform_balance(bigint, bigint),
  public.note_money_wait(text, uuid, uuid, text, integer, timestamptz, bigint, bigint),
  public.resolve_money_wait(text, uuid),
  public.sync_settlement_refund_wait(uuid),
  public.reconcile_money_waits()
TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.money_waits, public.platform_funds_state TO service_role;

-- get_ride_settlement_extra wie bisher (für Rerun-Sicherheit erneut gesetzt)
REVOKE ALL ON FUNCTION public.get_ride_settlement_extra(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ride_settlement_extra(uuid) TO authenticated, service_role;
