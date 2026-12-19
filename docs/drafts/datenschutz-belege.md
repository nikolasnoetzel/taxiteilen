# UMGESETZT: Datenschutzerklärung, Ergänzungen für Taxibelege und Nachbelastung

> **Umgesetzt: veröffentlicht am 20.12.2026 in `src/pages/Datenschutz.tsx`,
> anwaltliche Prüfung steht aus (Punkt A4 der Anwaltsnotiz zu den AGB
> „receipt-2“).** Veröffentlichte Fassung: „Stand: 20. Dezember 2026“. Die
> Seite ist neu gegliedert (1 Daten, 2 Zwecke und Rechtsgrundlagen, 3 Wer
> deine Daten sieht, 4 Stripe, 5 Dienstleister, 6 Automatisierte
> Entscheidungen, 7 Speicherdauer, 8 Konto löschen, 9 Rechte, 10 Cookies und
> lokaler Speicher, 11 Änderungen) und folgt den AGB „receipt-2“ und dem Code.
> Maßgeblich ist der Text in `src/pages/Datenschutz.tsx`;
> `src/test/legal-drafts.test.ts` prüft ihn gegen den Code (Fristen,
> Sichtbarkeit der Belege, Hinderungsgründe der Kontolöschung, externe
> Dienste, automatisierte Entscheidungen nach § 11 Abs. 5 AGB).
>
> Abweichungen vom Entwurf unten: Aufsicht BayLDA mit der Begründung „von
> München aus geführt“ (Sitz Kiel); Stripe (Stripe Payments Europe, Limited,
> und Stripe Technology Europe, Limited) als überwiegend eigener
> Verantwortlicher statt Auftragsverarbeiter; Belegfotos und Freitexte 180
> Tage nach Ausführung der Abrechnung oder Auflösung (Wert
> `image_retention_days` im Code; die Frage an den Steuerberater bleibt
> offen); Belegbild sehen alle zahlenden Mitfahrenden, nicht nur „auf
> Nachfrage“ (`get-receipt-image`); aus dem Originalfoto werden nur
> Aufnahmezeit und „Standortdaten vorhanden“ gelesen, ein Abgleich mit dem
> Ziel findet nicht statt; die automatisierten Entscheidungen sind die vier
> aus § 11 Abs. 5 AGB (Regel ohne Beleg ohne die 80-%-Kürzung, die laut AGB
> entfällt; Verwarnungen nach § 12 Abs. 1 Buchstaben a und c; Sperre nach der
> dritten nicht verfallenen Verwarnung; Buchungssperre bei offener
> Nachzahlung); neu sind Gruppenchat, Weitergabe von Namen und E-Mail-Adressen
> an den Initiator nach § 6 Abs. 9 Buchstabe b AGB, Abgleich der
> Bankverbindung mit gesperrten Konten, Kontolöschung per E-Mail (§ 14 Abs. 3
> AGB) und Widerspruchsrecht. Die Löschung nach 3 Jahren Inaktivität ist
> gestrichen, weil der Code sie nicht kennt. Statt „Obergrenze“ heißt es
> „Puffergrenze“.
>
> Ab hier der Entwurf in seinem ursprünglichen Stand; die Zitate unter
> „Bisher“ stammen aus der Fassung vom 12. Dezember 2026, die nicht mehr
> online ist.
>
> Ursprünglicher Hinweis: Entwurf für die anwaltliche Prüfung.
> Nicht in `src/pages/Datenschutz.tsx` übernehmen, bevor der Anwalt freigegeben
> hat und der Steuerberater über die Aufbewahrung der Belegfotos entschieden
> hat. Eine Mitteilung an Bestandsnutzer mit 30 Tagen Vorlauf entfällt: Es gibt
> noch keine echten Nutzer, die Ergänzungen gelten ab dem Live-Betrieb mit der
> Beleg-Abrechnung (Entscheidung des Inhabers vom 17.12.2026). Stand:
> 17.12.2026. Grundlage: Spezifikation H.4 und H.5, Code der Beleg-Abrechnung
> mit Nachbelastung (gebaut, ausgeschaltet; Migration
> `20261217100000_democratic_settlement.sql`).
>
> Datenschutz-Grundlage: „Stand: 12. Dezember 2026" (`src/pages/Datenschutz.tsx`,
> Fassung nach dem Live-Audit, mit „Mein Konto"). Zitate unter „Bisher" stehen
> wörtlich in dieser Fassung (geprüft von `src/test/legal-drafts.test.ts`).

