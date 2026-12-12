import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/Logo";

const Footer = () => {
  // Build year in the prerendered HTML and on hydration (identical), then the
  // visitor's current year after mount (pages built in December, read in January).
  const [year, setYear] = useState<number>(() =>
    typeof __BUILD_YEAR__ === "number" ? __BUILD_YEAR__ : new Date().getFullYear()
  );
  useEffect(() => {
    setYear(new Date().getFullYear());
  }, []);

  return (
    <footer className="border-t border-border bg-background">
      <div className="container pt-12 pb-[max(3rem,env(safe-area-inset-bottom))] md:py-14">
        <div className="flex flex-col gap-10 md:flex-row md:items-start md:justify-between">
          <div className="max-w-sm space-y-3">
            <Logo className="-my-1.5 h-11" />
            <p className="text-sm leading-relaxed text-muted-foreground">
              Teil dir das Taxi vom Flughafen. Fester Streckenpreis, Anteil vorab bezahlt,
              kostenlose Stornierung bis 24&nbsp;Stunden vor Abfahrt.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-x-6 gap-y-8 text-sm md:gap-10">
            <div className="md:space-y-2.5">
              <p className="pb-1 font-semibold md:pb-0">Plattform</p>
              <Link to="/flughafen" className="block py-2.5 text-muted-foreground hover:text-foreground transition-colors md:py-0">Flughäfen und Strecken</Link>
              <Link to="/so-funktionierts" className="block py-2.5 text-muted-foreground hover:text-foreground transition-colors md:py-0">So funktioniert's</Link>
              <Link to="/faq" className="block py-2.5 text-muted-foreground hover:text-foreground transition-colors md:py-0">Häufige Fragen</Link>
              <Link to="/fahrt-erstellen" className="block py-2.5 text-muted-foreground hover:text-foreground transition-colors md:py-0">Fahrt anbieten</Link>
            </div>
            <div className="md:space-y-2.5">
              <p className="pb-1 font-semibold md:pb-0">Rechtliches</p>
              <Link to="/agb" className="block py-2.5 text-muted-foreground hover:text-foreground transition-colors md:py-0">AGB</Link>
              <Link to="/datenschutz" className="block py-2.5 text-muted-foreground hover:text-foreground transition-colors md:py-0">Datenschutz</Link>
              <Link to="/impressum" className="block py-2.5 text-muted-foreground hover:text-foreground transition-colors md:py-0">Impressum</Link>
              <Link to="/bildnachweise" className="block py-2.5 text-muted-foreground hover:text-foreground transition-colors md:py-0">Bildnachweise</Link>
            </div>
          </div>
        </div>

        <div className="mt-10 border-t border-border pt-6 text-xs text-muted-foreground md:mt-12">
          <p>
            TaxiTeilen vermittelt Fahrgemeinschaften. Wir sind kein Taxiunternehmen
            und keine Vertragspartei der Beförderung. © {year} TaxiTeilen
          </p>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
