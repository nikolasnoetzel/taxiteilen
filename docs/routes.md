# Strecken & Preise

Die Preise pro Strecke sind **von uns gesetzt** (Tabelle `routes`, Spalte
`fixed_price_cents`) und gelten für das ganze Taxi und **beide Richtungen**
(`ride_groups.direction`: `to_hub` / `from_hub`). Die TaxiTeilen-Gebühr von
15 % kommt separat auf den Anteil der Mitfahrer.

Ändern: per neuer Migration (Vorlage:
`supabase/migrations/20261212160000_route_prices_official.sql`) und diese Datei
nachziehen. Bereits erstellte Fahrten behalten ihren eingefrorenen Sitzpreis.
Danach den Seiten-Snapshot aktualisieren: `node scripts/snapshot.mjs`, bauen
(`npm run build`) und `npm run check:content` laufen lassen (prüft u. a., dass
jeder Preis auf den SEO-Seiten aus Snapshot + `src/lib/pricing.ts` stammt).
Liegt ein Preis wieder über einem amtlichen Wert, die Strecke in
`PRICE_DECISION_PENDING` (`src/content/gate.ts`) eintragen: Die Seite bleibt
dann noindex, bis entschieden ist.

Stand: **12.12.2026**. Alle 28 Preise wurden an amtliche bzw. veröffentlichte
Taxipreise angepasst (Entscheidung Inhaber); jede Strecke wurde von einem
zweiten Prüfer unabhängig nachgerechnet. Ausnahme nach Vorgabe des Inhabers:
Hamburg ↔ Kiel = 150 €.

## Preismodell (Stand 17.12.2026)

Mit dem Schalter `settlement_config.receipt_model_enabled = true` ist die
**Abrechnung nach Taxibeleg das einzige Modell für neue Fahrten** (Entscheidung
Inhaber 17.12.2026; der Schalter steht in der Migration auf `false`, der
Inhaber legt ihn um). Mitfahrer sehen auf der App und auf den öffentlichen
Seiten den **Richtpreis je Richtung** (`routes.richtpreis_to_hub_cents`,
`routes.richtpreis_from_hub_cents`, dazu Großraum-Zuschlag), eine
**Preisspanne** aus `fare_low`/`fare_high` und zahlen heute Richtpreis-Anteil +
15 % Gebühr + **20 % Puffer**. Abgerechnet wird der echte Preis laut Beleg, zu
gleichen Teilen auf alle Plätze, auch den des Initiators. Was vom Puffer nicht
gebraucht wird, kommt zurück; kostet das Taxi mehr als Richtpreis + 20 %, zahlen
alle den Mehrbetrag zu gleichen Teilen nach (Nachbelastung, verteilt höchstens
das 1,5-fache des Richtpreises). Kiel: Richtpreis 160 € zum Flughafen und 210 €
vom Flughafen; zu viert heute 55,20 €, voraussichtlich 46,00 €, höchstens
69,00 €. Werte je Strecke und Einschalten: `docs/settlement.md`.

`fixed_price_cents` (Tabelle unten, Regel im nächsten Abschnitt) gilt nur noch
für **bestehende Fahrten mit festem Sitzpreis** und als Rückfallwert des
Richtpreises. Die öffentlichen Seiten nennen ihn nicht mehr als unseren Preis;
„Festpreis“ steht dort nur noch für amtliche Taxitarife oder einen mit der
Zentrale vereinbarten Preis (`npm run check:content` prüft das).

## So legen wir den Preis fest

Der Initiator bucht und bezahlt das Taxi und bekommt von den Mitfahrern ihren Anteil zurück. Er darf dabei **nie Gewinn machen**, sonst würde er rechtlich zum gewerblichen Personenbeförderer. Der Festpreis darf deshalb nicht über dem liegen, was das Taxi für eine normale Fahrt Flughafen ↔ Stadtmitte (Hauptbahnhof) wirklich kostet. Er soll aber auch nicht weit darunter liegen, sonst zahlt der Initiator drauf.

Wir gehen pro Route diese Stufen der Reihe nach durch und nehmen die erste, für die es eine Quelle gibt:

1. **Amtlicher Festpreis** der Stadt oder des Landkreises für genau diese Strecke (z. B. München Flughafen ↔ Zone Hauptbahnhof 96 €). Wird exakt übernommen.
2. **Amtlicher Richtwert** der Stadt, des Flughafens oder der Tarifbehörde für diese Strecke (z. B. berlin.de: Alexanderplatz → BER ca. 58 €). Bei einer Spanne gilt der untere Wert für die Stadtmitte.
3. **Veröffentlichter Festpreis einer etablierten örtlichen Taxizentrale** (z. B. Funktaxizentrale Mainz, Wiesbadener Taxi-Zentrale). Es zählt der niedrigste glaubwürdige Preis.
4. **Eigene Berechnung aus der amtlichen Taxitarifordnung** des Startorts (vom Flughafen: Tarif am Flughafen; zum Flughafen: Tarif der Stadt). Grundpreis + Kilometerpreise für die gemessene Straßenstrecke + realistische Wartezeit im Verkehr + Pflichtzuschläge (Flughafen, Gepäck), Tagtarif. Wir rechnen beide Richtungen und nehmen die **günstigere**.

Werte aus Stufe 2 bis 4 werden auf **volle 5 € abgerundet**. Amtliche Festpreise aus Stufe 1 bleiben exakt.

Zwei Sicherungen gelten immer:
- Der Preis liegt **nie über dem niedrigsten glaubwürdigen echten Fahrpreis** – auch nicht über dem Taxameterpreis der günstigeren Richtung. Darum liegt z. B. Duisburg bei 60 € statt beim Flughafen-Richtwert 70 €, und Oldenburg bei 120 € statt beim Zentralen-Festpreis 135 €.
- Liegt der realistische Wert genau auf einer 5-€-Kante und würde eine zügige Fahrt ohne Stau darunter bleiben, nehmen wir die niedrigere Stufe (Landshut, Leipzig).

Nicht als Beleg zählen: Uber/Bolt-Preise (Mietwagen, kein Taxi), Transferdienste mit Preis pro Person und Online-Taxirechner (nur schwacher Gegencheck). Für Apps haben wir keine Konten angelegt.

Ausnahme: **Hamburg ↔ Kiel = 150 €** nach Vorgabe des Inhabers (bekannte Angebote 149-150 €; Kieler Taxiunternehmen veröffentlichen 149-159 €, alle Tarifwerte liegen höher).

Strecke und Fahrzeit haben wir per Routenplaner (OSRM, Valhalla) zwischen Terminal und Hauptbahnhof nachgemessen. Bei mehr als 15 % Abweichung schlagen wir neue Werte vor.

## 13 Flughäfen, 28 Strecken