Platzhalter: `[FRIST NACH STEUERBERATER]` (Aufbewahrung der Belegfotos),
`[STEUERLICHE FRIST]` (Beträge und Buchungsdaten), `[SUPPORT-ADRESSE]`.
Vor der Entscheidung des Steuerberaters wird **keine** Aufbewahrungsfrist für
Belegfotos veröffentlicht.

## 1. Was sich technisch ändert (für den Anwalt)

- Nach einer Fahrt lädt der Initiator ein Foto des Taxibelegs hoch (oder einen
  Screenshot eines App-Belegs). Mitfahrende können freiwillig ein Foto vom
  Taxameter hochladen.
- Das Originalfoto landet in einem privaten Quarantäne-Speicher. Der Server
  liest daraus nur Aufnahmezeit, ob die Aufnahme am Ziel der Fahrt war (Ja/Nein)
  und ob ein Herkunftsnachweis vorhanden ist, speichert nur diese abgeleiteten
  Werte und löscht das Original in derselben Anfrage (spätestens nach einer
  Stunde durch einen Aufräum-Lauf alle 15 Minuten). Gespeichert wird eine neu kodierte Kopie
  ohne Metadaten (längste Kante höchstens 2048 Pixel).
- Speicherort: Supabase Storage, Frankfurt am Main, private Buckets ohne
  öffentlichen Zugriff. Bilder werden nur über Links ausgeliefert, die
  15 Minuten gelten und erst nach einer Berechtigungsprüfung erzeugt werden.
- Zugriff auf das Bild: der Initiator, Mitfahrende, die bei Abfahrt dabei waren,
  und Administratoren. Andere zahlende Mitfahrende sehen nur die Beträge, das
  Bild auf Nachfrage.
- Ein Administrator liest den Beleg ab, bevor er die Angaben des Initiators
  sieht (Blind-Lesung). Gespeichert werden Betrag, Trinkgeld, Datum und
  Uhrzeit, Taxiunternehmen, Taxinummer, Belegart und, falls aufgedruckt, die
  Daten der Kassensicherung (TSE-Seriennummer, Transaktionsnummer,
  Schlüssel-Prüfsumme).
- Zum Erkennen doppelt verwendeter Belege speichern wir Prüfsummen der Datei,
  einen Bild-Fingerabdruck (Ähnlichkeit) und einen Inhaltsschlüssel aus
  Unternehmen, Taxinummer, Minute und Betrag.
- Missbrauchsschutz über Zahlungsmerkmale: Von Stripe übernehmen wir einen
  Kartenfingerabdruck (keine Kartennummer) und einen Fingerabdruck des
  Auszahlungskontos (keine IBAN). Damit erkennen wir verbundene Konten und
  gesperrte Nutzer, die sich mit demselben Bankkonto neu anmelden.
- Mitfahrende werden gefragt, ob die Fahrt stattfand und ob der Beleg passt;
  sie können Probleme melden. Antworten, Meldungen und Stellungnahmen werden
  gespeichert.
