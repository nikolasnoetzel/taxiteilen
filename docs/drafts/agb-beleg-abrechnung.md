# ENTWURF: AGB-Änderungen für die Abrechnung nach Beleg

> **Entwurf für die anwaltliche Prüfung. Nicht veröffentlichen.**
> Nicht in `src/pages/AGB.tsx` übernehmen, bevor der Anwalt den Text freigegeben
> hat. Die neuen AGB dürfen erst wirken, wenn alle Nutzer **mindestens 30 Tage
> vorher** per E-Mail informiert wurden und der einzelne Nutzer **aktiv
> zugestimmt** hat (Abschnitt 2). Stand: 13.12.2026. Grundlage: Spezifikation
> „Richtpreis, Puffer und Abrechnung nach Taxibeleg" (Abschnitte H.2, H.3) und
> die Entscheidungen des Inhabers vom 12.12.2026. Regeln im Detail:
> `docs/policies.md`, Abschnitt „Beleg-Abrechnung".
>
> AGB-Grundlage: „Stand: 12. Dezember 2026" (`src/pages/AGB.tsx`, Fassung nach
> dem Live-Audit). Alle Zitate unter „Bisher", „Bleibt" und „Wandert" stehen
> wörtlich in dieser Fassung (geprüft von `src/test/legal-drafts.test.ts`).
> Ändert sich `AGB.tsx`, muss dieser Entwurf zuerst nachgezogen werden.

Platzhalter in eckigen Klammern: `[STICHTAG]` = Tag des Einschaltens,
`[SUPPORT-ADRESSE]` = Support-Adresse aus `SUPPORT_EMAIL`,
`[BETREIBER]` wie in den heutigen AGB.

## 1. Worum es geht (für den Anwalt)

Heute zahlt jeder Mitfahrende einen festen Anteil an einem von uns gesetzten
Festpreis plus 15 % Servicegebühr. Verlangt der Fahrer mehr, trägt der
Initiator die Differenz; die Anteile der Mitfahrenden ändern sich nicht.
Neu (nur für Fahrten, die ab dem Stichtag angelegt werden):

- Jede Strecke hat je Richtung einen **Richtpreis** (realistischer Taxipreis).
- Bei der Buchung wird **einmal** abgebucht: Anteil am Richtpreis + 15 %
  Servicegebühr + **Puffer**. Der Puffer deckt einen Taxipreis bis
  Richtpreis + 10 %. Mehr wird nie abgebucht, eine zweite Abbuchung gibt es
  nicht.
- Nach der Fahrt lädt der Initiator den **Taxibeleg** hoch. Verteilt wird der
  echte Preis (ohne Trinkgeld und eigene Umwege, höchstens Richtpreis + 10 %)
  gleichmäßig auf alle angebotenen Plätze. Die Differenz zum abgebuchten
  Betrag wird automatisch erstattet.
- Zum Start liest ein Mitarbeiter jeden Beleg. Zwei Fälle entscheidet eine
  feste Regel ohne vorherige menschliche Prüfung (Abschnitt 4, Frage 4).

Beide Modelle laufen nebeneinander: Ältere Fahrten bleiben beim festen
Sitzpreis, und der Betreiber kann die Beleg-Abrechnung für neue Fahrten
jederzeit wieder ausschalten. **Abweichung von der Spezifikation H.2:** Die
heutigen Festpreis-Regeln werden deshalb nicht gestrichen, sondern bleiben als
neuer § 5a für Fahrten mit festem Sitzpreis stehen. So braucht ein Ausschalten
keine neuen AGB.

## 2. 30 Tage Vorlauf und aktive Zustimmung

- **Keine Zustimmungsfiktion** für die neuen Preis- und Abrechnungsregeln
  (BGH, Urteil vom 27.04.2021, XI ZR 26/20). Der heutige § 9 (Schweigen gilt
  als Annahme) wird dafür nicht verwendet.
- **Mitteilung per E-Mail an alle Nutzer mindestens 30 Tage vor dem Stichtag**
  (heutiger § 9 und Datenschutzerklärung Abschnitt 7 versprechen 30 Tage
  Vorlauf). Textvorschlag in Abschnitt 6.
