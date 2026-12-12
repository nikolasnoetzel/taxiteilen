-- ============================================================================
-- Abrechnung nach Taxibeleg: Ablauf (Spec E.1, B.3, B.5, E.5)
--
-- Baut auf 20261215100000_receipt_settlement.sql auf und schaltet nichts ein
-- (Dark Launch: receipt_model_enabled bleibt false, Festpreis-Fahrten haben
-- keine ride_settlements-Zeile und werden hier nie berührt).
--
-- 1. settlement_submit_receipts: Beleg einreichen in EINER Transaktion
--    (alte Belege ersetzt, neue Belege, Regelprüfung, Übergang B.4).
-- 2. settlement_add_objection: Meldung eines Mitfahrers unter Sperre der
--    Abrechnung (Frist B.5) plus Übergang 8 nach escalated.
-- 3. settlement_record_attestation: Bestätigung oder Widerspruch eines
--    Mitfahrers (G.4) unter derselben Sperre, Übergang 8 bei Widerspruch.
-- 4. settlement_claim_slot: einmal je Zeitfenster (Admin-Digest, Nachtlauf).
-- 5. Cron: cron-settlement alle 10 Minuten, cron-receipt-retention täglich.
--
-- Alle Funktionen nur für service_role (Edge Functions). Wiederholbar.
-- ============================================================================