- Entscheidungen: Zum Start liest ein Mitarbeiter jeden Beleg (Prüfmodus
  `manual`). Einen Beleg über der Obergrenze (Richtpreis plus 20 %) gibt in
  jedem Prüfmodus ein Mitarbeiter frei, weil er eine Nachbelastung auslöst.
  Nur ein Fall wird von einer festen Regel ohne vorherige menschliche Prüfung
  entschieden: Fehlt der Beleg, wird 5 Tage nach Ablauf der Frist ohne Beleg
  abgerechnet (nur mit Bestätigung eines Mitfahrenden) oder die Fahrt
  aufgelöst. Die frühere Regel „sonst unauffälliger Beleg über der Obergrenze
  wird automatisch bis zur Obergrenze abgerechnet" gilt nur noch für Fahrten
  nach Regelversion 1. Eine automatische Prüfung durch Regeln oder KI ist
  gebaut, aber ausgeschaltet und technisch an eine Datenschutz-Folgenabschätzung
  gebunden (`legal_gate_version`).
- **Gespeicherte Zahlungsart (neu):** Bei der Buchung einer Fahrt speichert
  Stripe die Zahlungsart (Karte, Apple Pay, Google Pay) für diese Fahrt beim
  Stripe-Kunden des Nutzers (`setup_future_usage = off_session`). Kostet das
  Taxi mehr als die Obergrenze, bucht TaxiTeilen die Nachzahlung ohne erneute
  Mitwirkung ab (vom Händler ausgelöste Zahlung), höchstens den im Checkout
  genannten Betrag. Bei uns gespeichert (`payment_mandates`): Version und
  Zeitpunkt der Einwilligung, Höchstbetrag, die Stripe-Kennung der
  Zahlungsart, Kartenmarke, die letzten vier Ziffern und ob es eine
  Wallet-Zahlung war. Keine Kartennummer, kein Ablaufdatum. Ist die
  Nachzahlung bezahlt oder gibt es keine, endet die Einwilligung
  (`ended_at`), und die Zahlungsart wird bei Stripe entfernt, es sei denn, der
  Nutzer hatte sie schon vorher selbst gespeichert oder sie wird für eine
  andere offene Fahrt gebraucht.
- **Nachzahlungen (neu):** pro Buchung Betrag, Aufteilung (Anteil und
  Gebühr), Status, Fälligkeit, Zeitpunkte der Erinnerungen, Zahlungsweg
  (automatisch oder per Link), bei Fehlschlag der Ablehnungsgrund der Bank
  (Code von Stripe), bei Nichtzahlung eine Verwarnung (`strikes`,
  Grund `topup_unpaid`) und ein Vermerk über den Vorschuss an den Initiator.
  Offene Nachzahlungen sperren neue Buchungen und die Kontolöschung.
- Eine KI liest heute keine Belege (`ai_provider` ist leer). Kommt ein
  KI-Anbieter dazu, braucht es vorher Auftragsverarbeitungsvertrag (EU),
  Datenschutz-Folgenabschätzung und eine Ergänzung dieser Erklärung. Die
  KI-Auswertung ist so gebaut, dass sie keine Namen und Adressen ausliest.

## 2. Neue Abschnitte (Textvorschläge, du-Form)

### Ergänzung zu „1. Welche Daten wir erheben"