- **Annahme per Klick:** Die App zeigt die neuen AGB und speichert die Annahme
  serverseitig (`terms_acceptances`: Nutzer, Version `receipt-1`, Zeitpunkt,
  Quelle). Ohne Annahme lehnt der Server Anlegen, Beitreten und Übernehmen von
  Fahrten mit Beleg-Abrechnung ab. Beim Anlegen und Übernehmen bestätigt der
  Initiator zusätzlich per Checkbox die Belegpflicht.
- **Zweiter Nachweis:** Stripe Checkout fragt vor dem Bezahlen „Ich akzeptiere
  die AGB, insbesondere § 5 (Abrechnung nach Beleg)." ab (Pflicht-Checkbox).
- Wer nicht zustimmt, kann weiter Fahrten nutzen, die vor dem Stichtag
  angelegt wurden; neue Fahrten mit Beleg-Abrechnung kann er nicht anlegen
  oder buchen.

## 3. Änderungen im Einzelnen (Textvorschläge)

### § 2 Leistungsbeschreibung

Bisher: „TaxiTeilen legt für jede Strecke einen Festpreis fest …"

Neu:

> Die Plattform ermöglicht Nutzern, sich für geteilte Taxifahrten auf
> festgelegten Strecken zu verabreden. TaxiTeilen nennt für jede Strecke einen
> Richtpreis und rechnet nach der Fahrt anhand des Taxibelegs ab (§ 5).
> TaxiTeilen koordiniert die Kostenaufteilung unter den Mitfahrenden und
> wickelt die Zahlung der Mitfahrer-Anteile treuhänderisch über den
> Zahlungsdienstleister Stripe ab. Für Fahrten mit festem Sitzpreis gilt § 5a.
> TaxiTeilen empfiehlt lokale Taxiunternehmen mit Kontaktdaten, übernimmt aber
> keine Haftung für deren Leistungen, Pünktlichkeit oder Verfügbarkeit.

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
die Prüfung des Belegs; der Satz zur Meldung vor der Auszahlung und der Satz
zur Absage weniger als 24 Stunden vor Abfahrt bleiben):

> Der Initiator legt eine Fahrt an und ist verpflichtet:
>
> - vor Veröffentlichung der Fahrt ein Auszahlungskonto über Stripe
>   einzurichten,
> - für die vereinbarte Abfahrt ein Taxi zu bestellen oder am Taxistand zu
>   nehmen,
> - den Taxifahrer direkt zu bezahlen,
> - die Gruppe über Treffpunkt und Details zu informieren und
> - bei Fahrten mit Abrechnung nach Beleg: vom Fahrer eine Quittung vom
>   Taxameter zu verlangen, sie innerhalb von 72 Stunden nach Abfahrt
>   vollständig und wahrheitsgemäß in der App hochzuladen, dabei Trinkgeld und
>   Strecken, die nur für ihn selbst gefahren wurden, anzugeben, und den Beleg
>   aufzubewahren, bis die Abrechnung abgeschlossen ist.
>
> Als Gegenleistung erhält der Initiator die Fahrtanteile aller zahlenden
> Mitfahrenden automatisch ausgezahlt, frühestens 48 Stunden nach Abfahrt, bei
> Fahrten mit Abrechnung nach Beleg die Endanteile nach § 5 und erst nach
> Prüfung des Belegs. Meldet ein Nutzer bis dahin, dass die Fahrt nicht
> stattgefunden hat, wird die Auszahlung bis zur Klärung ausgesetzt (§ 6).
>
> Lädt der Initiator innerhalb von 72 Stunden nach Abfahrt keinen Beleg hoch,
> bleibt das Geld der Mitfahrenden zunächst bei TaxiTeilen. Ein später
> hochgeladener Beleg wird höchstens bis zum Richtpreis berücksichtigt. Liegt
> fünf Tage nach Ablauf dieser Frist (oder nach der Angabe des Initiators,
> keinen Beleg zu haben) weder ein Beleg noch eine Entscheidung von TaxiTeilen
> vor, wird ohne Beleg abgerechnet: Verteilt wird dann der niedrigste
> glaubwürdige Fahrpreis dieser Strecke in dieser Richtung, bei einem zweiten
> Fall desselben Initiators innerhalb von 180 Tagen 80 % davon. Das gilt nur,
> wenn mindestens ein Mitfahrender bestätigt hat, dass die Fahrt stattfand.
> Andernfalls wird die Fahrt aufgelöst, und alle Mitfahrenden erhalten ihre
> Zahlung vollständig zurück. Für gefälschte Belege gilt § 8.
>
> Wer eine Fahrt als neuer Initiator übernimmt (§ 6), übernimmt auch diese
> Pflichten.

