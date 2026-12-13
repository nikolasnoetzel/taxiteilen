-- Auth-Härtung für auth-signup / auth-recover (Review-Befunde #0, #1, #3).
-- Idempotent; berührt keine bestehenden Daten außer dem Aufräumen
-- abgelaufener Drossel-Zeilen.
--
-- 1. auth_rate_limits + claim_auth_rate: Zähler mit festem Zeitfenster
--    (N Anfragen je Schlüssel und Fenster) für IP-, Adress- und globale Limits.
-- 2. release_auth_email_slot: gibt den 60-s-Adress-Slot wieder frei, wenn
--    Konto-Anlage oder Mailversand gescheitert ist (kein stilles "ok").
-- 3. auth_signup_account_state: liefert für auth-signup, ob eine Adresse
--    schon ein Konto hat und ob es bestätigt ist (nur service_role).
-- 4. refresh_pending_signup_profile: überschreibt Name/Telefon/AGB-Zeitpunkt
--    eines noch UNBESTÄTIGTEN Kontos mit den Daten der neuesten Registrierung
--    (handle_new_user feuert nur bei INSERT).

-- 1. Fenster-Zähler ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.auth_rate_limits (
  key text NOT NULL,
  purpose text NOT NULL,
  window_start timestamptz NOT NULL DEFAULT now(),
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, purpose)
);
ALTER TABLE public.auth_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auth_rate_limits FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS auth_rate_limits_window_start_idx
  ON public.auth_rate_limits (window_start);
CREATE INDEX IF NOT EXISTS auth_email_throttle_last_sent_at_idx
  ON public.auth_email_throttle (last_sent_at);

-- Zählt jeden Versuch (auch abgelehnte) und liefert true, solange im aktuellen
-- Fenster höchstens p_max Versuche liegen.
CREATE OR REPLACE FUNCTION public.claim_auth_rate(p_key text, p_purpose text, p_window_seconds integer, p_max integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hits integer;
BEGIN
  INSERT INTO public.auth_rate_limits AS t (key, purpose, window_start, hits)
  VALUES (lower(p_key), p_purpose, now(), 1)
  ON CONFLICT (key, purpose) DO UPDATE
    SET window_start = CASE WHEN t.window_start < now() - make_interval(secs => p_window_seconds)
                            THEN now() ELSE t.window_start END,
        hits = CASE WHEN t.window_start < now() - make_interval(secs => p_window_seconds)
                    THEN 1 ELSE t.hits + 1 END
  RETURNING hits INTO v_hits;

  -- Gelegentlich aufräumen, damit beide Drossel-Tabellen nicht unbegrenzt
  -- wachsen (alle Fenster sind <= 1 Stunde).
  IF random() < 0.02 THEN
    DELETE FROM public.auth_rate_limits WHERE window_start < now() - interval '1 day';
    DELETE FROM public.auth_email_throttle WHERE last_sent_at < now() - interval '1 day';
  END IF;

  RETURN v_hits <= p_max;
END;
$$;

-- 2. Adress-Slot freigeben ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.release_auth_email_slot(p_key text, p_purpose text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.auth_email_throttle WHERE email = lower(p_key) AND purpose = p_purpose;
$$;

-- 3. Kontostatus einer Adresse (gleiche Suche wie GoTrue: LOWER(email), kein SSO) -
--    signup_link_pending: es gibt einen offenen Signup-Bestätigungslink (der
--    das beim Registrieren gesetzte Passwort aktivieren würde). GoTrue leert
--    confirmation_token bei Bestätigung und bei jeder Passwortänderung.
--    DROP vorab, weil sich der Rückgabetyp gegenüber früheren Entwürfen
--    geändert haben kann (CREATE OR REPLACE darf ihn nicht ändern).
DROP FUNCTION IF EXISTS public.auth_signup_account_state(text);
CREATE FUNCTION public.auth_signup_account_state(p_email text)
RETURNS TABLE (user_id uuid, confirmed boolean, signup_link_pending boolean)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT u.id,
         u.email_confirmed_at IS NOT NULL,
         coalesce(u.confirmation_token, '') <> ''
  FROM auth.users u
  WHERE lower(u.email) = lower(p_email)
    AND u.is_sso_user = false
  ORDER BY u.created_at DESC
  LIMIT 1;
$$;

-- 4. Profil einer unbestätigten Registrierung auffrischen --------------------------
CREATE OR REPLACE FUNCTION public.refresh_pending_signup_profile(
  p_user_id uuid,
  p_full_name text,
  p_phone text,
  p_terms_accepted_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows integer;
BEGIN
  INSERT INTO public.profiles (user_id, full_name, email, phone, terms_accepted_at)
  SELECT u.id, left(coalesce(p_full_name, ''), 120), u.email, left(nullif(p_phone, ''), 40), p_terms_accepted_at
  FROM auth.users u
  WHERE u.id = p_user_id
    AND u.email_confirmed_at IS NULL
  ON CONFLICT (user_id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        phone = EXCLUDED.phone,
        terms_accepted_at = EXCLUDED.terms_accepted_at;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_auth_rate(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_auth_email_slot(text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.auth_signup_account_state(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.refresh_pending_signup_profile(uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_auth_rate(text, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_auth_email_slot(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.auth_signup_account_state(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.refresh_pending_signup_profile(uuid, text, text, timestamptz) TO service_role;
