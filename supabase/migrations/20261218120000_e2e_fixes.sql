-- ============================================================================
-- Befunde aus dem Live-E2E der demokratischen Abrechnung (Regelversion 2)
--
-- Baut auf 20261217100000_democratic_settlement.sql und
-- 20261215120000_settlement_frontend.sql auf. Ändert keine Daten und keine
-- Einstellungen (settlement_config bleibt, wie sie ist). Wiederholbar.
--
-- 1. topup_tick_candidates: neuer Grund 'paid_mail'. Eine über den Link oder
--    von Hand bezahlte Nachzahlung bekommt ihre Danke-Mail (topup_paid_rider)
--    auch dann, wenn für sie nichts mehr zu überweisen ist, z. B. weil nach
--    Fristablauf schon ein Vorschuss den ganzen Anteil gedeckt hat. Bisher kam
--    eine solche Zeile nicht mehr in die Arbeitsliste, die Mail blieb aus.
--    Nur mit Empfänger-Adresse und ohne Marker topup_paid:<id>, und nur für
--    Zahlungen der letzten 30 Tage (keine Nachzügler-Mails für Altfälle).
-- 2. get_ride_settlement_extra: liefert settled_without_receipt (Entscheidung
--    settle_no_receipt), damit die Karte nicht "Taxipreis laut Beleg" zeigt,
--    wenn ohne Beleg abgerechnet wurde.
-- 3. invoke_edge_function: pg_net mit 150 s Timeout statt der 5 s Vorgabe.
--    Die Funktionen liefen weiter, nur ihre Antworten gingen verloren
--    (net._http_response "Timeout of 5000 ms").
-- ============================================================================

-- 1. Arbeitsliste des Nachbelastungs-Takts --------------------------------------
CREATE OR REPLACE FUNCTION public.topup_tick_candidates(p_limit integer DEFAULT 100, p_advance boolean DEFAULT true)
RETURNS TABLE (id uuid, ride_group_id uuid, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH x AS (
    SELECT t.id, t.ride_group_id, t.user_id, t.status, t.due_at, t.updated_at, t.share_cents, t.dispute_status,
           t.advance_shortfall_cents, t.paid_via, t.succeeded_at,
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
        -- Bezahlt über den Link oder von Hand, Danke-Mail noch nicht raus
        WHEN x.status = 'succeeded' AND x.paid_via IN ('checkout','out_of_band')
             AND x.succeeded_at > now() - interval '30 days'
             AND NOT EXISTS (SELECT 1 FROM public.ride_group_events e
                             WHERE e.ride_group_id = x.ride_group_id AND e.event = 'topup_paid:' || x.id::text)
             AND EXISTS (SELECT 1 FROM public.profiles pr
                         WHERE pr.user_id = x.user_id AND coalesce(pr.email, '') <> '') THEN 'paid_mail'
      END AS reason
    FROM x
  )
  SELECT c.id, c.ride_group_id, c.reason FROM c
  WHERE c.reason IS NOT NULL
  ORDER BY CASE c.reason WHEN 'share' THEN 0 WHEN 'waive' THEN 1 WHEN 'pending_transfer' THEN 2 WHEN 'open' THEN 3
                         WHEN 'paid_mail' THEN 5 ELSE 4 END,
           c.due_at NULLS LAST, c.updated_at
  LIMIT greatest(1, least(coalesce(p_limit, 100), 500));
$$;

REVOKE EXECUTE ON FUNCTION public.topup_tick_candidates(integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.topup_tick_candidates(integer, boolean) TO service_role;

-- 2. Zusatzdaten der Abrechnungskarte -------------------------------------------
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
    'open_objections', v_objections);
END $$;

REVOKE ALL ON FUNCTION public.get_ride_settlement_extra(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ride_settlement_extra(uuid) TO authenticated, service_role;

-- 3. Cron-Aufrufe mit langem Timeout --------------------------------------------
-- cron-payout und cron-settlement laufen oft länger als die 5 s, die pg_net
-- sonst wartet. 150 s ist die Laufzeitgrenze einer Edge Function im Free-Plan.
CREATE OR REPLACE FUNCTION public.invoke_edge_function(fn text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE
  base text;
  secret text;
BEGIN
  SELECT value #>> '{}' INTO base FROM public.app_settings WHERE key = 'edge_base_url';
  SELECT value #>> '{}' INTO secret FROM public.app_settings WHERE key = 'cron_secret';
  IF base IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(
    url := base || '/' || fn,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', coalesce(secret, '')),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.invoke_edge_function(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invoke_edge_function(text) TO service_role;
