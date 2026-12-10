-- ============================================================================
-- Flugüberwachung: ist sie überhaupt aktiv? (Review-Befund #14)
--
-- Ohne FLIGHT_API_KEY bricht cron-flight-status bei jedem Lauf sofort ab. Die
-- App hat trotzdem automatische Verspätungs-Mails versprochen und jeden Flug
-- dauerhaft als "wird beobachtet" angezeigt.
--
-- flight_monitoring_enabled() sagt dem Frontend nur, OB ein Schlüssel im Vault
-- liegt (Name 'taxiteilen.FLIGHT_API_KEY', nicht leer) — der Wert selbst
-- verlässt die Datenbank nie. Lesbar für anon und authenticated, damit die
-- Fahrtseite ihre Texte danach richten kann.
--
-- Hinweis: Edge Functions lesen FLIGHT_API_KEY zuerst aus den Function
-- Secrets (Deno env), dann aus dem Vault. Diese Funktion sieht nur den Vault.
-- Den Schlüssel daher im Vault ablegen (set_app_secret), nicht nur als
-- Function Secret.
--
-- Idempotent.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.flight_monitoring_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM vault.decrypted_secrets s
    WHERE s.name = 'taxiteilen.FLIGHT_API_KEY'
      AND coalesce(btrim(s.decrypted_secret), '') <> ''
  );
$$;

REVOKE ALL ON FUNCTION public.flight_monitoring_enabled() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flight_monitoring_enabled() TO anon, authenticated;