> - **Taxibelege (nur bei Fahrten mit Abrechnung nach Beleg):** das Foto des
>   Taxibelegs, das der Initiator nach der Fahrt hochlädt, und die Angaben dazu
>   (Betrag, Trinkgeld, Datum, Taxinummer, Art des Belegs, ob die Fahrt am
>   gemeinsamen Ziel endete). Aus dem Originalfoto lesen wir nur, wann und ob es
>   am Ziel der Fahrt aufgenommen wurde, und löschen das Original sofort danach.
>   Gespeichert wird eine Kopie ohne Metadaten.
> - **Fotos vom Taxameter (freiwillig):** Wenn du als Mitfahrender ein Foto vom
>   Taxameter hochlädst, speichern wir es wie einen Beleg.
> - **Daten Dritter auf Belegen:** Ein Beleg kann Name und Anschrift des
>   Taxiunternehmens, Name oder Nummer des Fahrers und Adressen enthalten. Bitte
>   decke Adressen, Kartennummer und Fahrernamen vor dem Foto ab; Betrag,
>   Datum, Uhrzeit und Taxinummer müssen lesbar bleiben.
> - **Prüfdaten:** was unsere Mitarbeiter vom Beleg ablesen, Ergebnisse der
>   Prüfung, Prüfsummen und ein Bild-Fingerabdruck, mit denen wir doppelt
>   verwendete Belege erkennen, deine Antworten auf die Frage „Passt der Beleg?"
>   und deine Meldungen zu einem Beleg.
> - **Merkmale deiner Zahlungsmittel:** Von Stripe erhalten wir einen
>   Fingerabdruck deiner Karte und, wenn du Fahrten anbietest, deines
>   Auszahlungskontos. Das sind Prüfwerte, keine Karten- oder Kontonummern.
> - **Gespeicherte Zahlungsart für eine Fahrt:** Wenn du eine Fahrt buchst,
>   speichert unser Zahlungsdienstleister Stripe deine Zahlungsart (Karte,
>   Apple Pay oder Google Pay) für diese Fahrt. Wir selbst speichern nur, wann
>   und mit welchem Text du eingewilligt hast, den Höchstbetrag einer
>   Nachzahlung, eine Kennung der Zahlungsart bei Stripe, die Kartenmarke und
>   die letzten vier Ziffern. Die Kartennummer sehen und speichern wir nicht.
> - **Nachzahlungen:** Kostet das Taxi mehr als die Obergrenze, speichern wir
>   zu deiner Buchung den nachgebuchten Betrag, ob die Abbuchung geklappt hat
>   (bei einem Fehlschlag den Grund, den deine Bank meldet), Frist,
>   Erinnerungen und ob du per Zahlungslink bezahlt hast.

### Ergänzung zu „2. Zwecke und Rechtsgrundlagen"

> - Abrechnung von Fahrten nach dem Taxibeleg (Beleg hochladen, prüfen,
>   Beträge berechnen, Erstattungen, Nachzahlungen und Auszahlungen): Art. 6
>   Abs. 1 lit. b DSGVO (Vertragserfüllung).
> - Speichern deiner Zahlungsart für eine Fahrt und Abbuchen einer Nachzahlung
>   bis zum genannten Höchstbetrag: Art. 6 Abs. 1 lit. b DSGVO; die
>   Einwilligung im Checkout ist zugleich deine Zustimmung zur Abbuchung nach
>   den Regeln deines Zahlungsmittels. [Für den Anwalt: zusätzlich lit. a,
>   oder reicht lit. b?]
> - Folgen einer nicht bezahlten Nachzahlung (Erinnerungen, Sperre neuer
>   Buchungen, Verwarnung, Geltendmachen der Forderung): Art. 6 Abs. 1 lit. b
>   und lit. f DSGVO. Unser berechtigtes Interesse ist, dass alle Mitfahrenden
>   den gleichen Anteil zahlen.
> - Schutz vor Missbrauch und Betrug, zum Beispiel doppelt verwendete oder
>   veränderte Belege, verbundene Konten und Neuanmeldungen gesperrter Nutzer:
>   Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist, dass jeder nur
>   den echten Fahrpreis zahlt.
> - Aufbewahrung von Beträgen und Abrechnungsdaten nach steuerlichen
>   Vorschriften: Art. 6 Abs. 1 lit. c DSGVO.
> - Verbesserung der automatischen Belegprüfung: Art. 6 Abs. 1 lit. f DSGVO.
>   Dafür nutzen wir die Prüfdaten. Du kannst dem jederzeit widersprechen
>   (E-Mail an [SUPPORT-ADRESSE]); deine Daten nutzen wir dann für diesen Zweck
>   nicht mehr. [Alternative für den Anwalt: nur entpersonalisierte Daten,
>   dann ohne Widerspruchshinweis.]

### Ergänzung zu „3. Weitergabe an Dritte"

