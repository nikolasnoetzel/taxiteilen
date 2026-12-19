-- ============================================================================
-- Verwarnungen, Sperren und Moderation (AGB receipt-2, § 11 und § 12)
-- ============================================================================
-- * Verwarnungen (strikes) verfallen nach 12 Monaten und lassen sich mit
--   Begründung zurücknehmen. Gezählt werden nur nicht verfallene, nicht
--   zurückgenommene Verwarnungen (§ 12 Abs. 3); mit der dritten sperrt der
--   Trigger das Konto (§ 12 Abs. 4 Satz 1). Eine Belegfälschung sperrt wie
--   bisher sofort: sie trägt nur ein Mitarbeiter ein (§ 12 Abs. 4 Satz 2).
-- * sanction_events: Protokoll der Sperren, Aufhebungen, Rücknahmen,
--   Einspruchssperren und Moderationsentscheidungen (nur service_role).
-- * revoke_strike / lift_account_ban: Admin-Werkzeuge "Verwarnung
--   zurücknehmen" und "Sperre aufheben" (admin-moderation). Fällt mit einer
--   Rücknahme die Grundlage einer vom Trigger gesetzten Sperre weg, hebt
--   revoke_strike sie im selben Schritt auf (§ 12 Abs. 3 Satz 3).
-- * profile_settlement_private.objection_warning_sent_at: die Einspruchssperre
--   (§ 6 Abs. 7) setzt nur noch ein Admin, nach einer Warn-Mail.
-- * Gruppenchat (§ 11 Abs. 4 bis 7): Höchstlänge 1000 Zeichen, Meldungen
--   durch Mitglieder (chat_message_reports), Entfernen durch Admins
--   (remove_chat_message, Kopie für den Widerspruch in chat_message_removals).
--
-- * strikes.revoked_by (welcher Mitarbeiter zurückgenommen hat) lesen Nutzer
--   nicht: authenticated bekommt SELECT nur auf die übrigen Spalten.
-- * Konto gelöscht: auch die Freitexte der Mitarbeiter (Begründungen in
--   sanction_events, strikes, chat_message_reports, chat_message_removals)
--   werden geleert bzw. ersetzt.
--
-- Wiederholbar: Spalten, Tabellen und Indizes mit IF NOT EXISTS, Constraints
-- über pg_temp.add_constraint bzw. DROP ... IF EXISTS, Funktionen mit CREATE
-- OR REPLACE, Policy und Trigger mit DROP ... IF EXISTS. Ändert genau eine
-- Art bestehender Zeilen: automatisch gesetzte Einspruchssperren ohne
-- Warn-Mail werden aufgehoben (Abschnitt 6; ein zweiter Lauf findet keine
-- mehr). Die Längengrenze des Chats gilt mit NOT VALID nur für neue und
-- geänderte Nachrichten.
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.add_constraint(p_table regclass, p_name text, p_def text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = p_name AND conrelid = p_table) THEN
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', p_table, p_name, p_def);
  END IF;
END $$;

-- ============================================================================
-- 1. Verwarnungen: zurücknehmen, verfallen
-- ============================================================================
ALTER TABLE public.strikes
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_by uuid,
  ADD COLUMN IF NOT EXISTS revoke_reason text;
SELECT pg_temp.add_constraint('public.strikes', 'strikes_revoke_reason_check',
  $c$CHECK (revoked_at IS NULL OR (revoke_reason IS NOT NULL AND btrim(revoke_reason) <> ''))$c$);
CREATE INDEX IF NOT EXISTS idx_strikes_user_active ON public.strikes (user_id, created_at) WHERE revoked_at IS NULL;

-- Nicht verfallene (12 Monate, § 12 Abs. 3) und nicht zurückgenommene
-- Verwarnungen eines Nutzers zum Zeitpunkt p_at.
CREATE OR REPLACE FUNCTION public.active_strike_count(p_user uuid, p_at timestamptz DEFAULT now())
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::integer FROM public.strikes s
  WHERE s.user_id = p_user
    AND s.revoked_at IS NULL
    AND s.created_at <= p_at
    AND s.created_at > p_at - interval '12 months';
