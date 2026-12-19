# UMGESETZT: AGB-Änderungen für die Abrechnung nach Beleg

> **Umgesetzt: veröffentlicht am 19.12.2026 in `src/pages/AGB.tsx`, anwaltliche
> Prüfung steht aus.** Veröffentlicht ist die neu gegliederte Fassung
> „receipt-2“, Stand: 19. Dezember 2026 (§ 1 bis § 17, Anlage 1
> Widerrufsbelehrung, Anlage 2 Muster-Widerrufsformular). Sie ersetzt die
> Festpreis-AGB vom 12. Dezember 2026 vollständig. Maßgeblich ist der Text in
> `src/pages/AGB.tsx`; `src/test/legal-drafts.test.ts` prüft ihn gegen die
> Parameter im Code (15 %, 20 %, Höchstgrenze, Mindestbetrag, Fristen,
> Beispielrechnung). Offen in der veröffentlichten Fassung: Telefonnummer (§ 1
> Abs. 1, § 16 Abs. 1, Anlage 1; heute nur E-Mail, wie im Impressum) und der
> Hinweis zur Umsatzsteuer auf die Servicegebühr (§ 5 Abs. 3 Buchstabe a,
> Entscheidung des Steuerberaters). Die Fragen an den Anwalt in Abschnitt 3
> bleiben offen und beziehen sich auf die alte Gliederung dieses Entwurfs
> (§ 6a des Entwurfs steht in der veröffentlichten Fassung in § 6 und § 9, § 6
> „Stornierung und Rücktritt“ des Entwurfs in § 8, die Haftung in § 13, die
> Änderung der AGB in § 15).
>
> Ab hier der Entwurf in seinem ursprünglichen Stand; die Zitate unter „Bisher“,
> „Bleibt“ und „Gestrichen“ stammen aus der Fassung vom 12. Dezember 2026, die
> nicht mehr online ist.
>
> Ursprünglicher Hinweis: Entwurf für die anwaltliche Prüfung. Stand:
> 17.12.2026 (AGB-Version `receipt-2`). Grundlage: Spezifikation
> „Richtpreis, Puffer und Abrechnung nach Taxibeleg" und die Entscheidungen des
> Inhabers vom 12.12.2026 und 17.12.2026 (demokratische Abrechnung: Mehrkosten
> tragen alle zu gleichen Teilen, Puffer 20 %, Nachbelastung über der
> Obergrenze, Beleg-Abrechnung als einziges Modell für neue Fahrten). Regeln im
> Detail: `docs/policies.md`, Abschnitt „Beleg-Abrechnung" (P9 bis P15).
>
> AGB-Grundlage: „Stand: 12. Dezember 2026" (`src/pages/AGB.tsx` bis zum
> 19.12.2026, Fassung nach dem Live-Audit). Bis zur Veröffentlichung prüfte
> `src/test/legal-drafts.test.ts`, dass die Zitate wörtlich in dieser Fassung
> standen.

Platzhalter in eckigen Klammern: `[SUPPORT-ADRESSE]` = Support-Adresse aus
`SUPPORT_EMAIL`, `[BETREIBER]` wie in den heutigen AGB.

## 1. Worum es geht (für den Anwalt)

Heute zahlt jeder Mitfahrende einen festen Anteil an einem von uns gesetzten
Festpreis plus 15 % Servicegebühr. Verlangt der Fahrer mehr, trägt der
Initiator die Differenz. Neu, und zwar als **einziges Modell** für alle Fahrten,
die nach dem Einschalten angelegt werden:

- Jede Strecke hat je Richtung einen **Richtpreis** (realistischer Taxipreis)
  und eine **Preisspanne** (übliche Taxipreise dieser Strecke).
- Bei der Buchung wird abgebucht: Anteil am Richtpreis + 15 % Servicegebühr +
  **Puffer**. Der Puffer deckt einen Taxipreis bis Richtpreis + 20 %
  (**Obergrenze**).
- Nach der Fahrt lädt der Initiator den **Taxibeleg** hoch. Verteilt wird der
  echte Preis (ohne Trinkgeld und eigene Umwege) gleichmäßig auf alle
  angebotenen Plätze, auch die des Initiators. Was vom Puffer nicht gebraucht
  wird, wird automatisch erstattet.
- **Neu gegenüber dem Entwurf vom 13.12.2026:** Kostet das Taxi mehr als die
  Obergrenze, tragen auch den Mehrbetrag alle zu gleichen Teilen. Der Initiator
  bleibt nicht auf Mehrkosten sitzen. Jeder Mitfahrende zahlt seinen Teil des
  Mehrbetrags plus 15 % Servicegebühr darauf; TaxiTeilen bucht ihn von der bei
  der Buchung gespeicherten Zahlungsart nach (**Nachbelastung**, eine vom
  Händler ausgelöste Zahlung). Nachgebucht wird höchstens bis zu einem
  Taxipreis von Richtpreis × 1,5 (**Höchstgrenze**); den Höchstbetrag nennt
  der Checkout. Über der Höchstgrenze entscheidet ein Mitarbeiter (bis zur
  Grenze verteilen, den Rest trägt der Initiator, anpassen oder ablehnen).
