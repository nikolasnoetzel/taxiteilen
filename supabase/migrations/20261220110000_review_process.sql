-- ============================================================================
-- Prüfablauf nach AGB receipt-2 (Paket B2, 20.12.2026)
-- ============================================================================
-- 1. § 6 Abs. 4: "Betrag anpassen" braucht einen der Gründe a bis i. Neu im
--    Begründungscode von receipt_reviews: declared_mismatch (a, gedruckter
--    Betrag weicht von der Angabe ab) und above_limit (h, über der
--    Höchstgrenze). Die übrigen Gründe gab es schon (tip_removed, detour,
--    typo, duplicate, objection_upheld, alt_proof, fraud).
-- 2. § 6 Abs. 9 Buchstabe a: Großraumfahrten speichern als niedrigsten
--    Fahrpreis den der Strecke plus Großraumzuschlag (wie Richtpreis und
--    Preisspanne). Gilt für neue Fahrten; bestehende behalten den beim
--    Anlegen eingefrorenen Wert.
-- 3. § 6 Abs. 6, § 9 Abs. 1: settlement_record_objection erfasst einen
--    Einspruch, der per E-Mail kam (Admin). Er hält die Abrechnung an wie
--    einer aus der App. Zwischen Ausführung und Abschluss der Abrechnung
--    (executing) nimmt TaxiTeilen Einsprüche per E-Mail an: sie zählen wie
--    nach dem Abschluss (post_settlement). Fristen gelten ab dem Eingang der
--    E-Mail (p_received_at), nicht ab der Erfassung.
--
-- Wiederholbar: der Constraint wird ersetzt (DROP IF EXISTS, ADD), Funktionen
-- mit CREATE OR REPLACE, Rechte neu gesetzt. Ändert keine bestehende Zeile.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Begründungscodes (§ 6 Abs. 4 Buchstaben a bis i)
-- ----------------------------------------------------------------------------
ALTER TABLE public.receipt_reviews DROP CONSTRAINT IF EXISTS receipt_reviews_reason_code_check;
ALTER TABLE public.receipt_reviews ADD CONSTRAINT receipt_reviews_reason_code_check
  CHECK (reason_code IN ('as_read','tip_removed','typo','above_cap','unreadable','wrong_date',
    'duplicate','no_receipt','alt_proof','detour','objection_upheld','objection_rejected','ride_not_happened','fraud',
    'declared_mismatch','above_limit'));

-- ----------------------------------------------------------------------------
-- 2. Neue Beleg-Fahrt: niedrigster Fahrpreis mit Großraumzuschlag
--    (Körper wie in 20261217100000_democratic_settlement.sql, nur v_fare_low)
-- ----------------------------------------------------------------------------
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
    -- Amendment 23: R_max nie unter der Puffergrenze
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
  -- AGB § 6 Abs. 9 Buchstabe a: der niedrigste realistische Fahrpreis der
  -- Strecke; bei Großraumfahrten (5 bis 8 Plätze) mit dem Großraumzuschlag,
  -- wie Richtpreis (route_richtpreis) und Preisspanne (settlement_fare_range).
  v_fare_low := CASE p_direction WHEN 'to_hub' THEN v_route.fare_low_to_hub_cents ELSE v_route.fare_low_from_hub_cents END
                + coalesce(v_r.surcharge_cents, 0);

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

