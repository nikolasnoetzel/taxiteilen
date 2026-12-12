import { Link } from "react-router-dom";
import { getCatalogEntry } from "@/content/catalog";
import { SNAP_AIRPORTS } from "@/content/snapshot";
import { formatEur, seatPrices } from "@/content/prices";
import { fill, formatDate, RECHECK_TEXT } from "@/content/template";
import { SNAPSHOT_DATE } from "@/content/snapshot";
import { PageHeader, Section, SeoPage } from "./parts";

/** /flughafen: every airport with its routes, fixed price and per-person prices. */
const AirportsIndex = () => {
  const entry = getCatalogEntry("/flughafen")!;
  return (
    <SeoPage crumbs={entry.breadcrumbs} wide>
      <PageHeader h1={entry.h1}>
        <p className="text-base leading-relaxed">
          {fill(
            "TaxiTeilen gibt es an {airports_count} Flughäfen mit {routes_count} Strecken. Jede Strecke gilt in beide Richtungen. Der Festpreis gilt fürs ganze Taxi; daneben steht, was jeder Mitfahrer bei zwei, drei oder vier Plätzen zahlt, inklusive {fee_percent} Servicegebühr.",
            { where: "/flughafen" },
          )}
        </p>
      </PageHeader>

      {SNAP_AIRPORTS.map((a) => (
        <Section key={a.code} id={a.airport.slug}>
          <h2 className="font-display text-2xl font-bold">
            <Link to={a.path} className="underline-offset-4 hover:underline">
              {a.hub.name} ({a.code})
            </Link>
          </h2>
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="py-2 pr-3 font-semibold">Nach</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Festpreis Taxi</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">pro Mitfahrer bei 2 / 3 / 4 Plätzen</th>
                  <th scope="col" className="py-2 font-semibold">km · Fahrzeit</th>
                </tr>
              </thead>
              <tbody>
                {a.routes.map((r) => (
                  <tr key={r.key} className="border-b border-border align-top">
                    <th scope="row" className="py-3 pr-3 font-semibold">
                      <Link to={r.path} className="inline-flex min-h-[44px] items-center underline underline-offset-4">
                        {r.city.name}
                      </Link>
                    </th>
                    <td className="py-3 pr-3">{formatEur(r.fixedPriceCents)}</td>
                    <td className="py-3 pr-3">
                      {seatPrices(r.fixedPriceCents)
                        .map((p) => formatEur(p.riderCents, "always"))
                        .join(" / ")}
                    </td>
                    <td className="py-3">
                      {r.distanceKm == null ? RECHECK_TEXT : `${r.distanceKm} km`} · etwa {r.durationMin} Min.
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ))}

      <p className="border-t border-border pt-6 text-sm text-muted-foreground">Stand der Preise: {formatDate(SNAPSHOT_DATE)}.</p>
    </SeoPage>
  );
};

export default AirportsIndex;
