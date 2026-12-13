import { riderCharge, formatEuro, PLATFORM_FEE_PERCENT } from "@/lib/pricing";

/** Transparent price breakdown shown before joining a ride. */
export function PriceBreakdown({
  seatPriceCents,
  numPersons,
}: {
  seatPriceCents: number;
  numPersons: number;
}) {
  const charge = riderCharge(seatPriceCents, numPersons);
  return (
    <div className="space-y-2 text-sm">
      <div className="flex justify-between gap-3 text-muted-foreground">
        <span className="min-w-0">
          Fahrtanteil ({numPersons} {numPersons === 1 ? "Person" : "Personen"} × {formatEuro(seatPriceCents)})
        </span>
        <span className="shrink-0 whitespace-nowrap">{formatEuro(charge.share_cents)}</span>
      </div>
      <div className="flex justify-between gap-3 text-muted-foreground">
        <span className="min-w-0">Servicegebühr ({PLATFORM_FEE_PERCENT} %)</span>
        <span className="shrink-0 whitespace-nowrap">{formatEuro(charge.fee_cents)}</span>
      </div>
      <div className="flex justify-between gap-3 border-t border-border pt-2 font-display text-base font-bold">
        <span>Gesamt</span>
        <span className="shrink-0 whitespace-nowrap">{formatEuro(charge.amount_cents)}</span>
      </div>
    </div>
  );
}