-- 1. Beleg einreichen ------------------------------------------------------------
-- p_receipts: [{cab_index, storage_path, mime_type, size_bytes, width, height,
--   sha256, phash, original_sha256, original_mime, exif_datetime,
--   exif_time_in_window, gps_present, gps_near_route_end, c2pa_status,
--   capture_source, client_captured_at, declared_kind, declared_total_cents,
--   declared_tip_cents, declared_receipt_date, declared_taxi_number}]
-- p_review: {checks, recommendation, recommended_amount_cents, decided_by,
--   input_snapshot, input_sha256, rule_set_version}
-- Ergebnis wie settlement_transition plus receipt_ids. Gleiche Pfade noch
-- einmal = {applied:false, reason:'duplicate', receipt_ids} (B.5).
CREATE OR REPLACE FUNCTION public.settlement_submit_receipts(
  p_ride uuid, p_user uuid, p_expected_version integer, p_from text[],
  p_receipts jsonb, p_review jsonb, p_to text, p_patch jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.ride_settlements%ROWTYPE;
  v_initiator uuid;
  v_existing uuid[];
  v_ids uuid[] := '{}';
  v_id uuid;
  v_n integer;
  v_result jsonb;
  r jsonb;
BEGIN
  IF p_receipts IS NULL OR jsonb_typeof(p_receipts) <> 'array' THEN
    RAISE EXCEPTION 'settlement_submit_receipts: receipts must be an array';
  END IF;
  v_n := jsonb_array_length(p_receipts);
  IF v_n < 1 OR v_n > 2 THEN RAISE EXCEPTION 'settlement_submit_receipts: 1 or 2 receipts'; END IF;

  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;

  SELECT array_agg(rc.id ORDER BY rc.cab_index) INTO v_existing
  FROM public.receipts rc
  WHERE rc.ride_group_id = p_ride
    AND rc.storage_path IN (SELECT x->>'storage_path' FROM jsonb_array_elements(p_receipts) x);
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'duplicate', 'receipt_ids', to_jsonb(v_existing),
                              'status', s.status, 'version', s.version);
  END IF;
  IF NOT (s.status = ANY (p_from)) THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'status_mismatch', 'status', s.status, 'version', s.version);
  END IF;
  IF p_expected_version IS NOT NULL AND s.version <> p_expected_version THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'version_conflict', 'status', s.status, 'version', s.version);
  END IF;
  -- B.5 Übernahme: hochladen darf nur, wer jetzt Initiator:in ist
  SELECT rg.initiator_id INTO v_initiator FROM public.ride_groups rg WHERE rg.id = p_ride;
  IF v_initiator IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'not_initiator', 'status', s.status, 'version', s.version);
  END IF;

  UPDATE public.receipts SET status = 'superseded' WHERE ride_group_id = p_ride AND status = 'active';
  FOR r IN SELECT * FROM jsonb_array_elements(p_receipts) LOOP
    INSERT INTO public.receipts (
      ride_group_id, cab_index, uploaded_by, storage_path, mime_type, size_bytes, width, height,
      sha256, phash, original_sha256, original_mime, exif_datetime, exif_time_in_window,
      gps_present, gps_near_route_end, c2pa_status, capture_source, client_captured_at,
      declared_kind, declared_total_cents, declared_tip_cents, declared_receipt_date, declared_taxi_number)
    VALUES (
      p_ride, (r->>'cab_index')::smallint, p_user, r->>'storage_path', r->>'mime_type', (r->>'size_bytes')::integer,
      (r->>'width')::integer, (r->>'height')::integer,
      r->>'sha256', (r->>'phash')::bigint, r->>'original_sha256', r->>'original_mime',
      (r->>'exif_datetime')::timestamptz, (r->>'exif_time_in_window')::boolean,
      (r->>'gps_present')::boolean, (r->>'gps_near_route_end')::boolean, r->>'c2pa_status',
      r->>'capture_source', (r->>'client_captured_at')::timestamptz,
      r->>'declared_kind', (r->>'declared_total_cents')::integer, coalesce((r->>'declared_tip_cents')::integer, 0),
      (r->>'declared_receipt_date')::date, nullif(r->>'declared_taxi_number', ''))
    RETURNING id INTO v_id;
    v_ids := v_ids || v_id;
  END LOOP;

  INSERT INTO public.receipt_reviews (
    receipt_id, ride_group_id, kind, checks, recommendation, recommended_amount_cents, decided_by,
    input_snapshot, input_sha256, rule_set_version)
  VALUES (
    v_ids[1], p_ride, 'rules', coalesce(p_review->'checks', '[]'::jsonb), p_review->>'recommendation',
    (p_review->>'recommended_amount_cents')::integer, p_review->>'decided_by',
    p_review->'input_snapshot', p_review->>'input_sha256', coalesce(p_review->>'rule_set_version', 'unknown'));

  v_result := public.settlement_transition(
    p_ride, p_from, p_to,
    coalesce(p_patch, '{}'::jsonb) || jsonb_build_object('receipts_count', s.receipts_count + v_n, 'submitted_at', now()),
    'initiator', p_user, p_expected_version);
  IF NOT coalesce((v_result->>'applied')::boolean, false) THEN
    -- rollt Belege und Prüfung zurück; die Function meldet settlement_not_open
    RAISE EXCEPTION 'settlement_submit_refused:%', coalesce(v_result->>'reason', 'unknown');
  END IF;
  RETURN v_result || jsonb_build_object('receipt_ids', to_jsonb(v_ids));
END $$;

