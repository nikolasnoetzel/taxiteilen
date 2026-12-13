import { Link } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Badge } from "@/components/ui/badge";

const Placeholder = ({ children }: { children: React.ReactNode }) => (
  <span className="rounded bg-primary/30 px-1 py-0.5 font-semibold">{children}</span>
);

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
              Zuletzt aktualisiert: 12. Dezember 2026
            </Badge>
          </header>

          {/* Phones: hyphenation (lang="de") keeps long compound words off the screen edge */}
          <div className="space-y-6 break-words text-base leading-relaxed text-foreground/90 max-sm:hyphens-auto">
            <div className="rounded-lg border border-border bg-card p-5 sm:p-6">
              <p className="font-semibold"><Placeholder>[BETREIBER]</Placeholder></p>
              <p><Placeholder>[STRASSE]</Placeholder>, <Placeholder>[PLZ]</Placeholder> <Placeholder>[STADT]</Placeholder></p>
              <p>E-Mail: <Placeholder>[EMAIL]</Placeholder></p>
            </div>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">1. Welche Daten wir erheben</h2>
              <ul className="list-disc space-y-2 pl-6">
                <li><strong>Registrierungsdaten:</strong> Name, E-Mail-Adresse</li>
                <li><strong>Handynummer (freiwillig):</strong> Wenn du deine Nummer angibst, sehen sie nur die bestätigten Mitfahrenden derselben Fahrt, und zwar von 24 Stunden vor bis 6 Stunden nach der Abfahrt, damit ihr euch am Treffpunkt erreicht. Sonst zeigen wir sie niemandem. Entfernen kannst du sie jederzeit unter <Link to="/konto" className="py-2.5 text-primary underline hover:text-primary/80">Mein Konto</Link>.</li>
                <li><strong>Nutzungsdaten:</strong> Flugnummer, Reiseroute, Mitfahrwunsch-Status, Initiator-Status</li>
                <li><strong>Zahlungsdaten:</strong> TaxiTeilen speichert keine Kartennummern. Die Zahlungsabwicklung erfolgt ausschließlich über Stripe Payments Europe Ltd. Sobald du zum ersten Mal bezahlst oder die Kartenverwaltung öffnest, legt TaxiTeilen bei Stripe einen Kundendatensatz mit deinem Namen und deiner E-Mail-Adresse an. Zu deinen Zahlungen erhält TaxiTeilen von Stripe Transaktionsreferenzen, Betrag und Status, zu gespeicherten Karten nur Kartenmarke, die letzten vier Ziffern und das Ablaufdatum. Wenn du beim Bezahlen eine Karte für spätere Zahlungen speicherst, liegt die vollständige Kartennummer nur bei Stripe. Ansehen und löschen kannst du gespeicherte Karten über das Kundenportal von Stripe, das du unter Mein Konto öffnest.</li>
                <li><strong>Angaben für Belege (freiwillig):</strong> Firmenname, Rechnungsadresse und USt-IdNr., wenn du sie beim Bezahlen angibst. Stripe speichert sie in deinem Kundendatensatz, auf den TaxiTeilen Zugriff hat. Sie sind auch in deinem Datenexport unter Mein Konto enthalten.</li>
                <li><strong>Technische Daten:</strong> IP-Adresse, Browser-Typ, Gerätekennungen – erhoben durch unsere Hosting-Dienstleister Vercel und Supabase</li>
              </ul>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">2. Zwecke und Rechtsgrundlagen (Art. 6 DSGVO)</h2>
              <ul className="list-disc space-y-2 pl-6">
                <li>Bereitstellung der Plattformfunktionen: Art. 6 Abs. 1 lit. b (Vertragserfüllung)</li>
                <li>Zahlungsabwicklung über Stripe Connect: Art. 6 Abs. 1 lit. b</li>
                <li>Betrugsvorbeugung und Plattformsicherheit: Art. 6 Abs. 1 lit. f (berechtigte Interessen)</li>
                <li>Erfüllung gesetzlicher Pflichten: Art. 6 Abs. 1 lit. c</li>
              </ul>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">3. Weitergabe an Dritte</h2>
              <div className="space-y-3">
                <p><strong>Stripe Payments Europe Ltd.</strong> (Zahlungsabwicklung, gespeicherte Karten, Angaben für Belege)<br />
                Sitz: Dublin, Irland. Datenverarbeitungsvertrag nach Art. 28 DSGVO vorhanden.<br />
                Stripe Privacy Policy: <a href="https://stripe.com/de/privacy" target="_blank" rel="noopener noreferrer" className="py-2.5 text-primary underline [overflow-wrap:anywhere] [hyphens:none] hover:text-primary/80">https://stripe.com/de/privacy</a></p>
                <p><strong>Supabase Inc.</strong> (Datenbank, Anmeldung, Serverfunktionen)<br />
                Serverstandort Frankfurt am Main (EU). Auftragsverarbeitung nach Art. 28 DSGVO.</p>
                <p><strong>Vercel Inc.</strong> (Auslieferung der Website)<br />
                Auftragsverarbeitung nach Art. 28 DSGVO; Übermittlung in die USA auf Grundlage der EU-Standardvertragsklauseln bzw. des EU-US Data Privacy Framework.</p>
                <p><strong>Resend (Plus Five Five, Inc.)</strong> (Versand von E-Mails, z. B. Bestätigungen und Fahrt-Benachrichtigungen)<br />
                Verarbeitet E-Mail-Adresse und Nachrichteninhalt. Auftragsverarbeitung nach Art. 28 DSGVO; Übermittlung in die USA auf Grundlage der EU-Standardvertragsklauseln.</p>
                <p><strong>Flugdaten-Dienst</strong> (derzeit nicht aktiv)<br />
                Eine Flugnummer, die du freiwillig hinterlegst, sehen nur die Teilnehmenden deiner Fahrt. Eine automatische Abfrage von Flugdaten bei einem Flugdaten-Dienst findet derzeit nicht statt; dafür übermitteln wir keine Daten. Bevor wir eine solche Abfrage einschalten, ergänzen wir diese Erklärung um den Dienst. Übermittelt würden dann ausschließlich Flugnummer und Datum, keine Namen oder Kontaktdaten.</p>
                <p>Keine Datenweitergabe an Taxiunternehmen. TaxiTeilen ist kein Vertragspartner der Taxiunternehmen und übermittelt diesen keine personenbezogenen Nutzerdaten.</p>
                <p>Keine Datenweitergabe zu Werbezwecken.</p>
              </div>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">4. Speicherdauer</h2>
              <ul className="list-disc space-y-2 pl-6">
                <li>Nutzerdaten: bis zur Kontolöschung, spätestens 3 Jahre nach letzter Aktivität</li>
                <li>Handynummer: bis du sie entfernst oder dein Konto löschst</li>
                <li>Gespeicherte Karten: bis du sie im Kundenportal von Stripe entfernst; bei der Kontolöschung entfernen wir sie bei Stripe</li>
                <li>Transaktionsreferenzen: 10 Jahre (steuerliche Aufbewahrungspflicht, § 147 AO)</li>
                <li>Nach einer Kontolöschung: Name, E-Mail-Adresse und Handynummer werden entfernt und Chat-Nachrichten durch einen Hinweis ersetzt. In deinem Kundendatensatz bei Stripe entfernen wir Name, E-Mail-Adresse, Rechnungsadresse, USt-IdNr. und gespeicherte Karten. Buchungs- und Zahlungsdaten bleiben ohne diese Angaben für die gesetzliche Aufbewahrungsfrist erhalten. Die Zahlungsbelege selbst bewahrt Stripe für diese Frist auf, mit den Angaben, die beim Bezahlen gemacht wurden (zum Beispiel Name auf der Karte und E-Mail-Adresse für die Quittung).</li>
              </ul>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">5. Deine Rechte (Art. 15–22 DSGVO)</h2>
              <p>Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch. Anfragen bitte an: <Placeholder>[EMAIL]</Placeholder></p>
              <p>Vieles davon kannst du selbst unter <Link to="/konto" className="py-2.5 text-primary underline hover:text-primary/80">Mein Konto</Link> erledigen: Name und Handynummer ändern, deine Daten als Datei herunterladen (Art. 15 und 20 DSGVO), Erinnerungs-E-Mails abschalten und dein Konto löschen (Art. 17 DSGVO). Solange du eine anstehende Fahrt hast, eine deiner Fahrten weniger als 48 Stunden zurückliegt, eine von dir abgesagte Fahrt noch übernommen werden kann, eine Auszahlung oder Erstattung aussteht oder ein gemeldetes Problem offen ist, ist das Löschen erst danach möglich.</p>
              <p>Außerdem kannst du dich bei der zuständigen Datenschutzaufsichtsbehörde beschweren. Zuständig für den Betreiber (Sitz in München): Bayerisches Landesamt für Datenschutzaufsicht (BayLDA), Promenade 18, 91522 Ansbach, <a href="https://www.lda.bayern.de" target="_blank" rel="noopener noreferrer" className="py-2.5 text-primary underline [overflow-wrap:anywhere] [hyphens:none] hover:text-primary/80">https://www.lda.bayern.de</a></p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">6. Cookies und Tracking</h2>
              <p>TaxiTeilen verwendet ausschließlich technisch notwendige Cookies (Session-Management, Auth-Token). Keine Werbe-Cookies, kein Google Analytics, kein Meta Pixel, kein sonstiges Drittanbieter-Tracking.</p>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">7. Änderungen</h2>
              <p>Bei wesentlichen Änderungen werden registrierte Nutzer per E-Mail mit 30 Tagen Vorlauf informiert. Stand: 12. Dezember 2026</p>
            </section>
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
};

export default Datenschutz;