$$;

-- ============================================================================
-- 2. Protokoll der Sanktionen und Moderationsentscheidungen
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sanction_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN (
    'ban_started', 'ban_lifted', 'warning_revoked',
    'objection_warning_sent', 'objection_lock_set', 'objection_lock_lifted',
    'rides_dissolved', 'chat_message_removed', 'chat_report_kept'
  )),
  strike_id uuid,
  ride_group_id uuid,
  actor_id uuid,
  reason text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sanction_events_user ON public.sanction_events (user_id, created_at DESC);

-- ============================================================================
-- 3. Sperre nach der dritten nicht verfallenen Verwarnung (§ 12 Abs. 4)
-- ============================================================================
-- Ersetzt die Fassung aus 20261215100000_receipt_settlement.sql, die alle je
-- eingetragenen Verwarnungen zählte. Eine vom Trigger gesetzte Sperre bekommt
-- ein sanction_events 'ban_started' mit created_at = profiles.blocked_at
-- (beides now() derselben Transaktion): daran erkennt revoke_strike, dass es
-- sie aufheben darf.
CREATE OR REPLACE FUNCTION public.block_after_three_strikes()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cause text;
BEGIN
  IF NEW.revoked_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.reason = 'receipt_fraud' THEN
    v_cause := 'receipt_fraud';
  ELSIF public.active_strike_count(NEW.user_id) >= 3 THEN
    v_cause := 'warnings';
  ELSE
    RETURN NEW;
  END IF;
  UPDATE public.profiles SET blocked_at = now()
  WHERE user_id = NEW.user_id AND blocked_at IS NULL;
  IF FOUND THEN
    INSERT INTO public.sanction_events (user_id, kind, strike_id, ride_group_id, payload)
    VALUES (NEW.user_id, 'ban_started', NEW.id, NEW.ride_group_id,
            jsonb_build_object('cause', v_cause, 'active_count', public.active_strike_count(NEW.user_id)));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS on_strike_added ON public.strikes;
CREATE TRIGGER on_strike_added
  AFTER INSERT ON public.strikes
  FOR EACH ROW EXECUTE FUNCTION public.block_after_three_strikes();

