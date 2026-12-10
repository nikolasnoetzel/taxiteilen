# Strecken & Festpreise

Festpreise sind **von uns gesetzt** (Tabelle `routes`, Spalte
`fixed_price_cents`) und liegen am **oberen Rand** realer Taxipreise
(4 Personen, einfache Fahrt), damit der Initiator nie draufzahlt — aber nicht
darüber, damit niemand an der Fahrt verdient (BlaBlaCar-Prinzip: reine
Kostenteilung). Jede Strecke gilt für **beide Richtungen**
(`ride_groups.direction`: `to_hub` / `from_hub`).

Ändern: Zeile in `routes` updaten (Supabase Studio oder SQL). Bereits
erstellte Fahrten behalten ihren eingefrorenen Sitzpreis. Seed:
`supabase/migrations/20261210110000_routes_germany.sql` (idempotent).

Recherche-Stand: 10.12.2026 — jeder Preis und jede Telefonnummer wurde von
einem zweiten Prüfer gegengecheckt. „Markt" = Spanne aus amtlichen
Tarifrechnern, Zentralen-Festpreisen und Transfer-Portalen.

## 13 Flughäfen, 28 Strecken

| Flughafen | Stadt | Festpreis | Markt | Dauer | km | Sicherheit |
|---|---|---|---|---|---|---|
| BER | Berlin | **80 €** | 58–78 € | 35 min | 27 | hoch |
| BER | Potsdam | **110 €** | 82–108 € | 45 min | 45 | mittel |
| BRE | Bremen | **25 €** | 19–24 € | 15 min | 5 | hoch |
| BRE | Oldenburg | **150 €** | 120–155 € | 45 min | 49 | hoch |
| CGN | Köln | **65 €** | 50–62 € | 20 min | 16 | hoch |
| CGN | Bonn | **90 €** | 60–82 € | 25 min | 25 | mittel |
| DRS | Dresden | **50 €** | 40–48 € | 25 min | 13 | hoch |
| DTM | Dortmund | **40 €** | 33–40 € | 22 min | 13 | hoch |
| DUS | Düsseldorf | **40 €** | 32–40 € | 20 min | 10 | hoch |
| DUS | Duisburg | **80 €** | 58–80 € | 25 min | 24 | mittel |
| DUS | Essen | **90 €** | 68–90 € | 30 min | 30 | mittel |
| FRA | Frankfurt am Main | **50 €** | 35–60 € | 20 min | 13 | hoch |
| FRA | Darmstadt | **80 €** | 59–81 € | 25 min | 29 | mittel |
| FRA | Wiesbaden | **80 €** | 54–85 € | 25 min | 29 | mittel |
| FRA | Mainz | **85 €** | 56–90 € | 30 min | 32 | hoch |
| HAJ | Hannover | **50 €** | 36–48 € | 22 min | 13 | hoch |
| HAM | Hamburg | **45 €** | 32–45 € | 25 min | 12 | hoch |
| HAM | Kiel | **170 €** | 149–175 € | 70 min | 93 | mittel |
| HAM | Lübeck | **180 €** | 160–185 € | 65 min | 74 | mittel |
| LEJ | Leipzig | **70 €** | 49–69 € | 25 min | 21 | hoch |
| LEJ | Halle (Saale) | **80 €** | 62–82 € | 25 min | 25 | mittel |
| MUC | München | **110 €** | 96–115 € | 40 min | 38 | hoch |
| MUC | Landshut | **110 €** | 90–116 € | 35 min | 42 | mittel |
| MUC | Augsburg | **220 €** | 165–225 € | 65 min | 87 | mittel |
| NUE | Nürnberg | **35 €** | 24–32 € | 15 min | 7 | hoch |
| NUE | Erlangen | **55 €** | 42–52 € | 25 min | 17 | mittel |
| STR | Stuttgart | **55 €** | 40–55 € | 25 min | 17 | hoch |
| STR | Tübingen | **100 €** | 70–100 € | 35 min | 32 | mittel |

Beispiel Kiel ↔ HAM: 170 € / 4 Plätze = 42,50 € Anteil + 15 % = 48,88 € pro
Mitfahrer.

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
