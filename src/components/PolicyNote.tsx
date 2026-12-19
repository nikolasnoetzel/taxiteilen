import { ShieldCheck, Clock } from "lucide-react";
import { hoursUntil } from "@/lib/format";
import type { SettlementTerms } from "@/lib/settlement";
import { receiptLateCancelText } from "@/lib/settlement-view";

/**
 * Live cancellation-policy hint: green while free, amber once <24h.
 * `receipt` (settlement_model = 'receipt') only changes the late text (F.9);
 * `terms` and `persons` let it name the Puffergrenze and the Höchstbetrag der
 * Nachzahlung of the booking (AGB § 8 Abs. 1).
 */
export function PolicyNote({
  departureAt,
  receipt = false,
  terms = null,
  persons = 1,
}: {
  departureAt: string;
  receipt?: boolean;
  terms?: SettlementTerms | null;
  persons?: number;
}) {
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
        <span>{receiptLateCancelText(terms, persons)}</span>
      ) : (
        <span>
          Weniger als 24 Stunden bis zur Abfahrt. Bei Stornierung wird der Betrag einbehalten.
        </span>
      )}
    </p>
  );
}
