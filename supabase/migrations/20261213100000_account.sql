-- ============================================================================
-- "Mein Konto": Handynummer, Benachrichtigungen, E-Mail-Wechsel, Löschung
--
-- Additiv und idempotent. Keine Spalte und keine Zeile wird entfernt.
--
-- 1. profiles: neue Spalten reminder_emails (Erinnerungs-Mails ja/nein) und
--    deleted_at (Konto gelöscht und anonymisiert).
-- 2. Handynummer im E.164-Format: normalize_phone_e164() + Trigger auf
--    profiles.phone. Ein Client-Update mit ungültiger Nummer bricht mit
--    'invalid_phone' ab; Signup-Trigger und Edge Functions (keine Client-Rolle)
--    speichern eine ungültige Nummer als NULL, damit eine Registrierung nie an
--    der Nummer scheitert. Bestehende Nummern werden normalisiert, soweit das
--    geht; der Rest bleibt unverändert stehen und wird nirgends angezeigt.
-- 3. Spaltenrechte auf profiles (wie 20260826181000_profiles_column_grants):
--    Die Policy "Users can view profiles of ride group members" gibt Mitfahrenden
--    die ganze Profilzeile frei, also auch Telefon, E-Mail und Stripe-IDs.
--    Ab jetzt dürfen Clients nur noch unkritische Spalten lesen. Die eigene
--    Nummer, E-Mail und Einstellungen liefert get_my_account(), die Nummern der
--    Gruppe nur get_ride_phones(). Schreiben dürfen Clients weiterhin nur
--    full_name, phone, terms_accepted_at und neu reminder_emails.
--    ACHTUNG: profiles.select('*') aus dem Browser schlägt danach fehl
--    (permission denied). Neue Profilspalten, die Clients lesen sollen, brauchen
--    ein eigenes GRANT SELECT (spalte).
-- 4. get_ride_phones(p_group): Nummern der bestätigten Mitglieder einer Fahrt,
--    nur für bestätigte Mitglieder derselben Fahrt (die Initiator:in ist immer
--    eines), nur von 24 Stunden vor bis 6 Stunden nach der Abfahrt, nie für
--    abgesagte Fahrten.
-- 5. get_my_account(): das eigene Profil inkl. Nummer und Einstellungen.
-- 6. email_change_requests + consume_email_change_code(): je ein 8-stelliger
--    Code an die NEUE und an die BISHERIGE Adresse (Edge Function
--    account-email), beide nötig; nur service_role. Eine Sitzung allein reicht
--    so nie, um das Konto auf ein anderes Postfach umzuziehen (Supabase Auth
--    erlaubt einer gültigen Sitzung, das Passwort ohne das alte zu setzen).
--    Ein Passwortwechsel verwirft eine offene Anfrage (Trigger auf auth.users).
-- 7. anonymize_account(p_user): Konto-Löschung (Edge Function account-delete),
--    nur service_role. Buchungs- und Zahlungszeilen bleiben (Aufbewahrungs-
--    pflicht), Name, E-Mail, Nummer, Flugnummern und Chat-Texte werden entfernt,
--    die Adresse in email_send_log durch den Platzhalter ersetzt.
-- 8. Handynummern aus auth.users.raw_user_meta_data entfernen: auth-signup
--    schreibt sie nicht mehr dorthin (sie stünde in jedem Access-Token und
--    bliebe stehen, wenn die Nummer in Mein Konto geändert oder entfernt wird).
-- ============================================================================

-- 1. Neue Spalten -------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS reminder_emails boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

COMMENT ON COLUMN public.profiles.reminder_emails IS
  'false: keine Erinnerungen und Hinweise (reminder_48h, unfilled_choice, flight_delayed, flight_cancelled). '
  'Transaktionale Mails (Zahlung, Storno, Erstattung, Auszahlung, Änderungen an der Fahrt) gehen immer raus. '
  'Liste: OPTIONAL_MAIL_LABELS in supabase/functions/_shared/account.ts.';
COMMENT ON COLUMN public.profiles.deleted_at IS
  'Konto gelöscht (account-delete): Name, E-Mail und Nummer entfernt, Login gesperrt.';
COMMENT ON COLUMN public.profiles.phone IS
  'Optionale Handynummer in E.164 (+49…). Nur über get_my_account() / get_ride_phones() lesbar.';

