import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { SNAP_AIRPORTS } from "@/content/snapshot";
import { formatEur, seatPrice } from "@/content/prices";
import { fill } from "@/content/template";

/**
 * Crawlable list of all airports and routes for the home page: real links to
 * every airport and route page (content-strategy §5). Prices from the
 * snapshot, per-person price via src/lib/pricing.ts.
 */
const AllRoutesList = () => (
  <section id="alle-strecken" className="scroll-mt-20 border-t border-border">
    <div className="container py-14 md:py-20">
      <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
        {fill("{airports_count} Flughäfen, {routes_count} Strecken", { where: "home list" })}
      </h2>
      <p className="mt-3 max-w-2xl leading-relaxed text-muted-foreground">
        Jede Strecke gilt in beide Richtungen. Links steht der Festpreis fürs ganze Taxi, rechts, was jeder Mitfahrer zu viert zahlt.
      </p>
      <ul className="mt-8 grid gap-3 sm:grid-cols-2 md:gap-4 lg:grid-cols-3">
        {SNAP_AIRPORTS.map((a) => (
          <li key={a.code} className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift">
            <Link
              to={a.path}
              className="group flex min-h-[52px] items-center justify-between gap-3 border-b border-border/70 px-4 font-semibold transition-colors hover:bg-secondary/40"
            >
              <span className="min-w-0">{a.airport.searchName}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold tracking-wider text-accent-foreground">{a.code}</span>
                <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
              </span>
            </Link>
            <ul className="divide-y divide-border/60">
              {a.routes.map((r) => (
                <li key={r.key}>
                  <Link
                    to={r.path}
                    className="flex min-h-[44px] items-center justify-between gap-3 px-4 py-2 text-sm transition-colors hover:bg-secondary/40"
                  >
                    <span className="min-w-0">
                      <span className="sr-only">Taxi vom {a.airport.searchName} nach </span>
                      {r.city.name}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {formatEur(r.fixedPriceCents)}
                      <span className="mx-1.5" aria-hidden>
                        ·
                      </span>
                      <span className="font-semibold text-foreground">{formatEur(seatPrice(r.fixedPriceCents, 4).riderCents, "always")}</span>
                      <span className="sr-only"> pro Mitfahrer zu viert</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="mt-8">
        <Link to="/flughafen" className="inline-flex min-h-[44px] items-center font-semibold underline underline-offset-4 hover:no-underline">
          Alle Flughäfen mit Preisen für zwei, drei und vier Plätze
        </Link>
      </p>
    </div>
  </section>
);

export default AllRoutesList;