- Jeden Beleg über der Obergrenze gibt ein Mitarbeiter frei, bevor nachgebucht
  wird. Die Mitfahrenden sehen den Beleg und ihren Nachbelastungsbetrag vorher
  und können sich melden.
- Schlägt die Nachbelastung fehl, bekommt der Mitfahrende einen Zahlungslink
  über genau den offenen Betrag mit 7 Tagen Frist und zwei Erinnerungen.

**Keine 30-Tage-Mitteilung, keine Übergangsregel, kein § 5a.** Es gibt noch
keine echten Nutzer; die Beleg-Abrechnung startet zusammen mit dem
Live-Betrieb. Die heutigen Festpreis-Regeln (§ 5) werden deshalb gestrichen
und nicht als eigener Paragraf für Altfahrten weitergeführt. Sollte es beim
Einschalten doch Fahrten mit festem Sitzpreis und echten Mitfahrenden geben,
bleiben diese Fahrten bei den AGB, denen bei ihrer Buchung zugestimmt wurde
(der Inhaber prüft das vor dem Einschalten per Abfrage, `docs/settlement.md`).
Nach dem Einschalten wird die Beleg-Abrechnung nicht wieder ausgeschaltet.

**Zustimmung.** Die App zeigt die neuen AGB und speichert die Annahme
serverseitig (`terms_acceptances`: Nutzer, Version `receipt-2`, Zeitpunkt,
Quelle). Ohne Annahme lehnt der Server Anlegen, Beitreten und Übernehmen von
Fahrten ab. Beim Anlegen und Übernehmen bestätigt der Initiator zusätzlich per
Checkbox die Belegpflicht. Stripe Checkout fragt vor dem Bezahlen per
Pflicht-Checkbox die AGB und die Einwilligung zur Nachbelastung ab (Wortlaut
im Anhang). Die Einwilligung wird mit Version (`topup-1`), Zeitpunkt und
Höchstbetrag je Buchung gespeichert (`payment_mandates`).

## 2. Änderungen im Einzelnen (Textvorschläge)

### § 2 Leistungsbeschreibung

Bisher: „TaxiTeilen legt für jede Strecke einen Festpreis fest …"

Neu:

> Die Plattform ermöglicht Nutzern, sich für geteilte Taxifahrten auf
> festgelegten Strecken zu verabreden. TaxiTeilen nennt für jede Strecke einen
> Richtpreis und eine Preisspanne und rechnet nach der Fahrt anhand des
> Taxibelegs ab (§ 5). TaxiTeilen koordiniert die Kostenaufteilung unter den
> Mitfahrenden und wickelt die Zahlung der Mitfahrer-Anteile treuhänderisch
> über den Zahlungsdienstleister Stripe ab. TaxiTeilen empfiehlt lokale
> Taxiunternehmen mit Kontaktdaten, übernimmt aber keine Haftung für deren
> Leistungen, Pünktlichkeit oder Verfügbarkeit.

### § 3 Nutzerkonto (Ergänzung)

> Ist eine Nachzahlung nach § 5 Abs. 6 fällig und nicht bezahlt (die
> automatische Abbuchung ist gescheitert oder braucht eine Bestätigung), kann
> der Nutzer keine neuen Fahrten buchen, anlegen oder übernehmen, bis sie
> bezahlt ist. Sein Konto kann er löschen, sobald keine Nachzahlung mehr offen
> ist, weder von ihm noch an ihn als Initiator.

### § 4 Der Initiator

Bleibt unverändert (Liste, zweiter Punkt): „für die vereinbarte Abfahrt ein
Taxi zu bestellen oder am Taxistand zu nehmen". Eine Pflicht, das Taxi zu
einer bestimmten Zeit vorher telefonisch zu bestellen, gibt es seit den AGB
vom 12. Dezember 2026 nicht mehr; dieser Entwurf führt sie nicht wieder ein.

Bisher (Absatz zur Auszahlung): „Als Gegenleistung erhält der Initiator die
Fahrtanteile aller zahlenden Mitfahrenden automatisch ausgezahlt, frühestens
48 Stunden nach Abfahrt. Meldet ein Nutzer bis dahin, dass die Fahrt nicht
stattgefunden hat, wird die Auszahlung bis zur Klärung ausgesetzt (§ 6)."

Neu (ergänzt die Liste um die Belegpflicht und den Absatz zur Auszahlung um
die Prüfung des Belegs und die Nachzahlungen; der Satz zur Meldung vor der
Auszahlung und der Satz zur Absage weniger als 24 Stunden vor Abfahrt
bleiben):