> **Mitfahrende deiner Fahrt:** Wer bei Abfahrt dabei war, sieht das Foto des
> Taxibelegs und den Betrag, damit er bestätigen kann, dass der Beleg zur Fahrt
> passt. Andere zahlende Mitfahrende sehen die Beträge und den Beleg auf
> Nachfrage. Der Initiator sieht, ob Mitfahrende den Beleg bestätigt oder ein
> Problem gemeldet haben, und kann zu einer Meldung Stellung nehmen.
>
> **Stripe** erhält wie bisher die Daten für Erstattungen und Auszahlungen; neu
> ist, dass wir nach der Abrechnung einen Teil deiner Zahlung erstatten und,
> wenn das Taxi mehr als die Obergrenze kostet, eine Nachzahlung von deiner
> gespeicherten Zahlungsart abbuchen. Stripe speichert die Zahlungsart dafür
> bei deinem Kundenkonto.
>
> [Erst wenn ein KI-Dienst eingesetzt wird: **{Anbieter}** (automatisches
> Auslesen von Belegen), Sitz {…}, Verarbeitung in der EU, Auftragsverarbeitung
> nach Art. 28 DSGVO. Übermittelt werden nur das Belegfoto und die Fahrtdaten,
> die zum Auslesen nötig sind.]

### Neuer Abschnitt „Automatisierte Entscheidungen" (Art. 13 Abs. 2 lit. f, Art. 22 DSGVO)

> Bei Fahrten mit Abrechnung nach Beleg entscheidet in einem Fall eine feste
> Regel, ohne dass vorher ein Mitarbeiter den Fall ansieht:
>
> **Kein Beleg:** Lädt der Initiator keinen Beleg hoch, rechnen wir 5 Tage
> nach Ablauf der Frist mit dem niedrigsten glaubwürdigen Fahrpreis der
> Strecke ab, wenn ein Mitfahrender bestätigt hat, dass die Fahrt stattfand;
> beim zweiten Fall innerhalb von 180 Tagen mit 80 % davon. Hat niemand die
> Fahrt bestätigt, lösen wir sie auf und erstatten alles.
>
> Diese Regel ist nötig, damit wir die Fahrt abrechnen können (Art. 22 Abs. 2
> lit. a DSGVO). Einen Beleg über der Obergrenze, der eine Nachzahlung
> auslöst, gibt immer ein Mitarbeiter frei. Du kannst verlangen, dass ein Mitarbeiter die Entscheidung
> überprüft, deinen Standpunkt darlegen und die Entscheidung anfechten: Schreib
> uns an [SUPPORT-ADRESSE]. Alle anderen Belege prüft heute ein Mitarbeiter.
> Prüfen wir Belege künftig weiter automatisiert, sagen wir dir das vorher.

### Ergänzung zu „4. Speicherdauer"