-- 2. Handynummern normalisieren -------------------------------------------------
--    Gleiche Regeln wie normalizePhone() in supabase/functions/_shared/account.ts.
CREATE OR REPLACE FUNCTION public.normalize_phone_e164(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  s text;
BEGIN
  IF p_raw IS NULL THEN
    RETURN NULL;
  END IF;
  s := regexp_replace(normalize(p_raw, NFKC), '^\s+|\s+$', '', 'g');
  IF s = '' OR length(s) > 40 THEN
    RETURN NULL;
  END IF;
  s := replace(s, '(0)', '');
  s := regexp_replace(s, '[[:space:]./()-]', '', 'g');
  IF left(s, 2) = '00' THEN
    s := '+' || substr(s, 3);
  ELSIF left(s, 1) = '0' THEN
    s := '+49' || substr(s, 2);
  END IF;
  IF s !~ '^\+[0-9]+$' THEN
    RETURN NULL;
  END IF;
  IF left(s, 4) = '+490' THEN
    s := '+49' || substr(s, 5);
  END IF;
  IF s ~ '^\+[1-9][0-9]{7,14}$' THEN
    RETURN s;
  END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN
  -- Nie werfen: der Signup-Trigger darf an einer Nummer nicht scheitern.
  RETURN NULL;
END;
$$;

-- Absichtlich KEIN SECURITY DEFINER: current_user ist die Rolle der Anfrage.
CREATE OR REPLACE FUNCTION public.profiles_normalize_phone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  normalized text;
BEGIN
  IF NEW.phone IS NULL OR btrim(NEW.phone) = '' THEN
    NEW.phone := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.phone IS NOT DISTINCT FROM OLD.phone THEN
    RETURN NEW;
  END IF;
  normalized := public.normalize_phone_e164(NEW.phone);
  IF normalized IS NULL AND current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'invalid_phone'
      USING ERRCODE = '22023',
            HINT = 'Handynummer z. B. als 0171 1234567 oder +49 171 1234567 angeben.';
  END IF;
  NEW.phone := normalized;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_normalize_phone ON public.profiles;
CREATE TRIGGER profiles_normalize_phone
  BEFORE INSERT OR UPDATE OF phone ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_normalize_phone();

-- Bestand: nur umschreiben, was sich sicher normalisieren lässt.
UPDATE public.profiles
SET phone = public.normalize_phone_e164(phone)
WHERE phone IS NOT NULL
  AND public.normalize_phone_e164(phone) IS NOT NULL
  AND public.normalize_phone_e164(phone) <> phone;

-- 3. Spaltenrechte -----------------------------------------------------------------
--    REVOKE auf Tabellenebene entfernt auch vorhandene Spalten-Grants; danach
--    werden die unkritischen Spalten explizit wieder freigegeben (wie in
--    20261210130100_flight_privacy für memberships).
REVOKE SELECT ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  user_id,
  full_name,
  terms_accepted_at,
  stripe_connect_onboarding_complete,
  blocked_at,
  is_admin,
  created_at,
  updated_at
) ON public.profiles TO authenticated;

-- Schreiben: unverändert full_name, phone, terms_accepted_at; neu reminder_emails.
REVOKE UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT UPDATE (full_name, phone, terms_accepted_at, reminder_emails)
  ON public.profiles TO authenticated;

-- Hinweis auf Spalten, die hier weder freigegeben noch bewusst privat sind
-- (z. B. aus einer parallel entstandenen Migration): Clients können sie nicht
-- lesen, bis jemand entscheidet.
DO $$
DECLARE
  unplanned text;
BEGIN
  SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) INTO unplanned
  FROM pg_attribute a
  WHERE a.attrelid = 'public.profiles'::regclass
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND a.attname NOT IN (
      -- für Clients lesbar (s. o.)
      'id', 'user_id', 'full_name', 'terms_accepted_at', 'stripe_connect_onboarding_complete',
      'blocked_at', 'is_admin', 'created_at', 'updated_at',
      -- nur über get_my_account() / get_ride_phones() / service_role
      'email', 'phone', 'stripe_customer_id', 'stripe_connect_account_id',
      'reminder_emails', 'deleted_at'
    );
  IF unplanned IS NOT NULL THEN
    RAISE NOTICE 'profiles: für Clients nicht lesbar (kein GRANT SELECT): %', unplanned;
  END IF;