-- ============================================================================
-- 4. Verwarnung zurücknehmen (§ 12 Abs. 1 Satz 2, Abs. 3, § 11 Abs. 8)
-- ============================================================================
-- Gibt zurück: applied (false, wenn schon zurückgenommen oder unbekannt),
-- user_id, reason, ride_group_id, created_at, active_count (danach),
-- blocked (Sperre besteht weiter), ban_lifted (in diesem Schritt
-- aufgehoben), ban_basis_gone (Grundlage weg, Sperre aber nicht vom Trigger:
-- ein Admin entscheidet über die Aufhebung).
CREATE OR REPLACE FUNCTION public.revoke_strike(p_strike uuid, p_admin uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.strikes%ROWTYPE;
  v_blocked timestamptz;
  v_deleted timestamptz;
  v_basis boolean := true;
  v_trigger_ban boolean := false;
  v_lifted boolean := false;
BEGIN
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  UPDATE public.strikes
  SET revoked_at = now(), revoked_by = p_admin, revoke_reason = left(btrim(p_reason), 1000)
  WHERE id = p_strike AND revoked_at IS NULL
  RETURNING * INTO s;
  IF NOT FOUND THEN
    SELECT * INTO s FROM public.strikes WHERE id = p_strike;
    RETURN jsonb_build_object('applied', false, 'found', s.id IS NOT NULL, 'user_id', s.user_id);
  END IF;
  INSERT INTO public.sanction_events (user_id, kind, strike_id, ride_group_id, actor_id, reason)
  VALUES (s.user_id, 'warning_revoked', s.id, s.ride_group_id, p_admin, left(btrim(p_reason), 1000));

  SELECT blocked_at, deleted_at INTO v_blocked, v_deleted
  FROM public.profiles WHERE user_id = s.user_id FOR UPDATE;
  IF v_blocked IS NOT NULL AND v_deleted IS NULL THEN
    v_basis := EXISTS (
        SELECT 1 FROM public.strikes x
        WHERE x.user_id = s.user_id AND x.reason = 'receipt_fraud' AND x.revoked_at IS NULL AND x.created_at <= v_blocked)
      OR public.active_strike_count(s.user_id, v_blocked) >= 3
      OR public.active_strike_count(s.user_id) >= 3;
    v_trigger_ban := EXISTS (
      SELECT 1 FROM public.sanction_events e
      WHERE e.user_id = s.user_id AND e.kind = 'ban_started' AND e.created_at = v_blocked);
    IF NOT v_basis AND v_trigger_ban THEN
      UPDATE public.profiles SET blocked_at = NULL WHERE user_id = s.user_id AND blocked_at = v_blocked;
      v_lifted := FOUND;
      IF v_lifted THEN
        INSERT INTO public.sanction_events (user_id, kind, strike_id, actor_id, reason, payload)
        VALUES (s.user_id, 'ban_lifted', s.id, p_admin, left(btrim(p_reason), 1000),
                jsonb_build_object('blocked_at', v_blocked, 'automatic', true));
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'applied', true,
    'user_id', s.user_id,
    'reason', s.reason,
    'ride_group_id', s.ride_group_id,
    'created_at', s.created_at,
    'active_count', public.active_strike_count(s.user_id),
    'blocked', v_blocked IS NOT NULL AND NOT v_lifted,
    'ban_lifted', v_lifted,
    'ban_basis_gone', v_blocked IS NOT NULL AND v_deleted IS NULL AND NOT v_basis AND NOT v_lifted
  );
END $$;

-- ============================================================================
-- 5. Sperre aufheben (§ 12 Abs. 3 Satz 3, Abs. 6, § 11 Abs. 8)
-- ============================================================================
-- Nie für ein gelöschtes Konto (account-delete setzt blocked_at mit).
CREATE OR REPLACE FUNCTION public.lift_account_ban(p_user uuid, p_admin uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_blocked timestamptz;
  v_deleted timestamptz;
BEGIN
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  SELECT blocked_at, deleted_at INTO v_blocked, v_deleted
  FROM public.profiles WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'not_found');
  END IF;
  IF v_deleted IS NOT NULL THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'account_deleted');
  END IF;
  IF v_blocked IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'not_blocked');
  END IF;
  UPDATE public.profiles SET blocked_at = NULL WHERE user_id = p_user AND blocked_at = v_blocked;
  INSERT INTO public.sanction_events (user_id, kind, actor_id, reason, payload)
  VALUES (p_user, 'ban_lifted', p_admin, left(btrim(p_reason), 1000),
          jsonb_build_object('blocked_at', v_blocked, 'automatic', false));
  RETURN jsonb_build_object('applied', true, 'blocked_at', v_blocked,
                            'active_count', public.active_strike_count(p_user));
END $$;

-- ============================================================================
-- 6. Einspruchssperre nur nach Warn-Mail (§ 6 Abs. 7)
-- ============================================================================
ALTER TABLE public.profile_settlement_private
  ADD COLUMN IF NOT EXISTS objection_warning_sent_at timestamptz;