### § 5 Richtpreis, Puffer, Abrechnung nach Beleg, Servicegebühr (neu gefasst)

> (1) **Richtpreis.** Jede Strecke hat je Fahrtrichtung einen von TaxiTeilen
> festgelegten Richtpreis. Er entspricht einem realistischen Taxipreis für die
> Fahrt zwischen Flughafen und Stadtmitte am Tag mit einem Taxi. Für Fahrten
> mit 5 bis 8 Plätzen gilt ein Richtpreis für Großraumtaxis. Richtpreis,
> Anzahl der angebotenen Plätze, Servicegebühr und Puffer werden beim Anlegen
> der Fahrt festgelegt und ändern sich danach nicht.
>
> (2) **Zahlung bei der Buchung.** Bei der Buchung wird pro Person einmal
> abgebucht: der Anteil am Richtpreis (Richtpreis geteilt durch die Anzahl der
> angebotenen Plätze), 15 % Servicegebühr auf diesen Anteil und ein Puffer. Der
> Puffer ist so bemessen, dass der abgebuchte Betrag dem Endbetrag bei einem
> Taxipreis von Richtpreis plus 10 % entspricht. Der Endbetrag ist nie höher als
> der bei der Buchung abgebuchte Betrag; eine zweite Abbuchung gibt es nicht.
>
> (3) **Abrechnung.** Nach der Fahrt wird der Fahrpreis laut Taxibeleg
> abgerechnet. Nicht verteilt werden Trinkgeld und Teile der Fahrt, die nur für
> den Initiator gefahren wurden (zum Beispiel ein eigener Umweg oder Halt).
> Verteilt wird höchstens der Richtpreis plus 10 %. Der verteilte Betrag wird
> gleichmäßig auf alle angebotenen Plätze aufgeteilt, einschließlich der Plätze
> des Initiators und nicht belegter Plätze. Jeder Mitfahrende zahlt am Ende
> seinen Endanteil (verteilter Betrag geteilt durch die angebotenen Plätze, je
> gebuchter Person) zuzüglich 15 % Servicegebühr auf diesen Endanteil. Fährt
> die Gruppe in zwei Taxis, werden beide Belege zusammengerechnet; es gilt
> dieselbe Obergrenze.
>
> (4) **Erstattung.** Die Differenz zwischen dem abgebuchten Betrag und dem
> Endbetrag erstattet TaxiTeilen automatisch auf das verwendete Zahlungsmittel.
> TaxiTeilen veranlasst die Erstattung, sobald der Betrag feststeht, frühestens
> 48 Stunden nach Abfahrt und 48 Stunden nachdem die Mitfahrenden über den Beleg
> informiert wurden, in der Regel 2 bis 3 Tage nach der Fahrt. Bis zur Gutschrift
> können je nach Bank 5 bis 10 Werktage vergehen.
>
> (5) **Was der Initiator erhält und trägt.** Der Initiator erhält die
> Endanteile der zahlenden Mitfahrenden, insgesamt höchstens die Endanteile der
> Plätze, die nicht seine eigenen sind. Den Teil des Fahrpreises über Richtpreis
> plus 10 %, das Trinkgeld und Strecken nur für sich selbst trägt der Initiator.
> Die Servicegebühr verbleibt bei TaxiTeilen.
>
> (6) **Prüfung und Anpassung.** TaxiTeilen prüft den Beleg vor der Abrechnung
> und kann den abzurechnenden Betrag nach billigem Ermessen (§ 315 BGB) anpassen,
> und zwar nur aus diesen Gründen: Der auf dem Beleg gedruckte Betrag weicht vom
> angegebenen Betrag ab; im Betrag ist Trinkgeld enthalten; ein Teil der Strecke
> wurde nur für den Initiator gefahren; der Beleg wurde schon für eine andere
> Fahrt verwendet; es liegt ein offensichtlicher Tippfehler vor; bei einer
> handschriftlichen oder nur gestempelten Quittung, die kein Mitfahrender
> bestätigt hat, höchstens der übliche Fahrpreis der Strecke (Median der
> geprüften Belege). Liegt der Beleg über der Obergrenze, wird bis zur
> Obergrenze abgerechnet. Einen unleserlichen Beleg schätzt TaxiTeilen nicht,
> sondern bittet den Initiator um ein neues Foto.
>
> (7) **Ohne Beleg** wird nach § 4 abgerechnet.
>
> (8) **Neubuchung nach Stornierung.** Wird ein Platz, für den nach § 6 keine
> Rückerstattung erfolgt, erneut gebucht, erhält der Stornierende seinen
> Endanteil zurück; die Servicegebühr verbleibt bei TaxiTeilen. Bei mehreren
> solchen Stornierungen wird die früheste zuerst berücksichtigt.
>
> **Beispiel:** Richtpreis 150 €, 4 Plätze, der Initiator belegt einen Platz,
> drei Mitfahrende mit je einer Person. Bei der Buchung werden je
> Mitfahrendem **47,44 €** abgebucht (37,50 € Anteil, 5,63 € Servicegebühr,
> 4,31 € Puffer). Kostet das Taxi den Richtpreis, beträgt der Endbetrag
> 43,13 €, und 4,31 € werden erstattet. Kostet es laut Beleg 120 €, beträgt der
> Endbetrag 34,50 € (30,00 € Anteil, 4,50 € Servicegebühr), und 12,94 € werden
> erstattet; der Initiator erhält 90,00 €. Kostet es 163 €, beträgt der
> Endbetrag 46,86 €, und 0,58 € werden erstattet. Ab 165 € (Richtpreis plus 10 %)
> bleibt es bei 47,44 €; den Rest trägt der Initiator.
>
> (9) Die Zahlung erfolgt über Stripe (Karte, Apple Pay, Google Pay). Die
> Beträge werden bis zur Abrechnung treuhänderisch auf dem Stripe-Konto der
> Plattform gehalten. TaxiTeilen ist kein Zahlungsdienstleister im Sinne des
> Zahlungsdiensteaufsichtsgesetzes (ZAG), da die Zahlungsabwicklung
> ausschließlich durch Stripe als lizenziertem Zahlungsdienstleister erfolgt.

