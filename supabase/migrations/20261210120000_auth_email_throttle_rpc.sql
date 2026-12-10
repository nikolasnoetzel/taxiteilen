-- Atomic per-key throttle for the custom auth e-mail functions
-- (auth-signup / auth-recover). Returns true when the caller may send now and
-- records the send; false while the previous send is younger than p_seconds.
CREATE OR REPLACE FUNCTION public.claim_auth_email_slot(p_key text, p_purpose text, p_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claimed boolean;
BEGIN
  INSERT INTO public.auth_email_throttle AS t (email, purpose, last_sent_at)
  VALUES (lower(p_key), p_purpose, now())
  ON CONFLICT (email, purpose) DO UPDATE
    SET last_sent_at = now()
    WHERE t.last_sent_at < now() - make_interval(secs => p_seconds)
  RETURNING true INTO v_claimed;
  RETURN coalesce(v_claimed, false);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_auth_email_slot(text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_auth_email_slot(text, text, integer) TO service_role;