-- 2. Meldung eines Mitfahrers ----------------------------------------------------
-- Ergebnis {applied, reason?, objection_id?, phase?, status?}. Gründe:
-- not_found, no_receipt_yet, window_closed, already_open.
CREATE OR REPLACE FUNCTION public.settlement_add_objection(
  p_ride uuid, p_user uuid, p_reason text, p_witness boolean, p_linked boolean,
  p_seen_amount_cents integer, p_in_cab_until_end boolean, p_meter_photo_path text, p_note text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.ride_settlements%ROWTYPE;
  v_receipt uuid;
  v_phase text;
  v_id uuid;
  v_status text;
  v_result jsonb;
BEGIN
  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  SELECT rc.id INTO v_receipt FROM public.receipts rc
  WHERE rc.ride_group_id = p_ride AND rc.status = 'active' ORDER BY rc.cab_index LIMIT 1;

  IF s.status = 'settled' THEN
    IF s.settled_at IS NULL OR now() > s.settled_at
         + make_interval(days => public.settlement_config_int('post_settlement_complaint_days', 30)) THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'window_closed', 'status', s.status);
    END IF;
    v_phase := 'post_settlement';
  ELSIF s.status IN ('extracting','in_review','escalated','approved') THEN
    IF s.objection_deadline IS NOT NULL AND now() >= s.objection_deadline THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'window_closed', 'status', s.status);
    END IF;
    IF v_receipt IS NULL AND s.decision IS DISTINCT FROM 'settle_no_receipt' THEN
      RETURN jsonb_build_object('applied', false, 'reason', 'no_receipt_yet', 'status', s.status);
    END IF;
    v_phase := 'pre_settlement';
  ELSIF s.status IN ('executing','void') THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'window_closed', 'status', s.status);
  ELSE
    RETURN jsonb_build_object('applied', false, 'reason', 'no_receipt_yet', 'status', s.status);
  END IF;

  BEGIN
    INSERT INTO public.receipt_objections (
      ride_group_id, receipt_id, user_id, phase, reason_code, witness, linked_to_initiator,
      seen_amount_cents, in_cab_until_end, meter_photo_path, note)
    VALUES (
      p_ride, v_receipt, p_user, v_phase, p_reason, coalesce(p_witness, false), coalesce(p_linked, false),
      p_seen_amount_cents, p_in_cab_until_end, p_meter_photo_path, nullif(left(p_note, 1000), ''))
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'already_open', 'status', s.status);
  END;

  v_status := s.status;
  IF v_phase = 'pre_settlement' THEN
    v_result := public.settlement_transition(
      p_ride, ARRAY['extracting','in_review','escalated','approved'], 'escalated',
      jsonb_build_object('add_escalation_reasons', jsonb_build_array('objection_open')), 'rider', p_user, NULL);
    v_status := coalesce(v_result->>'status', v_status);
  END IF;
  INSERT INTO public.settlement_events (ride_group_id, kind, actor_kind, actor_id, payload)
  VALUES (p_ride, 'objection', 'rider', p_user,
          jsonb_build_object('objection_id', v_id, 'reason_code', p_reason, 'phase', v_phase,
                             'witness', coalesce(p_witness, false), 'linked', coalesce(p_linked, false),
                             'seen_amount_cents', p_seen_amount_cents));
  RETURN jsonb_build_object('applied', true, 'objection_id', v_id, 'phase', v_phase, 'status', v_status);
END $$;