-- ----------------------------------------------------------------------------
-- 3. Einspruch per E-Mail erfassen (Admin)
-- ----------------------------------------------------------------------------
-- Ergebnis {applied, reason?, objection_id?, phase?, status?}. Gründe:
-- not_found, no_receipt_yet, window_closed, already_open, received_in_future.
-- Wie settlement_add_objection, aber: Fristen ab p_received_at (Eingang der
-- E-Mail), executing zählt wie settled (post_settlement, § 6 Abs. 6 Satz 4),
-- Akteur ist der Admin, keine Sperre für Einsprüche in der App (§ 6 Abs. 7).
CREATE OR REPLACE FUNCTION public.settlement_record_objection(
  p_ride uuid, p_user uuid, p_reason text, p_witness boolean, p_linked boolean,
  p_note text, p_received_at timestamptz, p_admin uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.ride_settlements%ROWTYPE;
  v_receipt uuid;
  v_phase text;
  v_id uuid;
  v_status text;
  v_result jsonb;
  v_received timestamptz := coalesce(p_received_at, now());
BEGIN
  IF p_ride IS NULL OR p_user IS NULL OR p_reason IS NULL OR p_admin IS NULL THEN
    RAISE EXCEPTION 'settlement_record_objection: missing input';
  END IF;
  IF v_received > now() + interval '5 minutes' THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'received_in_future');
  END IF;
  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  SELECT rc.id INTO v_receipt FROM public.receipts rc
  WHERE rc.ride_group_id = p_ride AND rc.status = 'active' ORDER BY rc.cab_index LIMIT 1;

  IF s.status = 'settled' THEN
    IF s.settled_at IS NULL OR v_received > s.settled_at
         + make_interval(days => public.settlement_config_int('post_settlement_complaint_days', 30)) THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'window_closed', 'status', s.status);
    END IF;
    v_phase := 'post_settlement';
  ELSIF s.status = 'executing' THEN
    -- § 6 Abs. 6: zwischen Ausführung und Abschluss per E-Mail; hält Erstattungen,
    -- Auszahlung und Nachbelastungen an, bis ein Admin entschieden hat.
    v_phase := 'post_settlement';
  ELSIF s.status IN ('extracting','in_review','escalated','approved') THEN
    IF s.objection_deadline IS NOT NULL AND v_received >= s.objection_deadline THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'window_closed', 'status', s.status);
    END IF;
    IF v_receipt IS NULL AND s.decision IS DISTINCT FROM 'settle_no_receipt' THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'no_receipt_yet', 'status', s.status);
    END IF;
    v_phase := 'pre_settlement';
  ELSIF s.status = 'void' THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'window_closed', 'status', s.status);
  ELSE
    RETURN jsonb_build_object('applied', false, 'reason', 'no_receipt_yet', 'status', s.status);
  END IF;

  BEGIN
    INSERT INTO public.receipt_objections (
      ride_group_id, receipt_id, user_id, phase, reason_code, witness, linked_to_initiator, note)
    VALUES (
      p_ride, v_receipt, p_user, v_phase, p_reason, coalesce(p_witness, false), coalesce(p_linked, false),
      nullif(left(p_note, 1000), ''))
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'already_open', 'status', s.status);
  END;

  v_status := s.status;
  IF v_phase = 'pre_settlement' THEN
    v_result := public.settlement_transition(
      p_ride, ARRAY['extracting','in_review','escalated','approved'], 'escalated',
      jsonb_build_object('add_escalation_reasons', jsonb_build_array('objection_open')), 'admin', p_admin, NULL);
    v_status := coalesce(v_result->>'status', v_status);
  END IF;
  INSERT INTO public.settlement_events (ride_group_id, kind, actor_kind, actor_id, payload)
  VALUES (p_ride, 'objection', 'admin', p_admin,
          jsonb_build_object('objection_id', v_id, 'reason_code', p_reason, 'phase', v_phase, 'channel', 'email',
                             'rider_user_id', p_user, 'received_at', v_received, 'settlement_status', s.status,
                             'witness', coalesce(p_witness, false), 'linked', coalesce(p_linked, false)));
  RETURN jsonb_build_object('applied', true, 'objection_id', v_id, 'phase', v_phase, 'status', v_status);
END $$;

-- ----------------------------------------------------------------------------
-- Rechte: nur der Service (Edge Functions)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.create_ride_with_settlement(uuid, text, timestamptz, text, integer, uuid, integer, timestamptz, integer),
  public.settlement_record_objection(uuid, uuid, text, boolean, boolean, text, timestamptz, uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.create_ride_with_settlement(uuid, text, timestamptz, text, integer, uuid, integer, timestamptz, integer),
  public.settlement_record_objection(uuid, uuid, text, boolean, boolean, text, timestamptz, uuid)
TO service_role;
