-- ============================================================================
-- Dispute-Integrität
--
-- 1. disputes.source: wer den Fall eröffnet hat. stripe-webhook legt bei
--    Kartenrückbuchungen und Teilerstattungen aus dem Stripe-Dashboard selbst
--    Disputes an, mit raised_by = dem betroffenen Mitfahrer. Bisher zählte
--    open-dispute diese als "seine" offene Meldung — der Mitfahrer konnte dann
--    kein eigenes Problem mehr melden (dispute_already_open). Ab jetzt zählen
--    für "eine offene Meldung pro Person" nur source = 'user'.
--    Bestandszeilen werden über die (unveränderten) Reason-Präfixe des
--    Webhooks zugeordnet; resolve-dispute erkennt sie weiterhin am Präfix.
-- 2. Eindeutigkeit statt Check-then-insert:
--    - höchstens EINE offene Nutzer-Meldung pro (Fahrt, Melder);
--      open-dispute übersetzt die Unique-Verletzung (23505) in
--      dispute_already_open.
--    - höchstens EIN no_show_initiator-Strike pro (Nutzer, Fahrt) (P7).
--      Strikes ohne Fahrt (ride_group_id NULL nach Löschung der Fahrt) sind
--      ausgenommen: NULL-Werte gelten im Unique-Index als verschieden.
--    Gibt es bereits Duplikate, bricht die Migration mit einer Liste ab, statt
--    still Daten zu löschen: ein doppelter Strike kann eine Sperre
--    (profiles.blocked_at) ausgelöst haben, und eine Meldung verschwindet nicht
--    ungesehen aus der Admin-Liste. Beides entscheidet ein Mensch.
-- 3. mark-no-show verschickt no_show_marked genau einmal pro Mitgliedschaft
--    (Marker 'no_show_marked:<membership id>' in ride_group_events, wie bei den
--    Flug-Alerts). Für bereits markierte No-Shows wurde die Mail schon vom
--    alten Code verschickt → Marker nachtragen.
--
-- Idempotent. Läuft gefahrlos, während noch der alte Function-Code aktiv ist:
-- der alte stripe-webhook setzt source nicht — der Default 'user' hält seine
-- Inserts gültig, und der Trigger aus 1a ordnet sie beim Insert über den
-- Reason-Präfix richtig zu (sonst würden sie als Meldung des Mitfahrers zählen
-- bzw. am neuen Unique-Index scheitern, wenn der Mitfahrer schon selbst eine
-- offene Meldung hat).
-- Reihenfolge beim Ausrollen: erst diese Migration, dann die Functions
-- (die neuen Functions lesen/schreiben disputes.source). Nach dem Deploy von
-- mark-no-show Abschnitt 3 einmal erneut ausführen (siehe dort).
-- ============================================================================

-- 1a. Spalte ------------------------------------------------------------------
ALTER TABLE public.disputes
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'user'
    CONSTRAINT disputes_source_check
    CHECK (source IN ('user', 'stripe_chargeback', 'stripe_partial_refund'));

COMMENT ON COLUMN public.disputes.source IS
  'Wer den Fall eröffnet hat: user (open-dispute), stripe_chargeback / stripe_partial_refund (stripe-webhook). '
  'raised_by ist bei Stripe-Fällen der betroffene Mitfahrer, nicht der Melder.';

-- Übergang: der alte stripe-webhook legt seine Disputes ohne source an. Der
-- Trigger ordnet sie beim Insert über dieselben Präfixe zu wie 1b — BEFORE
-- INSERT, also vor der Prüfung des Unique-Index aus 2a. Mit dem neuen Code
-- greift er nie: stripe-webhook setzt source selbst, und open-dispute stellt
-- Nutzertexten mit diesen Präfixen 'Meldung: ' voran.
CREATE OR REPLACE FUNCTION public.disputes_classify_source()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.source = 'user' THEN
    IF starts_with(NEW.reason, 'Stripe chargeback (') THEN
      NEW.source := 'stripe_chargeback';
    ELSIF starts_with(NEW.reason, 'Stripe-Teilerstattung (') THEN
      NEW.source := 'stripe_partial_refund';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS disputes_classify_source ON public.disputes;
CREATE TRIGGER disputes_classify_source
  BEFORE INSERT ON public.disputes
  FOR EACH ROW EXECUTE FUNCTION public.disputes_classify_source();

-- 1b. Bestand zuordnen (Präfixe wie in stripe-webhook / resolve-dispute).
UPDATE public.disputes
SET source = 'stripe_chargeback'
WHERE source = 'user'
  AND starts_with(reason, 'Stripe chargeback (');

