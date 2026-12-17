import { Fragment } from "react";
import { Link, useParams } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import { getCatalogEntry, filledFaq, isLivePath, NIGHT_GUIDE_PATH } from "@/content/catalog";
import { airportPageData } from "@/content/page-data";
import { AIRPORT_BY_SLUG } from "@/content/hubs";
import { FEE_PERCENT, formatEur, receiptSeatPrice } from "@/content/prices";
import { getSnapAirport, SNAP_AIRPORTS, SNAPSHOT_DATE, type SnapRoute } from "@/content/snapshot";
import { formatDate, RECHECK_TEXT } from "@/content/template";
import { LinkList, OnThisPage, type LinkItem } from "@/components/seo/LinkList";
import { ResponsiveTable } from "@/components/seo/ResponsiveTable";
import {
  CompanyList,
  FactList,
  FaqList,
  PageHeader,
  PageStand,
  Paragraphs,
  ProseList,
  Section,
  SectionStandLine,
  SeoPage,
  SourcesList,
  StandLine,
  Timetable,
  WithPhoneLinks,
} from "./parts";

/**
 * Price table of all routes of one airport: fixed price and per-person prices
 * for 4, 3 and 2 seats. Below 360 px the per-person column would not fit, so
 * the three prices move under the city name. Routes that fail the publish
 * gate are plain text, without a link (content-strategy §5).
 */
