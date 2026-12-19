import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Badge } from "@/components/ui/badge";

// AGB-Fassung „receipt-2“ (Abrechnung nach Beleg, Regelversion 2), veröffentlicht
// am 19.12.2026; die anwaltliche Prüfung steht aus. Die Kennung ist
// settlement_config.terms_version_receipt (supabase/functions/_shared/settlement.ts);
// Stripe Checkout verweist auf „§ 5 (Abrechnung nach Beleg)“, der Titel von § 5
// muss deshalb so bleiben. Parameter und Fristen prüft src/test/legal-drafts.test.ts
// gegen den Code. Anlage 1 und 2 stehen bewusst in der Sie-Form des gesetzlichen
// Musters (Art. 246a § 1 Abs. 2 EGBGB); scripts/check-content.mjs nimmt die
// Abschnitte mit data-gesetzliches-muster deshalb von der Du/Sie-Prüfung aus.
const AGB = () => {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex-1 px-5 py-10 md:px-4 md:py-12">
        <article className="mx-auto max-w-[720px] space-y-8">
          <header className="space-y-3">
            <h1 className="hyphens-auto break-words font-display text-2xl font-bold text-foreground min-[375px]:text-3xl sm:text-4xl">
              Allgemeine Geschäftsbedingungen
            </h1>
            <Badge variant="outline" className="text-muted-foreground">
              Fassung „receipt-2“, Stand: 19. Dezember 2026
            </Badge>
          </header>

          {/* Phones: hyphenation (lang="de") keeps long compound words off the screen edge */}
          <div className="space-y-6 break-words text-base leading-relaxed text-foreground/90 max-sm:hyphens-auto">
            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 1 Geltungsbereich, Anbieter und Begriffe</h2>
              <p>(1) TaxiTeilen ist ein Angebot der NMLN Verwaltung GmbH, Leopoldstraße 20, 80802 München, Sitz der Gesellschaft: Kiel, Amtsgericht Kiel, HRB 26289 KI, vertreten durch den Geschäftsführer Nikolas Noetzel, E-Mail: support@taxi-teilen.de (im Folgenden „TaxiTeilen“).</p>
              <p>(2) Diese Allgemeinen Geschäftsbedingungen (AGB) gelten für die Nutzung der Website www.taxi-teilen.de und der Web-App von TaxiTeilen (zusammen „Plattform“) und für alle Verträge, die über die Plattform geschlossen werden. Abweichende Bedingungen von Nutzern gelten nicht.</p>
              <p>(3) In diesen AGB bedeuten:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) „Nutzer“: jede Person mit einem Konto bei TaxiTeilen;</li>
                <li className="pl-6 -indent-6">b) „Initiator“: der Nutzer, der eine Fahrt anlegt oder nach § 8 Abs. 4 übernimmt;</li>
                <li className="pl-6 -indent-6">c) „Mitfahrende“: Nutzer, die Plätze in der Fahrt eines Initiators buchen;</li>
                <li className="pl-6 -indent-6">d) „Fahrt“: eine geteilte Taxifahrt auf einer von TaxiTeilen angebotenen Strecke zwischen einem Flughafen und einer Stadt in einer Richtung;</li>
                <li className="pl-6 -indent-6">e) „Buchung“: die Reservierung von einem oder mehreren Plätzen einer Fahrt durch einen Mitfahrenden;</li>
                <li className="pl-6 -indent-6">f) „Plätze“: die Anzahl der Plätze, auf die eine Fahrt aufgeteilt wird, einschließlich der Plätze des Initiators.</li>
              </ul>
              <p>Die Begriffe Richtpreis, Preisspanne, Puffergrenze, Höchstgrenze, Vorauszahlung, Puffer, Fahrtanteil, Endanteil, Endbetrag, höchster Endbetrag, Nachzahlung und Höchstbetrag der Nachzahlung erklärt § 5.</p>
              <p>(4) Diese Fassung trägt die Kennung „receipt-2“. Sie ist unter www.taxi-teilen.de/agb abrufbar und kann dort gespeichert und ausgedruckt werden. Frühere Fassungen stellt TaxiTeilen auf Anfrage zur Verfügung.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 2 Leistungen von TaxiTeilen, Rollen und Verträge</h2>
              <p>(1) Über die Plattform verabreden Nutzer, sich ein Taxi zu teilen. TaxiTeilen stellt die Plattform bereit, nennt für jede Strecke einen Richtpreis, bringt Initiator und Mitfahrende zusammen, prüft nach der Fahrt den Taxibeleg, rechnet die Kosten nach § 5 ab und erteilt Stripe die Anweisungen für Erstattungen, Nachzahlungen und Auszahlungen nach diesen AGB.</p>
              <p>(2) TaxiTeilen befördert keine Personen, ist kein Taxiunternehmen und schließt keine Beförderungsverträge. Das Taxi bestellt der Initiator in eigenem Namen. Der Beförderungsvertrag kommt ausschließlich zwischen dem Initiator und dem Taxiunternehmen zustande. Mitfahrende werden nicht Vertragspartner des Taxiunternehmens.</p>
              <p>(3) Bei jeder Fahrt bestehen folgende Verträge:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) der Nutzungsvertrag über das Konto zwischen jedem Nutzer und TaxiTeilen (§ 3); er ist kostenlos;</li>
                <li className="pl-6 -indent-6">b) für jede Buchung ein Vertrag zwischen dem Mitfahrenden und TaxiTeilen über die Organisation der Fahrt, die Prüfung des Belegs und die Abrechnung (Buchungsvertrag); dafür zahlt der Mitfahrende die Servicegebühr nach § 5;</li>
                <li className="pl-6 -indent-6">c) für jede Buchung eine Vereinbarung zwischen dem Mitfahrenden und dem Initiator über die Teilung der Taxikosten nach § 5 (Kostenteilung);</li>
                <li className="pl-6 -indent-6">d) der Beförderungsvertrag zwischen dem Initiator und dem Taxiunternehmen.</li>
              </ul>
              <p>Der Initiator zahlt an TaxiTeilen keine Servicegebühr.</p>
              <p>(4) Der Initiator bevollmächtigt TaxiTeilen, in seinem Namen die Kostenteilung mit Mitfahrenden abzuschließen. Die Zahlungen der Mitfahrenden werden über Stripe abgewickelt (§ 7). Der Initiator ermächtigt TaxiTeilen, Stripe nach den Regeln dieser AGB anzuweisen, seinen Anteil an ihn zu übertragen und zu viel Gezahltes an die Mitfahrenden zu erstatten. Soweit eine Zahlung des Mitfahrenden nach der Abrechnung (§ 5) auf seinen Fahrtanteil entfällt, ist seine Zahlungspflicht gegenüber dem Initiator mit dem Eingang bei Stripe erfüllt. Servicegebühr und Puffer sind keine Zahlungen an den Initiator. Wird eine Zahlung über die Bank des Mitfahrenden zurückgebucht, lebt seine Zahlungspflicht gegenüber dem Initiator in dieser Höhe wieder auf.</p>
              <p>(5) Fahrten anlegen oder übernehmen dürfen nur natürliche Personen, die die Fahrt selbst mitfahren und dabei nicht gewerblich handeln. Taxiunternehmen, Taxifahrer, Mietwagenunternehmen und Vermittler von Beförderungsleistungen dürfen keine Fahrten anlegen oder übernehmen. Mitfahrende dürfen auch für dienstliche Reisen buchen; das Widerrufsrecht nach § 10 steht nur Verbrauchern zu. Die Kostenteilung dient nur dazu, die tatsächlichen Taxikosten aufzuteilen. Ein Initiator darf mit einer Fahrt keinen Gewinn erzielen; die Abrechnung nach § 5 stellt sicher, dass er höchstens die Anteile der Plätze erhält, die nicht seine eigenen sind.</p>
              <p>(6) TaxiTeilen nennt für die Strecken Taxiunternehmen mit Kontaktdaten. Das ist eine unverbindliche Empfehlung. Auf Verfügbarkeit, Pünktlichkeit, Preise und Leistungen der Taxiunternehmen hat TaxiTeilen keinen Einfluss.</p>
              <p>(7) TaxiTeilen bemüht sich, die Plattform ständig verfügbar zu halten. Wartungsarbeiten und Störungen, die TaxiTeilen nicht zu vertreten hat, können die Nutzung zeitweise einschränken.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 3 Nutzerkonto</h2>
              <p>(1) Fahrten anlegen, buchen und übernehmen kann nur, wer ein Konto hat. Die Registrierung ist kostenlos. Der Nutzungsvertrag kommt zustande, wenn der Nutzer sich registriert und diesen AGB zustimmt.</p>
              <p>(2) Nutzer müssen mindestens 18 Jahre alt und voll geschäftsfähig sein. Jede Person darf nur ein Konto haben. Die Angaben im Konto müssen wahr sein; der Nutzer hält sie aktuell. Das Konto ist nicht übertragbar. Seine Zugangsdaten hält der Nutzer geheim.</p>
              <p>(3) Mitteilungen zu Buchungen, Belegen, Fristen, Erstattungen und Nachzahlungen schickt TaxiTeilen an die im Konto hinterlegte E-Mail-Adresse. Diese Mitteilungen lassen sich nicht abbestellen, weil Fristen an sie anknüpfen. Der Nutzer sorgt dafür, dass ihn E-Mails an diese Adresse erreichen.</p>
              <p>(4) Gibt ein Nutzer eine Handynummer an, sehen sie die anderen Mitglieder derselben Fahrt von 24 Stunden vor bis 6 Stunden nach der Abfahrt, damit sich die Gruppe am Treffpunkt findet.</p>
              <p>(5) Wie TaxiTeilen personenbezogene Daten verarbeitet, erklärt die Datenschutzerklärung unter www.taxi-teilen.de/datenschutz.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 4 Fahrten anlegen und buchen</h2>
              <p>(1) Der Initiator legt eine Fahrt mit Strecke, Richtung, Abfahrtszeit, Treffpunkt, Anzahl der Plätze und der Zahl der Plätze an, die er selbst mit seiner Begleitung belegt, mindestens einen. Die Abfahrt muss mindestens 60 Minuten und höchstens 90 Tage in der Zukunft liegen. Eine Fahrt hat 2 bis 8 Plätze; die Plätze des Initiators zählen mit. Ab 5 Plätzen gilt der Richtpreis für Großraumtaxis (§ 5 Abs. 2). Die angelegte Fahrt sehen andere Nutzer auf der Plattform.</p>
              <p>(2) Eine Fahrt anlegen kann ein Nutzer nur, wenn</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) er ein bei Stripe vollständig eingerichtetes Auszahlungskonto hat (§ 7 Abs. 2),</li>
                <li className="pl-6 -indent-6">b) er der aktuellen Fassung dieser AGB zugestimmt hat,</li>
                <li className="pl-6 -indent-6">c) er bestätigt, dass er sich eine Quittung vom Taxameter geben lässt und sie nach der Fahrt hochlädt, und</li>
                <li className="pl-6 -indent-6">d) sein Konto nicht gesperrt und keine Nachzahlung von ihm offen ist (§ 12).</li>
              </ul>
              <p>(3) Der Initiator ist verpflichtet,</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) für die vereinbarte Abfahrt ein Taxi mit genügend Plätzen für alle gebuchten Personen zu bestellen oder am Taxistand zu nehmen; reicht ein Taxi nicht aus, darf die Gruppe zwei Taxis nehmen,</li>
                <li className="pl-6 -indent-6">b) die Gruppe rechtzeitig über Treffpunkt und Einzelheiten der Fahrt zu informieren,</li>
                <li className="pl-6 -indent-6">c) den Fahrpreis direkt beim Taxifahrer zu bezahlen,</li>
                <li className="pl-6 -indent-6">d) sich vom Fahrer eine Quittung vom Taxameter geben zu lassen und den Beleg nach § 6 hochzuladen,</li>
                <li className="pl-6 -indent-6">e) die Quittung aufzubewahren, bis 30 Tage nach Abschluss der Abrechnung (§ 6 Abs. 10) vergangen sind, und sie TaxiTeilen auf Anfrage vorzulegen, und</li>
                <li className="pl-6 -indent-6">f) einen Mitfahrenden nur dann als nicht erschienen zu markieren, wenn die Voraussetzungen des § 8 Abs. 6 vorliegen.</li>
              </ul>
              <p>Hat der Initiator mit dem Taxiunternehmen einen Festpreis vereinbart, den der örtliche Taxitarif zulässt, kann er ihn in der App eintragen; die Mitfahrenden sehen dann ihren voraussichtlichen Endbetrag. Abgerechnet wird auch dann nach dem Beleg.</p>
              <p>(4) Mitfahrende können eine Fahrt bis 60 Minuten vor der Abfahrt buchen, solange Plätze frei sind. In einer Buchung können sie 1 bis 7 Personen anmelden, höchstens so viele, wie Plätze frei sind. Der Initiator kann seine eigene Fahrt nicht als Mitfahrender buchen. Buchen kann nur, wer der aktuellen Fassung dieser AGB zugestimmt hat, nicht gesperrt ist und keine offene Nachzahlung hat.</p>
              <p>(5) Vor der Zahlung zeigt TaxiTeilen dem Mitfahrenden die Vorauszahlung mit ihren Bestandteilen, den voraussichtlichen Endbetrag bei einem Fahrpreis in Höhe des Richtpreises, die Preisspanne, die Puffergrenze, den höchsten Endbetrag und den Höchstbetrag der Nachzahlung. Der Preis der Buchung ist der Endbetrag (§ 5 Abs. 6); er steht erst nach der Fahrt fest. Die Vorauszahlung ist ein vorläufiger Betrag, der nach der Fahrt abgerechnet wird. Mit dem Klick auf die Schaltfläche zur Zahlung in der App wird der Mitfahrende zum Zahlungsfenster von Stripe weitergeleitet; das ist noch keine Bestellung. Das Zahlungsfenster ist 35 Minuten lang geöffnet; so lange ist der Platz für ihn reserviert. Im Zahlungsfenster stimmt der Mitfahrende diesen AGB zu, erteilt die Einwilligung zur Nachbelastung nach § 5 Abs. 9 und gibt mit dem Klick auf die Schaltfläche zum Bezahlen ein verbindliches Angebot ab. Bis dahin kann er den Vorgang jederzeit abbrechen, seine Eingaben prüfen und neu buchen, etwa mit einer anderen Zahl von Personen.</p>
              <p>(6) Der Buchungsvertrag mit TaxiTeilen und die Kostenteilung mit dem Initiator kommen zustande, wenn die Zahlung eingegangen ist und TaxiTeilen den Platz bestätigt (Anzeige in der App und E-Mail). Ist der Platz zu diesem Zeitpunkt nicht mehr verfügbar, kommt kein Vertrag zustande, und TaxiTeilen erstattet die Zahlung sofort vollständig. Mit der Bestätigung per E-Mail erhält der Mitfahrende die wesentlichen Angaben zur Buchung, diese AGB in der Fassung, die für die Fahrt gilt (§ 15 Abs. 2), und die Widerrufsbelehrung. TaxiTeilen speichert den Vertragstext; der Mitfahrende sieht seine Buchungen in der App.</p>
              <p>(7) Bucht ein Mitfahrender für mehrere Personen, ist nur er Vertragspartner. Er zahlt für alle Personen seiner Buchung und sorgt dafür, dass sie die Regeln dieser AGB einhalten. Minderjährige dürfen nur in der Buchung einer volljährigen Person mitfahren, die sie begleitet. Braucht ein Kind einen Kindersitz, klärt die buchende Person das vor der Fahrt mit dem Initiator.</p>
              <p>(8) Nach der Buchung können die Mitglieder der Fahrt den Gruppenchat nutzen. Bei Fahrten vom Flughafen können die Mitglieder der Fahrt ihre Flugnummer eintragen, damit die Gruppe die Landezeit kennt.</p>
              <p>(9) 24 Stunden vor der Abfahrt fragt TaxiTeilen den Initiator einer Fahrt ohne bezahlte Mitfahrende, ob er sie absagen oder offen lassen möchte. Hat bis zur Abfahrt niemand bezahlt, sagt TaxiTeilen die Fahrt automatisch ab; Kosten entstehen dann nicht. Eine Mindestzahl an Mitfahrenden gibt es nicht; die Fahrt findet auch mit einem einzigen Mitfahrenden statt.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 5 Abrechnung nach Beleg</h2>
              <p>(1) <strong>Grundsatz.</strong> Mitfahrende zahlen ihren Anteil an den tatsächlichen Taxikosten laut Beleg und die Servicegebühr. Bei der Buchung leisten sie eine Vorauszahlung. Nach der Fahrt rechnet TaxiTeilen nach dem geprüften Taxibeleg ab, erstattet zu viel Gezahltes automatisch und bucht Mehrkosten in den Grenzen dieses Paragrafen nach.</p>
              <p>(2) <strong>Richtpreis und Preisspanne.</strong> Für jede Strecke und Richtung legt TaxiTeilen einen Richtpreis fest. Er soll einem realistischen Taxipreis für die Strecke entsprechen, ist aber weder ein Festpreis noch eine Zusage über den tatsächlichen Fahrpreis. Für Fahrten mit 5 bis 8 Plätzen gilt ein höherer Richtpreis für Großraumtaxis. Daneben nennt TaxiTeilen eine Preisspanne, in der der Taxipreis auf der Strecke üblicherweise liegt.</p>
              <p>(3) <strong>Feste Werte je Fahrt.</strong> Richtpreis, Preisspanne, Anzahl der Plätze, Servicegebühr, Puffer, Puffergrenze, Höchstgrenze und Mindestbetrag einer Nachzahlung werden beim Anlegen der Fahrt festgelegt und ändern sich für diese Fahrt nicht mehr. App und Zahlungsfenster zeigen sie vor der Buchung an. Nach dieser Fassung gelten:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) Servicegebühr: 15&nbsp;% auf den Fahrtanteil, kaufmännisch auf volle Cent gerundet;</li>
                <li className="pl-6 -indent-6">b) Puffergrenze: Richtpreis zuzüglich 20&nbsp;%. Bis zu diesem Fahrpreis deckt die Vorauszahlung den Endbetrag vollständig; kostet das Taxi mehr, wird nach Abs. 8 nachgezahlt;</li>
                <li className="pl-6 -indent-6">c) Höchstgrenze: das 1,5-fache des Richtpreises. Mehr als die Höchstgrenze wird nie auf die Mitfahrenden verteilt;</li>
                <li className="pl-6 -indent-6">d) Mindestbetrag einer Nachzahlung: 0,50&nbsp;€.</li>
              </ul>
              <p>Fahrtanteil ist der Teil einer Zahlung, der für die Taxikosten bestimmt ist und dem Initiator zusteht; der Rest ist Servicegebühr oder Puffer.</p>
              <p>(4) <strong>Vorauszahlung.</strong> Bei der Buchung zahlt der Mitfahrende für alle Personen seiner Buchung zusammen</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) den Anteil am Richtpreis (Richtpreis geteilt durch die Anzahl der Plätze, auf volle Cent aufgerundet, mal die Zahl der Personen),</li>
                <li className="pl-6 -indent-6">b) die Servicegebühr auf diesen Betrag und</li>
                <li className="pl-6 -indent-6">c) einen Puffer.</li>
              </ul>
              <p>Die Vorauszahlung ist so bemessen, dass sie dem Endbetrag entspricht, der sich bei einem Fahrpreis in Höhe der Puffergrenze ergäbe; der Puffer ist der Unterschied zwischen diesem Betrag und den Beträgen nach Buchstaben a und b. Der Puffer ist eine Vorauszahlung auf mögliche Mehrkosten; was davon nicht gebraucht wird, erstattet TaxiTeilen.</p>
              <p>(5) <strong>Verteilter Fahrpreis und Endanteil.</strong> Nach der Fahrt wird der Fahrpreis laut Beleg verteilt, wie ihn TaxiTeilen nach § 6 festgestellt hat. Nicht verteilt werden das Trinkgeld und Kosten, die nur für den Initiator entstanden sind, zum Beispiel ein eigener Umweg oder Halt. Fährt die Gruppe mit zwei Taxis, werden beide Belege zusammengerechnet. Verteilt wird höchstens die Höchstgrenze. Der verteilte Fahrpreis wird gleichmäßig auf alle Plätze der Fahrt aufgeteilt, einschließlich der Plätze des Initiators und der Plätze, die frei geblieben sind (Endanteil je Platz, auf volle Cent aufgerundet).</p>
              <p>(6) <strong>Endbetrag.</strong> Jeder Mitfahrende zahlt am Ende den Endanteil für jede Person seiner Buchung zuzüglich 15&nbsp;% Servicegebühr auf diese Summe, kaufmännisch auf volle Cent gerundet (Endbetrag). Der höchste Endbetrag ist der Endbetrag bei einem Fahrpreis in Höhe der Höchstgrenze.</p>
              <p>(7) <strong>Erstattung.</strong> Ist der Endbetrag niedriger als die Vorauszahlung, erstattet TaxiTeilen die Differenz automatisch auf das Zahlungsmittel, mit dem gezahlt wurde. TaxiTeilen veranlasst die Erstattung bei Ausführung der Abrechnung (§ 6 Abs. 10), in der Regel 2 bis 3 Tage nach der Fahrt, spätestens 14 Tage nach der Abfahrt. Ist zu diesem Zeitpunkt ein Einspruch oder eine Meldung zu der Fahrt offen oder prüft ein Mitarbeiter die Abrechnung wegen einer Sperre des Initiators (§ 12 Abs. 5), veranlasst TaxiTeilen die Erstattung spätestens 5 Werktage, nachdem darüber entschieden ist. Bis die Erstattung auf dem Konto des Mitfahrenden sichtbar ist, können je nach Bank 5 bis 10 Werktage vergehen.</p>
              <p>(8) <strong>Nachzahlung.</strong> Liegt der verteilte Fahrpreis über der Puffergrenze, tragen alle Plätze auch den Mehrbetrag zu gleichen Teilen, einschließlich der Plätze des Initiators. Jeder Mitfahrende zahlt dann die Differenz zwischen seinem Endbetrag und seiner Vorauszahlung nach (Nachzahlung: sein Anteil am Mehrbetrag zuzüglich 15&nbsp;% Servicegebühr darauf). Dabei gilt:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) Die Nachzahlung ist höchstens so hoch wie der Höchstbetrag der Nachzahlung, den App und Zahlungsfenster bei der Buchung nennen. Er ergibt sich aus dem höchsten Endbetrag abzüglich der Vorauszahlung.</li>
                <li className="pl-6 -indent-6">b) TaxiTeilen bucht nie mehr nach, als in der Ankündigung nach Abs. 9 Buchstabe b genannt ist.</li>
                <li className="pl-6 -indent-6">c) Nachzahlungen unter 0,50&nbsp;€ erhebt TaxiTeilen nicht.</li>
                <li className="pl-6 -indent-6">d) Muss eine Nachzahlung nach Buchstabe a oder b gekürzt werden, verzichtet TaxiTeilen zuerst auf die Servicegebühr.</li>
                <li className="pl-6 -indent-6">e) In den Fällen der Buchstaben c und d erhält der Initiator seinen Anteil trotzdem; den Unterschied trägt TaxiTeilen.</li>
                <li className="pl-6 -indent-6">f) Einen Beleg über der Puffergrenze gibt immer ein Mitarbeiter von TaxiTeilen frei. Liegt der Fahrpreis über der Höchstgrenze, verteilt TaxiTeilen höchstens die Höchstgrenze; den Rest trägt der Initiator.</li>
              </ul>
              <p>(9) <strong>Einwilligung zur Nachbelastung.</strong> Bei der Buchung ermächtigt der Mitfahrende TaxiTeilen ausdrücklich, seine Zahlungsart für diese Fahrt bei Stripe zu speichern und eine Nachzahlung nach Abs. 8 von dieser Zahlungsart abzubuchen, ohne dass er die Zahlung erneut bestätigen muss. Für diese Ermächtigung gilt:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) Sie gilt nur für diese Fahrt und nur bis zum Höchstbetrag der Nachzahlung.</li>
                <li className="pl-6 -indent-6">b) TaxiTeilen kündigt die Abbuchung vorher per E-Mail mit Betrag und Datum an. Abgebucht wird frühestens 48 Stunden nach dieser Ankündigung, frühestens 48 Stunden nach der Abfahrt und nicht, solange ein Einspruch (§ 6 Abs. 6), eine Meldung (§ 9) oder eine Rückbuchung (§ 7 Abs. 5) zu dieser Fahrt offen ist.</li>
                <li className="pl-6 -indent-6">c) Ohne vorherige Ankündigung bucht TaxiTeilen nicht ab, sondern schickt einen Zahlungslink nach Abs. 10.</li>
                <li className="pl-6 -indent-6">d) Scheitert die Abbuchung, versucht TaxiTeilen sie nur dann erneut, wenn der Mitfahrende darum bittet oder TaxiTeilen den neuen Versuch vorher nach Buchstabe b angekündigt hat. Insgesamt versucht TaxiTeilen höchstens drei Abbuchungen je Nachzahlung. Hat der Mitfahrende über den Zahlungslink bezahlt, bucht TaxiTeilen nicht mehr ab.</li>
                <li className="pl-6 -indent-6">e) Die Abbuchung erscheint auf der Kartenabrechnung mit einem Hinweis auf TaxiTeilen und die Nachzahlung, zum Beispiel „TAXI TEILE* NACHZAHLUN“; die genaue Darstellung hängt von der Bank ab.</li>
                <li className="pl-6 -indent-6">f) Die Speicherung für diese Fahrt endet, sobald die Abrechnung ausgeführt und keine Nachzahlung mehr offen ist. Hatte der Mitfahrende die Zahlungsart schon vorher selbst gespeichert, bleibt sie gespeichert.</li>
                <li className="pl-6 -indent-6">g) Der Mitfahrende kann die Einwilligung jederzeit widerrufen, indem er die Zahlungsart unter „Mein Konto“ entfernt oder eine E-Mail an support@taxi-teilen.de schickt. Seine Pflicht zur Nachzahlung bleibt davon unberührt; TaxiTeilen schickt ihm dann einen Zahlungslink.</li>
              </ul>
              <p>(10) <strong>Zahlungslink und Folgen.</strong> Gelingt die Abbuchung nicht, verlangt die Bank eine zusätzliche Bestätigung oder ist keine Zahlungsart gespeichert, erhält der Mitfahrende per E-Mail einen Zahlungslink über den offenen Betrag. Er hat 7 Tage Zeit zu zahlen und wird nach 2 und nach 6 Tagen erinnert. Solange zu der Fahrt ein Einspruch (§ 6 Abs. 6), eine Meldung (§ 9) oder eine Rückbuchung (§ 7 Abs. 5) offen ist, läuft die Frist nicht; sie beginnt mit der Mitteilung der Entscheidung neu. Solange die Nachzahlung nicht bezahlt ist, kann der Mitfahrende keine Fahrten buchen, anlegen oder übernehmen (§ 12 Abs. 7). Nach Ablauf der Frist bleibt die Pflicht zur Nachzahlung bestehen, und der Mitfahrende erhält eine Verwarnung nach § 12 Abs. 1 Buchstabe c, es sei denn, TaxiTeilen hatte die Nachzahlung nicht vorher angekündigt oder er hat die Verzögerung nicht zu vertreten (§ 12 Abs. 1 Satz 2).</p>
              <p>(11) <strong>Was der Initiator erhält und trägt.</strong> Der Initiator erhält die Endanteile der Mitfahrenden, die einen Platz bezahlt haben, und die Anteile aus Nachzahlungen, sobald diese bezahlt sind. Er trägt selbst den Endanteil seiner eigenen Plätze und der frei gebliebenen Plätze, das Trinkgeld, Kosten nur für sich selbst und den Teil des Fahrpreises über der Höchstgrenze. Die Servicegebühr erhält TaxiTeilen.</p>
              <div className="space-y-4 rounded-lg border border-border bg-card p-4">
                <p>(12) <strong>Beispiel.</strong> Strecke Kiel zum Flughafen Hamburg, Richtpreis 160&nbsp;€, 4 Plätze. Der Initiator belegt einen Platz, drei Mitfahrende buchen je eine Person. Puffergrenze 192&nbsp;€, Höchstgrenze 240&nbsp;€. Bei der Buchung zahlt jeder Mitfahrende eine Vorauszahlung von <strong>55,20&nbsp;€</strong> (40,00&nbsp;€ Anteil am Richtpreis, 6,00&nbsp;€ Servicegebühr, 9,20&nbsp;€ Puffer). Der höchste Endbetrag beträgt 69,00&nbsp;€, der Höchstbetrag der Nachzahlung 13,80&nbsp;€.</p>
                <div className="sm:overflow-x-auto">
                  <table className="block w-full border-collapse text-base sm:table sm:text-sm">
                    <thead className="hidden sm:table-header-group">
                      <tr className="border-b border-border">
                        <th className="p-3 text-left font-semibold text-foreground">Taxi kostet laut Beleg</th>
                        <th className="p-3 text-left font-semibold text-foreground">Endbetrag je Mitfahrendem</th>
                        <th className="p-3 text-left font-semibold text-foreground">Erstattung</th>
                        <th className="p-3 text-left font-semibold text-foreground">Nachzahlung</th>
                        <th className="p-3 text-left font-semibold text-foreground">Initiator erhält</th>
                      </tr>
                    </thead>
                    <tbody className="block sm:table-row-group">
                      <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                        <td data-label="Taxi kostet laut Beleg" className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">120&nbsp;€</td>
                        <td data-label="Endbetrag je Mitfahrendem" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">34,50&nbsp;€ (30,00&nbsp;€ + 4,50&nbsp;€ Servicegebühr)</td>
                        <td data-label="Erstattung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">20,70&nbsp;€</td>
                        <td data-label="Nachzahlung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">keine</td>
                        <td data-label="Initiator erhält" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">90,00&nbsp;€</td>
                      </tr>
                      <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                        <td data-label="Taxi kostet laut Beleg" className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">160&nbsp;€ (Richtpreis)</td>
                        <td data-label="Endbetrag je Mitfahrendem" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">46,00&nbsp;€ (40,00&nbsp;€ + 6,00&nbsp;€)</td>
                        <td data-label="Erstattung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">9,20&nbsp;€</td>
                        <td data-label="Nachzahlung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">keine</td>
                        <td data-label="Initiator erhält" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">120,00&nbsp;€</td>
                      </tr>
                      <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                        <td data-label="Taxi kostet laut Beleg" className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">192&nbsp;€ (Puffergrenze)</td>
                        <td data-label="Endbetrag je Mitfahrendem" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">55,20&nbsp;€ (48,00&nbsp;€ + 7,20&nbsp;€)</td>
                        <td data-label="Erstattung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">keine</td>
                        <td data-label="Nachzahlung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">keine</td>
                        <td data-label="Initiator erhält" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">144,00&nbsp;€</td>
                      </tr>
                      <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                        <td data-label="Taxi kostet laut Beleg" className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">210&nbsp;€</td>
                        <td data-label="Endbetrag je Mitfahrendem" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">60,38&nbsp;€ (52,50&nbsp;€ + 7,88&nbsp;€)</td>
                        <td data-label="Erstattung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">keine</td>
                        <td data-label="Nachzahlung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">5,18&nbsp;€ (4,50&nbsp;€ + 0,68&nbsp;€)</td>
                        <td data-label="Initiator erhält" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">157,50&nbsp;€</td>
                      </tr>
                      <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                        <td data-label="Taxi kostet laut Beleg" className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">240&nbsp;€ (Höchstgrenze)</td>
                        <td data-label="Endbetrag je Mitfahrendem" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">69,00&nbsp;€ (60,00&nbsp;€ + 9,00&nbsp;€)</td>
                        <td data-label="Erstattung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">keine</td>
                        <td data-label="Nachzahlung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">13,80&nbsp;€ (12,00&nbsp;€ + 1,80&nbsp;€)</td>
                        <td data-label="Initiator erhält" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">180,00&nbsp;€</td>
                      </tr>
                      <tr className="block pt-3.5 sm:table-row sm:pt-0">
                        <td data-label="Taxi kostet laut Beleg" className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">250&nbsp;€ (über der Höchstgrenze)</td>
                        <td data-label="Endbetrag je Mitfahrendem" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">69,00&nbsp;€, verteilt werden 240&nbsp;€</td>
                        <td data-label="Erstattung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">keine</td>
                        <td data-label="Nachzahlung" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">13,80&nbsp;€</td>
                        <td data-label="Initiator erhält" className="mt-2 block p-0 sm:mt-0 sm:table-cell sm:p-3 before:block before:text-sm before:font-normal before:text-muted-foreground before:content-[attr(data-label)] sm:before:content-none">180,00&nbsp;€</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p>Bei 210&nbsp;€ trägt jeder der vier Plätze 52,50&nbsp;€, auch der Platz des Initiators: Er zahlt dem Fahrer 210,00&nbsp;€, erhält 157,50&nbsp;€ und trägt damit 52,50&nbsp;€. Bei 250&nbsp;€ trägt der Initiator 70,00&nbsp;€ (60,00&nbsp;€ für seinen Platz und 10,00&nbsp;€ über der Höchstgrenze). Hätten nur zwei Mitfahrende gebucht, erhielte der Initiator bei 160&nbsp;€ nur 80,00&nbsp;€ und trüge 80,00&nbsp;€ (seinen Platz und den freien Platz).</p>
                <p>Bucht ein Mitfahrender für 2 Personen, zahlt er für beide Plätze zusammen: Vorauszahlung 110,40&nbsp;€, Höchstbetrag der Nachzahlung 27,60&nbsp;€. Weil die Servicegebühr für die ganze Buchung gerundet wird, kann sein Endbetrag um einen Cent vom Doppelten einer Einzelbuchung abweichen; bei 210&nbsp;€ zahlt er zum Beispiel 120,75&nbsp;€ (105,00&nbsp;€ + 15,75&nbsp;€) statt 2 × 60,38&nbsp;€.</p>
                <p>Gegenrichtung, Flughafen Hamburg nach Kiel, Richtpreis 170&nbsp;€, 4 Plätze, eine Person: Vorauszahlung 58,65&nbsp;€ (42,50&nbsp;€ Anteil, 6,38&nbsp;€ Servicegebühr, 9,77&nbsp;€ Puffer), Puffergrenze 204&nbsp;€, Höchstgrenze 255&nbsp;€. Kostet das Taxi 120&nbsp;€, zahlt der Mitfahrende 34,50&nbsp;€ und erhält 24,15&nbsp;€ zurück; bei 170&nbsp;€ zahlt er 48,88&nbsp;€ und erhält 9,77&nbsp;€ zurück; bei 204&nbsp;€ zahlt er 58,65&nbsp;€; bei 255&nbsp;€ oder mehr zahlt er 73,31&nbsp;€, also 14,66&nbsp;€ nach.</p>
                <p>Die Beispiele zeigen die Rechenweise. Maßgeblich sind die Werte, die App und Zahlungsfenster für die jeweilige Fahrt anzeigen.</p>
              </div>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 6 Beleg, Prüfung und Einspruch</h2>
              <p>(1) <strong>Hochladen.</strong> Der Initiator lädt nach der Fahrt ein Foto der Quittung vom Taxameter in der App hoch, spätestens 72 Stunden nach der Abfahrt. Bei Fahrten vom Flughafen beginnt diese Frist mit der spätesten voraussichtlichen Landezeit, die sich aus den eingetragenen Flugnummern ergibt, höchstens aber 12 Stunden nach der vereinbarten Abfahrt. TaxiTeilen erinnert den Initiator 30 Minuten vor der Abfahrt an die Quittung und 2 sowie 24 Stunden nach Beginn der Frist an das Hochladen.</p>
              <p>(2) <strong>Anforderungen an den Beleg.</strong> Hochgeladen wird ein Foto des Originals der Quittung. Betrag, Datum, Uhrzeit und Taxinummer müssen lesbar sein. Adressen, Kartennummer und den Namen des Fahrers darf der Initiator abdecken. Er gibt an, wie viel Trinkgeld und welche Kosten nur für ihn selbst im Betrag enthalten sind. Hat die Gruppe zwei Taxis genutzt, lädt er beide Belege hoch. Der Initiator kann einen hochgeladenen Beleg einmal durch einen anderen ersetzen, solange die Einspruchsfrist (Abs. 5) läuft; einen Ersatzbeleg prüft immer ein Mitarbeiter, und die Mitfahrenden erhalten eine neue Mitteilung nach Abs. 5. Hat der Initiator keinen Beleg, kann er das in der App erklären; dann gilt Abs. 9.</p>
              <p>(3) <strong>Nachweise der Mitfahrenden.</strong> Mitfahrende, die bei der Fahrt im Taxi waren, können als zusätzlichen Nachweis ein Foto des Taxameters hochladen.</p>
              <p>(4) <strong>Prüfung und Feststellung des Fahrpreises.</strong> Jeden Beleg prüft ein Mitarbeiter von TaxiTeilen, bevor abgerechnet wird. TaxiTeilen stellt den zu verteilenden Fahrpreis auf Grundlage des Belegs fest. Diese Feststellung ist Grundlage der Abrechnung. Sie nimmt keinem Beteiligten das Recht, einen anderen Fahrpreis nachzuweisen und seine Ansprüche gerichtlich geltend zu machen. TaxiTeilen legt den auf dem Beleg gedruckten Betrag zugrunde und weicht davon nur aus folgenden Gründen ab:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) der gedruckte Betrag weicht von der Angabe des Initiators ab,</li>
                <li className="pl-6 -indent-6">b) im Betrag ist Trinkgeld enthalten,</li>
                <li className="pl-6 -indent-6">c) ein Teil der Strecke oder ein Halt diente nur dem Initiator,</li>
                <li className="pl-6 -indent-6">d) der Initiator hat sich offensichtlich vertippt,</li>
                <li className="pl-6 -indent-6">e) der Beleg wurde schon für eine andere Fahrt verwendet,</li>
                <li className="pl-6 -indent-6">f) ein Einspruch nach Abs. 6 ist berechtigt,</li>
                <li className="pl-6 -indent-6">g) statt eines Belegs liegt ein anderer Nachweis vor, zum Beispiel ein Beleg aus der App des Taxiunternehmens,</li>
                <li className="pl-6 -indent-6">h) der Betrag liegt über der Höchstgrenze (§ 5 Abs. 8 Buchstabe f),</li>
                <li className="pl-6 -indent-6">i) der Beleg ist verändert oder erfunden oder gehört zu einer anderen Fahrt.</li>
              </ul>
              <p>In den Fällen der Buchstaben e und i legt TaxiTeilen den Beleg nicht zugrunde, sondern stellt den Fahrpreis nach einem anderen Nachweis (Buchstabe g) fest oder verfährt nach Abs. 9. Widersprechen sich Nachweise, gilt diese Rangfolge: Taxameter-Ausdruck mit stimmigen Daten der Sicherheitseinrichtung (TSE), Foto des Taxameters durch einen Mitfahrenden, sonstiger Taxameter-Ausdruck, Beleg aus einer Taxi-App, anderer Nachweis, Aussage eines Beteiligten, handschriftliche oder nur gestempelte Quittung. Ist ein Beleg unleserlich, abgeschnitten oder passt sein Datum nicht zur Fahrt, schätzt TaxiTeilen den Betrag nicht, sondern fordert ein neues Foto an; dafür hat der Initiator 48 Stunden Zeit, danach gilt Abs. 9.</p>
              <p>(5) <strong>Mitteilung und Einspruchsfrist.</strong> Sobald der Beleg hochgeladen ist, teilt TaxiTeilen jedem Mitfahrenden, der einen Platz in der Fahrt bezahlt hat, per E-Mail mit, dass ein Beleg vorliegt. Den Betrag laut Beleg und seinen voraussichtlichen Endbetrag, bei einem Fahrpreis über der Puffergrenze auch die voraussichtliche Nachzahlung, teilt TaxiTeilen ihm mit, sobald diese Beträge feststehen: bei einem unauffälligen Beleg zusammen mit dieser E-Mail, sonst nach der Prüfung durch einen Mitarbeiter (Abs. 4), in jedem Fall vor der Ausführung der Abrechnung. Den Beleg sehen der Initiator und diese Mitfahrenden in der App. Die Einspruchsfrist endet 48 Stunden nach der letzten Mitteilung mit Beträgen, frühestens aber 48 Stunden nach der Abfahrt. Stellt TaxiTeilen nach der Prüfung einen höheren Betrag fest, erhalten die Mitfahrenden eine neue Mitteilung, und die Frist beginnt neu.</p>
              <p>(6) <strong>Einspruch.</strong> Jeder Mitfahrende, der einen Platz in der Fahrt bezahlt hat, kann bis zum Ende der Einspruchsfrist Einspruch gegen den Beleg erheben, in der App über „Stimmt etwas nicht?“ oder per E-Mail an support@taxi-teilen.de, etwa weil der Betrag oder das Datum nicht stimmt, der Beleg zu einem anderen Taxi gehört oder ein Umweg gefahren wurde. Ein Einspruch hält die Abrechnung an; ein Mitarbeiter von TaxiTeilen entscheidet unverzüglich, in der Regel innerhalb von 5 Werktagen. Der Initiator kann innerhalb von 24 Stunden Stellung nehmen; betrifft der Einspruch eine schon ausgeführte Abrechnung und kann daraus ein Anspruch gegen ihn entstehen, gibt TaxiTeilen ihm dafür 7 Tage Zeit. Ist die Abrechnung abgeschlossen (Abs. 10), kann jeder Mitfahrende, der gezahlt hat, noch 30 Tage lang Einspruch erheben; zwischen der Ausführung der Abrechnung und ihrem Abschluss nimmt TaxiTeilen Einsprüche per E-Mail an support@taxi-teilen.de an. Ergibt sich, dass der Mitfahrende zu viel gezahlt hat, erstattet TaxiTeilen ihm die Differenz und macht sie gegenüber dem Initiator geltend (§ 7 Abs. 4); eine noch offene Nachzahlung setzt TaxiTeilen stattdessen herab. Die Frist von 30 Tagen gilt nur für den Einspruch nach diesem Absatz. Gesetzliche Ansprüche, etwa wegen eines falschen oder gefälschten Belegs, kann der Mitfahrende auch danach geltend machen, auch per E-Mail an support@taxi-teilen.de.</p>
              <p>(7) <strong>Ausschluss von Einsprüchen in der App.</strong> Erhebt ein Nutzer häufig offensichtlich unbegründete Einsprüche, kann TaxiTeilen ihn nach vorheriger Warnung per E-Mail für bis zu 180 Tage von Einsprüchen über die App ausschließen und teilt ihm das nach § 11 Abs. 7 mit. TaxiTeilen berücksichtigt dabei die Zahl der offensichtlich unbegründeten Einsprüche, ihren Anteil an allen Einsprüchen des Nutzers, ihr Gewicht und erkennbare Absichten. Einsprüche per E-Mail an support@taxi-teilen.de und Meldungen nach § 9 bleiben möglich, TaxiTeilen prüft sie, und sie halten die Abrechnung ebenfalls an. Gesetzliche Rechte des Nutzers bleiben unberührt.</p>
              <p>(8) <strong>Verspäteter Beleg.</strong> Lädt der Initiator einen Beleg erst hoch, nachdem die Wartezeit nach Abs. 9 begonnen hat, berücksichtigt TaxiTeilen höchstens den Richtpreis; eine Nachzahlung gibt es dann nicht.</p>
              <p>(9) <strong>Ohne Beleg.</strong> Liegt nach Ablauf der Frist nach Abs. 1 kein Beleg vor oder erklärt der Initiator, keinen Beleg zu haben, weist TaxiTeilen zunächst weder Erstattungen noch die Auszahlung an. TaxiTeilen fragt die Mitfahrenden, die bei der Abfahrt gebucht hatten, ob die Fahrt stattgefunden hat. Ein Mitarbeiter kann den Fall schon vorher nach denselben Regeln (Buchstaben a und b) entscheiden oder nach Abs. 4 abrechnen, wenn ein anderer Nachweis nach Abs. 4 Buchstabe g vorliegt. Hat bis 5 Tage (120 Stunden) nach Beginn dieser Wartezeit niemand entschieden, entscheidet eine feste Regel automatisch, in der Regel also etwa 8 Tage nach der Abfahrt:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) Hat mindestens ein Mitfahrender, der bei der Abfahrt gebucht hatte, bestätigt, dass die Fahrt stattgefunden hat, und hat keiner das verneint, wird mit dem niedrigsten realistischen Fahrpreis abgerechnet, den TaxiTeilen beim Anlegen der Fahrt für Strecke und Richtung hinterlegt hat, höchstens mit dem Richtpreis (Beispiel Kiel zum Flughafen Hamburg: 149,00&nbsp;€).</li>
                <li className="pl-6 -indent-6">b) Andernfalls wird die Fahrt aufgelöst; alle Mitfahrenden erhalten ihre Zahlungen vollständig zurück. Die Forderung des Initiators aus der Kostenteilung erlischt dadurch nicht, soweit die Fahrt mit den Mitfahrenden stattgefunden hat. Will der Initiator sie selbst geltend machen, teilt TaxiTeilen ihm auf Anfrage Namen und E-Mail-Adressen der betroffenen Mitfahrenden mit.</li>
              </ul>
              <p>Ohne Beleg gibt es keine Nachzahlung. Jeder Betroffene kann verlangen, dass ein Mitarbeiter die Entscheidung der Regel überprüft; dazu genügt eine E-Mail an support@taxi-teilen.de.</p>
              <p>(10) <strong>Ausführung und Abschluss der Abrechnung.</strong> Steht der zu verteilende Fahrpreis fest, ist die Einspruchsfrist abgelaufen, ist weder ein Einspruch noch eine Meldung (§ 9) offen und ist der Initiator nicht gesperrt (§ 12 Abs. 5), führt TaxiTeilen die Abrechnung aus: Erstattungen an die Mitfahrenden und Auszahlung an den Initiator (§ 7 Abs. 3). Das geschieht frühestens 48 Stunden nach der Abfahrt und frühestens 48 Stunden nach der letzten Mitteilung an die Mitfahrenden. Nachzahlungen bucht TaxiTeilen nach § 5 Abs. 9 ab. Abgeschlossen ist die Abrechnung, wenn alle Erstattungen, Auszahlungen und Nachzahlungen der Fahrt erledigt sind.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 7 Zahlungsabwicklung und Auszahlung</h2>
              <p>(1) Zahlungen werden über den Zahlungsdienstleister Stripe abgewickelt (Stripe Payments Europe, Limited, und Stripe Technology Europe, Limited, beide mit Sitz in Dublin, Irland; zusammen „Stripe“). Die Zahlungsdienste erbringt Stripe Technology Europe, Limited, ein von der irischen Zentralbank zugelassenes E-Geld-Institut. TaxiTeilen erteilt Stripe Anweisungen über Zahlungen, Erstattungen, Nachbelastungen und Auszahlungen nur nach den Regeln dieser AGB. Bezahlt werden kann mit Kredit- oder Debitkarte, auch über Apple Pay oder Google Pay. Lastschrift ist nicht möglich.</p>
              <p>(2) Für Auszahlungen braucht der Initiator ein Konto bei Stripe, das er über die Plattform einrichtet. Dafür gelten zusätzlich die Bedingungen, denen er bei Stripe zustimmt; Stripe prüft dabei seine Identität. Der Initiator hält seine Angaben bei Stripe richtig und aktuell.</p>
              <p>(3) TaxiTeilen veranlasst die Auszahlung an den Initiator bei Ausführung der Abrechnung (§ 6 Abs. 10), spätestens 14 Tage nach der Abfahrt. Anteile aus Nachzahlungen zahlt TaxiTeilen aus, sobald die Nachzahlung eingegangen ist. Die Auszahlung wartet, solange ein Einspruch (§ 6 Abs. 6), eine Meldung (§ 9) oder eine Rückbuchung (Abs. 5) zu der Fahrt offen ist, solange das Auszahlungskonto nicht vollständig eingerichtet oder von Stripe eingeschränkt ist und solange ein Mitarbeiter die Abrechnung wegen einer Sperre des Initiators (§ 12 Abs. 5) prüft. Fällt der Grund weg, veranlasst TaxiTeilen die Auszahlung spätestens 5 Werktage später. Bis zum Eingang auf dem Bankkonto können die üblichen Laufzeiten von Stripe und Banken hinzukommen.</p>
              <p>(4) Hat TaxiTeilen gegen den Initiator einen Anspruch aus einer Korrektur nach § 6 Abs. 6 oder wegen eines gefälschten Belegs (§ 12 Abs. 1 Buchstabe d), verrechnet TaxiTeilen ihn mit künftigen Auszahlungen an den Initiator, wenn der Anspruch unbestritten oder rechtskräftig festgestellt ist oder wenn TaxiTeilen ihn festgestellt hat, nachdem der Initiator Gelegenheit zur Stellungnahme hatte (§ 6 Abs. 6).</p>
              <p>(5) Veranlasst ein Mitfahrender über seine Bank eine Rückbuchung seiner Zahlung, wartet die Auszahlung für diese Fahrt, bis die Bank entschieden hat. Gibt die Bank dem Mitfahrenden das Geld zurück, erhält der Initiator den betroffenen Anteil nicht; ist er schon ausgezahlt, kann TaxiTeilen ihn vom Initiator zurückverlangen. Die Zahlungspflicht des Mitfahrenden gegenüber dem Initiator lebt in diesem Fall wieder auf (§ 2 Abs. 4). TaxiTeilen kann im Einzelfall auf die Rückforderung verzichten und den Verlust selbst tragen. Verliert TaxiTeilen eine Rückbuchung einer Nachzahlung, behält der Initiator seinen Anteil; den Verlust trägt TaxiTeilen.</p>
              <p>(6) Ist eine Nachzahlung nach Ablauf der Frist nach § 5 Abs. 10 nicht bezahlt, bleibt die Zahlungspflicht des Mitfahrenden gegenüber dem Initiator aus der Kostenteilung bestehen. TaxiTeilen fordert den Mitfahrenden weiter zur Zahlung auf und weist Stripe an, den Anteil an den Initiator zu übertragen, sobald die Zahlung eingegangen ist.</p>
              <p>(7) In der Zahlungsbestätigung und in der Abrechnung weist TaxiTeilen den Fahrtanteil getrennt von der Servicegebühr und vom Puffer aus. Die Servicegebühr ist das Entgelt für die Leistungen von TaxiTeilen; den Fahrtanteil schuldet der Mitfahrende dem Initiator. Eine Rechnung über die Taxifahrt stellt TaxiTeilen nicht aus.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 8 Stornierung, Absage, Nichterscheinen und Auflösung</h2>
              <p>(1) Es gelten folgende Regeln:</p>
              <div className="sm:overflow-x-auto">
                <table className="block w-full border-collapse text-base sm:table sm:text-sm">
                  <thead className="hidden sm:table-header-group">
                    <tr className="border-b border-border">
                      <th className="p-3 text-left font-semibold text-foreground">Fall</th>
                      <th className="p-3 text-left font-semibold text-foreground">Folge</th>
                    </tr>
                  </thead>
                  <tbody className="block sm:table-row-group">
                    <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                      <td className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit">Ein Mitfahrender storniert mindestens 24 Stunden vor der Abfahrt.</td>
                      <td className="mt-1 block p-0 sm:mt-0 sm:table-cell sm:p-3">Kostenlos. Volle Erstattung von Anteil, Servicegebühr und Puffer. Die gespeicherte Zahlungsart wird für diese Fahrt nicht mehr verwendet.</td>
                    </tr>
                    <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                      <td className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit">Ein Mitfahrender storniert weniger als 24 Stunden vor der Abfahrt.</td>
                      <td className="mt-1 block p-0 sm:mt-0 sm:table-cell sm:p-3">Der Platz wird nach dem Beleg abgerechnet wie ein Platz, der mitgefahren ist (§ 5): Der Mitfahrende zahlt seinen Endbetrag und, liegt der Fahrpreis über der Puffergrenze, auch die Nachzahlung nach § 5 Abs. 8 bis zum Höchstbetrag der Nachzahlung. Was von der Vorauszahlung nicht gebraucht wird, erstattet TaxiTeilen. Wird der Platz neu gebucht, gilt Abs. 3.</td>
                    </tr>
                    <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                      <td className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit">Ein Mitfahrender erscheint nicht (Abs. 6).</td>
                      <td className="mt-1 block p-0 sm:mt-0 sm:table-cell sm:p-3">Der Platz wird abgerechnet wie bei einer Stornierung weniger als 24 Stunden vor der Abfahrt; Abs. 3 gilt nicht.</td>
                    </tr>
                    <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                      <td className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit">Ein Mitfahrender bricht die Zahlung ab oder storniert eine Reservierung, die er noch nicht bezahlt hat.</td>
                      <td className="mt-1 block p-0 sm:mt-0 sm:table-cell sm:p-3">Keine Kosten.</td>
                    </tr>
                    <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                      <td className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit">Der Initiator sagt mindestens 24 Stunden vor der Abfahrt ab.</td>
                      <td className="mt-1 block p-0 sm:mt-0 sm:table-cell sm:p-3">Die Mitfahrenden erhalten ein Übernahmeangebot (Abs. 4). Übernimmt niemand, wird die Fahrt aufgelöst; alle Mitfahrenden erhalten ihre Zahlung vollständig zurück.</td>
                    </tr>
                    <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                      <td className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit">Der Initiator sagt weniger als 24 Stunden vor der Abfahrt ab.</td>
                      <td className="mt-1 block p-0 sm:mt-0 sm:table-cell sm:p-3">Die Fahrt wird aufgelöst; alle Mitfahrenden erhalten ihre Zahlung vollständig zurück. Hatten Mitfahrende bezahlt, erhält der Initiator eine Verwarnung (§ 12).</td>
                    </tr>
                    <tr className="block border-b border-border py-3.5 sm:table-row sm:py-0">
                      <td className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit">Der Initiator erscheint nicht.</td>
                      <td className="mt-1 block p-0 sm:mt-0 sm:table-cell sm:p-3">Nach einer Meldung (§ 9) prüft TaxiTeilen den Fall. Stellt ein Mitarbeiter fest, dass der Initiator nicht erschienen ist, löst TaxiTeilen die Fahrt auf; alle Mitfahrenden erhalten ihre Zahlung vollständig zurück. Der Initiator kann eine Verwarnung erhalten (§ 12).</td>
                    </tr>
                    <tr className="block pt-3.5 sm:table-row sm:pt-0">
                      <td className="block p-0 font-semibold text-foreground sm:table-cell sm:p-3 sm:font-normal sm:text-inherit">Für die Fahrt hat noch niemand bezahlt.</td>
                      <td className="mt-1 block p-0 sm:mt-0 sm:table-cell sm:p-3">Der Initiator kann bis zur Abfahrt jederzeit kostenlos absagen.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p>(2) „Vollständig zurück“ bedeutet: Erstattet werden Fahrtanteil, Servicegebühr und Puffer, auch Beträge, die nach einer späten Stornierung einbehalten wurden.</p>
              <p>(3) Buchen nach einer Stornierung weniger als 24 Stunden vor der Abfahrt andere Mitfahrende so viele Plätze, dass ohne diese Stornierung nicht genug Plätze frei gewesen wären, gilt der stornierte Platz insoweit als neu gebucht. Der Stornierende erhält dann für jede so neu gebuchte Person seinen Fahrtanteil zurück; die Servicegebühr (15&nbsp;% auf den Endanteil) verbleibt bei TaxiTeilen. Dem Stornierenden bleibt der Nachweis gestattet, dass TaxiTeilen durch die Stornierung kein oder ein wesentlich geringerer Aufwand entstanden ist; dann erstattet TaxiTeilen die Servicegebühr ganz oder entsprechend teilweise. Bei mehreren solchen Stornierungen wird die früheste zuerst berücksichtigt. Beispiel (Richtpreis 160&nbsp;€, 4 Plätze, Taxi kostet 160&nbsp;€): Ohne Neubuchung zahlt der Stornierende 46,00&nbsp;€ und erhält 9,20&nbsp;€ zurück; wird sein Platz neu gebucht, zahlt er nur die Servicegebühr von 6,00&nbsp;€ und erhält 49,20&nbsp;€ zurück.</p>
              <p>(4) Sagt der Initiator mindestens 24 Stunden vor der Abfahrt ab, obwohl Mitfahrende bezahlt haben, bietet TaxiTeilen den Mitfahrenden an, die Fahrt als neuer Initiator zu übernehmen. Das Angebot gilt 12 Stunden, längstens bis 24 Stunden vor der Abfahrt; ist dafür nicht genug Zeit, wird die Fahrt sofort aufgelöst. Übernehmen kann ein Mitfahrender mit bezahlter Buchung, der ein Auszahlungskonto nach § 7 Abs. 2 hat, der aktuellen Fassung dieser AGB zustimmt, die Belegpflicht bestätigt, nicht gesperrt ist und keine offene Nachzahlung hat. Seine eigene Zahlung erhält er vollständig zurück; ab der Übernahme hat er alle Rechte und Pflichten des Initiators.</p>
              <p>(5) Nach der Abfahrt kann der Initiator nicht mehr absagen. Probleme mit der Fahrt meldet er nach § 9.</p>
              <p>(6) Ein Mitfahrender ist nicht erschienen, wenn er nicht innerhalb von 15 Minuten nach der vereinbarten Abfahrtszeit am Treffpunkt ist. Hat er bei einer Fahrt vom Flughafen seine Flugnummer eingetragen und landet sein Flug später als geplant, endet die Wartezeit 15 Minuten nach der Landung, spätestens aber 60 Minuten nach der vereinbarten Abfahrtszeit. Längere Wartezeiten kann die Gruppe im Chat vereinbaren. Der Initiator kann einen Mitfahrenden nach der Abfahrt bis 48 Stunden danach als nicht erschienen markieren, aber nicht mehr, wenn die Abrechnung schon ausgeführt wird. Der Mitfahrende erhält darüber eine E-Mail und kann nach § 9 widersprechen; ein Mitarbeiter von TaxiTeilen kann die Markierung korrigieren.</p>
              <p>(7) Bis die Abrechnung ausgeführt wird, löst TaxiTeilen eine Fahrt auf, wenn ein Mitarbeiter festgestellt hat, dass sie nicht stattgefunden hat oder der Initiator nicht erschienen ist, wenn nach § 6 Abs. 9 Buchstabe b kein Mitfahrender die Fahrt bestätigt hat oder wenn der Initiator vor der Abfahrt gesperrt wurde (§ 12 Abs. 5). Wird eine Fahrt aufgelöst, erhalten alle Mitfahrenden ihre Zahlung vollständig zurück.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 9 Meldungen zu einer Fahrt</h2>
              <p>(1) Der Initiator und jeder Mitfahrende mit einer Buchung, auch nach später Stornierung oder Markierung als nicht erschienen, kann TaxiTeilen ein Problem mit der Fahrt melden, zum Beispiel, dass die Fahrt nicht stattgefunden hat, dass der Initiator nicht erschienen ist oder dass ein Mitfahrender zu Unrecht als nicht erschienen markiert wurde. Die Meldung ist in der App oder per E-Mail an support@taxi-teilen.de möglich, bis die Abrechnung ausgeführt wird. Je Person und Fahrt kann eine Meldung offen sein.</p>
              <p>(2) Eine offene Meldung hält Abrechnung und Auszahlung der ganzen Fahrt an, bis ein Mitarbeiter von TaxiTeilen entschieden hat. TaxiTeilen entscheidet unverzüglich, in der Regel innerhalb von 5 Werktagen.</p>
              <p>(3) Ein Mitarbeiter von TaxiTeilen prüft die Meldung und entscheidet nach diesen Regeln:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) Hat die Fahrt nicht stattgefunden oder ist der Initiator nicht erschienen, wird die Fahrt aufgelöst; alle Mitfahrenden erhalten ihre Zahlung vollständig zurück.</li>
                <li className="pl-6 -indent-6">b) Wurde ein Mitfahrender zu Unrecht als nicht erschienen markiert, hebt TaxiTeilen die Markierung auf. Ist er mitgefahren, wird er wie jeder Mitfahrende abgerechnet. Wurde er ohne eigenes Verschulden nicht mitgenommen, erhält er seine Zahlung vollständig zurück.</li>
                <li className="pl-6 -indent-6">c) In allen anderen Fällen wird die Abrechnung nach § 5 und § 6 fortgesetzt.</li>
              </ul>
              <p>Ist der Initiator nicht erschienen, kann er zusätzlich eine Verwarnung erhalten (§ 12 Abs. 1 Buchstabe b). Meldender und Initiator erhalten die Entscheidung mit Begründung per E-Mail.</p>
              <p>(4) Einwände gegen den Beleg und gegen eine schon ausgeführte Abrechnung regelt § 6 Abs. 6.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 10 Widerrufsrecht</h2>
              <p>(1) Verbrauchern steht für den Buchungsvertrag mit TaxiTeilen ein Widerrufsrecht nach Maßgabe der Widerrufsbelehrung in Anlage 1 zu. TaxiTeilen zeigt die Widerrufsbelehrung vor der Buchung an und übermittelt sie mit der Buchungsbestätigung. Wer nicht als Verbraucher bucht, hat kein Widerrufsrecht.</p>
              <p>(2) Den Widerruf kann der Mitfahrende über die Schaltfläche „Vertrag widerrufen“ in seiner Buchung und unter „Mein Konto“, per E-Mail an support@taxi-teilen.de oder auf jedem anderen eindeutigen Weg erklären. Nutzt er die Schaltfläche, übermittelt TaxiTeilen ihm unverzüglich per E-Mail eine Eingangsbestätigung mit dem Inhalt der Widerrufserklärung sowie Datum und Uhrzeit ihres Eingangs. Einen Widerruf auf anderem Weg bestätigt TaxiTeilen ebenfalls unverzüglich per E-Mail.</p>
              <p>(3) Verlangt der Mitfahrende bei der Buchung ausdrücklich, dass TaxiTeilen vor Ablauf der Widerrufsfrist mit der Leistung beginnt, und bestätigt er, dass er sein Widerrufsrecht bei vollständiger Vertragserfüllung durch TaxiTeilen verliert, erlischt das Widerrufsrecht, sobald TaxiTeilen die Leistung vollständig erbracht hat, also mit Ausführung der Abrechnung. Widerruft er vorher, zahlt er für die bis dahin erbrachte Leistung Wertersatz nach der Widerrufsbelehrung.</p>
              <p>(4) Der Widerruf betrifft nur den Buchungsvertrag mit TaxiTeilen (§ 2 Abs. 3 Buchstabe b). Die Kostenteilung ist ein eigener Vertrag zwischen dem Mitfahrenden und dem Initiator, für den § 5 und § 8 gelten. Zahlt TaxiTeilen nach einem Widerruf auch den Fahrtanteil zurück, bleibt die Forderung des Initiators aus der Kostenteilung bestehen, soweit das Gesetz nichts anderes bestimmt. Eine Stornierung nach § 8 ist kein Widerruf.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 11 Verhalten, Inhalte und Moderation</h2>
              <p>(1) Nutzer verhalten sich respektvoll gegenüber anderen Nutzern und Taxifahrern, sind pünktlich am Treffpunkt und beachten die Anweisungen des Fahrers und die Beförderungsbedingungen des Taxiunternehmens. Für Plätze in einer Fahrt, die über TaxiTeilen gebucht wird, dürfen Nutzer keine Zahlungen außerhalb der Plattform verlangen.</p>
              <p>(2) In Fahrtangaben, im Gruppenchat, in Belegen, Fotos, Einsprüchen und Meldungen dürfen Nutzer keine rechtswidrigen Inhalte verbreiten, insbesondere keine Beleidigungen, Bedrohungen oder diskriminierenden Inhalte. Werbung und die Weitergabe von Daten Dritter ohne Anlass sind nicht erlaubt. Belege dürfen nicht gefälscht oder verändert werden.</p>
              <p>(3) Der Nutzer räumt TaxiTeilen das einfache, unentgeltliche Recht ein, seine Inhalte zu speichern und den Mitgliedern der jeweiligen Fahrt sowie den Mitarbeitern von TaxiTeilen anzuzeigen, soweit das für Durchführung und Abrechnung der Fahrt nötig ist.</p>
              <p>(4) Jede Person, auch wer kein Konto hat, kann Inhalte, die sie für rechtswidrig oder für einen Verstoß gegen diese AGB hält, per E-Mail an support@taxi-teilen.de melden. Die Meldung soll enthalten: eine Begründung, die genaue Fundstelle (Fahrt, Datum, betroffene Nachricht oder Datei), Name und E-Mail-Adresse des Meldenden, außer bei Meldungen zu Darstellungen sexuellen Missbrauchs von Kindern, und die Erklärung, dass die Angaben nach bestem Wissen richtig und vollständig sind. TaxiTeilen bestätigt den Eingang, prüft die Meldung zeitnah, sorgfältig, willkürfrei und objektiv und teilt die Entscheidung unverzüglich mit den möglichen Rechtsbehelfen mit.</p>
              <p>(5) Meldungen, Einsprüche und Belege prüfen Mitarbeiter von TaxiTeilen. Inhalte entfernt TaxiTeilen nicht automatisiert. Ohne vorherige Prüfung durch einen Mitarbeiter entscheiden feste Regeln nur über:</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) die Abrechnung ohne Beleg nach § 6 Abs. 9,</li>
                <li className="pl-6 -indent-6">b) die Verwarnungen nach § 12 Abs. 1 Buchstaben a und c,</li>
                <li className="pl-6 -indent-6">c) die Sperre nach der dritten Verwarnung (§ 12 Abs. 4) und</li>
                <li className="pl-6 -indent-6">d) die Buchungssperre bei offener Nachzahlung (§ 12 Abs. 7).</li>
              </ul>
              <p>Jeder Betroffene kann verlangen, dass ein Mitarbeiter eine solche Entscheidung überprüft.</p>
              <p>(6) Bei Verstößen gegen diese AGB kann TaxiTeilen je nach Schwere Inhalte entfernen, den Nutzer ermahnen, einzelne Funktionen einschränken, das Konto nach § 12 sperren oder den Nutzungsvertrag nach § 14 kündigen. TaxiTeilen berücksichtigt dabei die Umstände des Einzelfalls und die berechtigten Interessen aller Beteiligten.</p>
              <p>(7) Entfernt TaxiTeilen Inhalte eines Nutzers, hält TaxiTeilen Zahlungen an ihn wegen eines Verstoßes zurück, schränkt TaxiTeilen Funktionen ein, spricht eine Verwarnung aus oder sperrt das Konto, teilt TaxiTeilen ihm das spätestens mit Beginn der Maßnahme per E-Mail mit Begründung mit: Art und Dauer der Maßnahme, die zugrunde liegenden Tatsachen, die betroffene Regel dieser AGB oder des Gesetzes, ob die Entscheidung automatisiert getroffen wurde, und die möglichen Rechtsbehelfe.</p>
              <p>(8) Gegen Entscheidungen nach Abs. 4 bis 7, nach § 6, § 8 Abs. 6, § 9 und § 12 können der Betroffene und bei Entscheidungen über eine Meldung nach Abs. 4 auch der Meldende innerhalb von sechs Monaten nach Mitteilung der Entscheidung kostenlos per E-Mail an support@taxi-teilen.de widersprechen. Ein Mitarbeiter, der an der Entscheidung nicht beteiligt war, prüft den Widerspruch und teilt das Ergebnis mit Begründung mit. War der Widerspruch berechtigt, nimmt TaxiTeilen die Entscheidung zurück. Der Rechtsweg bleibt offen.</p>
              <p>(9) Zentrale Kontaktstelle für Nutzer und Behörden ist support@taxi-teilen.de. Anfragen sind auf Deutsch und auf Englisch möglich.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 12 Verwarnungen, Einschränkungen und Sperre</h2>
              <p>(1) Eine Verwarnung erhält nur</p>
              <ul role="list" className="list-none space-y-2">
                <li className="pl-6 -indent-6">a) ein Initiator, der eine Fahrt weniger als 24 Stunden vor der Abfahrt absagt, obwohl Mitfahrende bezahlt haben,</li>
                <li className="pl-6 -indent-6">b) ein Initiator, der nach Feststellung eines Mitarbeiters von TaxiTeilen nicht zur Fahrt erschienen ist,</li>
                <li className="pl-6 -indent-6">c) ein Mitfahrender, der eine angekündigte Nachzahlung nicht innerhalb der Frist nach § 5 Abs. 10 bezahlt, je Fahrt höchstens einmal,</li>
                <li className="pl-6 -indent-6">d) ein Initiator, der nach Feststellung eines Mitarbeiters von TaxiTeilen wissentlich einen veränderten oder erfundenen Beleg eingereicht hat oder einen Beleg, von dem er wusste, dass er zu einer anderen Fahrt gehört oder schon für eine andere Fahrt abgerechnet wurde (Belegfälschung). Ein Versehen, etwa ein falsch ausgewähltes Foto, ein Tippfehler oder vergessenes Trinkgeld, ist keine Belegfälschung; in diesem Fall korrigiert TaxiTeilen den Betrag nach § 6 Abs. 4.</li>
              </ul>
              <p>Eine Verwarnung erhält nicht, wer den Grund nicht zu vertreten hat, etwa bei Krankheit, Unfall oder Ausfall des eigenen Flugs. Teilt der Nutzer einen solchen Grund mit, prüft ein Mitarbeiter ihn; ist der Grund nachvollziehbar, nimmt TaxiTeilen die Verwarnung zurück.</p>
              <p>(2) Jede Verwarnung teilt TaxiTeilen dem Nutzer per E-Mail mit Grund, Hinweis auf die Folgen weiterer Verwarnungen und Hinweis auf den Widerspruch nach § 11 Abs. 8 mit.</p>
              <p>(3) Eine Verwarnung verfällt 12 Monate, nachdem sie erteilt wurde. Verfallene oder zurückgenommene Verwarnungen zählen nicht mit. Hat TaxiTeilen ein Konto wegen Verwarnungen gesperrt, von denen bei Beginn der Sperre eine schon verfallen oder zurückgenommen war, hebt TaxiTeilen die Sperre auf, sobald TaxiTeilen davon erfährt, spätestens auf Antrag des Nutzers.</p>
              <p>(4) Mit der dritten nicht verfallenen Verwarnung sperrt TaxiTeilen das Konto. Bei einer Belegfälschung kann TaxiTeilen das Konto sofort sperren, wenn Tatsachen den Vorsatz belegen; der Nutzer kann sich dazu nach § 11 Abs. 8 äußern, und TaxiTeilen entscheidet dann neu. Darüber hinaus kann TaxiTeilen ein Konto sperren, wenn ein Nutzer schwerwiegend gegen diese AGB verstößt, etwa andere Nutzer oder Taxifahrer bedroht, belästigt oder betrügt. In diesem Fall teilt TaxiTeilen dem Nutzer die beabsichtigte Sperre und ihren Grund vorher mit und gibt ihm 7 Tage Gelegenheit zur Stellungnahme; ist Gefahr für andere im Verzug, kann TaxiTeilen sofort sperren und holt die Anhörung unverzüglich nach.</p>
              <p>(5) Ein gesperrter Nutzer kann keine Fahrten anlegen, buchen oder übernehmen. Seine bestehenden Buchungen als Mitfahrender bleiben bestehen. Offene Abrechnungen von Fahrten, die er als Initiator angelegt hat, prüft ein Mitarbeiter von TaxiTeilen nach § 6 Abs. 4; bis der Mitarbeiter entschieden hat, führt TaxiTeilen die Abrechnung dieser Fahrten nicht aus, und auch Erstattungen an die Mitfahrenden warten so lange (§ 5 Abs. 7). Die Mitfahrenden erhalten alle Beträge, die ihnen zustehen. Noch nicht angetretene Fahrten eines gesperrten Initiators löst TaxiTeilen auf; die Mitfahrenden erhalten ihre Zahlung vollständig zurück. Ein Auszahlungskonto, dessen Bankverbindung bereits für ein gesperrtes Konto verwendet wird, lehnt TaxiTeilen ab und teilt das dem Nutzer mit; das gilt auch für die Übernahme einer Fahrt nach § 8 Abs. 4.</p>
              <p>(6) Eine Sperre nach der dritten Verwarnung hebt TaxiTeilen auf Antrag auf, wenn seit Beginn der Sperre 12 Monate vergangen sind und keine Forderung gegen den Nutzer aus einer Fahrt offen ist. Über die Aufhebung einer Sperre wegen Belegfälschung oder eines schwerwiegenden Verstoßes entscheidet TaxiTeilen auf Antrag nach den Umständen des Einzelfalls.</p>
              <p>(7) Solange eine fällige Nachzahlung nicht bezahlt ist (Zahlungslink offen oder Frist abgelaufen), kann der Nutzer keine Fahrten buchen, anlegen oder übernehmen. Diese Einschränkung endet automatisch mit der Zahlung. Sie ist keine Verwarnung.</p>
              <p>(8) Ansprüche von TaxiTeilen und von anderen Nutzern auf Schadensersatz nach dem Gesetz bleiben unberührt.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 13 Haftung</h2>
              <p>(1) TaxiTeilen haftet unbeschränkt bei Vorsatz und grober Fahrlässigkeit, bei Verletzung von Leben, Körper oder Gesundheit, nach dem Produkthaftungsgesetz und soweit TaxiTeilen eine Garantie übernommen hat.</p>
              <p>(2) Bei leichter Fahrlässigkeit haftet TaxiTeilen nur, wenn eine wesentliche Vertragspflicht verletzt ist. Wesentlich ist eine Pflicht, deren Erfüllung die ordnungsgemäße Durchführung des Vertrags erst möglich macht und auf deren Einhaltung der Nutzer regelmäßig vertrauen darf, zum Beispiel die richtige Abrechnung, Erstattung und Auszahlung nach § 5 bis § 7. Die Haftung ist dann auf den bei Vertragsschluss vorhersehbaren, vertragstypischen Schaden begrenzt.</p>
              <p>(3) Im Übrigen ist die Haftung von TaxiTeilen ausgeschlossen.</p>
              <p>(4) Die Absätze 1 bis 3 gelten auch für die gesetzlichen Vertreter, Mitarbeiter und Erfüllungsgehilfen von TaxiTeilen.</p>
              <p>(5) TaxiTeilen ist nicht Beförderer. Für die Beförderung sowie für Pünktlichkeit und Verfügbarkeit des Taxis haftet das Taxiunternehmen nach den gesetzlichen Vorschriften. Für Verzögerungen durch Ereignisse, die TaxiTeilen nicht beeinflussen kann, etwa Streik, Unwetter oder behördliche Maßnahmen, haftet TaxiTeilen nicht.</p>
              <p>(6) Im Verhältnis zueinander haften Nutzer nach den gesetzlichen Vorschriften. Die Folgen, die diese AGB für Absagen und Nichterscheinen vorsehen, schließen weitergehende gesetzliche Ansprüche nicht aus.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 14 Laufzeit, Kündigung und Löschung des Kontos</h2>
              <p>(1) Der Nutzungsvertrag läuft auf unbestimmte Zeit.</p>
              <p>(2) Der Nutzer kann den Nutzungsvertrag jederzeit ohne Frist kündigen, per E-Mail an support@taxi-teilen.de oder, wenn keine Buchung, Fahrt, Abrechnung, Nachzahlung oder Meldung mehr offen ist, direkt in der App unter „Mein Konto“. Ab der Kündigung kann er keine neuen Fahrten anlegen, buchen oder übernehmen.</p>
              <p>(3) Sind bei Wirksamwerden einer Kündigung noch Buchungen, Fahrten, Abrechnungen, Nachzahlungen oder Meldungen offen, führt TaxiTeilen sie nach diesen AGB zu Ende und löscht das Konto danach. Daten, die TaxiTeilen dafür oder wegen gesetzlicher Aufbewahrungspflichten braucht, bewahrt TaxiTeilen nur so lange und nur für diesen Zweck auf; Einzelheiten regelt die Datenschutzerklärung. Offene Forderungen bleiben bestehen.</p>
              <p>(4) TaxiTeilen kann den Nutzungsvertrag mit einer Frist von zwei Wochen per E-Mail kündigen. Das Recht beider Seiten zur Kündigung aus wichtigem Grund bleibt unberührt. Ein wichtiger Grund liegt für TaxiTeilen insbesondere bei einer Belegfälschung oder bei wiederholten schwerwiegenden Verstößen gegen diese AGB vor. Vor einer Kündigung aus wichtigem Grund hört TaxiTeilen den Nutzer an, außer in den Fällen des § 12 Abs. 4 Satz 2 und Satz 4 zweiter Halbsatz.</p>
              <p>(5) Kündigt TaxiTeilen, gilt Abs. 3 entsprechend. Noch nicht angetretene Fahrten des Nutzers als Initiator behandelt TaxiTeilen nach § 12 Abs. 5.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 15 Änderungen dieser AGB und der Werte je Fahrt</h2>
              <p>(1) TaxiTeilen kann diese AGB für die Zukunft ändern, etwa wegen geänderter Gesetze oder Rechtsprechung oder neuer Funktionen der Plattform.</p>
              <p>(2) Für die Abrechnung einer Fahrt und alle Buchungen in ihr (§§ 5, 6 und 8) gilt für alle Beteiligten die Fassung dieser AGB, die beim Anlegen der Fahrt galt. TaxiTeilen nennt diese Fassung vor der Buchung und verlinkt sie im Zahlungsfenster. Im Übrigen gilt die Fassung, der der Nutzer zuletzt zugestimmt hat.</p>
              <p>(3) Nach einer Änderung kann der Nutzer neue Fahrten erst anlegen, buchen oder übernehmen, wenn er der neuen Fassung in der App ausdrücklich zugestimmt hat. Stimmt er nicht zu, bleibt es für seine bestehenden Buchungen und Fahrten bei der Fassung nach Abs. 2; er kann den Nutzungsvertrag nach § 14 kündigen.</p>
              <p>(4) Über wesentliche Änderungen informiert TaxiTeilen vorher per E-Mail und in der App. Schweigen gilt nicht als Zustimmung.</p>
              <p>(5) Richtpreise und Preisspannen legt TaxiTeilen jeweils für künftig angelegte Fahrten fest. Für eine bereits angelegte Fahrt ändern sie sich nicht (§ 5 Abs. 3).</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 16 Kontakt und Streitbeilegung</h2>
              <p>(1) Fragen, Meldungen, Einsprüche, Widersprüche und Kündigungen richten Nutzer an support@taxi-teilen.de.</p>
              <p>(2) TaxiTeilen ist nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle nach dem Verbraucherstreitbeilegungsgesetz teilzunehmen.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">§ 17 Schlussbestimmungen</h2>
              <p>(1) Es gilt das Recht der Bundesrepublik Deutschland. Ist der Nutzer Verbraucher mit gewöhnlichem Aufenthalt in einem anderen Staat, bleibt ihm der Schutz durch die zwingenden Vorschriften dieses Staates erhalten.</p>
              <p>(2) Ist der Nutzer Kaufmann, juristische Person des öffentlichen Rechts oder öffentlich-rechtliches Sondervermögen, ist Kiel Gerichtsstand für alle Streitigkeiten aus Verträgen nach diesen AGB.</p>
              <p>(3) Vertragssprache ist Deutsch.</p>
              <p>(4) Ist eine Bestimmung dieser AGB unwirksam, bleibt der Vertrag im Übrigen wirksam. An die Stelle der unwirksamen Bestimmung treten die gesetzlichen Vorschriften.</p>
            </section>

            <section className="space-y-4" data-gesetzliches-muster="widerrufsbelehrung">
              <h2 className="font-display text-xl font-bold text-foreground">Anlage 1: Widerrufsbelehrung</h2>
              <h3 className="font-display text-lg font-bold text-foreground">Widerrufsrecht</h3>
              <p>Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen.</p>
              <p>Die Widerrufsfrist beträgt vierzehn Tage ab dem Tag des Vertragsabschlusses.</p>
              <p>Um Ihr Widerrufsrecht auszuüben, müssen Sie uns (NMLN Verwaltung GmbH, TaxiTeilen, Leopoldstraße 20, 80802 München, E-Mail: support@taxi-teilen.de) mittels einer eindeutigen Erklärung (z. B. ein mit der Post versandter Brief oder eine E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist. Sie können Ihr Widerrufsrecht auch online unter www.taxi-teilen.de in Ihrer Buchung über die Schaltfläche „Vertrag widerrufen“ ausüben. Wenn Sie diese Online-Funktion nutzen, übermitteln wir Ihnen auf einem dauerhaften Datenträger (z. B. durch eine E-Mail) unverzüglich eine Eingangsbestätigung mit Informationen zum Inhalt der Widerrufserklärung sowie dem Datum und der Uhrzeit ihres Eingangs.</p>
              <p>Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.</p>
              <h3 className="font-display text-lg font-bold text-foreground">Folgen des Widerrufs</h3>
              <p>Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.</p>
              <p>Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen soll, so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang der im Vertrag vorgesehenen Dienstleistungen entspricht.</p>
            </section>

            <section className="space-y-4" data-gesetzliches-muster="widerrufsformular">
              <h2 className="font-display text-xl font-bold text-foreground">Anlage 2: Muster-Widerrufsformular</h2>
              <p>(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück.)</p>
              <p>An NMLN Verwaltung GmbH, TaxiTeilen, Leopoldstraße 20, 80802 München, E-Mail: support@taxi-teilen.de:</p>
              <p>Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über den Kauf der folgenden Waren (*)/die Erbringung der folgenden Dienstleistung (*)</p>
              <p>Bestellt am (*)/erhalten am (*)</p>
              <p>Name des/der Verbraucher(s)</p>
              <p>Anschrift des/der Verbraucher(s)</p>
              <p>Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier)</p>
              <p>Datum</p>
              <p>(*) Unzutreffendes streichen.</p>
            </section>
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
};

export default AGB;
