import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/Logo";
import { SNAP_AIRPORTS } from "@/content/snapshot";
import { getCatalogEntry, isLivePath, NIGHT_GUIDE_PATH } from "@/content/catalog";

const linkClass =
  "flex min-h-[44px] items-center text-muted-foreground transition-colors hover:text-foreground md:min-h-0 md:py-1";

const textClass = "flex min-h-[44px] items-center text-muted-foreground md:min-h-0 md:py-1";

/** A catalog page that is built but fails the publish gate. App routes (/fahrt-erstellen) are not catalog pages. */
const isGated = (to: string) => getCatalogEntry(to) !== undefined && !isLivePath(to);

const PLATFORM_LINKS: [string, string][] = [
  ["/flughafen", "Flughäfen und Strecken"],
  ["/so-funktionierts", "So funktioniert's"],
  ["/faq", "Häufige Fragen"],
  [NIGHT_GUIDE_PATH, "Nachts gelandet: letzte Bahnen"],
  ["/ueber-uns", "Über uns"],
  ["/fahrt-erstellen", "Fahrt anbieten"],
];

/**
 * Internal pages are linked only while they pass the publish gate
 * (content-strategy §5): a noindex airport is listed as plain text, a draft
 * such as /ueber-uns is left out. The legal pages stay linked (Impressum and
 * Datenschutz must be reachable from every page) even while they are noindex.
 */
const LEGAL_LINKS: [string, string][] = [
  ["/agb", "AGB"],
  ["/datenschutz", "Datenschutz"],
  ["/impressum", "Impressum"],
  ["/bildnachweise", "Bildnachweise"],
];

const Footer = () => {
  // Build year in the prerendered HTML and on hydration (identical), then the
  // visitor's current year after mount (pages built in December, read in January).
  const [year, setYear] = useState<number>(() =>
    typeof __BUILD_YEAR__ === "number" ? __BUILD_YEAR__ : new Date().getFullYear(),
  );
  useEffect(() => {
    setYear(new Date().getFullYear());
  }, []);

  return (
    <footer className="border-t border-border bg-background">
      <div className="container pt-12 pb-[max(3rem,env(safe-area-inset-bottom))] md:py-14">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12 md:gap-8">
          <div className="max-w-sm space-y-3 md:col-span-4">
            <Logo className="-my-1.5 h-11" />
            <p className="text-sm leading-relaxed text-muted-foreground">
              Teil dir das Taxi vom Flughafen. Richtpreis pro Strecke, abgerechnet wird der echte Taxipreis zu gleichen Teilen, kostenlose Stornierung bis
              24&nbsp;Stunden vor der Abfahrt.
            </p>
          </div>

          <nav aria-label="Flughäfen" className="text-sm md:col-span-4">
            <p className="pb-1 font-semibold md:pb-3">Flughäfen</p>
            <ul className="grid grid-cols-2 gap-x-6">
              {SNAP_AIRPORTS.map((a) => (
                <li key={a.code}>
                  {isLivePath(a.path) ? (
                    <Link to={a.path} className={linkClass}>
                      {a.airport.titleName}
                    </Link>
                  ) : (
                    <span className={textClass}>{a.airport.titleName}</span>
                  )}
                </li>
              ))}
            </ul>
          </nav>

          <div className="grid grid-cols-2 gap-x-6 gap-y-8 text-sm md:col-span-4">
            <nav aria-label="TaxiTeilen">
              <p className="pb-1 font-semibold md:pb-3">TaxiTeilen</p>
              <ul>
                {PLATFORM_LINKS.filter(([to]) => !isGated(to)).map(([to, label]) => (
                  <li key={to}>
                    <Link to={to} className={linkClass}>
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <nav aria-label="Rechtliches">
              <p className="pb-1 font-semibold md:pb-3">Rechtliches</p>
              <ul>
                {LEGAL_LINKS.map(([to, label]) => (
                  <li key={to}>
                    <Link to={to} className={linkClass}>
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </div>

        <div className="mt-10 border-t border-border pt-6 text-xs leading-relaxed text-muted-foreground md:mt-12">
          <p>
            TaxiTeilen vermittelt Fahrgemeinschaften. Wir sind kein Taxiunternehmen und keine Vertragspartei der Beförderung.
            © {year} TaxiTeilen
          </p>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
