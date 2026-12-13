-- ============================================================================
-- Abrechnung nach Taxibeleg: Lesefunktionen für das Frontend (Spec F.2 bis F.6)
--
-- Baut auf 20261215100000_receipt_settlement.sql und
-- 20261215110000_settlement_lifecycle.sql auf. Nur lesend, schaltet nichts ein.
--
-- 1. get_settlement_public_config(): ob neue Fahrten nach Beleg abgerechnet
--    werden und welche AGB-Fassung dafür gilt. settlement_config selbst ist nur
--    für Admins lesbar; CreateRide und TermsGate brauchen genau diese zwei
--    Werte, sonst nichts (keine Gebühren, keine Fristen, kein Prüfmodus).
-- 2. get_ride_settlement_extra(p_group): was get_ride_settlement nicht liefert
--    und die Karte #abrechnung braucht: Frist der Sperre ohne Beleg (F.5/F.6),
--    Frist und Grund für ein neues Foto (F.6), ob "kein Beleg" erklärt wurde,
--    den Betrag auf dem Beleg inkl. Trinkgeld (F.5 "Taxipreis laut Beleg"),
--    und für die Initiator:in die offenen Meldungen mit ID, damit sie im Rahmen
--    von respond-objection einmal antworten kann (F.6 "escalated"). Wer die
--    Meldung geschickt hat, bleibt verborgen.
--
-- Wiederholbar.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_settlement_public_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'receipt_model_enabled', public.settlement_config_bool('receipt_model_enabled', false),
    'terms_version_receipt', public.settlement_config_text('terms_version_receipt', 'receipt-1'));
$$;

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

REVOKE ALL ON FUNCTION public.get_settlement_public_config(), public.get_ride_settlement_extra(uuid)
FROM PUBLIC, anon, authenticated;
-- Der Schalter ist auch für Besucher ohne Konto lesbar (Suchergebnisse,
-- Startseite); die Fahrtdaten nur für Angemeldete mit Zugriff auf die Fahrt.
GRANT EXECUTE ON FUNCTION public.get_settlement_public_config() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_ride_settlement_extra(uuid) TO authenticated, service_role;
