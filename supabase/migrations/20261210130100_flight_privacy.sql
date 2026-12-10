-- ============================================================================
-- Flugdaten der Mitfahrer nicht mehr öffentlich lesbar
--
-- Problem: flight_number / flight_scheduled_at / flight_estimated_at /
-- flight_status / flight_checked_at liegen auf public.memberships. Die
-- SELECT-Policy "View memberships of visible groups" gibt (ohne TO-Klausel,
-- also auch für anon) jede Mitgliedschaft einer offenen/gesperrten Gruppe
-- frei — gebraucht für Platzzählung und Teilnehmerliste. Damit konnte jeder
-- mit dem öffentlichen anon-Key per REST (und per Realtime) die Flugnummern
-- und Landezeiten aller Mitfahrer abgreifen.
--
-- Fix:
-- 1. Spalten-Privilegien: anon/authenticated verlieren das Tabellen-SELECT
--    und bekommen SELECT nur auf die unkritischen Spalten zurück. (Ein
--    Tabellen-GRANT würde jeden Spalten-REVOKE überstimmen.) Realtime prüft
--    has_column_privilege und lässt die flight_*-Spalten ebenfalls weg.
--    service_role (Edge Functions) ist davon nicht betroffen.
-- 2. get_ride_flights(p_group): liefert Flugdaten einer Gruppe nur an aktive
--    Mitglieder (die Initiator:in ist immer aktives Mitglied) und jedem
--    Nutzer seine eigenen Zeilen. Eine reine Reservierung (pending_payment)
--    schaltet fremde Flugdaten NICHT frei.
-- 3. Dedup-Marker der Flug-Alerts enthalten jetzt die Flugnummer
--    (cron-flight-status) — bestehende Marker werden umgeschrieben, damit
--    nach dem Deploy kein bereits verschickter Alert erneut rausgeht.
--
-- Idempotent: kann mehrfach laufen.
-- ============================================================================

-- 0. Schutz: unbekannte Spalten nicht stillschweigend sperren/freigeben ---------
--    Hat memberships Spalten, die hier nicht vorgesehen sind (z. B. aus einer
--    parallel entstandenen Migration), bricht die Migration ab — dann bitte
--    entscheiden, ob Clients sie lesen dürfen, und die GRANT-Liste in
--    Abschnitt 1 ergänzen.
DO $$
DECLARE
  unexpected text;
BEGIN
  SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) INTO unexpected
  FROM pg_attribute a
  WHERE a.attrelid = 'public.memberships'::regclass
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND a.attname NOT IN (
      -- für Clients lesbar
      'id', 'ride_group_id', 'user_id', 'role', 'num_persons', 'status',
      'pending_expires_at', 'joined_at', 'cancelled_at',
      -- nur über get_ride_flights() / service_role
      'flight_number', 'flight_scheduled_at', 'flight_estimated_at',
      'flight_status', 'flight_checked_at'
    );
  IF unexpected IS NOT NULL THEN
    RAISE EXCEPTION 'public.memberships hat nicht eingeplante Spalten (%). Bitte in 20261210130000_flight_privacy.sql einordnen (GRANT-Liste oder privat).', unexpected;
  END IF;
END $$;

-- 1. Spalten-Privilegien ------------------------------------------------------
--    REVOKE auf Tabellenebene entfernt auch vorhandene Spalten-Grants; danach
--    werden die unkritischen Spalten explizit wieder freigegeben.
REVOKE SELECT ON public.memberships FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  ride_group_id,
  user_id,
  role,
  num_persons,
  status,
  pending_expires_at,
  joined_at,
  cancelled_at
) ON public.memberships TO anon, authenticated;

-- 2. Flugdaten nur für die Gruppe ---------------------------------------------
CREATE OR REPLACE FUNCTION public.get_ride_flights(p_group uuid)
RETURNS TABLE (
  membership_id uuid,
  flight_number text,
  flight_scheduled_at timestamptz,
  flight_estimated_at timestamptz,
  flight_status text,
  flight_checked_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.id, m.flight_number, m.flight_scheduled_at, m.flight_estimated_at,
         m.flight_status, m.flight_checked_at
  FROM public.memberships m
  WHERE m.ride_group_id = p_group
    AND m.flight_number IS NOT NULL
    AND auth.uid() IS NOT NULL
    AND (
      -- eigene Mitgliedschaften (egal welcher Status)
      m.user_id = auth.uid()
      -- Mitfahrende der Gruppe — nur für aktive Mitglieder (inkl. Initiator:in)
      OR (
        m.status IN ('pending_payment', 'active')
        AND EXISTS (
          SELECT 1 FROM public.memberships me
          WHERE me.ride_group_id = p_group
            AND me.user_id = auth.uid()
            AND me.status = 'active'
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.get_ride_flights(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ride_flights(uuid) TO authenticated, service_role;

-- 3. Alert-Marker auf das neue Schlüsselformat heben ----------------------------
--    alt: flight_cancelled:<membership>         neu: flight_cancelled:<membership>:<flug>
--    alt: flight_delay:<membership>:<stufe>     neu: flight_delay:<membership>:<flug>:<stufe>
--    (Zugeordnet wird die aktuell hinterlegte Flugnummer.)
UPDATE public.ride_group_events e
SET event = 'flight_cancelled:' || m.id::text || ':' || m.flight_number
FROM public.memberships m
WHERE e.ride_group_id = m.ride_group_id
  AND m.flight_number IS NOT NULL
  AND e.event = 'flight_cancelled:' || m.id::text
  -- Marker stammt (vermutlich) von "CanceledUncertain" — kein echter Ausfall;
  -- nicht übernehmen, sonst bliebe eine spätere echte Annullierung stumm.
  AND coalesce(m.flight_status, '') NOT IN ('canceleduncertain', 'uncertain')
  AND NOT EXISTS (
    SELECT 1 FROM public.ride_group_events n
    WHERE n.ride_group_id = e.ride_group_id
      AND n.event = 'flight_cancelled:' || m.id::text || ':' || m.flight_number
  );

UPDATE public.ride_group_events e
SET event = 'flight_delay:' || m.id::text || ':' || m.flight_number || ':' || split_part(e.event, ':', 3)
FROM public.memberships m
WHERE e.ride_group_id = m.ride_group_id
  AND m.flight_number IS NOT NULL
  AND e.event ~ ('^flight_delay:' || m.id::text || ':[0-9]+$')
  AND NOT EXISTS (
    SELECT 1 FROM public.ride_group_events n
    WHERE n.ride_group_id = e.ride_group_id
      AND n.event = 'flight_delay:' || m.id::text || ':' || m.flight_number || ':' || split_part(e.event, ':', 3)
  );
