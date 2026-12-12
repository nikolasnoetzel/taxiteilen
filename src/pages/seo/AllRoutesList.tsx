import { Link } from "react-router-dom";
import { SNAP_AIRPORTS } from "@/content/snapshot";
import { formatEur, seatPrice } from "@/content/prices";
import { fill } from "@/content/template";

/**
 * Crawlable list of all airports and routes for the home page (plain <ul>s
 * with real links; content-strategy §5). Prices from the snapshot.
 */
const AllRoutesList = () => (
  <section id="alle-strecken" className="border-t border-border">
    <div className="container py-14 md:py-20">
      <h2 className="text-3xl font-bold md:text-4xl">
        {fill("{airports_count} Flughäfen, {routes_count} Strecken", { where: "home list" })}
      </h2>
      <p className="mt-3 max-w-2xl leading-relaxed text-muted-foreground">
        Jede Strecke fährt in beide Richtungen. Die Preise sind Festpreise für das ganze Taxi; in Klammern steht, was jeder Mitfahrer zu viert
        zahlt.
      </p>
      <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {SNAP_AIRPORTS.map((a) => (
          <li key={a.code}>
            <Link to={a.path} className="inline-flex min-h-[44px] items-center font-display font-semibold underline-offset-4 hover:underline">
              {a.hub.name}
            </Link>
            <ul className="text-sm text-muted-foreground">
              {a.routes.map((r) => (
                <li key={r.key}>
                  <Link to={r.path} className="inline-flex min-h-[44px] items-center underline-offset-4 hover:underline">
                    {r.city.name} {formatEur(r.fixedPriceCents)} ({formatEur(seatPrice(r.fixedPriceCents, 4).riderCents, "always")})
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="mt-8">
        <Link to="/flughafen" className="inline-flex min-h-[44px] items-center font-semibold underline underline-offset-4">
          Alle Flughäfen mit Preisen für zwei, drei und vier Plätze
        </Link>
      </p>
    </div>
  </section>
);

export default AllRoutesList;