| Route | bisher | neu | Grundlage | Quelle (Stand) |
|---|---|---|---|---|
| Flughafen München ↔ München | 110 € | **96 €** | Amtlicher Festpreis | https://stadt.muenchen.de/rathaus/stadtrecht/vorschrift/410/version8/0.html (TTO München i.d.F. 19.05.2026 (gültig seit 01.07.2026); FSTTO Freising 05.06.2026) |
| Flughafen München ↔ Landshut | 110 € | **85 €** | Berechnet aus amtlichem Tarif | https://landshut.de/sites/default/files/filemanager/Benutzerdaten/La55/Gewerbe%20und%20Industrie/Taxitarifordnung-TTO.pdf (TTO Stadt Landshut 22.08.2022 (weiter aktuell lt. landshut.de/LMG, geprüft 12.12.2026); FSTTO Freising 05.06.2026) |
| Flughafen München ↔ Augsburg | 220 € | **180 €** | Berechnet aus amtlichem Tarif | https://www.augsburg.de/fileadmin/user_upload/buergerservice_rathaus/rathaus/stadtrecht/pdf/32/3221.pdf (TTO Augsburg 31.10.2024, in Kraft 20.01.2025 (geprüft 12.12.2026)) |
| Flughafen Nürnberg ↔ Nürnberg | 35 € | **25 €** | Amtlicher/Flughafen-Richtwert | https://tourismus.nuernberg.de/en/information/arrival-/-public-transport/by-plane/ (Tourismus-Seite abgerufen 12.12.2026; Taxi-Zentrale 'Tarif gültig ab 01.06.2026') |
| Flughafen Nürnberg ↔ Erlangen | 55 € | **45 €** | Berechnet aus amtlichem Tarif | https://www.nuernberg.de/imperia/md/zentral/dokumente/stadtrecht/320_801.pdf (TTO Nürnberg 84. Nachtrag (gültig ab 01.06.2026); TTO Erlangen i.d.F. 26.11.2026, in Kraft 21.12.2026) |
| Flughafen Frankfurt ↔ Frankfurt | 50 € | **35 €** | Berechnet aus amtlichem Tarif | https://www.frankfurt-main.ihk.de/branchenthemen/verkehr-logistik/verkehr-logistik-aktuell/festpreis-bei-taxis-in-frankfurt-eingefuehrt-6420100 (Taxentarif Frankfurt, in Kraft 18.12.2024 (Änderung 14.01.2025); Schwäbische Zeitung 06.08.2026) |
| Flughafen Frankfurt ↔ Darmstadt | 80 € | **65 €** | Berechnet aus amtlichem Tarif | https://www.darmstadt.de/fileadmin/Dateistruktur2024/04_RATHAUS/04_Stadtrecht-Satzungen/Alphabetisches_Sachregister/300_bis_399/321.pdf (Taxitarif Darmstadt in Kraft 02.09.2022; Taxentarif Frankfurt 18.12.2024) |
| Flughafen Frankfurt ↔ Mainz | 85 € | **60 €** | Festpreis Taxizentrale | https://www.taxi-mainz.de/taxitarife/ (taxi-mainz.de Stand 12.11.2026; Mainzer Tarif in Kraft 01.10.2022) |
| Flughafen Frankfurt ↔ Wiesbaden | 80 € | **50 €** | Festpreis Taxizentrale | https://www.taxiwiesbaden.de/flughafentransfer/ (taxiwiesbaden.de Stand 13.05.2026) |
| Flughafen Stuttgart ↔ Stuttgart | 55 € | **40 €** | Berechnet aus amtlichem Tarif | https://www.stuttgart.de/medien/ibs/1-15.pdf (RVO Stuttgart 1/15 vom 01.10.2022 (weiter aktuell lt. Taxi-Auto-Zentrale, 12.12.2026)) |
| Flughafen Stuttgart ↔ Tübingen | 100 € | **90 €** | Berechnet aus amtlichem Tarif | https://www.stuttgart.de/medien/ibs/1-15.pdf (RVO Stuttgart 01.10.2022; RVO Lkr. Tübingen in Kraft 01.11.2026) |
| Flughafen Köln/Bonn ↔ Köln | 65 € | **50 €** | Berechnet aus amtlichem Tarif | https://www.stadt-koeln.de/mediaasset/content/satzungen/koelner-taxitarif_02-04-2026.pdf (Kölner Taxitarif 9. ÄndVO 02.04.2026, in Kraft 01.06.2026 (ab 01.03.2027 5,00 €/3,00 €/km)) |
| Flughafen Köln/Bonn ↔ Bonn | 90 € | **65 €** | Berechnet aus amtlichem Tarif | https://www.taxibonn.de/tarif.html (Bonner Taxitarif gültig seit 09.10.2026 (Taxi Bonn eG); Kölner Tarif 01.06.2026) |
| Flughafen Düsseldorf ↔ Düsseldorf | 40 € | **30 €** | Amtlicher/Flughafen-Richtwert | https://www.dus.com/de-de/anreisen/taxi (dus.com abgerufen 12.12.2026; Taxentarifordnung Düsseldorf in Kraft 01.05.2025) |
| Flughafen Düsseldorf ↔ Duisburg | 80 € | **60 €** | Berechnet aus amtlichem Tarif | https://taxidu.de/taxi-preis-rechner/ (Duisburger Tarif in Kraft 21.11.2022 (IHK NRW Nov. 2025, Taxi DU 12.12.2026); Düsseldorfer Tarif 01.05.2025) |
| Flughafen Düsseldorf ↔ Essen | 90 € | **80 €** | Amtlicher/Flughafen-Richtwert | https://www.dus.com/de-de/anreisen/taxi (dus.com abgerufen 12.12.2026; Essener Taxitarif Beträge seit 01.01.2026) |
| Flughafen Dortmund ↔ Dortmund | 40 € | **35 €** | Amtlicher/Flughafen-Richtwert | https://www.dortmund-airport.com/de/taxi-und-transfer (Flughafenseite 'Stand Februar 2024'; Taxitarif Dortmund 09.07.2026, in Kraft 01.09.2026) |
| Flughafen Hamburg ↔ Hamburg | 45 € | **35 €** | Berechnet aus amtlichem Tarif | https://www.hamburg.de/resource/blob/1012264/a78519b486f2ab00dfe2b72411cbe683/taxi-taxenordnung-download-02-2025-data.pdf (Taxenordnung gültig ab 01.02.2025; Festpreis-VO HmbGVBl. 34/2025 (läuft 31.01.2027 aus)) |
| Flughafen Hamburg ↔ Kiel | 170 € | **150 €** | Vorgabe Inhaber | https://taxiunternehmen-luqman-ressul.sumupstore.com/produkt/kiel-nach-hamburg-flughafen (Owner-Vorgabe 12.12.2026; Kieler Angebote nur als Suchtreffer (kieltaxi.com geparkt, sumupstore 403)) |
| Flughafen Hamburg ↔ Lübeck | 180 € | **150 €** | Berechnet aus amtlichem Tarif | https://www.hamburg.de/resource/blob/1012264/a78519b486f2ab00dfe2b72411cbe683/taxi-taxenordnung-download-02-2025-data.pdf (Taxenordnung Hamburg gültig ab 01.02.2025; Lübecker VO i.d.F. 01.09.2022) |
| Flughafen Bremen ↔ Bremen | 25 € | **18 €** | Flughafen-Richtwert (Ausnahme: unter dem gesetzlichen Mindestfahrpreis von 18,85 €) | https://www.bremen-airport.com/am-flughafen/anreise-parken/anreise (Airport-Seite abgerufen 12.12.2026; Bremer Taxentarif gültig ab 01.11.2026 (Taxameter unverändert seit 01.02.2025)) |
| Flughafen Bremen ↔ Oldenburg | 150 € | **120 €** | Berechnet aus amtlichem Tarif | https://www.taxi-ruf-bremen.de/fileadmin/user_upload/Taxi-Tarifordnung_01.11.2026.pdf (Bremer Taxentarif gültig ab 01.11.2026; Festpreisverzeichnis Taxi-Ruf abgerufen 12.12.2026) |
| Flughafen Hannover ↔ Hannover | 50 € | **40 €** | Berechnet aus amtlichem Tarif | https://www.hannover.de/content/download/1047075/file/VO+Bef%C3%B6rderungsentgelte+TaxiTarif_26-06-2025-INTRANET.pdf (TaxiTarif Hannover in Kraft 01.08.2025; Region 10. ÄndVO 09.07.2025) |
| Flughafen BER ↔ Berlin | 80 € | **55 €** | Amtlicher/Flughafen-Richtwert | https://www.berlin.de/tourismus/infos/1756978-1721039-taxi-telefonnummern-preise-regeln.html (berlin.de Aktualisierung 01.07.2026; LDS-Flughafentarif in Kraft 01.02.2023 (entfällt voraussichtlich 01.01.2027)) |
| Flughafen BER ↔ Potsdam | 110 € | **95 €** | Berechnet aus amtlichem Tarif | https://www.potsdam.de/system/files/documents/taxitarifverordnung_02_2023.pdf (Potsdamer TTVO in Kraft 01.02.2023; LDS-Flughafentarif 01.02.2023) |
| Flughafen Leipzig/Halle ↔ Leipzig | 70 € | **45 €** | Berechnet aus amtlichem Tarif | https://www.leipzig.de/service-portal/satzungen/details/satzung/3-10-2/download (Leipziger BefEntgVO 03.07.2026; Flughafentarif seit 01.12.2022 (keine 5. Änderung gefunden)) |
| Flughafen Leipzig/Halle ↔ Halle (Saale) | 80 € | **60 €** | Berechnet aus amtlichem Tarif | https://halle.de/fileadmin/Binaries/Verwaltung/Stadtpolitik_und_Ortsrecht/Satzungen_und_Verordnungen/GB_OB/FB_Sicherheit/SR_305-7_Taxitarifverordnung.pdf (Halle TTVO in Kraft 01.06.2026, Anlage 2 = Flughafentarif seit 01.12.2022) |
| Flughafen Dresden ↔ Dresden | 50 € | **48 €** | Amtlicher Festpreis | https://www.dresden.de/media/pdf/satzungen/verordnung_taxitarif.pdf (Taxitarifverordnung Dresden 26.03.2026 (Amtsblatt 01.04.2026), Festpreis 48 € gültig 13.04.2026-14.01.2027) |


