// Join card price for receipt rides (spec F.2, owner decision N.1): the amount
// charged today is the largest figure, the expected final amount sits directly
// below, then the price range, the breakdown and the "So rechnen wir ab" table.
// v2 rides (D2.D7) add the above-cap row ("wir buchen ... nach"), the
// "Höchstens" line and the consent for a possible Nachbelastung; v1 rides keep
// their old closing sentence. Fixed-price rides keep PriceBreakdown.
import { useEffect, useState } from "react";
import { formatEuro } from "@/lib/pricing";
import type { FareRange, SettlementTerms } from "@/lib/settlement";
import {
  REFUND_TIMING_TEXT,
  bufferExplainer,
  exampleRows,
  isDemocratic,
  maxPriceText,
  outcomeAt,
  rangeText,
  receiptFareRange,
  receiptPrice,
  topupConsentText,
} from "@/lib/settlement-view";

const EXPLAINER_SEEN_KEY = "taxiteilen.bufferExplainer.seen";

function explainerSeen(): boolean {
  try {
    return window.localStorage.getItem(EXPLAINER_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function ReceiptPriceBreakdown({
  terms,
  persons,
  initiatorName,
  quotedFareCents,
  fareRange,
  showConsent = true,
}: {
  terms: SettlementTerms;
  persons: number;
  initiatorName: string;
  quotedFareCents?: number | null;
  /** frozen ride_groups.fare_range_* (v2); derived from the terms when missing */
  fareRange?: { lowCents?: number | null; highCents?: number | null } | null;
  /** v2: show the consent for a possible Nachbelastung (on the join card) */
  showConsent?: boolean;
}) {
  const price = receiptPrice(terms, persons);
  const rows = exampleRows(terms, persons);
  const democratic = isDemocratic(terms);
  const range: FareRange | null = democratic ? receiptFareRange(terms, fareRange) : null;
  const maxLine = maxPriceText(terms, persons);
  const consent = showConsent ? topupConsentText(terms, persons) : null;
  const quote = quotedFareCents ? outcomeAt(terms, persons, quotedFareCents) : null;
  // Open on the first visit, collapsed afterwards (F.2)
  const [open, setOpen] = useState(() => !explainerSeen());
  useEffect(() => {
    try {
      window.localStorage.setItem(EXPLAINER_SEEN_KEY, "1");
    } catch {
      /* private mode: always open, no harm */
    }
  }, []);

  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 font-semibold">Heute zahlst du</span>
          <span className="shrink-0 whitespace-nowrap font-display text-3xl font-bold" data-testid="today-amount">
            {formatEuro(price.todayCents)}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          inkl. {formatEuro(price.bufferCents)} Puffer, der nach der Fahrt zurückkommt, soweit er nicht gebraucht wird
        </p>
        <div className="mt-3 flex items-baseline justify-between gap-3 text-base">
          <span className="min-w-0">Voraussichtlich zahlst du am Ende</span>
          <span className="shrink-0 whitespace-nowrap" data-testid="expected-amount">
            {formatEuro(price.expectedCents)}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          wenn das Taxi den Richtpreis von {formatEuro(terms.richtpreisCents)} kostet
        </p>
        {range && (
          <p className="mt-2 text-xs leading-relaxed" data-testid="price-range">
            {rangeText(terms, range, persons)}
          </p>
        )}
        {quote && (
          <p className="mt-2 rounded-xl bg-secondary px-3 py-2 text-xs leading-relaxed">
            Zugesagter Preis der Zentrale: {formatEuro(quotedFareCents!)}. Dann zahlst du voraussichtlich {formatEuro(quote.payCents)}.
          </p>
        )}
      </div>

      <div className="space-y-2 border-t border-border pt-3 text-muted-foreground">
        <div className="flex justify-between gap-3">
          <span className="min-w-0">
            Fahrtanteil ({formatEuro(terms.richtpreisCents)} ÷ {terms.seats} Plätze)
            {persons > 1 ? ` × ${persons}` : ""}
          </span>
          <span className="shrink-0 whitespace-nowrap">{formatEuro(price.shareCents)}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="min-w-0">Servicegebühr {terms.feePct} %</span>
          <span className="shrink-0 whitespace-nowrap">{formatEuro(price.feeCents)}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="min-w-0">Puffer {terms.bufferPct} %</span>
          <span className="shrink-0 whitespace-nowrap">{formatEuro(price.bufferCents)}</span>
        </div>
      </div>

      <div className="border-t border-border pt-3">
        <p className="font-semibold">
          So rechnen wir ab ({persons} {persons === 1 ? "Person" : "Personen"}):
        </p>
        <dl className="mt-2 space-y-1.5">
          {rows.map((r) => (
            <div key={r.label} className="grid gap-x-3 min-[375px]:grid-cols-[minmax(0,9.5rem)_1fr]">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd>{r.text}</dd>
            </div>
          ))}
        </dl>
        {maxLine && (
          <p className="mt-2 font-semibold" data-testid="max-amount">
            {maxLine}
          </p>
        )}
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{REFUND_TIMING_TEXT}</p>
      </div>

      {consent && (
        <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed" data-testid="topup-consent">
          {consent}
        </p>
      )}

      <details
        className="rounded-xl border border-border px-3 py-2"
        open={open}
        onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Wie funktioniert der Puffer?</summary>
        <p className="pb-1 text-xs leading-relaxed text-muted-foreground">{bufferExplainer(initiatorName, price.bufferCents, democratic)}</p>
      </details>
    </div>
  );
}

/** RideCard / search price for receipt rides (F.3). */
export function ReceiptCardPrice({ terms }: { terms: SettlementTerms }) {
  const price = receiptPrice(terms, 1);
  return (
    <div className="min-w-0">
      <p className="font-display text-xl font-bold">
        {formatEuro(price.todayCents)} <span className="text-sm font-semibold">inkl. Puffer</span>
      </p>
      <p className="text-xs text-muted-foreground">voraussichtlich {formatEuro(price.expectedCents)}</p>
    </div>
  );
}
