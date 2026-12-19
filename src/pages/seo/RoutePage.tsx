import { useParams } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import { getCatalogEntry, filledFaq, isLivePath, NIGHT_GUIDE_PATH } from "@/content/catalog";
import { airportPageData, routePageDataBySlugs } from "@/content/page-data";
import { formatEur, receiptSeatPrice } from "@/content/prices";
import { SNAPSHOT_DATE } from "@/content/snapshot";
import { formatDate, TOPUP_LIMIT_TEXT } from "@/content/template";
import { LinkList, OnThisPage, type LinkItem } from "@/components/seo/LinkList";
import { RouteBookingCard } from "@/components/seo/RouteBookingCard";
import { StickyRouteBar } from "@/components/seo/StickyRouteBar";
import {
  CompanyList,
  FactList,
  FaqList,
  PageHeader,
  PageStand,
  Paragraphs,
  ProseList,
  RouteCtas,
  PriceFormula,
  SeatPriceTable,
  Section,
  SectionStandLine,
  SeoPage,
  SourcesList,
  Timetable,
} from "./parts";

/**
 * /flughafen/:airport/:city: one page for both directions. Numbers come from
 * the snapshot and src/lib/pricing.ts; copy and facts from
 * src/content/routes/{airport}--{city}.ts when it exists. Without a content
 * file the page shows snapshot data only (and the catalog marks it noindex).
 *
 * Layout: answer-first header, then the booking card (in the flow on phones,
 * sticky in a right column from `lg`), sections with stable ids, and a
 * CSS-sticky action bar at the bottom on phones.
 */
