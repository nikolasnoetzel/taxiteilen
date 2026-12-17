import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { getCatalogEntry, isLivePath, NIGHT_GUIDE_PATH } from "@/content/catalog";
import { SNAP_AIRPORTS, SNAP_ROUTES, SNAPSHOT_DATE, type SnapRoute } from "@/content/snapshot";
import { FEE_PERCENT, formatEur, receiptSeatPrice } from "@/content/prices";
import { fill, formatDate, RECHECK_TEXT } from "@/content/template";
import { LinkList } from "@/components/seo/LinkList";
import { PageHeader, PageStand, Paragraphs, Section, SeoPage } from "./parts";

const t = (s: string) => fill(s, { where: "/flughafen" });

/**
 * /flughafen: every airport with its routes, the whole-taxi price and the
 * per-person price for four seats. Airports and routes that fail the publish
 * gate are listed as plain text, without a link (content-strategy §5).
 */
const AirportsIndex = () => {
  const entry = getCatalogEntry("/flughafen")!;
  const num = "text-right";
  const stats: [string, string][] = [
    [String(SNAP_AIRPORTS.length), "Flughäfen"],
    [String(SNAP_ROUTES.length), "Strecken, jede in beide Richtungen"],
    // Soft hyphen: the tile is 68px wide on a 320px phone, and without it the
    // word broke as "Servicegeb / ühr" (hyphens:auto depends on the browser's dictionaries).
    [`${FEE_PERCENT} %`, "Service\u00ADgebühr für Mitfahrer"],
  ];

  return (
    <SeoPage crumbs={entry.breadcrumbs} width="full">
      <PageHeader h1={entry.h1} eyebrow="Taxi teilen in Deutschland">
        <Paragraphs
          lead
          t={t}
          items={[
            "TaxiTeilen gibt es an {airports_count} Flughäfen mit {routes_count} Strecken. Der Richtpreis vom Flughafen gilt fürs ganze Taxi. Daneben steht, was du voraussichtlich zahlst, wenn ihr zu viert fahrt, inklusive {fee_percent} Servicegebühr. Abgerechnet wird der echte Preis laut Beleg.",
          ]}
        />
        <dl className="grid max-w-2xl grid-cols-3 gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/70">
          {stats.map(([v, k]) => (
            // justify-end: with column-reverse it packs the tile at the top, so the
            // three numbers line up however many lines their labels take
            <div key={k} className="flex flex-col-reverse justify-end bg-card px-3 py-3 sm:px-4">
              <dt className="mt-0.5 text-xs leading-snug text-muted-foreground sm:text-[13px]">{k}</dt>
              <dd className="text-2xl font-bold tracking-tight">{v}</dd>
            </div>
          ))}
        </dl>
      </PageHeader>

      <nav aria-label="Flughafen wählen" className="-mx-5 mb-2 md:mx-0">
        <ul className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-1 md:flex-wrap md:overflow-visible md:px-0">
          {SNAP_AIRPORTS.map((a) => (
            <li key={a.code} className="shrink-0">
              <a
                href={`#${a.airport.slug}`}
                className="inline-flex h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-semibold transition-colors hover:border-foreground/40"
              >
                {a.hub.city_name}
                <span className="text-xs font-bold tracking-wider text-muted-foreground">{a.code}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="grid gap-4 py-8 md:grid-cols-2 md:gap-5 md:py-10 xl:grid-cols-3">
        {SNAP_AIRPORTS.map((a) => (
          <section
            key={a.code}
            id={a.airport.slug}
            aria-labelledby={`${a.airport.slug}-titel`}
            className="flex scroll-mt-24 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift"
          >
            <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-5 sm:pt-5">
              <h2 id={`${a.airport.slug}-titel`} className="min-w-0 text-xl font-bold leading-snug tracking-tight">
                {isLivePath(a.path) ? (
                  <Link to={a.path} className="underline-offset-4 hover:underline">
                    {a.airport.searchName}
                  </Link>
                ) : (
                  a.airport.searchName
                )}
              </h2>
              <span className="mt-0.5 shrink-0 rounded-full bg-accent px-2.5 py-1 text-xs font-bold tracking-wider text-accent-foreground">
                {a.code}
              </span>
            </div>
            <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[14px] tabular-nums sm:text-[15px]">
              <caption className="sr-only">
                Strecken ab {a.hub.name}: Richtpreis fürs ganze Taxi und voraussichtlicher Preis pro Person zu viert
              </caption>
              <thead>
                <tr className="border-y border-border/70 bg-secondary/40 text-[13px] text-muted-foreground">
                  <th scope="col" className="px-2.5 py-2.5 font-semibold sm:px-5">
                    Nach
                  </th>
                  <th scope="col" className={`px-1.5 py-2.5 font-semibold sm:px-2 ${num}`}>
                    Richtpreis
                  </th>
                  <th scope="col" className={`px-2.5 py-2.5 font-semibold sm:px-5 ${num}`}>
                    Zu viert heute p.&nbsp;P.
                  </th>
                </tr>
              </thead>
              <tbody>
                {a.routes.map((r) => (
                  <tr key={r.key} className="border-b border-border/60 align-top last:border-b-0">
                    <th scope="row" className="px-2.5 py-2 font-normal sm:px-5">
                      {isLivePath(r.path) ? (
                        <Link to={r.path} className="group inline-flex min-h-[44px] flex-col justify-center">
                          <span className="font-semibold underline decoration-foreground/25 underline-offset-4 group-hover:decoration-foreground">
                            <span className="sr-only">Taxi vom {a.airport.searchName} nach </span>
                            {r.city.name}
                            <span className="sr-only"> teilen</span>
                          </span>
                          <RouteMeta route={r} />
                        </Link>
                      ) : (
                        <span className="inline-flex min-h-[44px] flex-col justify-center">
                          <span className="font-semibold">{r.city.name}</span>
                          <RouteMeta route={r} />
                        </span>
                      )}
                    </th>
                    <td className={`px-1.5 py-2 sm:px-2 ${num}`}>
                      <span className="flex min-h-[44px] items-center justify-end">{formatEur(receiptSeatPrice(r.pricing, "from_hub", 4).richtpreisCents)}</span>
                    </td>
                    <td className={`px-2.5 py-2 font-semibold sm:px-5 ${num}`}>
                      <span className="flex min-h-[44px] flex-col items-end justify-center whitespace-nowrap">
                        <span>{formatEur(receiptSeatPrice(r.pricing, "from_hub", 4).todayCents, "always")}</span>
                        <span className="text-[12px] font-normal text-muted-foreground">
                          ca. {formatEur(receiptSeatPrice(r.pricing, "from_hub", 4).expectedCents, "always")}
                        </span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {isLivePath(a.path) && (
              <Link
                to={a.path}
                className="group mt-auto flex min-h-[52px] items-center justify-between gap-3 border-t border-border/70 px-4 text-sm font-semibold transition-colors hover:bg-secondary/40 sm:px-5"
              >
                <span>
                  Alles zum {a.airport.searchName}
                  <span className="sr-only">: Taxipreise, Nachtverbindungen und Taxizentralen</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
              </Link>
            )}
          </section>
        ))}
      </div>

      <Section id="weiter" heading="Weiter">
        <LinkList
          className="max-w-3xl"
          items={[
            { to: "/so-funktionierts", label: "So funktioniert TaxiTeilen", meta: "Wie der Taxipreis geteilt wird und wer was zahlt" },
            {
              to: NIGHT_GUIDE_PATH,
              label: "Nachts gelandet: letzte Abfahrten an deutschen Flughäfen",
            },
            { to: "/faq", label: "Häufige Fragen zu Preis, Bezahlung und Stornierung" },
          ]}
        />
      </Section>

      <PageStand>Stand der Preise: {formatDate(SNAPSHOT_DATE)}. Anteile berechnet mit derselben Formel wie beim Buchen.</PageStand>
    </SeoPage>
  );
};

function RouteMeta({ route: r }: { route: SnapRoute }) {
  return (
    <span className="text-[13px] text-muted-foreground">
      {r.distanceKm == null ? RECHECK_TEXT : `${r.distanceKm} km`} ·{" "}
      <span className="whitespace-nowrap">etwa {r.durationMin} Min.</span>
    </span>
  );
}

export default AirportsIndex;
