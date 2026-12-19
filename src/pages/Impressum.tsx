import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Badge } from "@/components/ui/badge";

/** Operator data as on the other sites of NMLN Verwaltung GmbH (Handelsregister Kiel, HRB 26289 KI). */
const Impressum = () => {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex-1 px-5 py-10 md:px-4 md:py-12">
        <article className="mx-auto max-w-[720px] space-y-8 break-words max-sm:hyphens-auto">
          <header className="space-y-3">
            <h1 className="font-display text-3xl font-bold text-foreground sm:text-4xl">
              Impressum
            </h1>
            <Badge variant="outline" className="text-muted-foreground">
              Angaben gemäß § 5 DDG
            </Badge>
          </header>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Angaben gemäß § 5 DDG
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              NMLN Verwaltung GmbH<br />
              Leopoldstraße 20<br />
              80802 München<br />
              Deutschland<br />
              Vertreten durch den Geschäftsführer Nikolas Noetzel
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Handelsregister
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              Sitz der Gesellschaft: Kiel<br />
              Handelsregister des Amtsgerichts Kiel, HRB 26289 KI
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Kontakt
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              E-Mail: <a href="mailto:support@taxi-teilen.de" className="text-primary underline [overflow-wrap:anywhere] [hyphens:none] hover:text-primary/80">support@taxi-teilen.de</a>
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              Nikolas Noetzel, Anschrift wie oben
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Hinweis
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              TaxiTeilen ist ein Angebot der NMLN Verwaltung GmbH.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Streitschlichtung
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              Wir sind nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Haftung für Inhalte
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              Die Inhalte unserer Seiten wurden mit größter Sorgfalt erstellt. Für die Richtigkeit, Vollständigkeit und Aktualität der Inhalte können wir jedoch keine Gewähr übernehmen. Als Diensteanbieter sind wir gemäß § 7 Abs. 1 DDG für eigene Inhalte auf diesen Seiten nach den allgemeinen Gesetzen verantwortlich. Nach §§ 8 bis 10 DDG sind wir als Diensteanbieter jedoch nicht verpflichtet, übermittelte oder gespeicherte fremde Informationen zu überwachen oder nach Umständen zu forschen, die auf eine rechtswidrige Tätigkeit hinweisen. Verpflichtungen zur Entfernung oder Sperrung der Nutzung von Informationen nach den allgemeinen Gesetzen bleiben hiervon unberührt. Eine diesbezügliche Haftung ist jedoch erst ab dem Zeitpunkt der Kenntnis einer konkreten Rechtsverletzung möglich. Bei Bekanntwerden von entsprechenden Rechtsverletzungen werden wir diese Inhalte umgehend entfernen.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Haftung für Links
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              Unser Angebot enthält Links zu externen Websites Dritter, auf deren Inhalte wir keinen Einfluss haben. Deshalb können wir für diese fremden Inhalte auch keine Gewähr übernehmen. Für die Inhalte der verlinkten Seiten ist stets der jeweilige Anbieter oder Betreiber der Seiten verantwortlich. Die verlinkten Seiten wurden zum Zeitpunkt der Verlinkung auf mögliche Rechtsverstöße überprüft. Rechtswidrige Inhalte waren zum Zeitpunkt der Verlinkung nicht erkennbar. Eine permanente inhaltliche Kontrolle der verlinkten Seiten ist jedoch ohne konkrete Anhaltspunkte einer Rechtsverletzung nicht zumutbar. Bei Bekanntwerden von Rechtsverletzungen werden wir derartige Links umgehend entfernen.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-semibold text-foreground">
              Urheberrecht
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              Die durch die Seitenbetreiber erstellten Inhalte und Werke auf diesen Seiten unterliegen dem deutschen Urheberrecht. Die Vervielfältigung, Bearbeitung, Verbreitung und jede Art der Verwertung außerhalb der Grenzen des Urheberrechtes bedürfen der schriftlichen Zustimmung des jeweiligen Autors bzw. Erstellers. Downloads und Kopien dieser Seite sind nur für den privaten, nicht kommerziellen Gebrauch gestattet. Soweit die Inhalte auf dieser Seite nicht vom Betreiber erstellt wurden, werden die Urheberrechte Dritter beachtet. Insbesondere werden Inhalte Dritter als solche gekennzeichnet. Solltest du trotzdem auf eine Urheberrechtsverletzung aufmerksam werden, bitten wir um einen entsprechenden Hinweis. Bei Bekanntwerden von Rechtsverletzungen werden wir derartige Inhalte umgehend entfernen.
            </p>
          </section>
        </article>
      </main>
      <Footer />
    </div>
  );
};

export default Impressum;
