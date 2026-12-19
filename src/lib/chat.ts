// Gruppen-Chat (AGB § 11): Länge, Meldegründe und entfernte Nachrichten.
// Die Grenze gilt auch auf dem Server (chat_messages_message_length,
// Migration 20261220100000_sanctions_moderation.sql); hier steht sie, damit
// die Eingabe sie vorher zeigt.

/** Höchstlänge einer Chat-Nachricht in Zeichen (wie der CHECK in der DB). */
export const CHAT_MAX_LENGTH = 1000;
/** Ab hier zeigt das Eingabefeld, wie viele Zeichen noch gehen. */
export const CHAT_COUNTER_FROM = 800;

/** Fehlertext für eine Nachricht, die so nicht gesendet werden kann, sonst null. */
export function chatMessageError(message: string): string | null {
  const trimmed = message.trim();
  if (!trimmed) return "Bitte schreib erst eine Nachricht.";
  if ([...trimmed].length > CHAT_MAX_LENGTH) {
    return `Eine Nachricht darf höchstens ${CHAT_MAX_LENGTH} Zeichen lang sein.`;
  }
  return null;
}

/** Zeichen, die bis zur Höchstlänge noch gehen (nie negativ). */
export function chatCharsLeft(message: string): number {
  return Math.max(0, CHAT_MAX_LENGTH - [...message].length);
}

export type ChatReportReason = "insult" | "threat" | "discrimination" | "spam" | "personal_data" | "other";

/** Gründe beim Melden, gleiche Werte wie chat_message_reports.reason_code. */
export const CHAT_REPORT_REASONS: { value: ChatReportReason; label: string }[] = [
  { value: "insult", label: "Beleidigung" },
  { value: "threat", label: "Bedrohung" },
  { value: "discrimination", label: "Diskriminierung" },
  { value: "spam", label: "Werbung oder Spam" },
  { value: "personal_data", label: "Daten Dritter" },
  { value: "other", label: "Sonstiges" },
];

export const CHAT_REPORT_NOTE_MAX = 500;

/** Ein Grund "Sonstiges" braucht eine kurze Beschreibung (wie report-chat-message). */
export function chatReportReady(reason: ChatReportReason, note: string): boolean {
  return reason !== "other" || note.trim().length >= 3;
}

/** Hat ein Admin die Nachricht entfernt (§ 11 Abs. 5)? */
export function isRemovedChatMessage(m: { removed_at?: string | null }): boolean {
  return Boolean(m.removed_at);
}
