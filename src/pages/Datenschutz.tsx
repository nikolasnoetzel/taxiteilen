import { Link } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Badge } from "@/components/ui/badge";

const linkClass = "py-2.5 text-primary underline hover:text-primary/80";
const urlClass = "py-2.5 text-primary underline [overflow-wrap:anywhere] [hyphens:none] hover:text-primary/80";
const h2Class = "font-display text-xl font-bold text-foreground";
const listClass = "list-disc space-y-2 pl-6";

const Datenschutz = () => {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex-1 px-5 py-10 md:px-4 md:py-12">
        <article className="mx-auto max-w-[720px] space-y-8">
          <header className="space-y-3">
            <h1 className="hyphens-auto break-words font-display text-2xl font-bold text-foreground min-[375px]:text-3xl sm:text-4xl">
              Datenschutzerklärung
            </h1>
            <Badge variant="outline" className="text-muted-foreground">
              Zuletzt aktualisiert: 20. Dezember 2026
            </Badge>
          </header>

          {/* Phones: hyphenation (lang="de") keeps long compound words off the screen edge */}
          <div className="space-y-6 break-words text-base leading-relaxed text-foreground/90 max-sm:hyphens-auto">
            <p>Verantwortlich für die Verarbeitung deiner Daten auf www.taxi-teilen.de und in der Web-App von TaxiTeilen ist:</p>
            <div className="rounded-lg border border-border bg-card p-5 sm:p-6">
              <p className="font-semibold">NMLN Verwaltung GmbH</p>
              <p>Leopoldstraße 20, 80802 München</p>
              <p>Sitz der Gesellschaft: Kiel, Amtsgericht Kiel, HRB 26289 KI</p>
              <p>Vertreten durch den Geschäftsführer Nikolas Noetzel</p>
              <p>E-Mail: support@taxi-teilen.de</p>
            </div>
            <p>
              Für alle Fragen zum Datenschutz erreichst du uns unter support@taxi-teilen.de. Begriffe wie Initiator, Mitfahrende,
              Puffergrenze, Höchstgrenze und Nachzahlung verwenden wir wie in unseren <Link to="/agb" className={linkClass}>AGB</Link>.
            </p>

            <section className="space-y-4">
              <h2 className={h2Class}>1. Welche Daten wir verarbeiten</h2>
              <ul className={listClass}>
                <li><strong>Konto:</strong> Name, E-Mail-Adresse und Passwort (wir speichern es nur als Hashwert, nie im Klartext), Zeitpunkt der Registrierung und der letzten Anmeldung, welcher Fassung der AGB du wann zugestimmt hast und ob du Erinnerungs-E-Mails möchtest.</li>
                <li><strong>Handynummer (freiwillig):</strong> Wenn du deine Nummer angibst, sehen sie nur die bestätigten Mitglieder derselben Fahrt, und zwar von 24 Stunden vor bis 6 Stunden nach der Abfahrt, damit ihr euch am Treffpunkt erreicht. Bei einer abgesagten Fahrt sieht sie niemand, sonst zeigen wir sie niemandem. Entfernen kannst du sie jederzeit unter <Link to="/konto" className={linkClass}>Mein Konto</Link>.</li>
                <li><strong>Fahrten und Buchungen:</strong> Strecke, Richtung, Abfahrtszeit, Treffpunkt und Plätze einer Fahrt, deine Buchungen mit Zahl der Personen und Status, Stornierungen, Übernahmen, die Markierung als nicht erschienen und, wenn du als Initiator einen mit dem Taxiunternehmen vereinbarten Festpreis einträgst, diesen Preis.</li>
                <li><strong>Flugnummer (freiwillig):</strong> Bei Fahrten vom Flughafen kannst du deine Flugnummer eintragen, damit die Gruppe die Landezeit kennt. Die Flugnummer sehen nur die Mitglieder deiner Fahrt.</li>
                <li><strong>Gruppenchat:</strong> Nachrichten, die du im Chat einer Fahrt schreibst, mit Zeitpunkt. Lesen und schreiben können nur die Mitglieder der Fahrt, die einen Platz reserviert oder bezahlt haben; sie sehen dabei auch deinen Namen. Meldest du eine Nachricht, speichern wir den Grund und deinen Hinweis. Entfernen wir eine Nachricht, sehen die Mitglieder der Fahrt nur noch einen Hinweis; den ursprünglichen Text bewahren wir auf, damit ein Widerspruch gegen die Entscheidung geprüft werden kann (§ 11 Abs. 8 der AGB).</li>
                <li><strong>Zahlungsdaten:</strong> TaxiTeilen speichert keine Kartennummern. Die Zahlungen wickelt Stripe ab (Abschnitt 4). Sobald du zum ersten Mal bezahlst oder die Kartenverwaltung öffnest, legt TaxiTeilen bei Stripe einen Kundendatensatz mit deinem Namen und deiner E-Mail-Adresse an. Zu deinen Zahlungen erhält TaxiTeilen von Stripe Transaktionsreferenzen, Betrag und Status, zu gespeicherten Karten nur Kartenmarke, die letzten vier Ziffern und das Ablaufdatum. Wenn du beim Bezahlen eine Karte für spätere Zahlungen speicherst, liegt die vollständige Kartennummer nur bei Stripe. Ansehen und löschen kannst du gespeicherte Karten über das Kundenportal von Stripe, das du unter Mein Konto öffnest.</li>
                <li><strong>Gespeicherte Zahlungsart für eine Fahrt:</strong> Wenn du eine Fahrt buchst, speichert Stripe deine Zahlungsart (Karte, Apple Pay oder Google Pay) für diese Fahrt. Kostet das Taxi mehr als die Puffergrenze, buchen wir damit eine Nachzahlung nach § 5 Abs. 9 der AGB ab, ohne dass du die Zahlung erneut bestätigen musst, höchstens bis zum Höchstbetrag der Nachzahlung. Wir selbst speichern dazu, wann du mit welcher Fassung des Einwilligungstextes zugestimmt hast, den Höchstbetrag, eine Kennung der Zahlungsart bei Stripe, die Kartenmarke, die letzten vier Ziffern und ob du mit Apple Pay oder Google Pay bezahlt hast. Kartennummer und Ablaufdatum sehen und speichern wir dafür nicht.</li>
                <li><strong>Nachzahlungen:</strong> zu deiner Buchung der nachzuzahlende Betrag mit Fahrtanteil und Servicegebühr, Ankündigung, Frist, Erinnerungen, ob die Abbuchung geklappt hat (bei einem Fehlschlag der Grund, den deine Bank meldet) und ob du über einen Zahlungslink bezahlt hast.</li>
                <li><strong>Auszahlungskonto (nur Initiatoren):</strong> Für Auszahlungen richtest du über TaxiTeilen ein Konto bei Stripe ein. Deine Identität und deine Bankverbindung prüft Stripe. Wir erhalten die Kennung deines Kontos bei Stripe, ob Auszahlungen möglich sind, und einen Prüfwert deiner Bankverbindung (keine IBAN).</li>
                <li><strong>Taxibelege:</strong> Nach der Fahrt lädt der Initiator ein Foto der Quittung hoch. Aus dem Originalfoto lesen wir nur, wann es aufgenommen wurde und ob es Standortdaten enthält (den Standort selbst speichern wir nicht); danach löschen wir das Original. Gespeichert wird eine verkleinerte Kopie ohne Metadaten. Dazu speichern wir die Angaben des Initiators (Trinkgeld, Kosten nur für ihn, Taxinummer, ob die Fahrt am gemeinsamen Ziel endete), was unsere Mitarbeiter vom Beleg ablesen (Betrag, Trinkgeld, Datum und Uhrzeit, Taxiunternehmen, Taxinummer, Art des Belegs und, falls aufgedruckt, die Daten der Sicherheitseinrichtung des Taxameters), das Ergebnis der Prüfung und Prüfwerte, mit denen wir doppelt verwendete Belege erkennen (Prüfsumme der Datei, Bild-Fingerabdruck und ein Schlüssel aus Taxiunternehmen, Taxinummer, Uhrzeit und Betrag).</li>
                <li><strong>Angaben der Mitfahrenden zur Fahrt:</strong> Wir fragen Mitfahrende, ob die Fahrt stattgefunden hat und ob der Beleg passt, und speichern die Antworten. Ein Foto vom Taxameter, das du als Mitfahrender freiwillig hochlädst, speichern wir wie einen Beleg.</li>
                <li><strong>Einsprüche und Meldungen:</strong> der Grund, dein Text, ein Foto, wenn du eines anhängst, die Stellungnahme des Initiators und die Entscheidung mit Begründung.</li>
                <li><strong>Verwarnungen und Sperren:</strong> Grund, Zeitpunkt und betroffene Fahrt, die Begründung, die ein Mitarbeiter dazu schreibt, die Rücknahme einer Verwarnung oder das Aufheben einer Sperre mit Begründung sowie die Warn-Mail vor einer Einspruchssperre und deren Dauer (§ 6 Abs. 7 der AGB).</li>
                <li><strong>Merkmale deiner Zahlungsmittel:</strong> Von Stripe erhalten wir einen Prüfwert der Karte, mit der du bezahlst, und, wenn du Fahrten anbietest, deiner Bankverbindung. Das sind keine Karten- oder Kontonummern. Wofür wir sie nutzen, steht in Abschnitt 2.</li>
                <li><strong>Angaben für Belege (freiwillig):</strong> Firmenname, Rechnungsadresse und USt-IdNr., wenn du sie beim Bezahlen angibst. Stripe speichert sie in deinem Kundendatensatz, auf den TaxiTeilen Zugriff hat. Sie sind auch in deinem Datenexport unter Mein Konto enthalten.</li>
                <li><strong>E-Mails:</strong> welche E-Mail wir wann an welche Adresse geschickt haben und ob der Versand geklappt hat.</li>
                <li><strong>Technische Daten:</strong> IP-Adresse, Browser-Typ und Gerätekennungen in den Server-Protokollen unserer Dienstleister Vercel und Supabase. Zum Schutz der Anmeldung zählen wir Anfragen je IP-Adresse.</li>
                <li><strong>Daten Dritter auf Belegen:</strong> Ein Beleg kann Angaben über andere Personen enthalten, etwa Name und Anschrift des Taxiunternehmens, Name oder Nummer des Fahrers und Adressen. Adressen, Kartennummer und den Namen des Fahrers darf der Initiator vor dem Foto abdecken; Betrag, Datum, Uhrzeit und Taxinummer müssen lesbar bleiben. Fahrernamen und Adressen werten wir nicht aus.</li>
              </ul>
              <p>Name und E-Mail-Adresse brauchen wir für dein Konto, die Zahlungsdaten für eine Buchung und als Initiator den Beleg für die Abrechnung. Ohne diese Angaben kannst du TaxiTeilen nicht nutzen. Alle Angaben, die oben als freiwillig bezeichnet sind, kannst du weglassen.</p>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>2. Zwecke und Rechtsgrundlagen (Art. 6 DSGVO)</h2>
              <ul className={listClass}>
                <li>Konto, Fahrten, Buchungen, Gruppenchat, Handy- und Flugnummer und E-Mails zu deinen Fahrten: Art. 6 Abs. 1 lit. b (Vertragserfüllung)</li>
                <li>Zahlungsabwicklung über Stripe, Erstattungen und Auszahlungen: Art. 6 Abs. 1 lit. b</li>
                <li>Abrechnung nach dem Taxibeleg (Beleg hochladen und prüfen, Fahrpreis feststellen, Beträge berechnen, Einsprüche und Meldungen bearbeiten): Art. 6 Abs. 1 lit. b</li>
                <li>Speichern deiner Zahlungsart für eine Fahrt und Abbuchen einer Nachzahlung bis zum Höchstbetrag der Nachzahlung: Art. 6 Abs. 1 lit. b. Deine Zustimmung im Zahlungsfenster ist die Ermächtigung zur Abbuchung nach § 5 Abs. 9 der AGB; widerrufen kannst du sie, wie dort in Buchstabe g beschrieben.</li>
                <li>Folgen einer nicht bezahlten Nachzahlung (Zahlungslink, Erinnerungen, Buchungssperre, Verwarnung): Art. 6 Abs. 1 lit. b und lit. f. Unser berechtigtes Interesse ist, dass alle Mitfahrenden den gleichen Anteil zahlen und der Initiator seinen Anteil erhält.</li>
                <li>Schutz vor Missbrauch und Betrug: doppelt verwendete oder veränderte Belege erkennen, prüfen, ob ein Mitfahrender, der eine Fahrt bestätigt, mit dem Initiator verbunden ist (dieselbe Karte oder häufige gemeinsame Fahrten), und den Prüfwert eines neuen Auszahlungskontos mit den Bankverbindungen gesperrter Konten abgleichen (§ 12 Abs. 5 der AGB): Art. 6 Abs. 1 lit. f. Unser berechtigtes Interesse ist, dass jeder nur den echten Fahrpreis zahlt und eine Sperre nicht mit einem neuen Konto umgangen wird.</li>
                <li>Mitteilung von Namen und E-Mail-Adressen der Mitfahrenden an den Initiator nach Auflösung einer Fahrt ohne Beleg (Abschnitt 3): Art. 6 Abs. 1 lit. f. Das berechtigte Interesse des Initiators ist, seine Forderung aus der Kostenteilung selbst geltend zu machen.</li>
                <li>Automatisierte Entscheidungen: Art. 22 Abs. 2 lit. a DSGVO (Abschnitt 6)</li>
                <li>Verwarnungen, Sperren und Moderation nach § 11 und § 12 der AGB: Art. 6 Abs. 1 lit. b und lit. f; Meldungen rechtswidriger Inhalte bearbeiten wir außerdem nach Art. 16 und 17 des Gesetzes über digitale Dienste (Art. 6 Abs. 1 lit. c)</li>
                <li>Nachweis, welcher Fassung der AGB du zugestimmt hast: Art. 6 Abs. 1 lit. f</li>
                <li>Bereitstellung und Sicherheit der Website, Schutz der Anmeldung vor Missbrauch: Art. 6 Abs. 1 lit. f</li>
                <li>Aufbewahrung nach Handels- und Steuerrecht: Art. 6 Abs. 1 lit. c</li>
                <li>Daten Dritter auf Belegen: Art. 6 Abs. 1 lit. f. Unser berechtigtes Interesse ist die richtige Abrechnung der Fahrt.</li>
              </ul>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>3. Wer deine Daten sieht</h2>
              <ul className={listClass}>
                <li><strong>Mitglieder deiner Fahrt:</strong> Wer in einer Fahrt einen Platz reserviert oder bezahlt hat, sieht die Namen der anderen Mitglieder und den Gruppenchat. Bestätigte Mitglieder, also der Initiator und Mitfahrende mit bezahltem Platz, sehen außerdem die eingetragenen Flugnummern und im Zeitfenster aus Abschnitt 1 die Handynummern der anderen bestätigten Mitglieder.</li>
                <li><strong>Taxibeleg:</strong> Das Foto des Belegs und die Beträge sehen der Initiator und jeder Mitfahrende, der in der Fahrt einen Platz bezahlt hat, auch nach später Stornierung oder Markierung als nicht erschienen, solange seine Zahlung für die Fahrt besteht. Die Bilder liefern wir nur über Links aus, die 15 Minuten gelten.</li>
                <li><strong>Einsprüche und Meldungen:</strong> Fotos vom Taxameter und die Texte von Einsprüchen und Meldungen sehen nur Mitarbeiter von TaxiTeilen. Der Initiator erfährt, dass ein Einspruch vorliegt und welchen Grund du ausgewählt hast, und kann Stellung nehmen. Die Entscheidung über eine Meldung erhalten Meldender und Initiator mit Begründung per E-Mail.</li>
                <li><strong>Nach Auflösung einer Fahrt ohne Beleg:</strong> Löst TaxiTeilen eine Fahrt nach § 6 Abs. 9 Buchstabe b der AGB auf, teilen wir dem Initiator auf seine Anfrage Namen und E-Mail-Adressen der betroffenen Mitfahrenden mit, soweit die Fahrt mit ihnen stattgefunden hat. Das geschieht nur, damit er seine Forderung aus der Kostenteilung selbst geltend machen kann.</li>
                <li><strong>Mitarbeiter von TaxiTeilen</strong> sehen die Daten, die sie für Prüfung, Abrechnung, Meldungen und Support brauchen. Die Prüfwerte deiner Zahlungsmittel liest nur unser Server.</li>
              </ul>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>4. Zahlungsabwicklung durch Stripe</h2>
              <p>Zahlungen wickelt Stripe ab: Stripe Payments Europe, Limited, und Stripe Technology Europe, Limited, beide mit Sitz in Dublin, Irland (zusammen „Stripe“). Für die Zahlungsabwicklung ist Stripe überwiegend selbst Verantwortlicher im Sinne der DSGVO und nicht unser Auftragsverarbeiter: Stripe erhebt deine Karten- und Zahlungsdaten im Zahlungsfenster selbst, prüft Zahlungen auf Betrug, erbringt die Zahlungsdienste und erfüllt eigene gesetzliche Pflichten, etwa die Prüfung der Identität von Initiatoren und die Vorbeugung gegen Geldwäsche. Dafür gilt die Datenschutzerklärung von Stripe: <a href="https://stripe.com/de/privacy" target="_blank" rel="noopener noreferrer" className={urlClass}>https://stripe.com/de/privacy</a>. Stripe kann Daten auch an Stripe, Inc. in den USA übermitteln; die Grundlagen dafür nennt Stripe dort.</p>
              <p>Wir übermitteln an Stripe deinen Namen und deine E-Mail-Adresse für den Kundendatensatz, Beträge, Kennungen von Fahrt und Buchung und unsere Anweisungen für Zahlungen, Erstattungen, Nachbelastungen und Auszahlungen (Art. 6 Abs. 1 lit. b). Von Stripe erhalten wir die Angaben aus Abschnitt 1: Zahlungsstatus, Kartenmarke, letzte vier Ziffern, Prüfwerte und den Status deines Auszahlungskontos. Soweit Stripe Daten ausnahmsweise nur in unserem Auftrag verarbeitet, gilt dafür der Vertrag zur Auftragsverarbeitung mit Stripe (Art. 28 DSGVO).</p>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>5. Dienstleister, die in unserem Auftrag arbeiten</h2>
              <p>Diese Dienstleister verarbeiten Daten nur nach unserer Weisung (Auftragsverarbeitung nach Art. 28 DSGVO):</p>
              <div className="space-y-3">
                <p><strong>Supabase Inc.</strong>, USA (Datenbank, Anmeldung, Speicher für Belegfotos, Gruppenchat, Serverfunktionen und Versand-Warteschlange für E-Mails)<br />
                Daten und Dateien liegen auf Servern in Frankfurt am Main (EU). Soweit Supabase aus den USA auf Daten zugreift, etwa im Support, geschieht das auf Grundlage der EU-Standardvertragsklauseln.</p>
                <p><strong>Vercel Inc.</strong>, USA (Auslieferung der Website und der App)<br />
                Verarbeitet beim Aufruf IP-Adresse und Browserdaten. Übermittlung in die USA auf Grundlage des EU-US Data Privacy Framework und ergänzend der EU-Standardvertragsklauseln.</p>
                <p><strong>Resend (Plus Five Five, Inc.)</strong>, USA (Versand von E-Mails, zum Beispiel Bestätigungen, Fristen, Abrechnungen und Nachzahlungen)<br />
                Verarbeitet E-Mail-Adresse und Inhalt der Nachricht, keine Belegfotos. Übermittlung in die USA auf Grundlage der EU-Standardvertragsklauseln.</p>
                <p><strong>Flugdaten-Dienst</strong> (derzeit nicht aktiv)<br />
                Eine automatische Abfrage von Flugdaten bei einem Flugdaten-Dienst findet derzeit nicht statt; dafür übermitteln wir keine Daten. Bevor wir eine solche Abfrage einschalten, ergänzen wir diese Erklärung um den Dienst. Übermittelt würden dann ausschließlich Flugnummer und Datum, keine Namen oder Kontaktdaten.</p>
                <p>Belege liest bei uns keine künstliche Intelligenz. Bevor wir einen solchen Dienst einsetzen, ergänzen wir diese Erklärung.</p>
                <p>Keine Datenweitergabe an Taxiunternehmen. TaxiTeilen ist kein Vertragspartner der Taxiunternehmen und übermittelt diesen keine personenbezogenen Nutzerdaten.</p>
                <p>Keine Datenweitergabe zu Werbezwecken.</p>
              </div>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>6. Automatisierte Entscheidungen (Art. 22 DSGVO)</h2>
              <p>Belege, Einsprüche und Meldungen prüfen Mitarbeiter von TaxiTeilen. Automatische Prüfungen, zum Beispiel ob ein Beleg schon für eine andere Fahrt verwendet wurde, ob der Betrag zur Strecke passt oder ob ein Mitfahrender mit dem Initiator verbunden ist, helfen ihnen dabei, entscheiden aber nichts. In vier Fällen entscheidet eine feste Regel, ohne dass vorher ein Mitarbeiter den Fall ansieht (§ 11 Abs. 5 der AGB):</p>
              <ul className={listClass}>
                <li><strong>Abrechnung ohne Beleg (§ 6 Abs. 9 der AGB):</strong> Liegt kein Beleg vor und hat 5 Tage (120 Stunden) nach Beginn der Wartezeit kein Mitarbeiter entschieden, wertet die Regel die Antworten der Mitfahrenden aus, die bei der Abfahrt gebucht hatten. Hat mindestens einer bestätigt, dass die Fahrt stattgefunden hat, und keiner das verneint, wird mit dem niedrigsten realistischen Fahrpreis der Strecke abgerechnet, höchstens mit dem Richtpreis. Sonst wird die Fahrt aufgelöst, und alle Mitfahrenden erhalten ihre Zahlung vollständig zurück. Die Entscheidung bestimmt, was die Mitfahrenden zahlen und was der Initiator erhält.</li>
                <li><strong>Verwarnungen (§ 12 Abs. 1 Buchstaben a und c der AGB):</strong> Sagt ein Initiator weniger als 24 Stunden vor der Abfahrt ab, obwohl Mitfahrende bezahlt haben, oder bezahlt ein Mitfahrender eine angekündigte Nachzahlung nicht innerhalb der Frist von 7 Tagen, trägt das System eine Verwarnung ein. Grundlage sind Zeitpunkt der Absage und Abfahrtszeit oder Zahlungsstatus und Frist der Nachzahlung.</li>
                <li><strong>Sperre nach der dritten Verwarnung (§ 12 Abs. 4 der AGB):</strong> Mit der dritten nicht verfallenen Verwarnung sperrt das System das Konto. Danach kann der Nutzer keine Fahrten mehr anlegen, buchen oder übernehmen.</li>
                <li><strong>Buchungssperre bei offener Nachzahlung (§ 12 Abs. 7 der AGB):</strong> Solange eine fällige Nachzahlung nicht bezahlt ist, kann der Nutzer keine Fahrten buchen, anlegen oder übernehmen. Die Sperre endet automatisch mit der Zahlung.</li>
              </ul>
              <p>Diese Entscheidungen sind für die Abrechnung und die Durchführung der Verträge nach unseren AGB erforderlich (Art. 22 Abs. 2 lit. a DSGVO). Du hast das Recht, dass ein Mitarbeiter von TaxiTeilen eine solche Entscheidung überprüft, deinen Standpunkt darzulegen und die Entscheidung anzufechten. Schreib uns dazu an support@taxi-teilen.de. Ein Mitarbeiter, der an der Entscheidung nicht beteiligt war, prüft sie und teilt dir das Ergebnis mit Begründung mit (§ 11 Abs. 8 der AGB). Eine Verwarnung erhält nicht, wer den Grund nicht zu vertreten hat; teilst du uns einen solchen Grund mit und ist er nachvollziehbar, nehmen wir die Verwarnung zurück.</p>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>7. Speicherdauer</h2>
              <ul className={listClass}>
                <li>Konto (Name, E-Mail-Adresse, Einstellungen): bis du dein Konto löschst</li>
                <li>Handynummer: bis du sie entfernst oder dein Konto löschst</li>
                <li>Flugnummern und Chat-Nachrichten: bis zur Kontolöschung; deine Chat-Nachrichten ersetzen wir dann durch einen Hinweis. Ebenso lange speichern wir den Text deiner von uns entfernten Nachrichten und deine Hinweise zu Meldungen von Nachrichten.</li>
                <li>Fotos von Belegen und vom Taxameter und Freitexte zur Abrechnung (Notizen der Prüfung, die Taxinummer, die der Initiator eingibt, Texte von Einsprüchen und Stellungnahmen des Initiators): 180 Tage, nachdem die Abrechnung der Fahrt ausgeführt (§ 6 Abs. 10 der AGB) oder die Fahrt aufgelöst wurde. Solange zu der Fahrt ein Einspruch, eine Meldung, eine Rückbuchung, eine nicht ausgeführte Erstattung oder eine Korrektur offen ist, löschen wir nicht.</li>
                <li>Originalfotos von Belegen: gleich nach dem Hochladen, spätestens nach einer Stunde. Hochgeladene Fotos, die zu keinem Beleg gehören: nach 24 Stunden.</li>
                <li>Bild-Fingerabdruck eines Belegs: 365 Tage nach dem Hochladen</li>
                <li>Gespeicherte Zahlungsart für eine Fahrt: Die Speicherung endet, sobald die Abrechnung ausgeführt und keine Nachzahlung mehr offen ist. Dann entfernen wir die Zahlungsart bei Stripe, außer du hattest sie schon vorher selbst gespeichert oder sie ist noch für eine andere offene Fahrt gespeichert.</li>
                <li>Gespeicherte Karten im Kundenportal: bis du sie im Kundenportal von Stripe entfernst; bei der Kontolöschung entfernen wir sie bei Stripe</li>
                <li>Buchungs- und Zahlungsdaten, Transaktionsreferenzen, Beträge, Daten, Prüfergebnisse und Prüfsummen von Belegen, Nachzahlungen, Auszahlungen und der Nachweis deiner Einwilligung zur Nachbelastung (Fassung, Zeitpunkt, Höchstbetrag): für die gesetzliche Aufbewahrungsfrist nach Handels- und Steuerrecht, bis zu 10 Jahre (§ 147 AO, § 257 HGB)</li>
                <li>Prüfwert deiner Karte: so lange wie die Zahlungsdaten, zu denen er gehört. Prüfwert deiner Bankverbindung: so lange wie die Daten deiner Auszahlungen, auch nach einer Kontolöschung.</li>
                <li>Meldungen zu einer Fahrt und ihre Entscheidung: zusammen mit den Buchungsdaten der Fahrt</li>
                <li>Verwarnungen und Sperren: solange dein Konto besteht, danach ohne Namen und Kontaktdaten wie die Buchungsdaten. Die Begründungen, die Mitarbeiter dazu geschrieben haben, löschen wir mit dem Konto. Für eine Sperre zählt eine Verwarnung nur 12 Monate lang (§ 12 Abs. 3 der AGB).</li>
                <li>Protokoll unserer E-Mails: bis zur Kontolöschung; danach ersetzen wir deine Adresse durch einen Platzhalter</li>
                <li>Zähler je IP-Adresse zum Schutz der Anmeldung: Wir löschen sie regelmäßig, sobald sie älter als einen Tag sind.</li>
                <li>Server-Protokolle bei Vercel und Supabase: nach den Fristen der Anbieter, in der Regel wenige Tage</li>
              </ul>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>8. Konto löschen</h2>
              <p>Dein Konto kannst du unter <Link to="/konto" className={linkClass}>Mein Konto</Link> selbst löschen. Solange du eine anstehende Fahrt hast, eine deiner Fahrten weniger als 48 Stunden zurückliegt, eine von dir abgesagte Fahrt noch übernommen werden kann, eine Auszahlung oder Erstattung aussteht, eine deiner Fahrten noch nach dem Taxibeleg abgerechnet wird, eine Nachzahlung von dir oder an dich als Initiator offen ist oder ein gemeldetes Problem offen ist, ist das Löschen erst danach möglich. Du kannst die Löschung auch jederzeit per E-Mail an support@taxi-teilen.de verlangen. Sind dann noch Vorgänge offen, schließen wir sie nach den AGB ab und löschen dein Konto danach (§ 14 Abs. 3 der AGB).</p>
              <p>Bei der Löschung entfernen wir Name, E-Mail-Adresse, Handynummer und Flugnummern und ersetzen deine Chat-Nachrichten durch den Hinweis „Diese Nachricht wurde gelöscht.“ Die Texte deiner Einsprüche und deiner Stellungnahmen als Initiator löschen wir, ebenso bei der gespeicherten Zahlungsart für eine Fahrt die Kennung bei Stripe, die Kartenmarke und die letzten vier Ziffern. In deinem Kundendatensatz bei Stripe entfernen wir Name, E-Mail-Adresse, Telefonnummer, Rechnungsadresse, USt-IdNr. und gespeicherte Karten. Deine Anmeldung sperren wir dauerhaft; deine E-Mail-Adresse kannst du danach für ein neues Konto verwenden.</p>
              <p>Buchungs- und Zahlungsdaten, Nachzahlungen, Auszahlungen, Meldungen, Verwarnungen, Prüfergebnisse, deine Antworten auf die Frage, ob eine Fahrt stattfand, und die Prüfwerte deiner Zahlungsmittel bleiben ohne Namen und Kontaktdaten bis zum Ende ihrer Frist aus Abschnitt 7 erhalten. Dabei löschen wir die Begründungen, die Mitarbeiter zu deinen Verwarnungen und Sperren geschrieben haben, und zu Meldungen von Chat-Nachrichten, die du geschrieben oder gemeldet hast. Belegfotos deiner Fahrten löschen wir nach der Frist aus Abschnitt 7, nicht schon bei der Kontolöschung, weil die anderen Beteiligten der Fahrt sie bis dahin für Einsprüche und Ansprüche brauchen können. Die Zahlungsbelege selbst bewahrt Stripe für die gesetzliche Frist auf, mit den Angaben, die beim Bezahlen gemacht wurden (zum Beispiel Name auf der Karte und E-Mail-Adresse für die Quittung).</p>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>9. Deine Rechte (Art. 15 bis 22 DSGVO)</h2>
              <p>Du hast das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18) und Datenübertragbarkeit (Art. 20). Anfragen bitte an: support@taxi-teilen.de</p>
              <p>Vieles davon kannst du selbst unter <Link to="/konto" className={linkClass}>Mein Konto</Link> erledigen: Name, Handynummer, E-Mail-Adresse und Passwort ändern, deine Daten als Datei herunterladen (Art. 15 und 20 DSGVO), Erinnerungs-E-Mails abschalten und dein Konto löschen (Art. 17 DSGVO, Abschnitt 8).</p>
              <p><strong>Widerspruchsrecht (Art. 21 DSGVO):</strong> Verarbeiten wir Daten auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO (berechtigte Interessen), kannst du dem jederzeit aus Gründen widersprechen, die sich aus deiner besonderen Situation ergeben. Wir verarbeiten diese Daten dann nicht mehr, es sei denn, wir können zwingende schutzwürdige Gründe nachweisen, die deine Interessen überwiegen, oder die Verarbeitung dient der Geltendmachung, Ausübung oder Verteidigung von Rechtsansprüchen. Eine formlose E-Mail an support@taxi-teilen.de genügt.</p>
              <p>Bei automatisierten Entscheidungen kannst du verlangen, dass ein Mitarbeiter sie überprüft (Abschnitt 6).</p>
              <p>Außerdem kannst du dich bei einer Datenschutzaufsichtsbehörde beschweren (Art. 77 DSGVO), etwa bei der Behörde an deinem Wohnort. Zuständig ist das Bayerische Landesamt für Datenschutzaufsicht (BayLDA), weil die NMLN Verwaltung GmbH (Sitz Kiel) von München aus geführt wird: Promenade 18, 91522 Ansbach, <a href="https://www.lda.bayern.de" target="_blank" rel="noopener noreferrer" className={urlClass}>www.lda.bayern.de</a>.</p>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>10. Cookies und lokaler Speicher</h2>
              <p>TaxiTeilen setzt keine Werbe- oder Analyse-Cookies. Kein Google Analytics, kein Meta Pixel, kein sonstiges Drittanbieter-Tracking. Damit du angemeldet bleibst, speichert die App ein Anmelde-Token im lokalen Speicher deines Browsers; außerdem merkt sie sich dort technische Einstellungen, etwa ob du die Erklärung zum Puffer schon gesehen hast. Das ist für den Dienst technisch erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG). Im Zahlungsfenster von Stripe gelten die Regeln von Stripe.</p>
            </section>

            <section className="space-y-4">
              <h2 className={h2Class}>11. Änderungen</h2>
              <p>Bei wesentlichen Änderungen werden registrierte Nutzer per E-Mail mit 30 Tagen Vorlauf informiert. Stand: 20. Dezember 2026</p>
            </section>
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
};

export default Datenschutz;