> Der Initiator legt eine Fahrt an und ist verpflichtet:
>
> - vor Veröffentlichung der Fahrt ein Auszahlungskonto über Stripe
>   einzurichten,
> - für die vereinbarte Abfahrt ein Taxi zu bestellen oder am Taxistand zu
>   nehmen,
> - den Taxifahrer direkt zu bezahlen,
> - die Gruppe über Treffpunkt und Details zu informieren und
> - vom Fahrer eine Quittung vom Taxameter zu verlangen, sie innerhalb von
>   72 Stunden nach Abfahrt vollständig und wahrheitsgemäß in der App
>   hochzuladen, dabei Trinkgeld und Strecken, die nur für ihn selbst gefahren
>   wurden, anzugeben, und den Beleg aufzubewahren, bis die Abrechnung
>   abgeschlossen ist.
>
> Als Gegenleistung erhält der Initiator die Endanteile aller zahlenden
> Mitfahrenden nach § 5 automatisch ausgezahlt, frühestens 48 Stunden nach
> Abfahrt und erst nach Prüfung des Belegs. Teile aus Nachzahlungen (§ 5
> Abs. 6) erhält er, sobald sie bezahlt sind. Meldet ein Nutzer bis dahin, dass
> die Fahrt nicht stattgefunden hat, wird die Auszahlung bis zur Klärung
> ausgesetzt (§ 6).
>
> Lädt der Initiator innerhalb von 72 Stunden nach Abfahrt keinen Beleg hoch,
> bleibt das Geld der Mitfahrenden zunächst bei TaxiTeilen. Ein später
> hochgeladener Beleg wird höchstens bis zum Richtpreis berücksichtigt; eine
> Nachbelastung gibt es dann nicht. Liegt fünf Tage nach Ablauf dieser Frist
> (oder nach der Angabe des Initiators, keinen Beleg zu haben) weder ein Beleg
> noch eine Entscheidung von TaxiTeilen vor, wird ohne Beleg abgerechnet:
> Verteilt wird dann der niedrigste glaubwürdige Fahrpreis dieser Strecke in
> dieser Richtung, bei einem zweiten Fall desselben Initiators innerhalb von
> 180 Tagen 80 % davon. Das gilt nur, wenn mindestens ein Mitfahrender
> bestätigt hat, dass die Fahrt stattfand. Andernfalls wird die Fahrt
> aufgelöst, und alle Mitfahrenden erhalten ihre Zahlung vollständig zurück.
> Für gefälschte Belege gilt § 8.
>
> Wer eine Fahrt als neuer Initiator übernimmt (§ 6), übernimmt auch diese
> Pflichten.

Hinweis für den Anwalt (kein Teil des AGB-Texts, Stand 19.12.2026): „automatisch
ausgezahlt" heißt, TaxiTeilen überweist die Endanteile im ersten Lauf nach der
Freigabe an das Stripe-Konto des Initiators. Wann das Geld auf seinem Bankkonto
ankommt, hängt davon ab, wann Stripe die Zahlungen der Mitfahrenden verbucht
(bei neuen Konten bis zu 7 Tage nach der Buchung, danach 1 bis 3 Werktage für
die Auszahlung an die Bank). Reicht die Formulierung, oder braucht es einen
Satz zur Gutschrift auf dem Bankkonto?

### § 5 Richtpreis, Puffer, Abrechnung nach Beleg, Nachbelastung, Servicegebühr (neu gefasst)

Gestrichen (heutiger § 5, Festpreis-Regeln; ersetzt durch den neuen § 5): „Einen
Platz, der frei bleibt, trägt der Initiator. Die Anteile der Mitfahrenden
richten sich immer nach dem Festpreis und ändern sich nicht, wenn der Fahrer
einen anderen Betrag verlangt. Wo mit dem Taxiunternehmen ein Festpreis
vereinbart werden kann, vereinbart der Initiator ihn bei der Bestellung.
Verlangt der Fahrer mehr als den Festpreis, trägt der Initiator die Differenz."

Neu:

> (1) **Richtpreis und Preisspanne.** Jede Strecke hat je Fahrtrichtung einen
> von TaxiTeilen festgelegten Richtpreis. Er entspricht einem realistischen
> Taxipreis für die Fahrt zwischen Flughafen und Stadtmitte am Tag mit einem
> Taxi. Für Fahrten mit 5 bis 8 Plätzen gilt ein Richtpreis für
> Großraumtaxis. Daneben nennt TaxiTeilen eine Preisspanne, in der der
> Taxipreis üblicherweise liegt. Richtpreis, Preisspanne, Anzahl der
> angebotenen Plätze, Servicegebühr, Puffer und Höchstgrenze werden beim
> Anlegen der Fahrt festgelegt und ändern sich danach nicht.
>
> (2) **Zahlung bei der Buchung.** Bei der Buchung wird pro Person abgebucht:
> der Anteil am Richtpreis (Richtpreis geteilt durch die Anzahl der
> angebotenen Plätze), 15 % Servicegebühr auf diesen Anteil und ein Puffer. Der
> Puffer ist so bemessen, dass der abgebuchte Betrag dem Endbetrag bei einem
> Taxipreis von Richtpreis plus 20 % (Obergrenze) entspricht.
>
> (3) **Abrechnung.** Nach der Fahrt wird der Fahrpreis laut Taxibeleg
> abgerechnet. Nicht verteilt werden Trinkgeld und Teile der Fahrt, die nur für
> den Initiator gefahren wurden (zum Beispiel ein eigener Umweg oder Halt). Der
> verteilte Betrag wird gleichmäßig auf alle angebotenen Plätze aufgeteilt,
> einschließlich der Plätze des Initiators und nicht belegter Plätze. Jeder
> Mitfahrende zahlt am Ende seinen Endanteil (verteilter Betrag geteilt durch
> die angebotenen Plätze, je gebuchter Person) zuzüglich 15 % Servicegebühr auf
> diesen Endanteil. Fährt die Gruppe in zwei Taxis, werden beide Belege
> zusammengerechnet.
>
> (4) **Erstattung.** Liegt der Endbetrag unter dem abgebuchten Betrag,
> erstattet TaxiTeilen die Differenz automatisch auf das verwendete
> Zahlungsmittel. TaxiTeilen veranlasst die Erstattung, sobald der Betrag
> feststeht, frühestens 48 Stunden nach Abfahrt und 48 Stunden nachdem die
> Mitfahrenden über den Beleg informiert wurden, in der Regel 2 bis 3 Tage nach
> der Fahrt. Bis zur Gutschrift können je nach Bank 5 bis 10 Werktage
> vergehen.
>
> (5) **Mehrkosten über der Obergrenze.** Liegt der verteilte Betrag über der
> Obergrenze, tragen alle Plätze auch den Mehrbetrag zu gleichen Teilen,
> einschließlich der Plätze des Initiators. Verteilt wird dabei höchstens das
> 1,5-fache des Richtpreises (Höchstgrenze). Jeder Mitfahrende zahlt den Teil
> seines Endbetrags, der über dem bei der Buchung abgebuchten Betrag liegt
> (Nachzahlung: Anteil am Mehrbetrag zuzüglich 15 % Servicegebühr darauf). Den
> Höchstbetrag der Nachzahlung nennen die App und der Checkout bei der Buchung.
> Einen Beleg über der Obergrenze gibt immer ein Mitarbeiter von TaxiTeilen
> frei, bevor nachgebucht wird. Liegt der Beleg über der Höchstgrenze,
> entscheidet ein Mitarbeiter, ob bis zur Höchstgrenze verteilt wird; den Rest
> trägt dann der Initiator. Nachzahlungen unter 0,50 € erhebt TaxiTeilen nicht.
>
> (6) **Nachbelastung.** Mit der Buchung willigt der Mitfahrende ein, dass
> TaxiTeilen seine Zahlungsart für diese Fahrt bei Stripe speichert und die
> Nachzahlung nach Abs. 5 bis zum Höchstbetrag ohne seine erneute Mitwirkung
> von dieser Zahlungsart abbucht. TaxiTeilen kündigt die Nachbelastung vorher
> per E-Mail mit Betrag und Datum an und bucht frühestens nach Ende der
> Meldefrist (§ 6a Abs. 2) ab. Gelingt die Abbuchung nicht oder verlangt die
> Bank eine Bestätigung, erhält der Mitfahrende per E-Mail einen Zahlungslink
> über genau den offenen Betrag. Er hat 7 Tage Zeit zu zahlen und wird nach 2
> und 6 Tagen erinnert. Bis zur Zahlung gilt § 3. Ist die Nachzahlung bezahlt
> oder gibt es keine, endet die Speicherung der Zahlungsart für diese Fahrt, es
> sei denn, der Mitfahrende hat sie selbst dauerhaft gespeichert.
>
> (7) **Was der Initiator erhält und trägt.** Der Initiator erhält die
> Endanteile der zahlenden Mitfahrenden. Den Endanteil seiner eigenen Plätze,
> das Trinkgeld und Strecken nur für sich selbst trägt er selbst, ebenso den
> Teil über der Höchstgrenze, wenn TaxiTeilen nach Abs. 5 bis zur Höchstgrenze
> verteilt. Zahlt ein Mitfahrender seine Nachzahlung nicht innerhalb der Frist,
> zahlt TaxiTeilen dem Initiator den offenen Anteil vor, höchstens bis zur
> Summe der Servicegebühren dieser Fahrt [OWNER-FRAGE, siehe Frage 4]; die
> Forderung gegen den Mitfahrenden bleibt bestehen. Die Servicegebühr
> verbleibt bei TaxiTeilen.
>
> (8) **Prüfung und Anpassung.** TaxiTeilen prüft den Beleg vor der Abrechnung
> und kann den abzurechnenden Betrag nach billigem Ermessen (§ 315 BGB) anpassen,
> und zwar nur aus diesen Gründen: Der auf dem Beleg gedruckte Betrag weicht vom
> angegebenen Betrag ab; im Betrag ist Trinkgeld enthalten; ein Teil der Strecke
> wurde nur für den Initiator gefahren; der Beleg wurde schon für eine andere
> Fahrt verwendet; es liegt ein offensichtlicher Tippfehler vor; bei einer
> handschriftlichen oder nur gestempelten Quittung, die kein Mitfahrender
> bestätigt hat, höchstens der übliche Fahrpreis der Strecke (Median der
> geprüften Belege). Einen unleserlichen Beleg schätzt TaxiTeilen nicht,
> sondern bittet den Initiator um ein neues Foto.
>
> (9) **Ohne Beleg** wird nach § 4 abgerechnet.
>
> (10) **Neubuchung nach Stornierung.** Wird ein Platz, für den nach § 6 keine
> Rückerstattung erfolgt, erneut gebucht, erhält der Stornierende seinen
> Endanteil zurück; die Servicegebühr verbleibt bei TaxiTeilen. Bei mehreren
> solchen Stornierungen wird die früheste zuerst berücksichtigt.
>
> **Beispiel:** Kiel nach Hamburg Airport, Richtpreis 160 €, 4 Plätze, der
> Initiator belegt einen Platz, drei Mitfahrende mit je einer Person.
> Obergrenze 192 €, Höchstgrenze 240 €. Bei der Buchung werden je Mitfahrendem
> **55,20 €** abgebucht (40,00 € Anteil, 6,00 € Servicegebühr, 9,20 € Puffer).
>
> | Taxi kostet laut Beleg | Endbetrag je Mitfahrendem | Zurück | Nachzahlung | Initiator erhält |
> |---|---|---|---|---|
> | 120 € | 34,50 € (30,00 € + 4,50 €) | 20,70 € | keine | 90,00 € |
> | 160 € (Richtpreis) | 46,00 € (40,00 € + 6,00 €) | 9,20 € | keine | 120,00 € |
> | 192 € (Obergrenze) | 55,20 € (48,00 € + 7,20 €) | nichts | keine | 144,00 € |
> | 210 € | 60,38 € (52,50 € + 7,88 €) | nichts | 5,18 € (4,50 € + 0,68 €) | 157,50 € |
> | 240 € (Höchstgrenze) | 69,00 € (60,00 € + 9,00 €) | nichts | 13,80 € | 180,00 € |
>
> Bei 210 € trägt jeder Platz 52,50 €, auch der Platz des Initiators. Kostet
> das Taxi 250 €, entscheidet ein Mitarbeiter; verteilt er bis zur
> Höchstgrenze, zahlt jeder Mitfahrende 69,00 €, und die übrigen 10 € trägt der
> Initiator.
>
> (11) Die Zahlung erfolgt über Stripe (Karte, Apple Pay, Google Pay). Die
> Beträge werden bis zur Abrechnung treuhänderisch auf dem Stripe-Konto der
> Plattform gehalten. TaxiTeilen ist kein Zahlungsdienstleister im Sinne des
> Zahlungsdiensteaufsichtsgesetzes (ZAG), da die Zahlungsabwicklung
> ausschließlich durch Stripe als lizenziertem Zahlungsdienstleister erfolgt.

