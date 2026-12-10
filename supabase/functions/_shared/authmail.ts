// Shared bits of the custom auth e-mail flow. Supabase Auth's built-in mailer
// is not used: links are minted with auth.admin.generateLink (no e-mail sent
// by Supabase) and delivered via Resend, pointing at <SITE_URL>/auth/confirm,
// where the SPA calls auth.verifyOtp({ token_hash, type }).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { siteUrl } from "./config.ts";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

export function confirmLink(tokenHash: string, type: "signup" | "recovery", next?: string): string {
  const url = new URL(`${siteUrl()}/auth/confirm`);
  url.searchParams.set("token_hash", tokenHash);
  url.searchParams.set("type", type);
  if (next && next.startsWith("/") && !next.startsWith("//")) url.searchParams.set("next", next);
  return url.toString();
}

/** Per-key throttle (atomic, see claim_auth_email_slot). */
export async function claimSlot(admin: SupabaseClient, key: string, purpose: string, seconds: number): Promise<boolean> {
  const { data, error } = await admin.rpc("claim_auth_email_slot", { p_key: key, p_purpose: purpose, p_seconds: seconds });
  if (error) {
    console.error("claim_auth_email_slot failed", error.message);
    return false; // fail closed: no mail rather than unthrottled mail
  }
  return data === true;
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}