> - **Fotos von Taxibelegen und Taxametern:** bis [FRIST NACH STEUERBERATER]
>   nach der Abrechnung der Fahrt. Solange zu der Fahrt eine Meldung, ein Fall,
>   eine Rückbuchung oder eine Korrektur offen ist, löschen wir nicht.
> - **Originalfotos:** werden gleich nach dem Hochladen gelöscht, spätestens
>   nach einer Stunde.
> - **Freitexte zum Beleg** (Notizen, Taxinummer und Unternehmen aus der
>   Prüfung, Text deiner Meldung, Stellungnahmen): löschen wir zusammen mit dem
>   Foto.
> - **Beträge, Daten, Prüfergebnisse und Prüfsummen:** [STEUERLICHE FRIST]
>   (steuerliche Aufbewahrungspflicht, § 147 AO).
> - **Bild-Fingerabdruck:** wird nur für den Abgleich der letzten 365 Tage
>   genutzt und danach gelöscht.
> - **Gespeicherte Zahlungsart:** Die Einwilligung endet, sobald die
>   Nachzahlung bezahlt ist oder feststeht, dass es keine gibt; dann entfernen
>   wir die Zahlungsart bei Stripe, außer du hattest sie selbst schon vorher
>   gespeichert. Den Nachweis deiner Einwilligung (Text, Zeitpunkt,
>   Höchstbetrag) bewahren wir zusammen mit den Zahlungsdaten der Fahrt auf.
> - **Nachzahlungen:** Beträge und Zahlungsdaten wie alle Buchungsdaten
>   [STEUERLICHE FRIST]. Eine Verwarnung wegen einer nicht bezahlten
>   Nachzahlung speichern wir wie jede andere Verwarnung, solange dein Konto
>   besteht. Verwarnungen zählen ohne Zeitgrenze zusammen: Ab der dritten
>   sperren wir das Konto. Eine Verwarnung gibt es nur, wenn wir dir den
>   Betrag der Nachzahlung vorher mitgeteilt hatten.
> - **Taxinummer, die der Initiator eingibt:** löschen wir zusammen mit dem
>   Foto.
> - **Kontolöschung:** Fotos, deren Frist noch läuft, bewahren wir bis zum Ende
>   der Frist auf, weil wir sie zur Abwehr oder Durchsetzung von Ansprüchen
>   brauchen können [bzw. weil eine gesetzliche Aufbewahrungspflicht besteht,
>   je nach Entscheidung des Steuerberaters].

Ergänzung zum Punkt „Nach einer Kontolöschung" in „4. Speicherdauer":

> Texte deiner Meldungen zu Belegen und deine Stellungnahmen als Initiator
> entfernen wir bei der Kontolöschung, ebenso die Kennung deiner gespeicherten
> Zahlungsart, Kartenmarke und die letzten vier Ziffern. Deine Antworten auf
> die Frage, ob die Fahrt stattfand, Beträge, Nachzahlungen, Prüfergebnisse
> und die Zahlungsmerkmale zum Missbrauchsschutz bleiben ohne Namen und
> Kontaktdaten bis zum Ende ihrer Frist erhalten. [Frist der Zahlungsmerkmale nach Entscheidung des
> Steuerberaters und des Inhabers.]

### Ergänzung zu „5. Deine Rechte"

> Der Verarbeitung auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO
> (Missbrauchsschutz, Verbesserung der Belegprüfung) kannst du widersprechen.
> Zu automatisierten Entscheidungen siehe Abschnitt „Automatisierte
> Entscheidungen".

Bisher (Abschnitt 5, Löschen unter Mein Konto): „Solange du eine anstehende
Fahrt hast, eine deiner Fahrten weniger als 48 Stunden zurückliegt, eine von
dir abgesagte Fahrt noch übernommen werden kann, eine Auszahlung oder
Erstattung aussteht oder ein gemeldetes Problem offen ist, ist das Löschen
erst danach möglich."

Neu (gleicher Satz, ergänzt um die Abrechnung nach Beleg und die
Nachzahlungen; so prüft es `account-delete`, Hinderungsgründe
`settlement_pending`, `topup_open` und `topup_owed`):

> Solange du eine anstehende Fahrt hast, eine deiner Fahrten weniger als 48
> Stunden zurückliegt, eine von dir abgesagte Fahrt noch übernommen werden
> kann, eine Auszahlung oder Erstattung aussteht, eine deiner Fahrten noch nach
> dem Taxibeleg abgerechnet wird, eine Nachzahlung von dir oder an dich als
> Initiator offen ist oder ein gemeldetes Problem offen ist, ist das Löschen
> erst danach möglich.

Der Datenexport unter Mein Konto enthält bei Fahrten mit Abrechnung nach Beleg
auch die angenommenen AGB-Fassungen, die eigenen Antworten und Meldungen, als
Initiator die eigenen Belege (Beträge und Daten, keine Bilder) und
Stellungnahmen, auf den Zahlungen Puffer, Endanteil und Erstattung, die
eigenen Nachzahlungen (`topups`), die Einwilligungen zur gespeicherten
Zahlungsart (`payment_mandates`: Version, Zeitpunkt, Höchstbetrag, Wallet,
Kartenmarke, letzte vier Ziffern; keine Stripe-Kennungen) und als Initiator
die Auszahlungen aus Nachzahlungen und Vorschüssen (`topup_transfers`). Dafür
braucht die Erklärung keinen neuen Satz.