### § 6 Stornierung und Rücktritt

Tabelle neu (Spalte „Folge"):

| Fall | Folge |
|---|---|
| Mitfahrender storniert mindestens 24 Stunden vor Abfahrt | Kostenfrei; vollständige Rückerstattung (Anteil, Servicegebühr und Puffer). Die gespeicherte Zahlungsart wird für diese Fahrt nicht mehr verwendet |
| Mitfahrender storniert weniger als 24 Stunden vor Abfahrt oder erscheint nicht | Keine Rückerstattung des Anteils. Der Platz wird wie ein mitfahrender Platz nach dem Beleg abgerechnet (§ 5), einschließlich einer Nachzahlung nach § 5 Abs. 5 und 6: Endanteil an den Initiator, Servicegebühr an TaxiTeilen, Puffer und Differenz zurück. Wird ein stornierter Platz neu gebucht, wird der Endanteil erstattet (§ 5 Abs. 10) |
| Initiator sagt mindestens 24 Stunden vor Abfahrt ab | Mitfahrende können die Fahrt als neuer Initiator übernehmen; andernfalls wird die Fahrt aufgelöst und alle Zahlungen werden vollständig erstattet (einschließlich Puffer) |
| Initiator sagt weniger als 24 Stunden vor Abfahrt ab oder erscheint nicht | Vollständige Rückerstattung an alle Mitfahrenden (einschließlich Puffer); Verwarnung des Initiators (drei Verwarnungen führen zur Kontosperrung) |

Absatz unter der Tabelle neu:

> Fahrten ohne zahlende Mitfahrende kann der Initiator jederzeit kostenfrei
> absagen. Meldet ein Nutzer ein Problem mit der Fahrt (zum Beispiel, dass sie
> nicht stattgefunden hat), wird die Auszahlung bis zur Klärung durch
> TaxiTeilen ausgesetzt. Das ist möglich, bis die Abrechnung begonnen hat. Wird
> eine Fahrt aufgelöst, erhalten alle Mitfahrenden ihre Zahlung vollständig
> zurück, auch einbehaltene Beträge.

### § 6a Beleg, Meldungen und Prüfung (neu)

> (1) Mitfahrende, die bei Abfahrt dabei waren, sehen den Beleg in der App und
> werden gefragt, ob er zu ihrer Fahrt passt. Andere zahlende Mitfahrende
> erhalten die Beträge und auf Nachfrage den Beleg. Liegt der Beleg über der
> Obergrenze, nennt die Benachrichtigung auch die Nachzahlung jedes
> Mitfahrenden und das früheste Datum der Abbuchung.
>
> (2) Bis zum Ende der Meldefrist kann jeder zahlende Mitfahrende ein Problem mit
> dem Beleg melden. Die Frist beträgt mindestens 48 Stunden ab der
> Benachrichtigung über den Beleg und endet nie früher als 48 Stunden nach
> Abfahrt. Bis zur Entscheidung wird nicht abgerechnet und nicht
> nachgebucht. Der Initiator kann zu einer Meldung Stellung nehmen. Erhöht
> TaxiTeilen den abzurechnenden Betrag, beginnt die Frist neu.
>
> (3) Die Frist steuert nur die automatische Abrechnung. Meldungen innerhalb von
> 30 Tagen nach der Abrechnung prüft TaxiTeilen weiterhin. Ergibt sich, dass
> ein Mitfahrender zu viel gezahlt hat, erstattet TaxiTeilen die Differenz,
> zuerst aus einer bezahlten Nachzahlung, und macht sie gegenüber dem
> Initiator geltend (§ 8). Ist eine Nachzahlung noch offen, setzt TaxiTeilen
> sie herab, statt zu erstatten.
>
> (4) Lehnt TaxiTeilen innerhalb von 180 Tagen zwei Meldungen desselben Nutzers
> als unberechtigt ab, kann dieser für 180 Tage keine weiteren Meldungen zu
> Belegen abgeben. Probleme mit der Fahrt selbst (§ 6) kann er weiter melden
> oder TaxiTeilen unter [SUPPORT-ADRESSE] schreiben.
>
> (5) Auffällige Belege und jeden Beleg über der Obergrenze prüft ein
> Mitarbeiter von TaxiTeilen. Ein festes Regelwerk entscheidet ohne vorherige
> Prüfung durch einen Mitarbeiter nur die Abrechnung ohne Beleg nach § 4.
> Künftig kann TaxiTeilen weitere unauffällige Belege bis zur Obergrenze
> automatisiert prüfen; eine Nachbelastung löst nie eine automatisierte
> Entscheidung aus. Jeder Betroffene kann verlangen, dass ein Mitarbeiter eine
> automatisierte Entscheidung überprüft; dazu genügt eine E-Mail an
> [SUPPORT-ADRESSE].

### § 7 Haftungsausschluss

- Listenpunkt „Abweichungen des tatsächlichen Fahrpreises vom Festpreis" wird
  gestrichen (es gibt keinen Festpreis mehr; Abweichungen vom Richtpreis
  regelt § 5).
- Neuer Satz nach der Liste: „Den Teil des Fahrpreises über der Höchstgrenze
  trägt der Initiator, wenn TaxiTeilen nach § 5 Abs. 5 bis zur Höchstgrenze
  verteilt."

### § 8 Nutzerverhalten

Neue Absätze:

> Ein manipulierter, erfundener oder für eine andere Fahrt verwendeter Beleg ist
> ein schwerwiegender Verstoß. TaxiTeilen sperrt das Konto sofort, erstattet
> den Mitfahrenden zu viel gezahlte Beträge und behält sich Ansprüche gegen den
> Initiator vor. Diese Ansprüche kann TaxiTeilen mit künftigen Auszahlungen an
> den Initiator verrechnen. Offene Fahrten des gesperrten Initiators können
> Mitfahrende übernehmen (§ 6); sonst werden sie aufgelöst und alle Zahlungen
> vollständig erstattet.
>
> Zahlt ein Mitfahrender eine Nachzahlung (§ 5 Abs. 6) nicht innerhalb der
> Frist, erhält er eine Verwarnung (drei Verwarnungen führen zur
> Kontosperrung). Die Forderung bleibt bestehen.

### § 9 Änderungen der AGB

Bleibt unverändert. Die Fassung `receipt-2` gilt von Anfang an für alle
Nutzer, die ihr vor dem ersten Anlegen, Buchen oder Übernehmen einer Fahrt
zustimmen; eine Mitteilung an Bestandsnutzer entfällt, weil es noch keine
gibt.

„Zuletzt aktualisiert" und „Stand" auf den Tag der Veröffentlichung setzen.

## 3. Fragen an den Anwalt

1. **Preisangabe (PAngV § 3, Gesamtpreis).** Geplant ist: „Heute zahlst du
   55,20 €" als größte Zahl, direkt darunter „voraussichtlich 46,00 €, wenn das
   Taxi den Richtpreis von 160,00 € kostet", dazu die Preisspanne, eine
   Aufschlüsselung, der Höchstbetrag („höchstens 69,00 €") und eine
   Beispieltabelle mit einem Fall über der Obergrenze (Anhang). Der Endbetrag
   kann jetzt über dem heute abgebuchten Betrag liegen. Reicht es, die
   Berechnungsweise und den Höchstbetrag anzugeben? Darf der Puffer als Teil
   des Gesamtpreises ausgewiesen werden?
2. **Einwilligung zur Nachbelastung (Mandat für eine vom Händler ausgelöste
   Zahlung).** Reicht der Text im Checkout (Anhang) zusammen mit § 5 Abs. 6,
   mit Höchstbetrag, Vorankündigung per E-Mail und Speicherung nur für diese
   Fahrt? Muss die Einwilligung getrennt von der AGB-Annahme abgefragt werden
   (eigene Checkbox), oder genügt eine gemeinsame Pflicht-Checkbox?
3. **Transparenz (§ 307 Abs. 1 Satz 2 BGB).** Ist die Nachbelastung mit
   Obergrenze, Höchstgrenze, Gebühr auf den Mehrbetrag und dem Beispiel klar
   genug beschrieben? Ist die Gebühr von 15 % auf den Mehrbetrag zulässig?
4. **Vorschuss an den Initiator (OWNER-FRAGE, `topup_default_advance_enabled`,
   voreingestellt an).** TaxiTeilen zahlt eine nicht bezahlte Nachzahlung nach
   Fristablauf dem Initiator vor, höchstens bis zur Summe der
   Servicegebühren der Fahrt, und behält die Forderung gegen den
   Mitfahrenden. Ist das als Kulanz ohne Rechtspflicht formulierbar, und
   ändert es etwas an der Einordnung nach ZAG?
5. **Verwarnung als Folge der Nichtzahlung** (§ 8) sowie die Sperre neuer
   Buchungen und der Kontolöschung (§ 3): zulässig, auch im Verhältnis zu
   Art. 17 DSGVO?
6. **§ 315 BGB:** Reichen die objektiven Gründe in § 5 Abs. 8 als Grenze für
   Anpassungen durch TaxiTeilen, auch die Regel für unbestätigte
   handschriftliche Quittungen (Median der geprüften Belege)?
7. **Neubuchung und § 309 Nr. 5 b BGB:** Bei Neubuchung bekommt der Stornierende
   seinen Anteil zurück, die Servicegebühr bleibt. Reicht das, oder braucht es
   einen ausdrücklichen Hinweis auf den Nachweis eines geringeren Schadens?
8. **Automatisierte Entscheidungen (Art. 22 DSGVO):** Nur die Abrechnung ohne
   Beleg nach 5 Tagen entscheidet eine Regel ohne vorherige menschliche
   Prüfung; Belege über der Obergrenze prüft immer ein Mitarbeiter. Reichen
   § 6a Abs. 5 und der Hinweis in der Datenschutzerklärung (Entwurf
   `docs/drafts/datenschutz-belege.md`)?
9. **Treuhand und ZAG:** Ändern der Puffer (abgebucht, nach der Fahrt teilweise
   erstattet) und die Nachbelastung etwas an der Einordnung in § 5 Abs. 11?
10. **Pflichten und Folgen für den Initiator** (§ 4, § 8): zulässig, auch die
    Verrechnung von Ansprüchen mit künftigen Auszahlungen und die Abrechnung
    ohne Beleg mit dem niedrigsten Fahrpreis?
11. **Mitfahrende sehen den Beleg** (§ 6a Abs. 1). Er kann Daten Dritter
    enthalten (Taxiunternehmen, Fahrername oder -nummer, Adressen). Die App
    bittet den Initiator, Adressen, Kartennummer und Fahrernamen abzudecken.
    Reicht das zusammen mit der Datenschutzerklärung?
12. **Späte Stornierung und Nichterscheinen** (§ 6): Auch diese Plätze tragen
    eine Nachzahlung. Ist das bei einem Platz, der nicht mitgefahren ist,
    vertretbar?

## 4. Anhang: Texte in der App, die mit geprüft werden sollten

Beispiel Kiel nach Hamburg Airport, Richtpreis 160 €, 4 Plätze, Puffer 20 %,
1 Person (die App rechnet mit dem Richtpreis und der Preisspanne der jeweiligen
Fahrt).

**Buchungskarte** (größte Zahl zuerst):

```
Heute zahlst du                                    55,20 €
inkl. 9,20 € Puffer, der nach der Fahrt zurückkommt, soweit er nicht gebraucht wird
Voraussichtlich zahlst du am Ende                  46,00 €
wenn das Taxi den Richtpreis von 160,00 € kostet
Fahrtanteil (160,00 € ÷ 4 Plätze)                  40,00 €
Servicegebühr 15 %                                  6,00 €
Puffer 20 %                                         9,20 €
So rechnen wir ab (1 Person):
Taxi kostet 120 €        du zahlst 34,50 €, 20,70 € kommen zurück
Taxi kostet 160 €        du zahlst 46,00 €, 9,20 € kommen zurück
Taxi kostet 192 €        du zahlst 55,20 €, nichts kommt zurück
Taxi kostet 210 €        du zahlst 60,38 €, 5,18 € buchen wir nach
Mehr als 69,00 € zahlst du nie.
Die Erstattung veranlassen wir meist 2 bis 3 Tage nach der Fahrt. Auf deiner
Karte siehst du sie nach 5 bis 10 Werktagen.
```

Knopf: „55,20 € bezahlen". Fahrtkarte in der Suche: „55,20 € inkl. Puffer",
darunter „voraussichtlich 46,00 €" und die Preisspanne der Strecke.

**Stripe Checkout** (zwei Posten, Text über dem Bezahlknopf, Pflicht-Checkbox;
Wortlaut aus `supabase/functions/_shared/stripe-checkout.ts`):

- Posten 1: „TaxiTeilen: {Strecke}", 46,00 €, „Fahrtanteil am Richtpreis für
  1 Person und 15 % Servicegebühr." plus Storno-Hinweis.
- Posten 2: „Puffer, kommt nach der Fahrt zurück, soweit nicht gebraucht",
  9,20 €, „Abgerechnet wird nach dem echten Taxibeleg. Was vom Puffer nicht
  gebraucht wird, erstatten wir automatisch."
- Über dem Bezahlknopf: „Heute zahlst du 55,20 €. Darin sind 9,20 € Puffer.
  Nach der Fahrt rechnen wir mit dem Taxibeleg ab und erstatten automatisch,
  was du nicht brauchst. Kostet das Taxi mehr als 192,00 €, teilen sich alle
  den Mehrbetrag zu gleichen Teilen, auch der Initiator. Deinen Teil buchen
  wir dann nach, höchstens 13,80 €. Kostet das Taxi den Richtpreis, zahlst du
  am Ende 46,00 €."
- Checkbox: „Ich akzeptiere die AGB, insbesondere § 5 (Abrechnung nach Beleg).
  Ich bin einverstanden, dass TaxiTeilen meine Zahlungsart für diese Fahrt
  speichert und Mehrkosten laut geprüftem Taxibeleg bis höchstens 13,80 €
  nachbucht. Vorher bekomme ich eine E-Mail mit Betrag und Datum."
- Die Zahlungsart wird bei Stripe gespeichert (Checkout mit
  `setup_future_usage = off_session`); Karte, Apple Pay und Google Pay
  funktionieren weiter.

**Fahrt anlegen** (Initiator): „Richtpreis Kiel → Hamburg Airport: 160,00 €.
Anteil pro Platz: 40,00 €. So läuft die Abrechnung: Lass dir im Taxi eine
Quittung vom Taxameter geben und fotografiere sie direkt nach der Fahrt in der
App. Wir verteilen den echten Preis gleichmäßig auf alle Plätze, auch auf
deinen. Wird das Taxi teurer als 192,00 €, tragen alle den Mehrbetrag zu
gleichen Teilen, bis 240,00 €. Du bleibst nicht auf Mehrkosten sitzen. Tipp:
Lass dir bei der Bestellung einen Festpreis nennen und trag ihn ein."
Pflicht-Checkbox (auch beim Übernehmen): „Ich lasse mir eine
Taxameter-Quittung geben und lade sie nach der Fahrt hoch."

**Storno-Hinweis** (weniger als 24 Stunden vor Abfahrt): „Weniger als
24 Stunden bis zur Abfahrt: Stornierst du, rechnen wir deinen Platz trotzdem
nach dem Taxibeleg ab."

**E-Mails zur Nachbelastung** (`supabase/functions/_shared/emails.ts`): die
Benachrichtigung über den Beleg (`receipt_submitted_rider`) nennt bei einem
Beleg über der Obergrenze den Betrag, die Aufteilung (Anteil am Mehrbetrag und
Servicegebühr) und das früheste Datum der Abbuchung; der Zahlungslink
(`topup_payment_required`) nennt den offenen Betrag und die Frist; die
Erinnerungen (`topup_reminder`) folgen nach 2 und 6 Tagen.
