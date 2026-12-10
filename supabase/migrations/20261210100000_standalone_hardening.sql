-- ============================================================================
-- Standalone-Betrieb (eigenes Supabase-Projekt statt Lovable Cloud)
--
-- 1. SECURITY-DEFINER-RPCs absichern. Supabase vergibt per Default-Privileges
--    EXECUTE an anon/authenticated — ein REVOKE ... FROM PUBLIC (wie in den
--    älteren Migrationen) hebt diese expliziten Grants NICHT auf. Ohne diesen
--    Block könnte jeder anonyme Besucher per PostgREST-RPC E-Mails in unserem
--    Namen verschicken (enqueue_email), Queues mitlesen (read_email_batch),
--    fremde Sitzplätze reservieren (reserve_membership) oder Crons auslösen.
-- 2. Mitgliedschafts-Helfer nur noch für den eigenen Nutzer auswertbar
--    (vorher ließ sich per RPC fremde Gruppenzugehörigkeit abfragen).
-- 3. Secret-Ablage: Edge Functions lesen Schlüssel aus Supabase Vault über
--    get_app_secrets() — nur service_role darf das aufrufen.
-- 4. Flugverspätungs-Alerts: Flugdaten pro Mitgliedschaft + Cron.
-- 5. Drossel für selbst versendete Auth-Mails (Signup/Recovery).
-- 6. Robuster Signup-Trigger (ungültiger terms_accepted_at bricht nicht ab).
-- ============================================================================

-- 1. Interne RPCs: nur service_role ---------------------------------------------
REVOKE EXECUTE ON FUNCTION public.enqueue_email(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.read_email_batch(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.delete_email(text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.move_to_dlq(text, text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reserve_membership(uuid, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.invoke_edge_function(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_email(text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.read_email_batch(text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_email(text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.move_to_dlq(text, text, bigint, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_membership(uuid, uuid, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.invoke_edge_function(text) TO service_role;

-- 2. RLS-Helfer: nur über den eigenen Nutzer auskunftsfähig ---------------------
--    (Policies übergeben ohnehin auth.uid(); service_role umgeht RLS.)
CREATE OR REPLACE FUNCTION public.is_group_member(p_group uuid, p_user uuid)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
  SELECT p_user = auth.uid() AND EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.ride_group_id = p_group
      AND m.user_id = p_user
      AND m.status IN ('pending_payment', 'active')
  );
$$;

CREATE OR REPLACE FUNCTION public.has_group_history(p_group uuid, p_user uuid)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
  SELECT p_user = auth.uid() AND EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.ride_group_id = p_group
      AND m.user_id = p_user
  );
$$;

-- 3. Secrets aus Vault (Namen mit Präfix 'taxiteilen.') -------------------------
CREATE OR REPLACE FUNCTION public.get_app_secrets(p_names text[])
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, vault
AS $$
  SELECT coalesce(jsonb_object_agg(substring(name from 12), decrypted_secret), '{}'::jsonb)
  FROM vault.decrypted_secrets
  WHERE name = ANY (SELECT 'taxiteilen.' || n FROM unnest(p_names) AS n);
$$;
REVOKE EXECUTE ON FUNCTION public.get_app_secrets(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_secrets(text[]) TO service_role;

-- Setzt/ersetzt einen Secret (nur für Deploy/Admin über die SQL-Konsole)
CREATE OR REPLACE FUNCTION public.set_app_secret(p_name text, p_value text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, vault
AS $$
DECLARE existing uuid;
BEGIN
  SELECT id INTO existing FROM vault.secrets WHERE name = 'taxiteilen.' || p_name;
  IF existing IS NULL THEN
    PERFORM vault.create_secret(p_value, 'taxiteilen.' || p_name);
  ELSE
    PERFORM vault.update_secret(existing, p_value);
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.set_app_secret(text, text) FROM PUBLIC, anon, authenticated, service_role;

-- 4. Flugverspätungs-Alerts ----------------------------------------------------
ALTER TABLE public.memberships
  ADD COLUMN IF NOT EXISTS flight_number text,
  ADD COLUMN IF NOT EXISTS flight_scheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS flight_estimated_at timestamptz,
  ADD COLUMN IF NOT EXISTS flight_status text,
  ADD COLUMN IF NOT EXISTS flight_checked_at timestamptz;

ALTER TABLE public.memberships
  DROP CONSTRAINT IF EXISTS memberships_flight_number_format;
ALTER TABLE public.memberships
  ADD CONSTRAINT memberships_flight_number_format
  CHECK (flight_number IS NULL OR flight_number ~ '^[A-Z0-9]{2,3}[0-9]{1,4}[A-Z]?$');

DO $$ BEGIN
  PERFORM cron.schedule('taxiteilen-flight-status', '*/15 * * * *',
    $cmd$SELECT public.invoke_edge_function('cron-flight-status')$cmd$);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'cron scheduling skipped: %', SQLERRM;
END $$;

-- 5. Drossel für Auth-Mails (eine Mail pro Adresse und Zweck je 60 s) ------------
CREATE TABLE IF NOT EXISTS public.auth_email_throttle (
  email text NOT NULL,
  purpose text NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email, purpose)
);
ALTER TABLE public.auth_email_throttle ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role manages auth throttle" ON public.auth_email_throttle
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

-- 6. Signup-Trigger: ungültige Metadaten führen nicht mehr zum Abbruch -----------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE accepted timestamptz;
BEGIN
  BEGIN
    accepted := nullif(NEW.raw_user_meta_data->>'terms_accepted_at', '')::timestamptz;
  EXCEPTION WHEN others THEN
    accepted := NULL;
  END;
  INSERT INTO public.profiles (user_id, full_name, email, phone, terms_accepted_at)
  VALUES (
    NEW.id,
    left(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', ''), 120),
    NEW.email,
    left(NULLIF(NEW.raw_user_meta_data->>'phone', ''), 40),
    accepted
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
