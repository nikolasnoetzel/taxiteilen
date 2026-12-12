import { Link, useParams } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import { getCatalogEntry, filledFaq, NIGHT_GUIDE_PATH } from "@/content/catalog";
import { airportPageData } from "@/content/page-data";
import { AIRPORT_BY_SLUG } from "@/content/hubs";
import { formatEur, seatPrices } from "@/content/prices";
import { formatDate, RECHECK_TEXT } from "@/content/template";
import {
  CompanyList,
  FactList,
  FaqList,
  PageHeader,
  Paragraphs,
  Section,
  SeoPage,
  SourcesList,
  StandLine,
  Timetable,
} from "./parts";

/**
 * /flughafen/:airport. Price table from the snapshot for every route of the
 * hub; copy, facts and the night block (#nachts) from
 * src/content/airports/{airport}.ts when it exists.
 */
const AirportPage = () => {
  const { airport = "" } = useParams();
  const d = airportPageData(airport);
  const entry = d ? getCatalogEntry(d.snap.path) : undefined;
  if (!d || !entry) return <NotFound />;

  const { snap: a, content: c, t } = d;
  const sources = c?.sources ?? [];
  const main = a.mainRoute;
  const faq = c ? filledFaq(c.faq, t) : [];
  const nearby = (a.airport.nearby ?? []).map((slug) => AIRPORT_BY_SLUG[slug]).filter(Boolean);

  return (
    <SeoPage crumbs={entry.breadcrumbs} wide>
      <PageHeader h1={entry.h1}>
        {c ? (
          <Paragraphs items={c.intro} t={t} />
        ) : (
          <p className="text-base leading-relaxed">
            {main
              ? t(
                  `Vom ${a.airport.searchName} teilst du dir das Taxi nach ${a.routes.map((r) => r.city.name).join(", ")}. Für die Strecke nach {city_name} rechnen wir mit {fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr.`,
                )
              : `Vom ${a.airport.searchName} teilst du dir das Taxi in die Stadt.`}
          </p>
        )}
      </PageHeader>

      <Section id="strecken" heading={`Strecken ab ${a.hub.name}`}>
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-3 font-semibold">Strecke</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Festpreis Taxi</th>
                <th scope="col" className="py-2 pr-3 font-semibold">pro Mitfahrer bei 2 / 3 / 4 Plätzen</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Entfernung</th>
                <th scope="col" className="py-2 font-semibold">Fahrzeit</th>
              </tr>
            </thead>
            <tbody>
              {a.routes.map((r) => (
                <tr key={r.key} className="border-b border-border align-top">
                  <th scope="row" className="py-3 pr-3 font-semibold">
                    <Link to={r.path} className="underline underline-offset-4">
                      Taxi vom {a.airport.searchName} nach {r.city.name} teilen
                    </Link>
                  </th>
                  <td className="py-3 pr-3">{formatEur(r.fixedPriceCents)}</td>
                  <td className="py-3 pr-3">
                    {seatPrices(r.fixedPriceCents)
                      .map((p) => formatEur(p.riderCents, "always"))
                      .join(" / ")}
                  </td>
                  <td className="py-3 pr-3">{r.distanceKm == null ? RECHECK_TEXT : `${r.distanceKm} km`}</td>
                  <td className="py-3">etwa {r.durationMin} Min.</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t(
            "Die Preise pro Mitfahrer enthalten {fee_percent} Servicegebühr. Der Initiator zahlt keine Gebühr; er trägt seinen eigenen Platz und jeden Platz, der frei bleibt. Jede Strecke gilt in beide Richtungen.",
          )}
        </p>
      </Section>

      {c && c.facts.length > 0 && (
        <Section id="auf-einen-blick" heading="Auf einen Blick">
          <FactList facts={c.facts} sources={sources} />
        </Section>
      )}

      {c?.taxiCost && (
        <Section id="taxikosten" heading={c.taxiCost.heading ?? `Was ein Taxi am ${a.airport.searchName} kostet`}>
          <Paragraphs items={c.taxiCost.paragraphs} t={t} />
          <FactList facts={c.taxiCost.facts} sources={sources} />
        </Section>
      )}

      {c ? (
        <Timetable id="nachts" fallbackHeading="Nachts ankommen" block={c.night} sources={sources} t={t}>
          <p>
            <Link to={NIGHT_GUIDE_PATH} className="underline underline-offset-4">
              Letzte Abfahrten an allen Flughäfen
            </Link>
          </p>
        </Timetable>
      ) : (
        <Section id="nachts" heading="Nachts ankommen">
          <p className="leading-relaxed">Die Zeiten der letzten Bahnen und Busse ab diesem Flughafen werden gerade geprüft.</p>
        </Section>
      )}

      {c?.waysIntoTown && (
        <Section id="wege" heading={c.waysIntoTown.heading ?? "Alle Wege in die Stadt"}>
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="py-2 pr-3 font-semibold">Verkehrsmittel</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Fahrzeit</th>
                  <th scope="col" className="py-2 font-semibold">Nachts</th>
                </tr>
              </thead>
              <tbody>
                {c.waysIntoTown.rows.map((row) => (
                  <tr key={row.mode} className="border-b border-border align-top">
                    <th scope="row" className="py-3 pr-3 font-semibold">{row.mode}</th>
                    <td className="py-3 pr-3">{row.travelTime ?? ""}</td>
                    <td className="py-3">
                      {t(row.night)}
                      {row.sourceIds?.length ? (
                        <span className="mt-1 block">
                          <StandLine sourceIds={row.sourceIds} sources={sources} />
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Paragraphs items={c.waysIntoTown.paragraphs} t={t} />
        </Section>
      )}

      {c && (
        <Section id="treffpunkt" heading={c.meetingPoint.heading ?? "Wo ihr euch trefft"}>
          <Paragraphs items={c.meetingPoint.paragraphs} t={t} />
          <StandLine stand={c.stand} sourceIds={c.meetingPoint.sourceIds} sources={sources} />
        </Section>
      )}

      {main && (
        <Section id="taxizentralen" heading={`Taxizentralen für die Strecke nach ${main.city.name}`}>
          <p className="leading-relaxed">
            Der Initiator bestellt das Taxi selbst. Für die anderen Strecken stehen die Zentralen auf der jeweiligen Streckenseite.
          </p>
          <CompanyList companies={main.companies} />
        </Section>
      )}

      {c?.localTips?.length ? (
        <Section id="tipps" heading="Gut zu wissen">
          <ul className="list-disc space-y-2 pl-5 leading-relaxed">
            {c.localTips.map((tip, i) => (
              <li key={i}>{t(tip)}</li>
            ))}
          </ul>
        </Section>
      ) : null}

      {faq.length > 0 && (
        <Section id="fragen" heading={`Häufige Fragen zum Taxi am ${a.airport.searchName}`}>
          <FaqList items={faq} name={`faq-${a.airport.slug}`} />
        </Section>
      )}

      {nearby.length > 0 && (
        <Section id="weitere-flughaefen" heading="Weitere Flughäfen">
          <ul className="space-y-1">
            {nearby.map((n) => (
              <li key={n.slug}>
                <Link to={`/flughafen/${n.slug}`} className="inline-flex min-h-[44px] items-center underline underline-offset-4">
                  Taxi teilen am {n.searchName}
                </Link>
              </li>
            ))}
            <li>
              <Link to="/flughafen" className="inline-flex min-h-[44px] items-center underline underline-offset-4">
                Alle Flughäfen und Strecken
              </Link>
            </li>
          </ul>
        </Section>
      )}

      {sources.length > 0 && (
        <Section id="quellen" heading="Quellen">
          <SourcesList sources={sources} />
        </Section>
      )}

      <p className="border-t border-border pt-6 text-sm text-muted-foreground">Stand: {formatDate(d.lastmod)}.</p>
    </SeoPage>
  );
};

export default AirportPage;