-- 3. Bestätigung eines Mitfahrers (G.4) ----------------------------------------
-- Eine aktuelle Antwort je Mitfahrer; leere Felder lassen frühere Antworten
-- stehen. p_escalate_reason (witness_denied / ride_not_happened) führt bei
-- vorhandenem Beleg zu Übergang 8; im Halt ohne Beleg entscheidet die Regel
-- (A.9) mit der Antwort. Gründe: not_found, not_departed, attestation_closed.
CREATE OR REPLACE FUNCTION public.settlement_record_attestation(
  p_ride uuid, p_user uuid, p_membership_status text, p_witness boolean, p_linked boolean,
  p_ride_happened text, p_receipt_answer text, p_confirmed_amount_cents integer,
  p_seen_amount_cents integer, p_in_cab_until_end boolean, p_meter_photo_path text, p_escalate_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.ride_settlements%ROWTYPE;
  v_status text;
  v_result jsonb;
BEGIN
  SELECT * INTO s FROM public.ride_settlements WHERE ride_group_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'not_found'); END IF;
  IF s.status = 'pending_ride' THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'not_departed', 'status', s.status);
  END IF;
  IF s.status IN ('executing','settled','void')
     OR (s.objection_deadline IS NOT NULL AND now() >= s.objection_deadline) THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'attestation_closed', 'status', s.status);
  END IF;

  INSERT INTO public.rider_attestations AS a (
    ride_group_id, user_id, membership_status_at_answer, witness, linked_to_initiator, ride_happened,
    receipt_answer, confirmed_amount_cents, seen_amount_cents, in_cab_until_end, meter_photo_path, answered_at)
  VALUES (
    p_ride, p_user, p_membership_status, coalesce(p_witness, false), coalesce(p_linked, false), p_ride_happened,
    p_receipt_answer, p_confirmed_amount_cents, p_seen_amount_cents, p_in_cab_until_end, p_meter_photo_path, now())
  ON CONFLICT (ride_group_id, user_id) DO UPDATE SET
    membership_status_at_answer = EXCLUDED.membership_status_at_answer,
    witness = EXCLUDED.witness,
    linked_to_initiator = EXCLUDED.linked_to_initiator,
    ride_happened = coalesce(EXCLUDED.ride_happened, a.ride_happened),
    receipt_answer = coalesce(EXCLUDED.receipt_answer, a.receipt_answer),
    confirmed_amount_cents = CASE WHEN EXCLUDED.receipt_answer IS NOT NULL THEN EXCLUDED.confirmed_amount_cents
                                  ELSE a.confirmed_amount_cents END,
    seen_amount_cents = coalesce(EXCLUDED.seen_amount_cents, a.seen_amount_cents),
    in_cab_until_end = coalesce(EXCLUDED.in_cab_until_end, a.in_cab_until_end),
    meter_photo_path = coalesce(EXCLUDED.meter_photo_path, a.meter_photo_path),
    answered_at = now();

  INSERT INTO public.settlement_events (ride_group_id, kind, actor_kind, actor_id, payload)
  VALUES (p_ride, 'attestation', 'rider', p_user,
          jsonb_build_object('ride_happened', p_ride_happened, 'receipt_answer', p_receipt_answer,
                             'witness', coalesce(p_witness, false), 'linked', coalesce(p_linked, false),
                             'confirmed_amount_cents', p_confirmed_amount_cents,
                             'seen_amount_cents', p_seen_amount_cents,
                             'meter_photo', p_meter_photo_path IS NOT NULL));

  v_status := s.status;
  IF p_escalate_reason IS NOT NULL AND s.status IN ('extracting','in_review','escalated','approved') THEN
    v_result := public.settlement_transition(
      p_ride, ARRAY['extracting','in_review','escalated','approved'], 'escalated',
      jsonb_build_object('add_escalation_reasons', jsonb_build_array(p_escalate_reason)), 'rider', p_user, NULL);
    v_status := coalesce(v_result->>'status', v_status);
  END IF;
  RETURN jsonb_build_object('applied', true, 'status', v_status);
END $$;