-- Sperren, die review-receipt bisher automatisch setzte, kamen ohne Warn-Mail.
-- Nach § 6 Abs. 7 gibt es eine Sperre nur nach der Warnung: diese alten
-- Sperren enden hier, mit Protokoll. admin-moderation setzt eine Sperre nur,
-- wenn objection_warning_sent_at gesetzt ist; ein zweiter Lauf findet nichts.
WITH old_locks AS (
  SELECT user_id, objections_suspended_until AS until
  FROM public.profile_settlement_private
  WHERE objections_suspended_until > now() AND objection_warning_sent_at IS NULL
  FOR UPDATE
), lifted AS (
  UPDATE public.profile_settlement_private p
  SET objections_suspended_until = NULL, updated_at = now()
  FROM old_locks o
  WHERE p.user_id = o.user_id
  RETURNING p.user_id, o.until
)
INSERT INTO public.sanction_events (user_id, kind, reason, payload)
SELECT user_id, 'objection_lock_lifted',
       'Automatische Einspruchssperre ohne vorherige Warn-Mail aufgehoben (§ 6 Abs. 7 der AGB).',
       jsonb_build_object('until', until, 'automatic', true, 'migration', '20261220100000')
FROM lifted;

-- ============================================================================
-- 7. Gruppenchat: Höchstlänge, Meldungen, Entfernen (§ 11 Abs. 4 bis 7)
-- ============================================================================
ALTER TABLE public.chat_messages
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS removed_by uuid;
-- NOT VALID: alte Nachrichten bleiben unberührt; jede neue und jede
-- geänderte Nachricht (auch die Ersetzung durch anonymize_account) muss passen.
SELECT pg_temp.add_constraint('public.chat_messages', 'chat_messages_message_length',
  $c$CHECK (char_length(message) <= 1000 AND btrim(message) <> '') NOT VALID$c$);

-- Mitglieder schreiben nur eigene, nicht als entfernt markierte Nachrichten.
DROP POLICY IF EXISTS "Members send chat" ON public.chat_messages;
CREATE POLICY "Members send chat" ON public.chat_messages
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND public.is_group_member(ride_group_id, auth.uid())
    AND removed_at IS NULL
    AND removed_by IS NULL
  );

-- Meldungen von Mitgliedern (report-chat-message), nur service_role.
CREATE TABLE IF NOT EXISTS public.chat_message_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  ride_group_id uuid NOT NULL REFERENCES public.ride_groups(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL,
  reason_code text NOT NULL CHECK (reason_code IN ('insult', 'threat', 'discrimination', 'spam', 'personal_data', 'other')),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'removed', 'kept')),
  decided_by uuid,
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_reports_open ON public.chat_message_reports (created_at) WHERE status = 'open';

-- Was entfernt wurde, für die Prüfung eines Widerspruchs (§ 11 Abs. 8), nur service_role.
CREATE TABLE IF NOT EXISTS public.chat_message_removals (
  message_id uuid PRIMARY KEY REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  ride_group_id uuid NOT NULL,
  author_id uuid NOT NULL,
  original_message text,
  reason text NOT NULL,
  removed_by uuid NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now()
);

-- Ein Admin entfernt eine Nachricht: Kopie sichern, Text in der Zeile
-- ersetzen (die Mitglieder lesen chat_messages direkt), offene Meldungen
-- dazu als 'removed' schließen. applied=false, wenn sie schon entfernt ist.
CREATE OR REPLACE FUNCTION public.remove_chat_message(p_message uuid, p_admin uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m public.chat_messages%ROWTYPE;
  v_reports integer;
BEGIN
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  SELECT * INTO m FROM public.chat_messages WHERE id = p_message FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'not_found');
  END IF;
  IF m.removed_at IS NOT NULL THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'already_removed',
                              'author_id', m.user_id, 'ride_group_id', m.ride_group_id);
  END IF;
  INSERT INTO public.chat_message_removals (message_id, ride_group_id, author_id, original_message, reason, removed_by)
  VALUES (m.id, m.ride_group_id, m.user_id, m.message, left(btrim(p_reason), 1000), p_admin)
  ON CONFLICT (message_id) DO NOTHING;
  UPDATE public.chat_messages
  SET message = 'Diese Nachricht wurde von TaxiTeilen entfernt.', removed_at = now(), removed_by = p_admin
  WHERE id = m.id;
  UPDATE public.chat_message_reports
  SET status = 'removed', decided_by = p_admin, decided_at = now(), decision_reason = left(btrim(p_reason), 1000)
  WHERE message_id = m.id AND status = 'open';
  GET DIAGNOSTICS v_reports = ROW_COUNT;
  INSERT INTO public.sanction_events (user_id, kind, ride_group_id, actor_id, reason, payload)
  VALUES (m.user_id, 'chat_message_removed', m.ride_group_id, p_admin, left(btrim(p_reason), 1000),
          jsonb_build_object('message_id', m.id, 'reports_closed', v_reports));
  RETURN jsonb_build_object('applied', true, 'author_id', m.user_id, 'ride_group_id', m.ride_group_id,
                            'created_at', m.created_at, 'reports_closed', v_reports);
