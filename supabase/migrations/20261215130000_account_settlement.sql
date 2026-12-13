-- ============================================================================
-- Konto löschen und Beleg-Abrechnung (nach dem Merge mit "Mein Konto")
--
-- anonymize_account (20261213100000_account.sql, live angewendet) kannte die
-- Tabellen der Beleg-Abrechnung noch nicht. Diese Migration ersetzt die
-- Funktion; alles, was sie bisher tat, bleibt unverändert. Neu:
--
-- 1. Freitexte der Abrechnung: der Text eigener Meldungen
--    (receipt_objections.note) und eigene Stellungnahmen als Initiator
--    (receipt_objections.initiator_response) werden geleert. Codes, Beträge,
--    Antworten (rider_attestations) und die Zahlungsmerkmale zum
--    Missbrauchsschutz (payment_signals, profile_settlement_private) bleiben
--    ohne Namen und Kontaktdaten; ihre Frist entscheiden Steuerberater und
--    Inhaber (docs/settlement.md, Abschnitt 5). Belegfotos, Taxinummern und
--    Prüfnotizen löscht cron-receipt-retention mit der Frist der Fahrt.
-- 2. Mail-Warteschlangen: Mails an die alte Adresse, die beim Löschen noch in
--    pgmq warten, bekommen log_recipient = Platzhalter (process-email-queue
--    protokolliert dann den Platzhalter, nicht die Adresse). In den
--    Dead-Letter-Queues, aus denen nichts mehr verschickt wird, werden
--    Empfänger und Inhalt (html, text) ersetzt bzw. entfernt.
--    Die Bestätigung der Löschung (account_deleted) hat log_recipient schon
--    und bleibt, wie sie ist. Fehlt eine Queue-Tabelle oder das Recht darauf,
--    warnt die Funktion nur: die Löschung selbst darf daran nicht scheitern.
--
-- Wiederholbar (CREATE OR REPLACE). Ohne Beleg-Fahrten (Schalter aus) sind die
-- neuen Schritte leer; für Festpreis-Fahrten ändert sich nur die Maskierung
-- wartender Mails.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.anonymize_account(p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  addresses text[];
  placeholder text := 'geloescht-' || lower(p_user::text) || '@taxi-teilen.de';
  queue text;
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

  -- Beleg-Abrechnung: eigene Freitexte (Meldung, Stellungnahme als Initiator)
  UPDATE public.receipt_objections
  SET note = NULL
  WHERE user_id = p_user AND note IS NOT NULL;

  UPDATE public.receipt_objections o
  SET initiator_response = NULL
  FROM public.ride_groups g
  WHERE g.id = o.ride_group_id
    AND g.initiator_id = p_user
    AND o.initiator_response IS NOT NULL;

  -- Versandprotokoll: Adresse durch den Platzhalter ersetzen (wie
  -- deletedAccountEmail in _shared/account.ts). Die Bestätigung der Löschung
  -- wird schon unter dem Platzhalter protokolliert (enqueueEmail logAs).
  IF coalesce(array_length(addresses, 1), 0) > 0 THEN
    UPDATE public.email_send_log
    SET recipient_email = placeholder
    WHERE lower(recipient_email) = ANY (addresses);

    -- Noch wartende Mails (pgmq-Tabellen q_<queue> und q_<queue>_dlq)
    FOREACH queue IN ARRAY ARRAY['transactional_emails', 'auth_emails'] LOOP
      BEGIN
        IF to_regclass('pgmq.' || quote_ident('q_' || queue)) IS NOT NULL THEN
          EXECUTE format(
            'UPDATE pgmq.%I SET message = message || jsonb_build_object(%L, $1) '
            || 'WHERE lower(message->>%L) = ANY ($2) AND NOT (message ? %L)',
            'q_' || queue, 'log_recipient', 'to', 'log_recipient')
          USING placeholder, addresses;
        END IF;
        IF to_regclass('pgmq.' || quote_ident('q_' || queue || '_dlq')) IS NOT NULL THEN
          EXECUTE format(
            'UPDATE pgmq.%I SET message = (message - %L - %L) || jsonb_build_object(%L, $1, %L, $1) '
            || 'WHERE lower(message->>%L) = ANY ($2)',
            'q_' || queue || '_dlq', 'html', 'text', 'to', 'log_recipient', 'to')
          USING placeholder, addresses;
        END IF;
      EXCEPTION WHEN insufficient_privilege OR undefined_table OR undefined_column THEN
        RAISE WARNING 'anonymize_account: Warteschlange % nicht maskiert: %', queue, SQLERRM;
      END;
    END LOOP;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.anonymize_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.anonymize_account(uuid) TO service_role;
