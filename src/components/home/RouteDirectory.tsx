import { Link } from "react-router-dom";
import { ArrowRight, ChevronRight, Search } from "lucide-react";
import { SNAP_AIRPORTS, type SnapRoute } from "@/content/snapshot";
import { formatEur, receiptSeatPrice } from "@/content/prices";
import { fill } from "@/content/template";
import { isLivePath } from "@/content/catalog";

const g = (s: string) => fill(s, { where: "home route directory" });

/**
 * Every airport and route as plain, crawlable links (content-strategy §5),
 * prices from the snapshot and src/lib/pricing.ts. Each route row links to
 * its route page; the round search button next to it opens the search with
 * the route preselected (vom Flughafen), like the old "Beliebte Strecken"
 * cards did. Airports and routes that fail the publish gate are shown as
 * plain text (no link to a noindex page, content-strategy §5); their search
 * button stays.
 */
export function RouteDirectory() {
  return (
    <section id="strecken" aria-labelledby="strecken-titel" className="scroll-mt-20 border-t border-border">
      <div className="container py-16 md:py-24">
        <div className="max-w-2xl">
          <h2 id="strecken-titel" className="[text-wrap:balance] text-[2rem] font-bold leading-tight md:text-5xl">
            {g("{airports_count} Flughäfen, {routes_count} Strecken")}
          </h2>
          <p className="mt-4 text-[17px] leading-relaxed text-muted-foreground md:text-lg">
            Jede Strecke gibt es in beide Richtungen. Unter dem Ort steht der Richtpreis fürs ganze Taxi vom Flughafen, rechts der
            voraussichtliche Preis pro Person, wenn ihr zu viert fahrt. Abgerechnet wird der echte Preis laut Beleg.
          </p>
        </div>

        <ul className="mt-8 gap-5 md:mt-12 md:columns-2 lg:columns-3">
          {SNAP_AIRPORTS.map((a) => (
            <li
              key={a.code}
              className="mb-4 break-inside-avoid overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift md:mb-5"
            >
              {isLivePath(a.path) ? (
                <Link
                  to={a.path}
                  className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-secondary/60 sm:px-5"
                >
                  <AirportName name={a.airport.searchName} code={a.code} />
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              ) : (
                <div className="flex min-h-[56px] items-center px-4 py-3 sm:px-5">
                  <AirportName name={a.airport.searchName} code={a.code} />
                </div>
              )}
              <ul className="border-t border-border/70">
                {a.routes.map((r) => (
                  <RouteRow key={r.key} route={r} />
                ))}
              </ul>
            </li>
          ))}
        </ul>

        <p className="mt-6">
          <Link
            to="/flughafen"
            className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold underline-offset-4 hover:underline"
          >
            Alle Flughäfen und Strecken mit Preisen <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </p>
      </div>
    </section>
  );
}

function AirportName({ name, code }: { name: string; code: string }) {
  return (
    <span className="min-w-0">
      <span className="font-display text-[17px] font-bold">{name}</span>
      {!name.includes(code) && (
        <>
          {" "}
          <span className="text-xs font-bold tracking-wider text-muted-foreground">{code}</span>
        </>
      )}
    </span>
  );
}

function RouteRow({ route: r }: { route: SnapRoute }) {
  const p4 = receiptSeatPrice(r.pricing, "from_hub", 4);
  const facts = [
    r.distanceKm != null ? `${r.distanceKm} km` : null,
    `etwa ${r.durationMin} Min.`,
    `Richtpreis ${formatEur(p4.richtpreisCents)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const rowClass = "flex min-h-[60px] min-w-0 flex-1 items-center justify-between gap-3 py-2.5 pl-4 sm:pl-5";
  const body = (
    <>
      <span className="min-w-0">
        <span className="block font-semibold leading-snug">
          <span className="sr-only">{r.hub.name} ↔ </span>
          {r.city.name}
        </span>
        <span className="block text-[13px] text-muted-foreground">{facts}</span>
      </span>
      <span className="shrink-0 text-right tabular-nums">
        {/* PAngV: what is charged today is the largest figure, the expected share below */}
        <span className="block font-display font-bold">Heute {formatEur(p4.todayCents, "always")}</span>
        <span className="block text-[11px] text-muted-foreground">
          voraussichtlich {formatEur(p4.expectedCents, "always")} p.&nbsp;P. zu viert
        </span>
      </span>
    </>
  );
  return (
    <li className="flex items-center gap-1 border-b border-border/60 pr-2 last:border-b-0">
      {isLivePath(r.path) ? (
        <Link to={r.path} className={`${rowClass} transition-colors hover:text-foreground/80`}>
          {body}
        </Link>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
      <Link
        to={`/suche?route=${r.id}&richtung=from_hub`}
        aria-label={`Fahrten von ${r.hub.name} nach ${r.city.name} suchen`}
        title="Fahrten suchen"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary transition-colors hover:bg-accent active:bg-accent"
      >
        <Search className="h-4 w-4" aria-hidden />
      </Link>
    </li>
  );
}
