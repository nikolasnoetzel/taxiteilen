import { Link } from "react-router-dom";
import { ChevronRight, PlaneLanding, PlaneTakeoff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FEE_PERCENT, formatEur, receiptSeatPrice } from "@/content/prices";
import { euroRange } from "@/content/template";
import { RECHECK_TEXT } from "@/content/template";
import type { SnapRoute } from "@/content/snapshot";
import { createHref, directionLabel, searchHref, type Direction } from "./route-links";

const DIRECTIONS: { value: Direction; icon: typeof PlaneLanding }[] = [
  { value: "from_hub", icon: PlaneLanding },
  { value: "to_hub", icon: PlaneTakeoff },
];

/**
 * The route page's price and booking card (PAngV order: "Heute zahlst du" is
 * the largest figure, "voraussichtlich" right below), Richtpreis, km and minutes, and the four deep links into the app (find or
 * offer a ride, each direction). In the page flow on phones, sticky in the
 * right column from `lg`.
 */
export function RouteBookingCard({ route, className }: { route: SnapRoute; className?: string }) {
  const p4 = receiptSeatPrice(route.pricing, "from_hub", 4);
  const stats: [string, string][] = [
    ["Richtpreis", formatEur(p4.richtpreisCents)],
    ["Strecke", route.distanceKm == null ? RECHECK_TEXT : `${route.distanceKm} km`],
    ["Fahrzeit", `etwa ${route.durationMin} Min.`],
  ];
  return (
    <div
      id="fahrt"
      className={cn("scroll-mt-24 rounded-3xl border border-border/70 bg-card p-5 shadow-lift-lg sm:p-6", className)}
    >
      <p className="text-sm font-medium text-muted-foreground">Vom Flughafen zu viert: heute zahlst du</p>
      <p className="mt-1 text-[2.5rem] font-bold leading-none tracking-tight">
        {formatEur(p4.todayCents, "always")}
      </p>
      <p className="mt-2 text-[15px] font-semibold">Voraussichtlich {formatEur(p4.expectedCents, "always")}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        inkl. {FEE_PERCENT}&nbsp;% Servicegebühr. Abgerechnet wird der echte Preis laut Beleg, was vom Puffer nicht gebraucht wird, kommt zurück. Bei einem
        Taxipreis von {euroRange(p4.fareLowCents, p4.fareHighCents)} zahlst du etwa{" "}
        {euroRange(p4.rangeLowCents, p4.rangeHighCents, "always")}, höchstens {formatEur(p4.maxCents, "always")}.
      </p>

      <dl className="mt-5 grid grid-cols-[1fr_1fr_1.3fr] gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/70">
        {stats.map(([k, v]) => (
          <div key={k} className="min-w-0 bg-card px-3 py-3">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="mt-0.5 text-[15px] font-semibold leading-snug">{v}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-6 text-sm font-semibold">Fahrt finden</p>
      <ul className="mt-2 space-y-2">
        {DIRECTIONS.map(({ value, icon: Icon }) => (
          <li key={value}>
            <Link
              to={searchHref(route, value)}
              className="group flex min-h-[56px] items-center gap-3 rounded-2xl border border-border/70 px-3.5 py-2.5 transition-colors hover:border-foreground/40 hover:bg-secondary/40 active:scale-[0.99]"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1 font-semibold leading-snug">{directionLabel(route, value)}</span>
              <ChevronRight
                className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </Link>
          </li>
        ))}
      </ul>

      <p className="mt-5 text-sm text-muted-foreground">Oder leg selbst eine Fahrt an:</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Button asChild variant="outline" className="px-3">
          <Link to={createHref(route, "from_hub")} aria-label={`Fahrt anbieten: ${directionLabel(route, "from_hub")}`}>
            Vom Flughafen
          </Link>
        </Button>
        <Button asChild variant="outline" className="px-3">
          <Link to={createHref(route, "to_hub")} aria-label={`Fahrt anbieten: ${directionLabel(route, "to_hub")}`}>
            Zum Flughafen
          </Link>
        </Button>
      </div>
    </div>
  );
}