-- 4. Einmal je Zeitfenster -------------------------------------------------------
-- true, wenn dieser Aufruf das Fenster p_slot für p_key übernommen hat.
CREATE OR REPLACE FUNCTION public.settlement_claim_slot(p_key text, p_slot text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rows integer;
BEGIN
  IF p_key IS NULL OR p_key NOT LIKE 'settlement_%' OR p_slot IS NULL THEN
    RAISE EXCEPTION 'settlement_claim_slot: invalid key';
  END IF;
  INSERT INTO public.app_settings AS a (key, value) VALUES (p_key, to_jsonb(p_slot))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    WHERE a.value IS DISTINCT FROM EXCLUDED.value;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END $$;

-- 5. Löschfristen (H.4, cron-receipt-retention) --------------------------------
-- Fahrten, deren Bilder und Freitexte gelöscht werden dürfen: abgerechnet oder
-- aufgelöst vor mehr als p_days Tagen, noch nicht bereinigt, und weder eine
-- offene Meldung, ein offener Streitfall (auch Kartenrückbuchungen), eine
-- blockierte Erstattung noch eine offene Korrektur.
CREATE OR REPLACE FUNCTION public.receipt_retention_due(p_days integer, p_limit integer DEFAULT 200)
RETURNS TABLE (ride_group_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.ride_group_id
  FROM public.ride_settlements s
  WHERE s.status IN ('settled','void')
    AND coalesce(s.settled_at, s.updated_at) < now() - make_interval(days => greatest(p_days, 1))
    AND NOT EXISTS (SELECT 1 FROM public.ride_group_events e
                    WHERE e.ride_group_id = s.ride_group_id AND e.event = 'receipt_retention_done')
    AND NOT EXISTS (SELECT 1 FROM public.receipt_objections o
                    WHERE o.ride_group_id = s.ride_group_id AND o.status = 'open')
    AND NOT EXISTS (SELECT 1 FROM public.disputes d
                    WHERE d.ride_group_id = s.ride_group_id AND d.status = 'open')
    AND NOT EXISTS (SELECT 1 FROM public.payments p
                    WHERE p.ride_group_id = s.ride_group_id
                      AND p.settlement_refund_status IN ('pending','failed','canceled','blocked_chargeback'))
    AND NOT EXISTS (SELECT 1 FROM public.settlement_corrections c
                    WHERE c.ride_group_id = s.ride_group_id AND c.status IN ('pending','failed'))
  ORDER BY coalesce(s.settled_at, s.updated_at)
  LIMIT greatest(least(p_limit, 1000), 1);
$$;

-- Speicherobjekte ohne Zweck: Originale älter als 45 Minuten (submit-receipt
-- löscht sie sonst sofort; der Lauf alle 15 Minuten hält damit "spätestens
-- nach einer Stunde" aus H.4 ein) und Objekte im Bucket receipts ohne Beleg-,
-- Bestätigungs-, Meldungs- oder Übungszeile, älter als 24 Stunden.
CREATE OR REPLACE FUNCTION public.receipt_storage_orphans(p_limit integer DEFAULT 500)
RETURNS TABLE (bucket_id text, name text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.bucket_id, o.name, o.created_at
  FROM storage.objects o
  WHERE (o.bucket_id = 'receipt-originals' AND o.created_at < now() - interval '45 minutes')
     OR (o.bucket_id = 'receipts' AND o.created_at < now() - interval '24 hours'
         AND NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.storage_path = o.name)
         AND NOT EXISTS (SELECT 1 FROM public.rider_attestations a WHERE a.meter_photo_path = o.name)
         AND NOT EXISTS (SELECT 1 FROM public.receipt_objections j WHERE j.meter_photo_path = o.name)
         AND NOT EXISTS (SELECT 1 FROM public.review_drills d WHERE d.image_path = o.name))
  ORDER BY o.created_at
  LIMIT greatest(least(p_limit, 1000), 1);
$$;

REVOKE ALL ON FUNCTION
  public.settlement_submit_receipts(uuid, uuid, integer, text[], jsonb, jsonb, text, jsonb),
  public.settlement_add_objection(uuid, uuid, text, boolean, boolean, integer, boolean, text, text),
  public.settlement_record_attestation(uuid, uuid, text, boolean, boolean, text, text, integer, integer, boolean, text, text),
  public.settlement_claim_slot(text, text),
  public.receipt_retention_due(integer, integer),
  public.receipt_storage_orphans(integer)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.settlement_submit_receipts(uuid, uuid, integer, text[], jsonb, jsonb, text, jsonb),
  public.settlement_add_objection(uuid, uuid, text, boolean, boolean, integer, boolean, text, text),
  public.settlement_record_attestation(uuid, uuid, text, boolean, boolean, text, text, integer, integer, boolean, text, text),
  public.settlement_claim_slot(text, text),
  public.receipt_retention_due(integer, integer),
  public.receipt_storage_orphans(integer)
TO service_role;

-- 6. Cron (E.1). cron-settlement arbeitet nur Zeilen in ride_settlements ab;
-- solange receipt_model_enabled = false gibt es keine, jeder Lauf ist leer.
DO $$ BEGIN
  PERFORM cron.schedule('taxiteilen-settlement', '3-59/10 * * * *',
    $cmd$SELECT public.invoke_edge_function('cron-settlement')$cmd$);
  -- alle 15 Minuten: Quarantäne-Originale spätestens nach einer Stunde weg
  -- (H.4); die Fahrt-Bereinigung ist idempotent (receipt_retention_done).
  PERFORM cron.schedule('taxiteilen-receipt-retention', '2-59/15 * * * *',
    $cmd$SELECT public.invoke_edge_function('cron-receipt-retention')$cmd$);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'cron scheduling skipped: %', SQLERRM;
END $$;