UPDATE public.disputes
SET source = 'stripe_partial_refund'
WHERE source = 'user'
  AND starts_with(reason, 'Stripe-Teilerstattung (');

-- 2a. Eine offene Nutzer-Meldung pro (Fahrt, Melder) --------------------------
--     Prüfung und Index in EINEM Statement unter Schreibsperre: zwischen
--     Duplikat-Prüfung und Index-Bau kann kein neuer Report entstehen, auch
--     wenn das Migrationswerkzeug keine Transaktion um die Datei legt.
DO $$
DECLARE
  duplicates text;
BEGIN
  IF to_regclass('public.idx_disputes_one_open_user_report') IS NOT NULL THEN
    RETURN;
  END IF;

  LOCK TABLE public.disputes IN SHARE ROW EXCLUSIVE MODE;

  SELECT string_agg(
           format('ride_group_id=%s raised_by=%s disputes(alt→neu)=%s', d.ride_group_id, d.raised_by, d.ids),
           E'\n')
  INTO duplicates
  FROM (
    SELECT ride_group_id, raised_by, string_agg(id::text, ', ' ORDER BY created_at, id) AS ids
    FROM public.disputes
    WHERE status = 'open' AND source = 'user'
    GROUP BY ride_group_id, raised_by
    HAVING count(*) > 1
  ) d;

  IF duplicates IS NOT NULL THEN
    RAISE EXCEPTION 'dispute_integrity: mehrere offene Nutzer-Meldungen derselben Person zur selben Fahrt — Migration abgebrochen, Index nicht angelegt.'
      USING DETAIL = duplicates,
            HINT = 'Pro Zeile alle bis auf die älteste Meldung von Hand schließen, z. B. '
                   'UPDATE public.disputes SET status = ''resolved_payout'', resolution_note = ''Duplikat von <älteste id>'', resolved_at = now() '
                   'WHERE id IN (<neuere ids>); — die verbleibende offene Meldung hält die Auszahlung weiter an. '
                   'Den Text der geschlossenen Meldungen vorher im Admin-Tool lesen. Danach die Migration erneut ausführen.';
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS idx_disputes_one_open_user_report
    ON public.disputes (ride_group_id, raised_by)
    WHERE status = 'open' AND source = 'user';
END $$;

-- 2b. Höchstens ein no_show_initiator-Strike pro (Nutzer, Fahrt) -------------
DO $$
DECLARE
  duplicates text;
BEGIN
  IF to_regclass('public.idx_strikes_one_no_show_per_ride') IS NOT NULL THEN
    RETURN;
  END IF;

  LOCK TABLE public.strikes IN SHARE ROW EXCLUSIVE MODE;

  SELECT string_agg(
           format('user_id=%s ride_group_id=%s strikes(alt→neu)=%s', s.user_id, s.ride_group_id, s.ids),
           E'\n')
  INTO duplicates
  FROM (
    SELECT user_id, ride_group_id, string_agg(id::text, ', ' ORDER BY created_at, id) AS ids
    FROM public.strikes
    WHERE reason = 'no_show_initiator' AND ride_group_id IS NOT NULL
    GROUP BY user_id, ride_group_id
    HAVING count(*) > 1
  ) s;

  IF duplicates IS NOT NULL THEN
    RAISE EXCEPTION 'dispute_integrity: doppelte no_show_initiator-Strikes für dieselbe Fahrt — Migration abgebrochen, Index nicht angelegt.'
      USING DETAIL = duplicates,
            HINT = 'Pro Zeile alle bis auf den ältesten Strike löschen (DELETE FROM public.strikes WHERE id IN (<neuere ids>)). '
                   'Danach profiles.blocked_at der Betroffenen prüfen: eine Sperre, die erst durch den doppelten Strike '
                   'ausgelöst wurde (jetzt < 3 Strikes), von Hand aufheben. Dann die Migration erneut ausführen.';
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS idx_strikes_one_no_show_per_ride
    ON public.strikes (user_id, ride_group_id)
    WHERE reason = 'no_show_initiator';
END $$;

-- 3. no_show_marked-Mails der bestehenden No-Shows als verschickt markieren ---
--    Idempotent. Nach dem Deploy des neuen mark-no-show einmal erneut
--    ausführen: No-Shows, die der alte Code zwischen Migration und Deploy noch
--    markiert (und gemailt) hat, haben sonst keinen Marker, und ein erneuter
--    Aufruf von mark-no-show für denselben Mitfahrer würde ein zweites Mal mailen.
INSERT INTO public.ride_group_events (ride_group_id, event)
SELECT m.ride_group_id, 'no_show_marked:' || m.id::text
FROM public.memberships m
WHERE m.status = 'no_show'
ON CONFLICT (ride_group_id, event) DO NOTHING;
