-- AGB-Fassung je Fahrt (AGB § 15 Abs. 2 und 3, Produktlücke P7).
--
-- Für die Abrechnung einer Fahrt und alle Buchungen in ihr gilt die Fassung,
-- die beim Anlegen der Fahrt galt. Die Fahrt merkt sich diese Fassung
-- (ride_groups.terms_version, beim Anlegen eingefroren); Belegupload und
-- „Ich habe keinen Beleg“ verlangen nur noch die Zustimmung zu dieser Fassung
-- (oder einer späteren), nicht mehr zur jeweils aktuellen.
--
-- Die Kennung receipt-2 steht seit 20261217100000 in settlement_config. Bis
-- zu dieser Fassung zeigte /agb aber noch die Festpreis-AGB vom 12.12.2026:
-- wer bis jetzt „receipt-2“ zugestimmt hat, hat diesem älteren Text
-- zugestimmt, nicht den neuen AGB receipt-2 (Stand 19.12.2026). Beim ersten
-- Lauf (die Spalte terms_version fehlt noch) heißen diese Zustimmungen
-- deshalb receipt-2-vorab, und Bestandsfahrten der Regelversion 2 bekommen
-- diese Fassung. Die Zustimmungsschranke fragt die Nutzer dann nach den neuen
-- AGB (§ 15 Abs. 3); für ihre bestehenden Fahrten gilt weiter die Fassung vom
-- Anlegen (§ 15 Abs. 2). Spätere Läufe ändern keine Zustimmung mehr.
--
-- Idempotent: die Umbenennung nur beim ersten Lauf (Spalte fehlt), sonst
-- CREATE OR REPLACE, und der Nachtrag füllt nur leere Werte.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'ride_groups' AND column_name = 'terms_version') THEN
    ALTER TABLE public.ride_groups ADD COLUMN terms_version text;
    UPDATE public.terms_acceptances SET version = 'receipt-2-vorab' WHERE version = 'receipt-2';
    UPDATE public.ride_groups
       SET terms_version = CASE WHEN settlement_rules_version = 2 THEN 'receipt-2-vorab' ELSE 'receipt-1' END
     WHERE settlement_model = 'receipt' AND terms_version IS NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.ride_groups.terms_version IS
  'AGB-Fassung, die beim Anlegen der Fahrt galt (settlement_config.terms_version_receipt), eingefroren; nur Fahrten nach Beleg (AGB § 15 Abs. 2)';

-- Nachtrag für Fahrten ohne Fassung, die später noch auftauchen (der erste
-- Lauf füllt den Bestand oben): Regelversion 2 unter receipt-2, Regelversion
-- 1 unter receipt-1. Läuft vor dem neuen Guard; der Guard lässt ohnehin nur
-- NULL -> Wert zu.
UPDATE public.ride_groups
   SET terms_version = CASE WHEN settlement_rules_version = 2 THEN 'receipt-2' ELSE 'receipt-1' END
 WHERE settlement_model = 'receipt' AND terms_version IS NULL;

-- Guard (zuletzt 20261217100000): beim Anlegen einer Fahrt nach Beleg trägt
-- er die aktuelle Fassung ein (ein mitgeschickter Wert zählt nicht); danach
-- ist sie wie die übrigen Werte eingefroren. Nur NULL -> Wert bleibt möglich
-- (Nachtrag oben für Bestandsfahrten).
CREATE OR REPLACE FUNCTION public.ride_groups_settlement_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.settlement_model = 'receipt' AND NOT public.settlement_config_bool('receipt_model_enabled', false) THEN
      RAISE EXCEPTION 'receipt_model_disabled';
    END IF;
    IF NEW.settlement_model = 'receipt' THEN
      NEW.terms_version := public.settlement_config_text('terms_version_receipt', 'receipt-2');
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
     OR (OLD.terms_version IS NOT NULL AND NEW.terms_version IS DISTINCT FROM OLD.terms_version)
     OR (OLD.settlement_model = 'receipt' AND NEW.seat_price_cents IS DISTINCT FROM OLD.seat_price_cents) THEN
    RAISE EXCEPTION 'settlement_terms_frozen';
  END IF;
  RETURN NEW;
END $$;

-- Hat der Nutzer den AGB zugestimmt, die für die Fahrt gelten? Die Fassung
-- der Fahrt, die aktuelle Fassung oder eine Zustimmung nach dem Anlegen der
-- Fahrt (wer eine Fahrt übernimmt, stimmt dabei der dann aktuellen Fassung
-- zu, § 8 Abs. 4). Spiegel: hasAcceptedRideTerms in
-- supabase/functions/_shared/settlement-io.ts.
CREATE OR REPLACE FUNCTION public.has_accepted_ride_terms(p_user uuid, p_ride uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.ride_groups rg
    JOIN public.terms_acceptances t ON t.user_id = p_user
    WHERE rg.id = p_ride
      AND (t.version = coalesce(rg.terms_version, public.settlement_config_text('terms_version_receipt', 'receipt-2'))
           OR t.version = public.settlement_config_text('terms_version_receipt', 'receipt-2')
           OR t.accepted_at >= rg.created_at)
  );
$$;

REVOKE ALL ON FUNCTION public.has_accepted_ride_terms(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_accepted_ride_terms(uuid, uuid) TO service_role;

-- Initiator:in darf ein Belegfoto hochladen (Storage-Policy). Zuletzt
-- 20261215100000; geändert ist nur die AGB-Prüfung (Fassung der Fahrt statt
-- der aktuellen Fassung).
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
  IF NOT public.has_accepted_ride_terms(v_uid, p_ride) THEN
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
