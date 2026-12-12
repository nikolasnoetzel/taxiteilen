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
  v_objections jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR p_group IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.ride_groups WHERE id = p_group;
  IF NOT FOUND OR g.settlement_model <> 'receipt' THEN RETURN NULL; END IF;
  v_is_initiator := g.initiator_id = v_uid;
  IF NOT v_is_initiator AND NOT public.is_admin(v_uid)
     AND NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.ride_group_id = p_group AND m.user_id = v_uid) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_group;
  IF NOT FOUND THEN RETURN NULL; END IF;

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
    'receipt_total_cents', CASE WHEN s.status IN ('in_review','escalated','approved','executing','settled')
      THEN coalesce(s.approved_total_cents, s.declared_total_cents) END,
    'open_objections', v_objections);
END $$;

REVOKE ALL ON FUNCTION public.get_settlement_public_config(), public.get_ride_settlement_extra(uuid)
FROM PUBLIC, anon, authenticated;
-- Der Schalter ist auch für Besucher ohne Konto lesbar (Suchergebnisse,
-- Startseite); die Fahrtdaten nur für Angemeldete mit Zugriff auf die Fahrt.
GRANT EXECUTE ON FUNCTION public.get_settlement_public_config() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_ride_settlement_extra(uuid) TO authenticated, service_role;
