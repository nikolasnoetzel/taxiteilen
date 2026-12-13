import { Link } from "react-router-dom";
import { ArrowRight, Clock, Users } from "lucide-react";
import { RoutePath } from "@/components/RoutePath";
import { riderCharge, formatEuro } from "@/lib/pricing";
import { formatDate, formatTime } from "@/lib/format";
import type { RideGroupWithSeats } from "@/hooks/use-rides";
import type { RouteWithPlaces } from "@/hooks/use-routes";
import { cn } from "@/lib/utils";
import { receiptTermsOf } from "@/lib/settlement-view";
import { ReceiptCardPrice } from "@/components/settlement/ReceiptPriceBreakdown";

/**
 * Vertical variant of the A→B route motif for narrow (phone) cards:
 * origin dot, dashed line, ringed destination — full names, no truncation.
 */
export function RouteStack({
  from,
  to,
  className,
}: {
  from: string;
  to: string;
  className?: string;
}) {
  const name = "break-words font-display text-base font-bold leading-snug tracking-tight";
  return (
    <div className={cn("relative flex min-w-0 gap-3", className)}>
      <span aria-hidden className="flex w-2.5 shrink-0 flex-col items-center pb-[6px] pt-[7px]">
        <span className="h-2 w-2 shrink-0 rounded-full bg-foreground" />
        <span className="route-dash-v my-1 w-[3px] flex-1" />
        <span className="h-2.5 w-2.5 shrink-0 rounded-full border-2 border-foreground" />
      </span>
      <span className="block min-w-0 flex-1 space-y-3">
        <span className={cn("block", name)}>
          <span className="sr-only">Von </span>
          {from}
        </span>
        <span className={cn("block", name)}>
          <span className="sr-only">nach </span>
          {to}
        </span>
      </span>
    </div>
  );
}

/** Boarding-pass style ride card for search results & route sections. */
export function RideCard({
  ride,
  route,
  className,
}: {
  ride: RideGroupWithSeats;
  route: RouteWithPlaces;
  className?: string;
}) {
  const from = ride.direction === "to_hub" ? route.city.name : route.hub.name;
  const to = ride.direction === "to_hub" ? route.hub.name : route.city.name;
  const seatsLeft = Math.max(ride.seats_total - ride.seats_taken, 0);
  const price = riderCharge(ride.seat_price_cents, 1).amount_cents;
  // settlement_model = 'receipt' only (F.3); fixed rides render exactly as before
  const receiptTerms = receiptTermsOf(ride);

  return (
    <Link
      to={`/fahrt/${ride.id}`}
      className={cn(
        "group flex flex-col min-w-0 bg-card rounded-2xl border border-border/70 shadow-lift hover:shadow-lift-lg hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-300 overflow-hidden",
        className
      )}
    >
      <div className="flex-1 p-4 pb-4 sm:p-5 sm:pb-4">
        {/* Phones: stacked names (airport names are long); sm+: the classic A→B line */}
        <RouteStack from={from} to={to} className="sm:hidden" />
        <RoutePath from={from} to={to} compact className="hidden sm:flex" />
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{formatDate(ride.departure_at)}</span>
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" aria-hidden /> {formatTime(ride.departure_at)} Uhr
          </span>
          <span className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" aria-hidden />
            {seatsLeft > 0 ? `${seatsLeft} ${seatsLeft === 1 ? "Platz" : "Plätze"} frei` : "Voll"}
          </span>
        </div>
      </div>

      <div className="ticket-notch border-t border-dashed border-border mx-0" />

      <div className="flex items-center justify-between gap-3 p-4 pt-4 sm:p-5 sm:pt-4">
        {receiptTerms ? (
          <div className="min-w-0">
            <span className="mb-1 inline-block rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-foreground">
              Richtpreis
            </span>
            <ReceiptCardPrice terms={receiptTerms} />
          </div>
        ) : (
          <div className="min-w-0">
            <p className="font-display text-xl font-bold">{formatEuro(price)}</p>
            <p className="text-xs text-muted-foreground">pro Person, alles inklusive</p>
          </div>
        )}
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary group-hover:bg-accent group-active:bg-accent transition-colors">
          <ArrowRight className="h-4 w-4" aria-hidden />
        </span>
      </div>
    </Link>
  );
}
