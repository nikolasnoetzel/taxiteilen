// "Melden" im Gruppen-Chat (AGB § 11 Abs. 4): Grund wählen, bei "Sonstiges"
// kurz beschreiben. Die Meldung geht an TaxiTeilen (Admin, Moderation); ein
// Mitarbeiter entscheidet, nichts wird automatisch entfernt (§ 11 Abs. 5).
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useReportMessage } from "@/hooks/use-chat";
import { CHAT_REPORT_NOTE_MAX, CHAT_REPORT_REASONS, chatReportReady, type ChatReportReason } from "@/lib/chat";

export function ReportMessageDialog({
  messageId,
  onClose,
}: {
  /** Die gemeldete Nachricht; null = Dialog zu. */
  messageId: string | null;
  onClose: () => void;
}) {
  const report = useReportMessage();
  const [reason, setReason] = useState<ChatReportReason>("insult");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ready = chatReportReady(reason, note);

  const close = () => {
    setReason("insult");
    setNote("");
    setError(null);
    onClose();
  };

  const send = () => {
    if (!messageId || !ready) return;
    setError(null);
    report.mutate(
      { message_id: messageId, reason_code: reason, ...(note.trim() ? { note: note.trim() } : {}) },
      {
        onSuccess: () => {
          toast.success("Danke, deine Meldung ist angekommen.");
          close();
        },
        onError: (err) => setError((err as Error).message),
      },
    );
  };

  return (
    <Dialog open={messageId !== null} onOpenChange={(v) => !v && close()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Nachricht melden</DialogTitle>
          <DialogDescription>
            Ein Mitarbeiter von TaxiTeilen prüft die Nachricht und schreibt dir per E-Mail, wie er entschieden hat.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="report-reason" className="block text-sm font-semibold">
              Was stimmt nicht?
            </label>
            <select
              id="report-reason"
              className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base"
              value={reason}
              onChange={(e) => setReason(e.target.value as ChatReportReason)}
            >
              {CHAT_REPORT_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="report-note" className="block text-sm font-semibold">
              {reason === "other" ? "Beschreib kurz, worum es geht" : "Anmerkung (optional)"}
            </label>
            <Textarea
              id="report-note"
              value={note}
              maxLength={CHAT_REPORT_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" className="h-11" onClick={close} disabled={report.isPending}>
            Abbrechen
          </Button>
          <Button className="h-11" onClick={send} disabled={!ready || report.isPending}>
            {report.isPending && <Loader2 className="animate-spin" aria-hidden />}
            Melden
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
