// "Melden" in the group chat (AGB § 11 Abs. 4). verify_jwt = true.
// POST { message_id, reason_code, note? } by a member of the ride (pending
// payment or active, the same people who can read the chat), never for an own
// message. The report goes to the admin queue (Admin, Moderation) with an
// alert mail that carries no message text; the reporter gets a confirmation
// of receipt. A staff member decides (admin-moderation remove_message /
// keep_message); nothing is removed automatically (§ 11 Abs. 5).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { claimRate } from "../_shared/authmail.ts";
import { loadGroup } from "../_shared/rides.ts";
import { enqueueEmail, sanctionTemplates } from "../_shared/emails.ts";
import { moderationAlert } from "../_shared/sanctions.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASON_CODES = ["insult", "threat", "discrimination", "spam", "personal_data", "other"];
const REASON_LABEL: Record<string, string> = {
  insult: "Beleidigung",
  threat: "Bedrohung",
  discrimination: "Diskriminierung",
  spam: "Werbung oder Spam",
  personal_data: "Daten Dritter",
  other: "Sonstiges",
};
/** Reports per user and hour (a report queues two mails). */
const REPORTS_PER_HOUR = 20;
const NOTE_MAX = 500;

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const messageId = typeof body.message_id === "string" && UUID.test(body.message_id) ? body.message_id.toLowerCase() : null;
  const reasonCode = typeof body.reason_code === "string" && REASON_CODES.includes(body.reason_code) ? body.reason_code : null;
  if (!messageId || !reasonCode) throw new ApiError("missing_fields");
  const rawNote = typeof body.note === "string" ? body.note.replace(/\s+/g, " ").trim() : "";
  if (reasonCode === "other" && rawNote.length < 3) {
    throw new ApiError("report_note_required", 400, "Bitte beschreib kurz, was an der Nachricht nicht stimmt.");
  }
  const note = rawNote ? rawNote.slice(0, NOTE_MAX) : null;

  const { data: msg, error: msgError } = await admin.from("chat_messages")
    .select("id, ride_group_id, user_id, removed_at").eq("id", messageId).maybeSingle();
  if (msgError) throw new Error(`chat_messages read failed: ${msgError.message}`);
  const message = msg as { id: string; ride_group_id: string; user_id: string; removed_at: string | null } | null;
  if (!message) throw new ApiError("message_not_found", 404, "Diese Nachricht gibt es nicht mehr.");

  // Only who can read the chat can report from it (is_group_member).
  const { data: seat, error: seatError } = await admin.from("memberships").select("id")
    .eq("ride_group_id", message.ride_group_id).eq("user_id", user.id).in("status", ["pending_payment", "active"]).limit(1);
  if (seatError) throw new Error(`memberships read failed: ${seatError.message}`);
  if ((seat ?? []).length === 0) throw new ApiError("message_not_found", 404, "Diese Nachricht gibt es nicht mehr.");
  if (message.user_id === user.id) throw new ApiError("cannot_report_own", 409, "Eigene Nachrichten kannst du nicht melden.");
  if (message.removed_at) throw new ApiError("message_removed", 409, "Diese Nachricht ist schon entfernt.");

  if (!(await claimRate(admin, `user:${user.id}`, "chat_report", 3600, REPORTS_PER_HOUR))) {
    throw new ApiError("rate_limited", 429);
  }

  const { error: insertError } = await admin.from("chat_message_reports").insert({
    message_id: message.id, ride_group_id: message.ride_group_id, reporter_id: user.id, reason_code: reasonCode, note,
  });
  if (insertError?.code === "23505") throw new ApiError("already_reported", 409, "Du hast diese Nachricht schon gemeldet. Wir prüfen sie.");
  if (insertError) throw new Error(`chat_message_reports insert failed: ${insertError.message}`);

  await moderationAlert(admin, "chat_report", [
    `Chat-Nachricht in Fahrt ${message.ride_group_id.slice(0, 8)} gemeldet. Grund: ${REASON_LABEL[reasonCode]}.`,
    "Text und Entscheidung (entfernen oder stehen lassen) im Admin-Bereich unter Moderation.",
  ]);

  try {
    const { emailCtx } = await loadGroup(admin, message.ride_group_id);
    const { data: me } = await admin.from("profiles").select("email").eq("user_id", user.id).maybeSingle();
    const to = (me as { email?: string | null } | null)?.email ?? user.email ?? null;
    if (to) await enqueueEmail(admin, to, sanctionTemplates.chat_report_received(emailCtx), "chat_report_received", { userId: user.id });
  } catch (err) {
    console.error("report-chat-message: confirmation mail failed", { error: (err as Error).message });
  }

  return json({ ok: true });
}));