Wandert nach § 5a (gilt dort unverändert für Fahrten mit festem Sitzpreis):
der heutige § 5 mit Beispiel, insbesondere „Einen Platz, der frei bleibt,
trägt der Initiator. Die Anteile der Mitfahrenden richten sich immer nach dem
Festpreis und ändern sich nicht, wenn der Fahrer einen anderen Betrag
verlangt. Wo mit dem Taxiunternehmen ein Festpreis vereinbart werden kann,
vereinbart der Initiator ihn bei der Bestellung. Verlangt der Fahrer mehr als
den Festpreis, trägt der Initiator die Differenz."

### § 5a Fahrten mit festem Sitzpreis (neu, enthält den heutigen § 5)

> Für Fahrten, die vor dem [STICHTAG] angelegt wurden, und für Fahrten, die auf
> der Fahrtseite als Fahrt mit festem Sitzpreis gekennzeichnet sind, gilt:
> Jede Strecke hat einen von TaxiTeilen festgelegten festen Preis. Der Anteil
> pro Platz ergibt sich aus diesem Preis geteilt durch die Anzahl der
> angebotenen Plätze und wird bei Erstellung der Fahrt fixiert. Mitfahrende
> zahlen ihren Anteil zuzüglich einer Servicegebühr von 15 % auf den Anteil. Der
> Initiator erhält den vollen Anteil; die Servicegebühr verbleibt bei
> TaxiTeilen. Der Anteil pro Platz richtet sich nach den angebotenen Plätzen,
> nicht nach der tatsächlichen Belegung. Einen Platz, der frei bleibt, trägt
> der Initiator. Die Anteile der Mitfahrenden richten sich immer nach dem
> festen Preis und ändern sich nicht, wenn der Fahrer einen anderen Betrag
> verlangt. Wo mit dem Taxiunternehmen ein Festpreis vereinbart werden kann,
> vereinbart der Initiator ihn bei der Bestellung. Verlangt der Fahrer mehr
> als den festen Preis, trägt der Initiator die Differenz. § 5 Abs. 9 gilt
> entsprechend. [Beispiel aus dem heutigen § 5 übernehmen.]