Beispiel Kiel ↔ HAM: 150 € / 4 Plätze = 37,50 € Anteil + 15 % = 43,13 € pro
Mitfahrer.

## Wichtige Hinweise

- **Dresden:** ab 15.01.2027 gilt der amtliche Festpreis **51 €** (gleiche Verordnung). Preis zum Stichtag umstellen.
- **Bremen:** Die Regel ergibt 15 €, die Fahrt kostet aber mindestens 18,85 € (gesetzlicher Mindestpreis). Darum gilt als Ausnahme der exakte Flughafen-Richtwert von 18 €; ein Überschuss ist ausgeschlossen.
- **Richtungen mit großem Unterschied:** München ↔ Landshut (85 € vs. ca. 108 € ab Flughafen), München ↔ Augsburg (180 € vs. ca. 232 €), Köln/Bonn ↔ Bonn (65 € vs. ca. 82 €), Düsseldorf ↔ Duisburg (60 € vs. ca. 71 €), Stuttgart ↔ Tübingen (90 € vs. ca. 106 € ab Tübingen). Hier sollte der Initiator vor der Fahrt einen Festpreis vereinbaren oder ein Taxi aus der Zielstadt vorbestellen. Alternativ richtungsabhängige Preise.
- **Knappe Fälle** (eine leere Nachtfahrt kann bis ca. 2,50 € unter dem Preis bleiben): Hamburg, Essen, Tübingen, Dortmund, Hannover, Frankfurt, Darmstadt, Lübeck, Potsdam, Halle, Leipzig.
- **Neu prüfen:** BER-Regeln ab 01.01.2027, Hamburger Festpreis-VO läuft 31.01.2027 aus, Kölner Tarifstufe 01.03.2027 (50 € bleibt).
- **Strecke/Fahrzeit** wurden per Routenplaner nachgemessen und angepasst: Stuttgart 14 km / 20 min, Nürnberg 8 km, Tübingen 30 min, Hannover 25 min, Landshut 40 km, Hamburg 11 km, Lübeck 70 km, Leipzig 20 km, Augsburg 89 km.