const RoutePage = () => {
  const { airport = "", city = "" } = useParams();
  const d = routePageDataBySlugs(airport, city);
  const entry = d ? getCatalogEntry(d.snap.path) : undefined;
  if (!d || !entry) return <NotFound />;

  const { snap: r, content: c, t } = d;
  const sources = c?.sources ?? [];
  // Only pages that pass the publish gate are linked (content-strategy §5).
  const siblings = airportPageData(r.airport.slug)?.routes.filter((x) => x.snap.key !== r.key && isLivePath(x.snap.path)) ?? [];
  const airportPath = `/flughafen/${r.airport.slug}`;
  const faq = c ? filledFaq(c.faq, t) : [];
  const hasHubSideCompany = r.companies.some((co) => co.side === "hub");
  const sameCity = r.city.id === r.hub.city_id;

  const toc = [
    { id: "preise", label: "Preise" },
    { id: "nachts", label: "Vom Flughafen" },
    { id: "zum-flughafen", label: "Zum Flughafen" },
    { id: "taxizentralen", label: "Taxizentralen" },
    ...(c ? [{ id: "treffpunkt", label: "Treffpunkt" }] : []),
    ...(faq.length ? [{ id: "fragen", label: "Fragen" }] : []),
    ...(sources.length ? [{ id: "quellen", label: "Quellen" }] : []),
  ];

  const more: LinkItem[] = [
    ...(isLivePath(airportPath)
      ? [
          {
            to: airportPath,
            label: `Alles zum ${r.airport.searchName}`,
            meta: "Alle Strecken, Taxipreise und Nachtverbindungen",
          },
        ]
      : []),
    ...siblings.map((s) => ({
      to: s.snap.path,
      label: `Taxi vom ${r.airport.searchName} nach ${s.snap.city.name} teilen`,
      meta: `Richtpreis ${formatEur(receiptSeatPrice(s.snap.pricing, "from_hub", 4).richtpreisCents)}, zu viert heute ${formatEur(receiptSeatPrice(s.snap.pricing, "from_hub", 4).todayCents, "always")}, voraussichtlich ${formatEur(receiptSeatPrice(s.snap.pricing, "from_hub", 4).expectedCents, "always")} pro Person`,
    })),
    {
      to: NIGHT_GUIDE_PATH,
      label: "Nachts gelandet: letzte Abfahrten an deutschen Flughäfen",
    },
    { to: "/so-funktionierts", label: "So funktioniert TaxiTeilen", meta: "Rollen, Preisformel, Stornieren und Auszahlung" },
  ];

  return (
    <SeoPage crumbs={entry.breadcrumbs} width="full" bottomBar={<StickyRouteBar route={r} />}>
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-x-14 xl:gap-x-20">
        <PageHeader className="lg:col-start-1 lg:row-start-1" eyebrow={`Strecke ab ${r.airport.searchName}`} h1={entry.h1}>
          {c ? (
            <Paragraphs items={c.intro} t={t} lead />
          ) : (
            <Paragraphs
              lead
              t={t}
              items={[
                "Für die Taxifahrt zwischen {hub_name} und {city_name} nennen wir einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlst du zum Flughafen heute {p4_today} und am Ende voraussichtlich {p4_expected} inklusive Servicegebühr. Abgerechnet wird der echte Preis laut Beleg.",
              ]}
            />
          )}
        </PageHeader>

        <aside aria-label="Preis und Fahrt finden" className="mb-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mb-0 lg:pt-6">
          <div className="lg:sticky lg:top-24">
            <RouteBookingCard route={r} />
          </div>
        </aside>

        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <OnThisPage items={toc} className="mb-8 md:mb-10" />

          <Section id="preise" heading="Allein oder geteilt: was du zahlst">
            <Paragraphs
              t={t}
              items={[
                "Der Richtpreis gilt fürs ganze Taxi: {richtpreis_both}. Beim Buchen zahlst du deinen Anteil daran plus {fee_percent} Servicegebühr und {buffer_percent} Puffer. Nach der Fahrt teilen alle den echten Preis laut Beleg zu gleichen Teilen, auch der Initiator. Was vom Puffer übrig bleibt, bekommst du zurück. Wird das Taxi teurer als der Puffer abdeckt, zahlen alle den Mehrbetrag zu gleichen Teilen, höchstens bis zum {topup_limit}n des Richtpreises.",
              ]}
            />
            <PriceFormula pricing={r.pricing} dir="to_hub" seats={4} label={`Von ${r.city.name} zum Flughafen`} />
            {(["to_hub", "from_hub"] as const).map((dir) => (
              <SeatPriceTable
                key={dir}
                pricing={r.pricing}
                dir={dir}
                caption={`${dir === "to_hub" ? `${r.city.name} → ${r.hub.name}` : `${r.hub.name} → ${r.city.name}`}: Richtpreis ${formatEur(receiptSeatPrice(r.pricing, dir, 4).richtpreisCents)} fürs ganze Taxi`}
              />
            ))}
            <p className="max-w-[42rem] text-sm leading-relaxed text-muted-foreground">
              Der Initiator ist die Person, die die Fahrt anlegt und das Taxi bestellt. Er zahlt keine Gebühr und trägt seinen Platz wie
              alle anderen; einen freien Platz trägt er zusätzlich. Wird das Taxi teurer, teilen alle den Mehrbetrag zu gleichen Teilen,
              bis zur Höchstgrenze, dem {TOPUP_LIMIT_TEXT}n des Richtpreises. Was darüber liegt, trägt der Initiator; auf die
              Mitfahrenden wird nie mehr als die Höchstgrenze verteilt.
            </p>
          </Section>

          {c && c.facts.length > 0 && (
            <Section id="auf-einen-blick" heading="Auf einen Blick">
              <FactList facts={c.facts} sources={sources} />
            </Section>
          )}

          {c ? (
            <Timetable
              id="nachts"
              fallbackHeading={`Vom Flughafen nach ${r.city.name}`}
              block={c.fromHub}
              sources={sources}
              t={t}
              caption={`Ab ${r.airport.searchName}: letzte und erste Verbindung`}
            >
              <RouteCtas route={r} direction="from_hub" />
            </Timetable>
          ) : (
            <Section id="nachts" heading={`Vom Flughafen nach ${r.city.name}`}>
              <p className="max-w-[42rem] leading-relaxed text-foreground/85">
                Die Zeiten der letzten Bahnen und Busse für diese Strecke prüfen wir gerade.
              </p>
              <RouteCtas route={r} direction="from_hub" />
            </Section>
          )}

          {c?.toHub ? (
            <Timetable
              id="zum-flughafen"
              fallbackHeading={`Von ${r.city.name} zum Flughafen`}
              block={c.toHub}
              sources={sources}
              t={t}
              caption={`Ab ${r.city.name}: erste Verbindung zum Flughafen`}
            >
              <RouteCtas route={r} direction="to_hub" />
            </Timetable>
          ) : (
            <Section id="zum-flughafen" heading={`Von ${r.city.name} zum Flughafen`}>
              <Paragraphs t={t} items={["Die Strecke gilt auch in diese Richtung, mit einem Richtpreis von {richtpreis_to_hub} fürs ganze Taxi."]} />
              <RouteCtas route={r} direction="to_hub" />
            </Section>
          )}

          {c?.taxiContext && (
            <Section id="taxipreis" heading={c.taxiContext.heading ?? `Was ein Taxi nach ${r.city.name} kostet`}>
              <Paragraphs items={c.taxiContext.paragraphs} t={t} />
              <FactList facts={c.taxiContext.facts} sources={sources} />
              <SectionStandLine
                stand={c.stand}
                sourceIds={c.taxiContext.sourceIds}
                facts={c.taxiContext.facts}
                sources={sources}
                className="block"
              />
            </Section>
          )}

          <Section id="taxizentralen" heading="Taxizentralen für diese Strecke">
            <p className="max-w-[42rem] leading-relaxed text-foreground/85">
              Der Initiator bestellt das Taxi selbst und zahlt den Fahrer direkt.
              {hasHubSideCompany && !sameCity
                ? ` Zuerst stehen die Zentralen aus ${r.city.name}, danach die aus ${r.hub.city_name}.`
                : null}
            </p>
            <CompanyList companies={r.companies} route={r} />
          </Section>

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

          {c?.localTips?.length ? (
            <Section id="tipps" heading="Gut zu wissen">
              <ProseList items={c.localTips} t={t} />
            </Section>
          ) : null}

          {faq.length > 0 && (
            <Section id="fragen" heading="Häufige Fragen">
              <FaqList items={faq} name={`faq-${r.key}`} />
            </Section>
          )}

          <Section id="weitere-strecken" heading={`Weitere Strecken ab ${r.hub.name}`}>
            <LinkList items={more} />
          </Section>

          {sources.length > 0 && (
            <Section id="quellen" heading="Quellen">
              <SourcesList sources={sources} />
            </Section>
          )}

          <PageStand>
            Stand {formatDate(d.lastmod)}. Preise aus den Streckendaten von TaxiTeilen vom {formatDate(SNAPSHOT_DATE)}, Anteile
            berechnet mit derselben Formel wie beim Buchen.
          </PageStand>
        </div>
      </div>
    </SeoPage>
  );
};

export default RoutePage;