END $$;

-- 4. Nummern der Gruppe -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_ride_phones(p_group uuid)
RETURNS TABLE (
  user_id uuid,
  role text,
  phone text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.user_id, m.role, p.phone
  FROM public.ride_groups g
  JOIN public.memberships m
    ON m.ride_group_id = g.id
   AND m.status = 'active'
  JOIN public.profiles p
    ON p.user_id = m.user_id
  WHERE g.id = p_group
    AND auth.uid() IS NOT NULL
    AND m.user_id <> auth.uid()
    AND g.status <> 'cancelled'
    AND now() >= g.departure_at - interval '24 hours'
    AND now() <= g.departure_at + interval '6 hours'
    AND p.deleted_at IS NULL
    AND p.phone ~ '^\+[1-9][0-9]{7,14}$'
    -- Die anfragende Person ist selbst bestätigtes Mitglied (die Initiator:in
    -- hat immer eine aktive Mitgliedschaft; wer als Initiator:in abgesagt hat,
    -- nicht mehr).
    AND EXISTS (
      SELECT 1 FROM public.memberships me
      WHERE me.ride_group_id = g.id
        AND me.user_id = auth.uid()
        AND me.status = 'active'
    )
  ORDER BY (m.role = 'initiator') DESC, m.joined_at;
$$;

REVOKE ALL ON FUNCTION public.get_ride_phones(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ride_phones(uuid) TO authenticated, service_role;

-- 5. Eigenes Konto ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_account()
RETURNS TABLE (
  user_id uuid,
  full_name text,
  email text,
  phone text,
  reminder_emails boolean,
  terms_accepted_at timestamptz,
  created_at timestamptz,
  has_payment_customer boolean,
  has_connect_account boolean,
  connect_onboarding_complete boolean,
  initiated_rides integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.user_id,
         p.full_name,
         p.email,
         p.phone,
         p.reminder_emails,
         p.terms_accepted_at,
         p.created_at,
         p.stripe_customer_id IS NOT NULL,
         p.stripe_connect_account_id IS NOT NULL,
         p.stripe_connect_onboarding_complete,
         (SELECT count(*)::integer FROM public.ride_groups g WHERE g.initiator_id = p.user_id)
  FROM public.profiles p
  WHERE p.user_id = auth.uid()
    AND auth.uid() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_my_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_account() TO authenticated, service_role;

-- 6. E-Mail-Wechsel mit zwei Codes --------------------------------------------------
--    old_email: die Login-Adresse beim Start. Ist sie beim Bestätigen eine
--    andere, gilt die Anfrage als abgelaufen.
CREATE TABLE IF NOT EXISTS public.email_change_requests (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  old_email text NOT NULL,
  new_email text NOT NULL,
  new_code_hash text NOT NULL,
  old_code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.email_change_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_change_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_change_requests TO service_role;

-- Prüft BEIDE Codes zusammen unter Zeilensperre; jeder Versuch mit mindestens
-- einem falschen Code zählt. Antwort (jsonb):
--   {status: 'ok', new_email}             beide Codes stimmen; Anfrage verbraucht
--   {status: 'invalid', new_ok, old_ok}   mindestens ein Code falsch, Versuch gezählt
--   {status: 'locked'}                    zu viele falsche Versuche, Anfrage gelöscht
--   {status: 'expired'}                   abgelaufen oder Login-Adresse inzwischen
--                                         eine andere, Anfrage gelöscht
--   {status: 'none'}                      keine offene Anfrage
CREATE OR REPLACE FUNCTION public.consume_email_change_code(
  p_user uuid,
  p_old_email text,
  p_new_code_hash text,
  p_old_code_hash text,
  p_max_attempts integer DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r public.email_change_requests%ROWTYPE;
  new_ok boolean;
  old_ok boolean;
BEGIN
  SELECT * INTO r FROM public.email_change_requests WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;
  IF r.expires_at <= now() OR lower(r.old_email) IS DISTINCT FROM lower(p_old_email) THEN
    DELETE FROM public.email_change_requests WHERE user_id = p_user;
    RETURN jsonb_build_object('status', 'expired');
  END IF;
  new_ok := p_new_code_hash IS NOT NULL AND r.new_code_hash = p_new_code_hash;
  old_ok := p_old_code_hash IS NOT NULL AND r.old_code_hash = p_old_code_hash;
  IF new_ok AND old_ok THEN
    DELETE FROM public.email_change_requests WHERE user_id = p_user;
    RETURN jsonb_build_object('status', 'ok', 'new_email', r.new_email);
  END IF;
  IF r.attempts + 1 >= p_max_attempts THEN
    DELETE FROM public.email_change_requests WHERE user_id = p_user;
    RETURN jsonb_build_object('status', 'locked');
  END IF;
  UPDATE public.email_change_requests SET attempts = attempts + 1 WHERE user_id = p_user;
  RETURN jsonb_build_object('status', 'invalid', 'new_ok', new_ok, 'old_ok', old_ok);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.consume_email_change_code(uuid, text, text, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_email_change_code(uuid, text, text, text, integer) TO service_role;

-- Ein neues Passwort (Mein Konto, /reset-password, Admin) verwirft eine offene
-- Anfrage: wer das Passwort aus Sorge ändert, beendet damit auch einen
-- angefangenen Adresswechsel.
CREATE OR REPLACE FUNCTION public.drop_email_change_on_password_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password THEN
    DELETE FROM public.email_change_requests WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.drop_email_change_on_password_change() FROM PUBLIC, anon, authenticated;

-- Wie on_auth_user_created ein Trigger auf auth.users. Falls das Projekt das
-- nicht (mehr) erlaubt, bricht die Migration nicht ab: account-password
-- verwirft die Anfrage zusätzlich selbst.
DO $$
BEGIN
  DROP TRIGGER IF EXISTS on_auth_password_changed ON auth.users;
  CREATE TRIGGER on_auth_password_changed
    AFTER UPDATE OF encrypted_password ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.drop_email_change_on_password_change();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'Trigger on_auth_password_changed nicht angelegt: %', SQLERRM;
END $$;

-- 7. Anonymisieren (Konto löschen) --------------------------------------------------
--    Behalten: memberships, payments, transfers, disputes, strikes, ride_groups
--    (Buchhaltung, Aufbewahrungspflicht). Keine dieser Tabellen hat einen
--    Fremdschlüssel auf auth.users oder profiles; profiles.user_id hat
--    ON DELETE CASCADE auf auth.users. Darum wird der Auth-Nutzer NICHT
--    gelöscht (das löschte die Profilzeile mit den Stripe-IDs), sondern
--    gesperrt (account-delete: ban + Platzhalter-Adresse).
CREATE OR REPLACE FUNCTION public.anonymize_account(p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  addresses text[];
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

  -- Versandprotokoll: Adresse durch den Platzhalter ersetzen (wie
  -- deletedAccountEmail in _shared/account.ts). Die Bestätigung der Löschung
  -- wird schon unter dem Platzhalter protokolliert (enqueueEmail logAs).
  IF coalesce(array_length(addresses, 1), 0) > 0 THEN
    UPDATE public.email_send_log
    SET recipient_email = 'geloescht-' || lower(p_user::text) || '@taxi-teilen.de'
    WHERE lower(recipient_email) = ANY (addresses);
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.anonymize_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.anonymize_account(uuid) TO service_role;

-- 8. Handynummern aus den Auth-Metadaten ----------------------------------------------
--    Die Nummer steht im Profil (normalisiert). Die Kopie aus älteren
--    Registrierungen in raw_user_meta_data fällt weg; ab dem nächsten
--    Token-Refresh steht sie auch nicht mehr im Access-Token.
DO $$
BEGIN
  UPDATE auth.users
  SET raw_user_meta_data = raw_user_meta_data - 'phone'
  WHERE raw_user_meta_data ? 'phone';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'Handynummern in auth.users.raw_user_meta_data nicht entfernt: %', SQLERRM;
END $$;

-- normalize_phone_e164 bleibt für authenticated ausführbar: der Trigger läuft
-- mit der Rolle der Anfrage. Die Funktion ist rein (kein Tabellenzugriff).
REVOKE ALL ON FUNCTION public.normalize_phone_e164(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.normalize_phone_e164(text) TO authenticated, service_role;
