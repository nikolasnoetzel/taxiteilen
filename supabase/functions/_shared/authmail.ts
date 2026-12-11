// Shared bits of the custom auth e-mail flow. Supabase Auth's built-in mailer
// is not used: links are minted with auth.admin.generateLink (no e-mail sent
// by Supabase) and delivered via Resend, pointing at <SITE_URL>/auth/confirm,
// where the SPA calls auth.verifyOtp({ token_hash, type }). Each mail also
// carries the one-time code of the same token (emailOtp), which the app
// verifies with auth.verifyOtp({ email, token, type }) — so the flow can stay
// inside the iOS home-screen web app, whose storage Safari does not share.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { siteUrl } from "./config.ts";
import { ApiError } from "./http.ts";
import { sendEmail } from "./mailer.ts";
import type { Rendered } from "./emails.ts";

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
  if (next) url.searchParams.set("next", safeNextPath(next));
  return url.toString();
}

/**
 * The one-time code generateLink minted next to hashed_token (GoTrue stores
 * hash(email, code) as the confirmation/recovery token, so code and link are
 * the same token and the newest mail replaces both). Missing or not 6–10
 * digits → undefined: the mail then goes out with the link only, it never
 * fails because of the code.
 */
export function emailOtp(properties: { email_otp?: string | null } | null | undefined): string | undefined {
  const code = properties?.email_otp;
  if (typeof code === "string" && /^\d{6,10}$/.test(code)) return code;
  console.warn("generateLink returned no usable email_otp; the mail carries the link only");
  return undefined;
}

/**
 * `raw` as a normalised same-origin path (pathname + search + hash), or "/".
 * Same rules as safeInternalPath in src/lib/redirect.ts: a prefix check alone
 * is not enough, because browsers read "\" as "/" and drop tabs/newlines
 * ("/\evil.example", "/\t/evil.example"), and dot segments can collapse into
 * a leading "//" ("/.//evil.example").
 */
export function safeNextPath(raw: string): string {
  const isRootRelative = (value: string) => value.startsWith("/") && !value.startsWith("//");
  // Backslash, ASCII control characters (U+0000–U+001F) and DEL
  // deno-lint-ignore no-control-regex
  if (!isRootRelative(raw) || /[\u0000-\u001f\u007f\\]/.test(raw)) return "/";
  try {
    const origin = new URL(siteUrl()).origin;
    const url = new URL(raw, origin);
    if (url.origin !== origin) return "/";
    const path = url.pathname + url.search + url.hash;
    // Dot segments can collapse into a leading "//" after resolving
    return isRootRelative(path) ? path : "/";
  } catch {
    return "/";
  }
}

// ---------------------------------------------------------------------------
// Abuse limits
// ---------------------------------------------------------------------------

/**
 * Limits of the auth mail endpoints. Per address: one mail per minute and at
 * most a handful per hour (no mail-bombing of a third-party inbox). Per client
 * IP (an IPv6 /64 counts as one client): a windowed cap. Globally: a ceiling
 * on auth mails so a distributed flood cannot burn the Resend quota / domain
 * reputation.
 */
export const AUTH_LIMITS = {
  addressGapSeconds: 60,
  addressPerHour: 5,
  ipWindowSeconds: 600,
  ipMax: 10,
  globalWindowSeconds: 600,
  globalMax: 100,
} as const;

/** Per-key gap throttle (atomic, see claim_auth_email_slot). */
export async function claimSlot(admin: SupabaseClient, key: string, purpose: string, seconds: number): Promise<boolean> {
  const { data, error } = await admin.rpc("claim_auth_email_slot", { p_key: key, p_purpose: purpose, p_seconds: seconds });
  if (error) {
    console.error("claim_auth_email_slot failed", error.message);
    return false; // fail closed: no mail rather than unthrottled mail
  }
  return data === true;
}

/** Undo claimSlot after a failure, so the user can retry right away. */
export async function releaseSlot(admin: SupabaseClient, key: string, purpose: string): Promise<void> {
  const { error } = await admin.rpc("release_auth_email_slot", { p_key: key, p_purpose: purpose });
  if (error) console.error("release_auth_email_slot failed", error.message);
}

/** Fixed-window counter: true while at most `max` attempts fell in the window. */
export async function claimRate(
  admin: SupabaseClient,
  key: string,
  purpose: string,
  windowSeconds: number,
  max: number,
): Promise<boolean> {
  const { data, error } = await admin.rpc("claim_auth_rate", {
    p_key: key,
    p_purpose: purpose,
    p_window_seconds: windowSeconds,
    p_max: max,
  });
  if (error) {
    console.error("claim_auth_rate failed", error.message);
    return false; // fail closed
  }
  return data === true;
}

/** Windowed cap per client IP; throws 429 rate_limited. */
export async function enforceIpLimit(admin: SupabaseClient, req: Request, purpose: string): Promise<void> {
  const ok = await claimRate(admin, `ip:${clientIp(req)}`, purpose, AUTH_LIMITS.ipWindowSeconds, AUTH_LIMITS.ipMax);
  if (!ok) throw new ApiError("rate_limited", 429);
}

/**
 * Reserve the right to send one auth mail to `email` now. Call it only after
 * all input has been validated, right before the account mutation / send, and
 * release it (releaseSlot) when nothing was sent. A taken slot is an honest
 * 429 — never a silent "ok" that skips the work. The answer does not depend
 * on whether the address has an account.
 */
