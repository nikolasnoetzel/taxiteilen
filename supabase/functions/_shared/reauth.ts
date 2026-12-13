// Password checks against Supabase Auth without leaving a session behind.
// Used by auth-signup (does the caller know the stored password?) and by the
// "Mein Konto" functions that need the current password (account-email,
// account-password).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { ApiError } from "./http.ts";
import { claimRate } from "./authmail.ts";

export type PasswordCheck = "unconfirmed" | "confirmed" | "no_match" | "unknown";

/**
 * Does `password` open this address's account?
 *  "unconfirmed" — yes, and the account is not confirmed yet
 *  "confirmed"   — yes, and the account is confirmed (the session that the
 *                  sign-in created is revoked again right away)
 *  "no_match"    — wrong password or no account
 *  "unknown"     — the check itself failed (rate limit, outage); never
 *                  counts as proof of the password
 */
export async function checkPassword(
  admin: SupabaseClient,
  email: string,
  password: string,
): Promise<PasswordCheck> {
  const anon = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await anon.auth.signInWithPassword({ email, password });
  if (!error) {
    if (data.session) {
      const { error: outError } = await admin.auth.admin.signOut(data.session.access_token, "local");
      if (outError) console.warn("could not revoke check session", outError.message);
    }
    return "confirmed";
  }
  if (error.code === "email_not_confirmed") return "unconfirmed";
  // user_banned is reported before the password is checked → same as a miss
  if (error.code === "invalid_credentials" || error.code === "user_banned") return "no_match";
  console.warn("password check failed", error.code ?? error.status, error.message);
  return "unknown";
}

/** Attempts per user and 15 minutes at which the current password is checked. */
export const REAUTH_LIMIT = { windowSeconds: 900, max: 5 } as const;

/**
 * Signed-in user confirms their CURRENT password (e-mail or password change).
 * Throws wrong_password (403) on a miss, reauth_rate_limited (429) after too many
 * attempts and reauth_failed (503) when Auth could not be asked.
 */
export async function requireCurrentPassword(
  admin: SupabaseClient,
  userId: string,
  email: string | undefined,
  password: string,
): Promise<void> {
  if (!email) throw new ApiError("reauth_failed", 503);
  if (!(await claimRate(admin, `user:${userId}`, "reauth", REAUTH_LIMIT.windowSeconds, REAUTH_LIMIT.max))) {
    throw new ApiError("reauth_rate_limited", 429);
  }
  const check = await checkPassword(admin, email, password);
  if (check === "confirmed") return;
  if (check === "unknown") throw new ApiError("reauth_failed", 503);
  throw new ApiError("wrong_password", 403);
}