END $$;

-- Konto gelöscht: Kopien entfernter Nachrichten und Freitexte der eigenen
-- Meldungen leeren (wie anonymize_account die Chat-Texte ersetzt). Auch die
-- Begründungen der Mitarbeiter zu diesem Konto können Namen enthalten: sie
-- werden geleert bzw. (wo die Spalte einen Text verlangt) ersetzt. Es
-- bleiben Art, Zeitpunkt und Fahrt (Datenschutzerklärung Abschnitt 8).
CREATE OR REPLACE FUNCTION public.profiles_deleted_moderation_scrub() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.chat_message_removals SET original_message = NULL
  WHERE author_id = NEW.user_id AND original_message IS NOT NULL;
  UPDATE public.chat_message_removals SET reason = 'Entfernt (Konto gelöscht)'
  WHERE author_id = NEW.user_id AND reason <> 'Entfernt (Konto gelöscht)';
  UPDATE public.chat_message_reports SET note = NULL
  WHERE reporter_id = NEW.user_id AND note IS NOT NULL;
  UPDATE public.chat_message_reports r SET decision_reason = NULL
  WHERE r.decision_reason IS NOT NULL
    AND (r.reporter_id = NEW.user_id
         OR EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = r.message_id AND m.user_id = NEW.user_id));
  UPDATE public.sanction_events SET reason = NULL
  WHERE user_id = NEW.user_id AND reason IS NOT NULL;
  UPDATE public.strikes SET revoke_reason = 'Entfernt (Konto gelöscht)'
  WHERE user_id = NEW.user_id AND revoked_at IS NOT NULL AND revoke_reason <> 'Entfernt (Konto gelöscht)';
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS profiles_deleted_moderation_scrub ON public.profiles;
CREATE TRIGGER profiles_deleted_moderation_scrub
  AFTER UPDATE OF deleted_at ON public.profiles
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION public.profiles_deleted_moderation_scrub();

-- ============================================================================
-- 8. Rechte: neue Tabellen und Funktionen nur für service_role
-- ============================================================================
ALTER TABLE public.sanction_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_message_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_message_removals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sanction_events, public.chat_message_reports, public.chat_message_removals
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.sanction_events, public.chat_message_reports, public.chat_message_removals TO service_role;

-- strikes: Nutzer lesen ihre eigenen Verwarnungen (Policy "Users view own
-- strikes") samt Grund der Rücknahme, aber nicht, welcher Mitarbeiter sie
-- zurückgenommen hat (revoked_by). Spaltenrechte statt Tabellenrecht.
REVOKE SELECT ON public.strikes FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, ride_group_id, reason, created_at, revoked_at, revoke_reason)
  ON public.strikes TO authenticated;

REVOKE ALL ON FUNCTION public.active_strike_count(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_strike(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lift_account_ban(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_chat_message(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.block_after_three_strikes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.profiles_deleted_moderation_scrub() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.active_strike_count(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_strike(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lift_account_ban(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.remove_chat_message(uuid, uuid, text) TO service_role;
