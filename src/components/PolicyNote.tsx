import { ShieldCheck, Clock } from "lucide-react";
import { hoursUntil } from "@/lib/format";
import { RECEIPT_LATE_CANCEL_TEXT } from "@/lib/settlement-view";

/**
 * Live cancellation-policy hint: green while free, amber once <24h.
 * `receipt` (settlement_model = 'receipt') only changes the late text (F.9).
 */
export function PolicyNote({ departureAt, receipt = false }: { departureAt: string; receipt?: boolean }) {
  const free = hoursUntil(departureAt) >= 24;
  return free ? (
    <p className="flex items-start gap-2 text-sm text-success">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        <strong>Kostenlos stornierbar</strong> bis 24 Stunden vor Abfahrt, mit voller Rückerstattung.
      </span>
    </p>
  ) : (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <Clock className="mt-0.5 h-4 w-4 shrink-0" />
      {receipt ? (
        <span>{RECEIPT_LATE_CANCEL_TEXT}</span>
      ) : (
        <span>
          Weniger als 24 Stunden bis zur Abfahrt. Bei Stornierung wird der Betrag einbehalten.
        </span>
      )}
    </p>
  );
}