Nur aufnehmen, wenn der Inhaber die Neubuchungs-Regel für Festpreis-Fahrten
einschaltet (`fixed_resale_cap_enabled`, siehe `docs/settlement.md`):

> Wird ein Platz, für den nach § 6 keine Rückerstattung erfolgt, erneut
> gebucht, erhält der Stornierende den vollen Betrag zurück (Anteil und
> Servicegebühr).

### § 6 Stornierung und Rücktritt

Tabelle neu (Spalte „Folge"):

| Fall | Folge |
|---|---|
| Mitfahrender storniert mindestens 24 Stunden vor Abfahrt | Kostenfrei; vollständige Rückerstattung (Anteil, Servicegebühr und, bei Abrechnung nach Beleg, Puffer) |
| Mitfahrender storniert weniger als 24 Stunden vor Abfahrt oder erscheint nicht | Keine Rückerstattung des Anteils. Bei Abrechnung nach Beleg wird der Platz wie ein mitfahrender Platz nach dem Beleg abgerechnet (§ 5): Endanteil an den Initiator, Servicegebühr an TaxiTeilen, Puffer und Differenz zurück. Wird ein stornierter Platz neu gebucht, wird der Endanteil erstattet (§ 5 Abs. 8). Bei festem Sitzpreis: der Anteil wird dem Initiator ausgezahlt, die Servicegebühr verbleibt bei TaxiTeilen |
| Initiator sagt mindestens 24 Stunden vor Abfahrt ab | Mitfahrende können die Fahrt als neuer Initiator übernehmen; andernfalls wird die Fahrt aufgelöst und alle Zahlungen werden vollständig erstattet (einschließlich Puffer) |
| Initiator sagt weniger als 24 Stunden vor Abfahrt ab oder erscheint nicht | Vollständige Rückerstattung an alle Mitfahrenden (einschließlich Puffer); Verwarnung des Initiators (drei Verwarnungen führen zur Kontosperrung) |

Absatz unter der Tabelle neu:

> Fahrten ohne zahlende Mitfahrende kann der Initiator jederzeit kostenfrei
> absagen. Meldet ein Nutzer ein Problem mit der Fahrt (zum Beispiel, dass sie
> nicht stattgefunden hat), wird die Auszahlung bis zur Klärung durch
> TaxiTeilen ausgesetzt. Das ist bei Fahrten mit Abrechnung nach Beleg möglich,
> bis die Abrechnung begonnen hat, bei Fahrten mit festem Sitzpreis innerhalb
> von 48 Stunden nach Abfahrt. Wird eine Fahrt aufgelöst, erhalten alle
> Mitfahrenden ihre Zahlung vollständig zurück, auch einbehaltene Beträge.

### § 6a Beleg, Meldungen und Prüfung (neu)

> (1) Mitfahrende, die bei Abfahrt dabei waren, sehen den Beleg in der App und
> werden gefragt, ob er zu ihrer Fahrt passt. Andere zahlende Mitfahrende
> erhalten die Beträge und auf Nachfrage den Beleg.
>
> (2) Bis zum Ende der Meldefrist kann jeder zahlende Mitfahrende ein Problem mit
> dem Beleg melden. Die Frist beträgt mindestens 48 Stunden ab der
> Benachrichtigung über den Beleg und endet nie früher als 48 Stunden nach
> Abfahrt. Bis zur Entscheidung wird nicht abgerechnet. Der Initiator kann zu
> einer Meldung Stellung nehmen. Erhöht TaxiTeilen den abzurechnenden Betrag,
> beginnt die Frist neu.
>
> (3) Die Frist steuert nur die automatische Abrechnung. Meldungen innerhalb von
> 30 Tagen nach der Abrechnung prüft TaxiTeilen weiterhin. Ergibt sich, dass
> ein Mitfahrender zu viel gezahlt hat, erstattet TaxiTeilen die Differenz und
> macht sie gegenüber dem Initiator geltend (§ 8).
>
> (4) Lehnt TaxiTeilen innerhalb von 180 Tagen zwei Meldungen desselben Nutzers
> als unberechtigt ab, kann dieser für 180 Tage keine weiteren Meldungen zu
> Belegen abgeben. Probleme mit der Fahrt selbst (§ 6) kann er weiter melden
> oder TaxiTeilen unter [SUPPORT-ADRESSE] schreiben.
>
> (5) Auffällige Belege prüft ein Mitarbeiter von TaxiTeilen. Zwei Fälle
> entscheidet ein festes Regelwerk ohne vorherige Prüfung durch einen
> Mitarbeiter: die Abrechnung bis zur Obergrenze, wenn ein sonst unauffälliger
> Beleg über Richtpreis plus 10 % liegt, und die Abrechnung ohne Beleg nach § 4.
> Künftig kann TaxiTeilen weitere Belege automatisiert prüfen. Jeder Betroffene
> kann verlangen, dass ein Mitarbeiter eine automatisierte Entscheidung
> überprüft; dazu genügt eine E-Mail an [SUPPORT-ADRESSE].

### § 7 Haftungsausschluss

- Listenpunkt „Abweichungen des tatsächlichen Fahrpreises vom Festpreis" wird
  zu: „bei Fahrten mit festem Sitzpreis: Abweichungen des tatsächlichen
  Fahrpreises vom festen Preis (§ 5a)".
- Neuer Satz nach der Liste: „Bei Fahrten mit Abrechnung nach Beleg trägt den
  Teil des Fahrpreises über Richtpreis plus 10 % der Initiator (§ 5 Abs. 5);
  TaxiTeilen übernimmt ihn nicht."

### § 8 Nutzerverhalten

Neuer Absatz:

> Ein manipulierter, erfundener oder für eine andere Fahrt verwendeter Beleg ist
> ein schwerwiegender Verstoß. TaxiTeilen sperrt das Konto sofort, erstattet
> den Mitfahrenden zu viel gezahlte Beträge und behält sich Ansprüche gegen den
> Initiator vor. Diese Ansprüche kann TaxiTeilen mit künftigen Auszahlungen an
> den Initiator verrechnen. Offene Fahrten des gesperrten Initiators können
> Mitfahrende übernehmen (§ 6); sonst werden sie aufgelöst und alle Zahlungen
> vollständig erstattet.

### § 9 Änderungen der AGB

Neu:

> TaxiTeilen informiert Nutzer über wesentliche AGB-Änderungen per E-Mail mit
> 30 Tagen Vorlauf. Änderungen der Preis- und Abrechnungsregeln (§§ 5, 5a, 6
> und 6a) gelten für einen Nutzer nur, wenn er ihnen ausdrücklich zustimmt, zum
> Beispiel per Klick in der App. Ohne Zustimmung kann er keine Fahrten nach den
> neuen Regeln anlegen, buchen oder übernehmen; Fahrten nach den bisherigen
> Regeln bleiben davon unberührt. [Für andere Änderungen: siehe Frage 5.]

### Übergangsregel (neu, am Ende oder in § 10)

> Fahrten, die vor dem [STICHTAG] angelegt wurden, werden nach den bisherigen
> Regeln (fester Sitzpreis, § 5a) abgerechnet. Auf jeder Fahrtseite steht, nach
> welchen Regeln die Fahrt abgerechnet wird.

„Zuletzt aktualisiert" und „Stand" auf den Tag der Veröffentlichung setzen.

## 4. Fragen an den Anwalt

1. **Preisangabe (PAngV § 3, Gesamtpreis).** Geplant ist (Entscheidung des
   Inhabers): „Heute zahlst du 47,44 €" als größte Zahl, direkt darunter
   „Voraussichtlich zahlst du am Ende 43,13 €, wenn das Taxi den Richtpreis
   von 150,00 € kostet", dazu eine Aufschlüsselung und eine Beispieltabelle
   (Anhang). Ist das so zulässig, und darf der Puffer als Teil des Gesamtpreises
   ausgewiesen werden? Die genaue Gestaltung (Buchungskarte, Fahrtkarte in der
   Suche, Checkout) wird vor dem Einschalten zur Freigabe vorgelegt.
2. **§ 315 BGB:** Reichen die objektiven Gründe in § 5 Abs. 6 als Grenze für
   Anpassungen durch TaxiTeilen, auch die Regel für unbestätigte
   handschriftliche Quittungen (Median der geprüften Belege)?
3. **Neubuchung und § 309 Nr. 5 b BGB:** Bei Neubuchung bekommt der Stornierende
   seinen Anteil zurück, die Servicegebühr bleibt. Reicht das, oder braucht es
   einen ausdrücklichen Hinweis auf den Nachweis eines geringeren Schadens?
4. **Automatisierte Entscheidungen (Art. 22 DSGVO):** Die Abrechnung bis zur
   Obergrenze (sonst unauffälliger Beleg über Richtpreis + 10 %) und die
   Abrechnung ohne Beleg nach 5 Tagen entscheidet eine Regel ohne vorherige
   menschliche Prüfung. Reichen § 6a Abs. 5 und der Hinweis in der
   Datenschutzerklärung (Entwurf `docs/drafts/datenschutz-belege.md`)?
5. **§ 9 Zustimmungsfiktion allgemein:** Sollen auch andere Änderungen künftig
   nur mit aktiver Zustimmung gelten?
6. **Treuhand und ZAG:** Ändert der Puffer (abgebucht, nach der Fahrt teilweise
   erstattet) etwas an der Einordnung in § 5 Abs. 9?
7. **Pflichten und Folgen für den Initiator** (§ 4, § 8): zulässig, auch die
   Verrechnung von Ansprüchen mit künftigen Auszahlungen und die Abrechnung
   ohne Beleg mit dem niedrigsten Fahrpreis?
8. **Zwei Modelle nebeneinander:** Passen § 5a und die Übergangsregel, wenn der
   Betreiber die Beleg-Abrechnung später für neue Fahrten wieder ausschaltet?
9. **Mitfahrende sehen den Beleg** (§ 6a Abs. 1). Er kann Daten Dritter
   enthalten (Taxiunternehmen, Fahrername oder -nummer, Adressen). Die App
   bittet den Initiator, Adressen, Kartennummer und Fahrernamen abzudecken.
   Reicht das zusammen mit der Datenschutzerklärung?

## 5. Anhang: Texte in der App, die mit geprüft werden sollten

Beispiel Richtpreis 150 €, 4 Plätze, 1 Person (die App rechnet mit dem
Richtpreis der jeweiligen Fahrt).

**Buchungskarte** (größte Zahl zuerst):

```
Heute zahlst du                                    47,44 €
inkl. 4,31 € Puffer, der nach der Fahrt zurückkommt, soweit er nicht gebraucht wird
Voraussichtlich zahlst du am Ende                  43,13 €
wenn das Taxi den Richtpreis von 150,00 € kostet
Fahrtanteil (150,00 € ÷ 4 Plätze)                  37,50 €
Servicegebühr 15 %                                  5,63 €
Puffer 10 %                                         4,31 €
So rechnen wir ab (1 Person):
Taxi kostet 120 €        du zahlst 34,50 €, 12,94 € kommen zurück
Taxi kostet 150 €        du zahlst 43,13 €, 4,31 € kommen zurück
Taxi kostet ab 165 €     du zahlst 47,44 €, nichts kommt zurück. Mehr zahlst du nie.
Die Erstattung veranlassen wir meist 2 bis 3 Tage nach der Fahrt. Auf deiner
Karte siehst du sie nach 5 bis 10 Werktagen.
```

Knopf: „47,44 € bezahlen". Fahrtkarte in der Suche: „47,44 € inkl. Puffer",
darunter „voraussichtlich 43,13 €".

**Stripe Checkout** (zwei Posten, Text über dem Bezahlknopf, Pflicht-Checkbox):

- Posten 1: „TaxiTeilen: {Strecke}", 43,13 €, „Fahrtanteil am Richtpreis für
  1 Person und 15 % Servicegebühr." plus Storno-Hinweis.
- Posten 2: „Puffer, kommt nach der Fahrt zurück, soweit nicht gebraucht",
  4,31 €, „Abgerechnet wird nach dem echten Taxibeleg. Was vom Puffer nicht
  gebraucht wird, erstatten wir automatisch."
- Über dem Bezahlknopf: „Heute zahlst du 47,44 €. Darin sind 4,31 € Puffer.
  Nach der Fahrt rechnen wir mit dem Taxibeleg ab und erstatten automatisch,
  was du nicht brauchst. Kostet das Taxi den Richtpreis, zahlst du am Ende
  43,13 €."
- Checkbox: „Ich akzeptiere die AGB, insbesondere § 5 (Abrechnung nach Beleg)."

**Fahrt anlegen** (Initiator): „Richtpreis Kiel → Hamburg Airport: 160,00 €.
Anteil pro Platz: 40,00 €. So läuft die Abrechnung: Lass dir im Taxi eine
Quittung vom Taxameter geben und fotografiere sie direkt nach der Fahrt in der
App. Wir verteilen den echten Preis auf alle Plätze. Bis 10 % über dem
Richtpreis (hier 176,00 €) tragen die Mitfahrer ihren Teil mit. Darüber trägst
du den Rest selbst. Tipp: Lass dir bei der Bestellung einen Festpreis nennen und
trag ihn ein." Pflicht-Checkbox (auch beim Übernehmen): „Ich lasse mir eine
Taxameter-Quittung geben und lade sie nach der Fahrt hoch."

**Storno-Hinweis bei Beleg-Fahrten** (weniger als 24 Stunden vor Abfahrt):
„Stornierst du jetzt, zahlst du deinen Anteil nach dem Taxibeleg plus Gebühr.
Den Puffer und was nicht gebraucht wird, bekommst du zurück. Wird dein Platz
neu gebucht, bekommst du auch deinen Anteil zurück."

## 6. Textvorschlag: Mitteilung an alle Nutzer (mindestens 30 Tage vorher)

Betreff: „Neue AGB ab [STICHTAG]: Abrechnung nach dem echten Taxipreis"

> Hallo {Vorname},
>
> ab dem [STICHTAG] rechnen wir neue Fahrten bei TaxiTeilen anders ab: nach dem
> echten Taxipreis statt nach einem festen Preis.
>
> So funktioniert es: Jede Strecke hat einen Richtpreis, also einen
> realistischen Taxipreis. Bei der Buchung zahlst du deinen Anteil daran,
> 15 % Servicegebühr und einen Puffer von 10 %. Nach der Fahrt lädt der
> Initiator den Taxibeleg hoch, und wir verteilen den echten Preis gleichmäßig
> auf alle Plätze. Was du nicht brauchst, erstatten wir automatisch. Mehr als
> bei der Buchung zahlst du nie.
>
> Wenn du eine Fahrt anbietest: Lass dir im Taxi eine Quittung vom Taxameter
> geben und lade sie innerhalb von 72 Stunden in der App hoch. Ausgezahlt wird
> nach der Prüfung des Belegs.
>
> Fahrten, die vor dem [STICHTAG] angelegt wurden, laufen nach den bisherigen
> Regeln weiter. Die neuen AGB findest du hier: [LINK]. Beim nächsten Anlegen
> oder Buchen einer Fahrt bitten wir dich, sie zu bestätigen.
>
> Fragen? Schreib uns an [SUPPORT-ADRESSE].
>
> Dein TaxiTeilen-Team

Technisch gibt es für diese Mitteilung noch keine Vorlage und keinen
Versandweg an alle Nutzer (offener Punkt in `docs/settlement.md`).