## Taxizentralen (Tabelle `taxi_companies`, 40 aktiv)

Faustregel (das „Kieler Prinzip"): Das Taxi aus der **Zubringerstadt** ist
meist günstiger als das aus der Hub-Stadt, weil An- und Rückfahrt für den
Fahrer besser passen. Deshalb stehen die Zentralen der Stadtseite in
`route_taxi_companies` an erster Stelle, die der Hub-Stadt als zweite Wahl.

Abdeckung: mindestens eine verifizierte Zentrale in jeder der 28 Städte, in
Berlin, Düsseldorf, Essen, Frankfurt, Halle, Hamburg, Köln, Lübeck, München,
Oldenburg und Tübingen zwei bis drei. **Kiel** hat nur noch eine aktive
Zentrale: „Mare Taxi Kiel (Vineta)" aus dem ersten Seed ist deaktiviert, weil
sich die Nummer nicht belegen ließ — bitte einmal anrufen und ggf. wieder
aktivieren (`update taxi_companies set active = true where name like 'Mare Taxi%';`). Die vollständige Liste mit Nummern
steht in der Datenbank (`select c.name, t.name, t.phone from taxi_companies t
join cities c on c.id = t.city_id order by 1, 2;`). Nicht belegbare Nummern
werden mit `active = false` deaktiviert statt gelöscht.

## Hauptquellen

- Amtliche Tarife/Rechner: hamburg.de, berlin.de, stadt.muenchen.de,
  kreis-freising.de, stadt-koeln.de, bonn.de, duesseldorf.de, dus.com,
  hannover.de, nuernberg.de, dortmund.de, frankfurt-main.ihk.de
- Zentralen-Festpreise: taxi211211.de (Hansa-Taxi), main-taxi-frankfurt.de,
  taxi-mainz.de, taxiwiesbaden.de, taxibonn.de, taxi-nuernberg.de,
  taxi-zentrale-erlangen.de, taxi-ruf-bremen.de, 81111.de, taxi-dresden.de,
  taxi-halle.de
- Rechner/Portale zur Plausibilisierung: taxi-rechner.de, taxirechner.de,
  uber.com/airports, welcomepickups.com, transfeero.com, montransport.com

## Ausbau-Reihenfolge (Vorschlag)

1. Weitere Zubringerstädte für die großen Hubs: Flensburg/Neumünster → HAM,
   Ingolstadt/Rosenheim → MUC, Aschaffenburg/Hanau → FRA, Bochum/Krefeld →
   DUS, Leverkusen → CGN, Ludwigsburg/Esslingen → STR.
2. Weitere Flughäfen: Münster/Osnabrück (FMO), Karlsruhe/Baden-Baden (FKB),
   Paderborn (PAD), Friedrichshafen (FDH).
3. Für jede neue Strecke: Festpreis recherchieren (amtlicher Tarifrechner +
   Zentralen-Festpreis), Zentrale der Stadtseite verifizieren, Zeilen in
   `routes`, `taxi_companies`, `route_taxi_companies` per neuer Migration
   ergänzen und diese Datei nachziehen.
