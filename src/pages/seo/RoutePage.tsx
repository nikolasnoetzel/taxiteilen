import { Link, useParams } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import { getCatalogEntry, filledFaq } from "@/content/catalog";
import { airportPageData, routePageDataBySlugs } from "@/content/page-data";
import { formatDate } from "@/content/template";
import {
  CompanyList,
  FactList,
  FaqList,
  PageHeader,
  Paragraphs,
  RouteCtas,
  RouteKeyFacts,
  SeatPriceTable,
  Section,
  SeoPage,
  SourcesList,
  StandLine,
  Timetable,
} from "./parts";

/**
 * /flughafen/:airport/:city — one page for both directions. Numbers come from
 * the snapshot and src/lib/pricing.ts; copy and facts from
 * src/content/routes/{airport}--{city}.ts when it exists. Without a content
 * file the page shows snapshot data only (and the catalog marks it noindex).
 */
const RoutePage = () => {
  const { airport = "", city = "" } = useParams();
  const d = routePageDataBySlugs(airport, city);
  const entry = d ? getCatalogEntry(d.snap.path) : undefined;
  if (!d || !entry) return <NotFound />;

  const { snap: r, content: c, t } = d;
  const sources = c?.sources ?? [];
  const siblings = airportPageData(r.airport.slug)?.routes.filter((x) => x.snap.key !== r.key) ?? [];
  const faq = c ? filledFaq(c.faq, t) : [];

  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1}>
        {c ? (
          <Paragraphs items={c.intro} t={t} />
        ) : (
          <p className="text-base leading-relaxed">
            {t(
              "Für die Taxifahrt zwischen {hub_name} und {city_name} rechnen wir mit {fixed_price} Festpreis, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr. Die Strecke gilt in beide Richtungen.",
            )}
          </p>
        )}
        <RouteKeyFacts route={r} />
      </PageHeader>

      <Section id="preise" heading="Was du zahlst">
        <p className="leading-relaxed">
          {t(
            "Der Festpreis von {fixed_price} gilt fürs ganze Taxi. Als Mitfahrer zahlst du den Platzpreis plus {fee_percent} Servicegebühr. Der Initiator bestellt und bezahlt das Taxi; er zahlt keine Gebühr und trägt seinen eigenen Platz und jeden Platz, der frei bleibt.",
          )}
        </p>
        <SeatPriceTable fixedPriceCents={r.fixedPriceCents} caption={`${r.hub.name} ↔ ${r.city.name}, beide Richtungen`} />
      </Section>

      {c && c.facts.length > 0 && (
        <Section id="auf-einen-blick" heading="Auf einen Blick">
          <FactList facts={c.facts} sources={sources} />
        </Section>
      )}

      {c ? (
        <Timetable id="nachts" fallbackHeading={`Vom Flughafen nach ${r.city.name}`} block={c.fromHub} sources={sources} t={t}>
          <RouteCtas route={r} direction="from_hub" />
        </Timetable>
      ) : (
        <Section id="nachts" heading={`Vom Flughafen nach ${r.city.name}`}>
          <p className="leading-relaxed">Die Zeiten der letzten Bahnen und Busse für diese Strecke werden gerade geprüft.</p>
          <RouteCtas route={r} direction="from_hub" />
        </Section>
      )}

      {c?.toHub ? (
        <Timetable id="zum-flughafen" fallbackHeading={`Von ${r.city.name} zum Flughafen`} block={c.toHub} sources={sources} t={t}>
          <RouteCtas route={r} direction="to_hub" />
        </Timetable>
      ) : (
        <Section id="zum-flughafen" heading={`Von ${r.city.name} zum Flughafen`}>
          <p className="leading-relaxed">
            {t("Die Strecke gilt auch in diese Richtung, zum selben Festpreis von {fixed_price}.")}
          </p>
          <RouteCtas route={r} direction="to_hub" />
        </Section>
      )}

      {c?.taxiContext && (
        <Section id="taxipreis" heading={c.taxiContext.heading ?? "Was ein Taxi kostet"}>
          <Paragraphs items={c.taxiContext.paragraphs} t={t} />
          <FactList facts={c.taxiContext.facts} sources={sources} />
          <StandLine stand={c.stand} sourceIds={c.taxiContext.sourceIds} sources={sources} />
        </Section>
      )}

      <Section id="taxizentralen" heading="Taxizentralen für diese Strecke">
        <p className="leading-relaxed">
          Der Initiator bestellt das Taxi selbst. Die Zentralen der Stadtseite stehen zuerst, die der Flughafenseite danach.
        </p>
        <CompanyList companies={r.companies} />
      </Section>

      {c && (
        <Section id="treffpunkt" heading={c.meetingPoint.heading ?? "Wo ihr euch trefft"}>
          <Paragraphs items={c.meetingPoint.paragraphs} t={t} />
          <StandLine stand={c.stand} sourceIds={c.meetingPoint.sourceIds} sources={sources} />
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
        <Section id="fragen" heading="Häufige Fragen">
          <FaqList items={faq} name={`faq-${r.key}`} />
        </Section>
      )}

      <Section id="weitere-strecken" heading={`Weitere Strecken ab ${r.hub.name}`}>
        <ul className="space-y-1">
          <li>
            <Link to={`/flughafen/${r.airport.slug}`} className="inline-flex min-h-[44px] items-center underline underline-offset-4">
              Alles zum {r.airport.searchName}
            </Link>
          </li>
          {siblings.map((s) => (
            <li key={s.snap.key}>
              <Link to={s.snap.path} className="inline-flex min-h-[44px] items-center underline underline-offset-4">
                Taxi vom {r.airport.searchName} nach {s.snap.city.name} teilen
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      {sources.length > 0 && (
        <Section id="quellen" heading="Quellen">
          <SourcesList sources={sources} />
        </Section>
      )}

      <p className="border-t border-border pt-6 text-sm text-muted-foreground">
        Stand: {formatDate(d.lastmod)}. Preise aus den Streckendaten von TaxiTeilen, Anteile berechnet mit derselben Formel wie beim Buchen.
      </p>
    </SeoPage>
  );
};

export default RoutePage;
