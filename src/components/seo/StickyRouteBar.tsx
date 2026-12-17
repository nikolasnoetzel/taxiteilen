import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { formatEur, receiptSeatPrice } from "@/content/prices";
import type { SnapRoute } from "@/content/snapshot";
import { createHref, directionLabel, searchHref } from "./route-links";

/**
 * Bottom action bar of a route page on phones and tablets (hidden from `lg`,
 * where the booking card sits sticky beside the text). Same look as the
 * RideDetail bar (glass, top border, safe-area padding), but CSS-sticky at
 * the end of <main> instead of fixed: it needs no JavaScript and no spacer,
 * and it never covers the footer. Direction: from the airport, the page's
 * main case; the card and the "Von … zum Flughafen" section carry the other.
 */
export function StickyRouteBar({ route }: { route: SnapRoute }) {
  const p4 = receiptSeatPrice(route.pricing, "from_hub", 4);
  const label = directionLabel(route, "from_hub");
  return (
    <div className="glass sticky bottom-0 z-30 border-t border-border/60 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-8px_24px_-16px_hsl(24_10%_9%/0.18)] lg:hidden">
      <div className="container">
        {/* One line. The price and "zu viert" never get cut: only the place
            name truncates, and phones show the short "FRA → Frankfurt am Main"
            (the full label stays for screen readers and from sm). */}
        <p className="flex min-w-0 items-baseline text-[13px] text-muted-foreground">
          <span className="min-w-0 truncate font-semibold text-foreground">
            <span aria-hidden className="sm:hidden">
              {route.hub.code} → {route.city.name}
            </span>
            <span className="max-sm:sr-only">{label}</span>
          </span>
          <span className="shrink-0 whitespace-nowrap">
            &nbsp;·&nbsp;heute {formatEur(p4.todayCents, "always")} p.&nbsp;P. zu viert
            <span className="max-sm:hidden">, voraussichtlich {formatEur(p4.expectedCents, "always")}</span>
          </span>
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button asChild className="h-12 px-3 text-[15px]">
            <Link to={searchHref(route, "from_hub")} aria-label={`Fahrt finden: ${label}`}>
              Fahrt finden
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-12 bg-card px-3 text-[15px]">
            <Link to={createHref(route, "from_hub")} aria-label={`Fahrt anbieten: ${label}`}>
              Fahrt anbieten
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
