// Admin-Bereich "Moderation" (AGB § 6 Abs. 7, § 11, § 12): Texte und kleine
// Regeln, die die Seite AdminModeration braucht. Die Regeln selbst prüft der
// Server (admin-moderation); hier stehen sie, damit die Knöpfe passen.
import type { ModerationWarning } from "@/lib/api";
import type { ChatReportReason } from "@/lib/chat";
import { CHAT_REPORT_REASONS } from "@/lib/chat";

/** Mindestlänge einer Begründung (wie reasonOf in admin-moderation). */
export const MODERATION_REASON_MIN = 5;
/** Höchstdauer einer Einspruchssperre in Tagen (§ 6 Abs. 7). */
export const OBJECTION_LOCK_MAX_DAYS = 180;
/** Ab so vielen aktiven Verwarnungen sperrt TaxiTeilen das Konto (§ 12 Abs. 4). */
export const WARNINGS_UNTIL_BAN = 3;

export function moderationReasonOk(reason: string): boolean {
  return reason.replace(/\s+/g, " ").trim().length >= MODERATION_REASON_MIN;
}

export type WarningState = "active" | "expired" | "revoked";

/** Zählt eine Verwarnung noch mit (§ 12 Abs. 3)? */
export function warningState(w: Pick<ModerationWarning, "revoked_at" | "expires_at">, now = Date.now()): WarningState {
  if (w.revoked_at) return "revoked";
  return Date.parse(w.expires_at) > now ? "active" : "expired";
}

export const WARNING_STATE_LABEL: Record<WarningState, string> = {
  active: "zählt mit",
  expired: "verfallen",
  revoked: "zurückgenommen",
};

export function chatReportReasonLabel(code: ChatReportReason | string): string {
  return CHAT_REPORT_REASONS.find((r) => r.value === code)?.label ?? code;
}

export const SANCTION_EVENT_LABEL: Record<string, string> = {
  ban_started: "Konto gesperrt",
  ban_lifted: "Sperre aufgehoben",
  warning_revoked: "Verwarnung zurückgenommen",
  objection_warning_sent: "Warn-Mail zu Einsprüchen verschickt",
  objection_lock_set: "Einsprüche gesperrt",
  objection_lock_lifted: "Einspruchssperre aufgehoben",
  rides_dissolved: "Künftige Fahrten aufgelöst",
  chat_message_removed: "Chat-Nachricht entfernt",
  chat_report_kept: "Gemeldete Nachricht stehen gelassen",
};

/** "16.12.2026" */
export function dayLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" })
    .format(new Date(iso));
}