## 3. Interne Vermerke (nicht für die Website)

- **Verzeichnis der Verarbeitungstätigkeiten:** neue Tätigkeit „Abrechnung nach
  Beleg" mit Kategorien, Empfängern und Fristen wie oben. Für Daten Dritter auf
  Belegen (Taxiunternehmen, Fahrername oder -nummer, Adressen) ist eine
  Information der Betroffenen unmöglich oder unverhältnismäßig (Art. 14 Abs. 5
  lit. b DSGVO): Wir kennen die Betroffenen nicht, haben keine Kontaktdaten und
  verarbeiten die Angaben nur als Teil eines Belegs, den der Initiator zur
  Abrechnung vorlegt. Datenminimierung: Bitte um Abdecken in der App, keine
  Extraktion von Namen und Adressen, Freitexte werden mit dem Bild gelöscht.
- **Datenschutz-Folgenabschätzung (Art. 35 DSGVO)** vor jedem Prüfmodus mit
  Regeln oder KI und vor dem KI-Mitlesen (`review_mode = 'rules'`,
  `'rules_and_ai'`, `ai_shadow`). Technisch erzwungen über
  `settlement_config.legal_gate_version` (zum Start 0; Regeln brauchen 1, KI 2).
  Den Wert erhöht der Betreiber erst nach Freigabe.
- **Auftragsverarbeitung:** Supabase (Speicher, Frankfurt) und Resend (Mails mit
  Beträgen und Links, keine Belegfotos) sind vorhanden. Ein KI-Anbieter braucht
  einen neuen Vertrag.
- **Bild-Fingerabdruck:** `receipts.phash` wird nach `phash_lookback_days`
  (365 Tage) im Aufräum-Lauf geleert; die Duplikatsuche schaut ohnehin nur so
  weit zurück. `receipts.declared_taxi_number` wird mit dem Foto gelöscht.
- **Bestehende Erklärung:** seit dem 12. Dezember 2026 durchgehend in der
  du-Form („5. Deine Rechte"); die Ergänzungen oben schließen daran an.
- **Lesbarkeit von Prüfwerten:** erledigt. Kartenfingerabdruck
  (`payment_signals`) und Fingerabdruck des Auszahlungskontos
  (`profile_settlement_private`) liest nur der Server (`service_role`), nicht
  Initiator, Mitfahrende oder Admins im Frontend.
- **Kontolöschung:** `anonymize_account` leert seit der Migration
  `20261215130000_account_settlement.sql` die Texte in `receipt_objections`
  (Meldung und Stellungnahme) und maskiert noch wartende Mails an die
  gelöschte Adresse. Zahlungsmerkmale (`payment_signals`,
  `profile_settlement_private`) bleiben bis zur Entscheidung über ihre Frist.
  Seit `20261217100000_democratic_settlement.sql` leert `anonymize_account`
  zusätzlich in `payment_mandates` die Stripe-Kennung der Zahlungsart,
  Kartenmarke, letzte vier Ziffern und Wallet und beendet die Einwilligung;
  die Zeilen in `settlement_topups` bleiben als Buchungsakte. Eine offene
  Nachzahlung verhindert die Löschung ohnehin (das Löschen des Stripe-Kunden
  würde die Zahlungsart entfernen).
- **Gespeicherte Zahlungsart:** `payment_mandates` und `settlement_topups`
  liest nur der Server (`service_role`); Nutzer sehen ihre eigene Nachzahlung
  über `get_my_topup`, ohne Stripe-Kennungen. Verzeichnis der
  Verarbeitungstätigkeiten um „Nachbelastung" ergänzen (Empfänger Stripe,
  Fristen wie oben).