export async function claimAddressSlot(admin: SupabaseClient, email: string, purpose: string): Promise<void> {
  if (!(await claimSlot(admin, email, purpose, AUTH_LIMITS.addressGapSeconds))) {
    throw new ApiError(
      "email_rate_limited",
      429,
      "An diese Adresse haben wir gerade erst eine E-Mail geschickt. Bitte warte eine Minute und versuch es dann noch einmal.",
    );
  }
  if (!(await claimRate(admin, email, `${purpose}_hourly`, 3600, AUTH_LIMITS.addressPerHour))) {
    throw new ApiError(
      "email_rate_limited",
      429,
      "An diese Adresse haben wir in der letzten Stunde schon mehrere E-Mails geschickt. Bitte versuch es später noch einmal.",
    );
  }
  if (!(await claimRate(admin, "global", "auth_mail", AUTH_LIMITS.globalWindowSeconds, AUTH_LIMITS.globalMax))) {
    console.error("auth mail global cap reached");
    await releaseSlot(admin, email, purpose);
    throw new ApiError("rate_limited", 429);
  }
}

// ---------------------------------------------------------------------------
// Client IP
// ---------------------------------------------------------------------------

let ipSourceLogged = false;

/**
 * The caller's IP, from a header the platform sets — never from the
 * client-controlled left end of X-Forwarded-For.
 *
 * Supabase Edge Functions are fronted by Cloudflare. Checked against this
 * project on 2026-12-10 (request with forged headers, then function_edge_logs):
 *  - a client-sent `CF-Connecting-IP` is refused by Cloudflare (403, error
 *    1000), so that header only ever carries the real peer address;
 *  - a client-sent `X-Real-IP` is overwritten at the gateway (logged value ==
 *    cf-connecting-ip, not the forged one);
 *  - a client-sent `X-Forwarded-For` arrives verbatim at the gateway; further
 *    in, the platform appends the real address on the RIGHT (seen on the REST
 *    path in supabase discussion #34647: "x-forwarded-for: spoofed,<real ip>").
 * Hence: cf-connecting-ip → x-real-ip → right-most X-Forwarded-For entry (last
 * resort; the first call per isolate logs which source was used).
 * IPv6 addresses are reduced to their /64, which one client typically owns.
 */
export function clientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  const real = req.headers.get("x-real-ip")?.trim();
  const xff = (req.headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const source = cf ? "cf-connecting-ip" : real ? "x-real-ip" : xff.length ? "x-forwarded-for(right-most)" : "none";
  if (!ipSourceLogged) {
    ipSourceLogged = true;
    console.log(`clientIp: using ${source}`);
  }
  const ip = cf || real || xff[xff.length - 1] || "";
  return ip ? ipKey(ip) : "unknown";
}

function ipKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const addr = ip.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  // IPv4-mapped / embedded IPv4 (::ffff:1.2.3.4) → the IPv4 address itself
  const v4 = addr.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  // IPv6 → first four hextets (the /64)
  const [head, tail = ""] = addr.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = addr.includes("::") && tail ? tail.split(":") : [];
  const missing = Math.max(0, 8 - headParts.length - tailParts.length);
  const full = addr.includes("::") ? [...headParts, ...Array(missing).fill("0"), ...tailParts] : headParts;
  return `${full.slice(0, 4).map((h) => (h || "0").replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

/**
 * Send an account mail right away; if Resend refuses (429 / 5xx / missing
 * key), hand the same mail to the auth_emails queue, which process-email-queue
 * drains every minute with its 429 back-off. One idempotency key for both
 * attempts, so an ambiguous failure never produces two mails. Never throws:
 * returns false only when the mail could neither be sent nor queued.
 */
export async function deliverAuthEmail(
  admin: SupabaseClient,
  to: string,
  rendered: Rendered,
  label: string,
): Promise<boolean> {
  const idempotencyKey = `auth-${label}-${crypto.randomUUID()}`;
  try {
    await sendEmail({ to, ...rendered, idempotencyKey });
    return true;
  } catch (err) {
    console.error(`auth mail '${label}' failed, queueing for retry:`, (err as Error).message);
  }
  const { error } = await admin.rpc("enqueue_email", {
    queue_name: "auth_emails",
    payload: {
      run_id: crypto.randomUUID(),
      message_id: crypto.randomUUID(),
      idempotency_key: idempotencyKey,
      to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      purpose: "auth",
      label,
      queued_at: new Date().toISOString(),
    },
  });
  if (error) {
    console.error(`auth mail '${label}' could not be queued either:`, error.message);
    return false;
  }
  return true;
}

/**
 * Run work after the response has been sent (Supabase EdgeRuntime.waitUntil),
 * so neither the status code nor the response time depends on what the work
 * finds. Outside the edge runtime (local tests) the work is awaited inline.
 */
export function runInBackground(task: () => Promise<void>): Promise<void> {
  const work = task().catch((err) => console.error("background task failed:", err));
  const runtime = (globalThis as unknown as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  if (runtime?.waitUntil) {
    runtime.waitUntil(work);
    return Promise.resolve();
  }
  return work;
}

/** A password nobody knows (meets any Supabase password policy, < 72 bytes). */
export function unusablePassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${b64}Aa1!`;
}
