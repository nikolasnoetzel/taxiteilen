// Direct e-mail delivery via the Resend HTTP API.
import { cfg, loadConfig, requireCfg } from "./config.ts";

export class EmailSendError extends Error {
  constructor(message: string, public status: number, public retryAfterSeconds: number | null) {
    super(message);
  }
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey?: string;
}

export async function sendEmail(mail: OutgoingEmail): Promise<string> {
  await loadConfig();
  const apiKey = requireCfg("RESEND_API_KEY");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (mail.idempotencyKey) headers["Idempotency-Key"] = mail.idempotencyKey.slice(0, 256);
  const replyTo = cfg("EMAIL_REPLY_TO");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify({
      from: requireCfg("EMAIL_FROM"),
      to: [mail.to],
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      ...(replyTo ? { reply_to: replyTo } : {}),
    }),
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 500);
    const retryAfter = Number(res.headers.get("retry-after"));
    throw new EmailSendError(
      `Resend ${res.status}: ${body}`,
      res.status,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    );
  }
  const json = await res.json().catch(() => ({}));
  return (json as { id?: string }).id ?? "";
}