function RoutesTable({ routes, airportName, hubName }: { routes: SnapRoute[]; airportName: string; hubName: string }) {
  const num = "text-right";
  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift">
      <table className="w-full border-collapse text-left text-[15px]">
        <caption className="border-b border-border/70 px-4 py-3 text-left text-sm leading-snug text-muted-foreground sm:px-5">
          Strecken ab {hubName}, jede in beide Richtungen. Richtpreis vom Flughafen in die Stadt; pro Person voraussichtlich, nach Beleg abgerechnet, inklusive {FEE_PERCENT}&nbsp;% Servicegebühr.
        </caption>
        <thead>
          <tr className="border-b border-border/70 bg-secondary/40 text-[13px] text-muted-foreground">
            <th scope="col" className="px-4 py-3 font-semibold sm:px-5">
              Nach
            </th>
            <th scope="col" className={`px-2 py-3 font-semibold ${num}`}>
              Richtpreis
            </th>
            <th scope="col" className={`px-4 py-3 font-semibold max-[359px]:hidden sm:px-5 ${num}`}>
              Pro Person
            </th>
          </tr>
        </thead>
        <tbody>
          {routes.map((r) => {
            const [p4, p3, p2] = [4, 3, 2].map((n) => receiptSeatPrice(r.pricing, "from_hub", n));
            const perPerson = [
              { p: p4, label: "zu viert" },
              { p: p3, label: "zu dritt" },
              { p: p2, label: "zu zweit" },
            ];
            const meta = (
              <span className="mt-0.5 text-[13px] text-muted-foreground">
                {r.distanceKm == null ? RECHECK_TEXT : `${r.distanceKm} km`} ·{" "}
                <span className="whitespace-nowrap">etwa {r.durationMin} Min.</span>
              </span>
            );
            return (
              <tr key={r.key} className="border-b border-border/60 align-top last:border-b-0">
                <th scope="row" className="px-4 py-3.5 font-normal sm:px-5">
                  {isLivePath(r.path) ? (
                    <Link to={r.path} className="group -my-1 inline-flex min-h-[44px] flex-col justify-center py-1">
                      <span className="font-semibold underline decoration-foreground/25 underline-offset-4 group-hover:decoration-foreground">
                        <span className="sr-only">Taxi vom {airportName} nach </span>
                        {r.city.name}
                        <span className="sr-only"> teilen</span>
                      </span>
                      {meta}
                    </Link>
                  ) : (
                    <span className="-my-1 inline-flex min-h-[44px] flex-col justify-center py-1">
                      <span className="font-semibold">{r.city.name}</span>
                      {meta}
                    </span>
                  )}
                  <span className="mt-1.5 block text-[13px] leading-snug text-muted-foreground min-[360px]:hidden">
                    Pro Person:{" "}
                    {perPerson.map(({ p, label }, i) => (
                      <Fragment key={label}>
                        {i > 0 && " · "}
                        <span className="whitespace-nowrap">
                          {label}{" "}
                          <span className={i === 0 ? "font-semibold text-foreground" : undefined}>{formatEur(p.expectedCents, "always")}</span>
                        </span>
                      </Fragment>
                    ))}
                  </span>
                </th>
                <td className={`px-2 py-3.5 ${num}`}>
                  <span className="block py-1 font-semibold">{formatEur(p4.richtpreisCents)}</span>
                </td>
                <td className={`px-4 py-3.5 max-[359px]:hidden sm:px-5 ${num}`}>
                  <span className="ml-auto grid w-max grid-cols-[auto_auto] items-baseline gap-x-2 whitespace-nowrap py-1">
                    {perPerson.map(({ p, label }, i) => (
                      <Fragment key={label}>
                        <span className="text-[13px] text-muted-foreground">{label}</span>
                        <span className={i === 0 ? "font-semibold" : "text-[13px] leading-snug text-muted-foreground"}>
                          {formatEur(p.expectedCents, "always")}
                        </span>
                      </Fragment>
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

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
  const nearby = (a.airport.nearby ?? [])
    .map((slug) => AIRPORT_BY_SLUG[slug])
    .filter(Boolean)
    .map((n) => ({ meta: n, snap: getSnapAirport(n.slug) }))
    .filter((n) => n.snap);

  const toc = [
    { id: "strecken", label: "Strecken und Preise" },
    ...(c?.taxiCost ? [{ id: "taxikosten", label: "Taxikosten" }] : []),
    { id: "nachts", label: "Nachts" },
    ...(c?.waysIntoTown ? [{ id: "wege", label: "Wege in die Stadt" }] : []),
    ...(c ? [{ id: "treffpunkt", label: "Treffpunkt" }] : []),
    ...(main ? [{ id: "taxizentralen", label: "Taxizentralen" }] : []),
    ...(faq.length ? [{ id: "fragen", label: "Fragen" }] : []),
  ];

  const routeCount = a.routes.length === 1 ? "1 Strecke" : `${a.routes.length} Strecken`;

  const more: LinkItem[] = [
    ...nearby.filter((n) => isLivePath(n.snap!.path)).map((n) => ({
      to: `/flughafen/${n.meta.slug}`,
      label: `Taxi teilen am ${n.meta.searchName}`,
      meta: n.snap!.routes.map((r) => r.city.name).join(", "),
    })),
    { to: "/flughafen", label: `Alle ${SNAP_AIRPORTS.length} Flughäfen und Strecken` },
    { to: "/so-funktionierts", label: "So funktioniert TaxiTeilen", meta: "Rollen, Preisformel, Stornieren und Auszahlung" },
  ];

  return (
    <SeoPage crumbs={entry.breadcrumbs} wide>
      <PageHeader h1={entry.h1} eyebrow={`${a.code} · ${routeCount}`}>
        {c ? (
          <Paragraphs items={c.intro} t={t} lead />
        ) : (
          <Paragraphs
            lead
            t={t}
            items={[
              main
                ? `Vom ${a.airport.searchName} teilst du dir das Taxi nach ${a.routes.map((r) => r.city.name).join(", ")}. Für die Strecke nach {city_name} liegt der Richtpreis bei {richtpreis_from_hub} fürs ganze Taxi; zu viert zahlst du voraussichtlich {p4_expected_from_hub} inklusive Servicegebühr, abgerechnet nach dem Beleg.`
                : `Vom ${a.airport.searchName} teilst du dir das Taxi in die Stadt.`,
            ]}
          />
        )}
      </PageHeader>

      <OnThisPage items={toc} className="mb-8 md:mb-10" />

      <Section id="strecken" heading={`Strecken und Preise ab ${a.hub.name}`}>
        <RoutesTable routes={a.routes} airportName={a.airport.searchName} hubName={a.hub.name} />
        <Paragraphs
          t={t}
          items={[
            "Der Richtpreis gilt fürs ganze Taxi. Mitfahrer zahlen ihren Anteil plus {fee_percent} Servicegebühr und {buffer_percent} Puffer vorab. Nach der Fahrt teilen alle den echten Preis laut Beleg zu gleichen Teilen, der Puffer kommt zurück, soweit er nicht gebraucht wird. Der Initiator, der die Fahrt anlegt und das Taxi bestellt, zahlt keine Gebühr; er trägt seinen eigenen Platz und jeden Platz, der frei bleibt.",
          ]}
        />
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
        <Timetable
          id="nachts"
          fallbackHeading={`Nachts am ${a.airport.searchName} ankommen`}
          block={c.night}
          sources={sources}
          t={t}
          caption={`Ab ${a.airport.searchName}: letzte und erste Verbindung je Ziel`}
        >
          <LinkList
            items={[
              {
                to: NIGHT_GUIDE_PATH,
                label: "Letzte Abfahrten an deutschen Flughäfen",
                meta: "Nachts gelandet, keine Bahn mehr: was du tun kannst",
              },
            ]}
          />
        </Timetable>
      ) : (
        <Section id="nachts" heading={`Nachts am ${a.airport.searchName} ankommen`}>
          <p className="max-w-[42rem] leading-relaxed text-foreground/85">
            Die Zeiten der letzten Bahnen und Busse ab diesem Flughafen prüfen wir gerade.
          </p>
          <LinkList items={[{ to: NIGHT_GUIDE_PATH, label: "Letzte Abfahrten an deutschen Flughäfen" }]} />
        </Section>
      )}

      {c?.waysIntoTown && (
        <Section id="wege" heading={c.waysIntoTown.heading ?? "Alle Wege in die Stadt"}>
          <ResponsiveTable
            caption={`Vom ${a.airport.searchName} in die Stadt`}
            headLabel="Verkehrsmittel"
            columns={[{ label: "Fahrzeit", className: "md:w-[28%]" }, { label: "Nachts" }]}
            rows={c.waysIntoTown.rows.map((row) => ({
              key: row.mode,
              head: <span className="text-[16px]">{row.mode}</span>,
              cells: [
                row.travelTime?.trim() ? t(row.travelTime) : "–",
                <>
                  <WithPhoneLinks text={t(row.night)} />
                  {row.sourceIds?.length ? <StandLine sourceIds={row.sourceIds} sources={sources} className="mt-1 block" /> : null}
                </>,
              ],
            }))}
          />
          <Paragraphs items={c.waysIntoTown.paragraphs} t={t} />
        </Section>
      )}

      {c && (
        <Section id="treffpunkt" heading={c.meetingPoint.heading ?? "Wo ihr euch trefft"}>
          <Paragraphs items={c.meetingPoint.paragraphs} t={t} />
          <FactList facts={c.meetingPoint.facts} sources={sources} />
          <SectionStandLine
            stand={c.stand}
            sourceIds={c.meetingPoint.sourceIds}
            facts={c.meetingPoint.facts}
            sources={sources}
            className="block"
          />
        </Section>
      )}

      {main && (
        <Section id="taxizentralen" heading={`Taxizentralen für die Strecke nach ${main.city.name}`}>
          <p className="max-w-[42rem] leading-relaxed text-foreground/85">
            Der Initiator bestellt das Taxi selbst. Die Zentralen für die anderen Strecken stehen auf der jeweiligen Streckenseite.
          </p>
          <CompanyList companies={main.companies} route={main} />
        </Section>
      )}

      {c?.localTips?.length ? (
        <Section id="tipps" heading="Gut zu wissen">
          <ProseList items={c.localTips} t={t} />
        </Section>
      ) : null}

      {faq.length > 0 && (
        <Section id="fragen" heading={`Häufige Fragen zum Taxi am ${a.airport.searchName}`}>
          <FaqList items={faq} name={`faq-${a.airport.slug}`} />
        </Section>
      )}

      <Section id="weitere-flughaefen" heading="Weitere Flughäfen">
        <LinkList items={more} />
      </Section>

      {sources.length > 0 && (
        <Section id="quellen" heading="Quellen">
          <SourcesList sources={sources} />
        </Section>
      )}

      <PageStand>
        Stand {formatDate(d.lastmod)}. Preise aus den Streckendaten von TaxiTeilen vom {formatDate(SNAPSHOT_DATE)}, Anteile berechnet mit
        derselben Formel wie beim Buchen.
      </PageStand>
    </SeoPage>
  );
};

export default AirportPage;
