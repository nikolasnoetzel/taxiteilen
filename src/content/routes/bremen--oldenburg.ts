import type { RouteContent } from "../types";

/**
 * Flughafen Bremen ↔ Oldenburg. Facts: verified-facts.json → BRE:oldenburg
 * (needs_recheck true, has_hard_night_gap true, timetable basis 2026), the
 * airport's transfer note and product_price_checks (Taxi-Ruf Festpreis).
 *
 * Timetable values are from 2026 and stay hidden until the timetable from
 * 13.12.2026 is checked. No Bremen tariff numbers (excluded claim).
 *
 * Price since 12.12.2026: calculated from the Bremen tariff and rounded down,
 * below the Taxi-Ruf Bremen Festpreis (docs/routes.md).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "BRE:oldenburg",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf 120 € gesenkt; die Copy setzt den neuen Snapshot voraus. Noindex bis zur Fahrplanprüfung ab 13.12.2026.",
  seo: {
    title: "Taxi Flughafen Bremen ↔ Oldenburg: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Bremen ↔ Oldenburg teilen: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Mit der Bahn nur mit Umstieg in Bremen. Stand {stand}.",
    primaryQueries: ["taxi flughafen bremen oldenburg"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Bremen und Oldenburg nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Mit Bus und Bahn steigst du am Bremer Hauptbahnhof von der Straßenbahn 6 in die RS3 um.",
    "Spät abends passt dieser Anschluss oft nicht mehr: Im Fahrplan 2026 hatte die letzte Straßenbahn in den Nächten Montag bis Donnerstag erst am Morgen eine RS3 nach Oldenburg.",
  ],
  facts: [
    {
      id: "luftibus",
      label: "Transfer nach Oldenburg, vom Flughafen genannt",
      value: "Luftibus-Transfer Oldenburg, Telefon 0441 81114",
      note: "Preise und Zeiten haben wir nicht geprüft.",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Bremen nach Oldenburg: Straßenbahn 6 und RS3",
    hasHardNightGap: true,
    paragraphs: [
      "Ohne Taxi fährst du mit der Straßenbahn 6 zum Bremer Hauptbahnhof und dort mit der Regio-S-Bahn RS3 weiter nach Oldenburg (Oldb) Hbf.",
      "Im Fahrplan 2026 war das in den Nächten Montag bis Donnerstag schon vor Mitternacht vorbei. Wer später ankam, hatte mit der letzten Straßenbahn erst am Morgen eine RS3 und wartete mehrere Stunden am Hauptbahnhof. In der Nacht auf Samstag gab es eine spätere Verbindung.",
      "Die Zeiten für den Fahrplan ab 13.12.2026 prüfen wir gerade, deshalb stehen hier keine Uhrzeiten. Mit dem Taxi sind es etwa {duration_min} Minuten bis Oldenburg, ohne Umstieg.",
    ],
    facts: [
      {
        id: "letzte-mo-do",
        label: "Letzte Verbindung nach Oldenburg Hbf (Nächte Mo–Do)",
        value: "23:04 Uhr ab Flughafen mit Straßenbahn 6 und RS3 um 0:15 Uhr, an 0:53 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
      {
        id: "letzte-fr",
        label: "Letzte Verbindung in der Nacht auf Samstag",
        value: "23:44 Uhr ab Flughafen, RS3 um 1:15 Uhr, an 1:53 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
      {
        id: "erste",
        label: "Erste Verbindung am Morgen",
        value: "5:04 Uhr ab Flughafen, an Oldenburg Hbf 6:23 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Oldenburg Hbf",
        last: "Straßenbahn 6 und RS3 ab Bremen Hbf",
        first: "Straßenbahn 6 und RS3 ab Bremen Hbf",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
    ],
    notes: ["Am 12.12.2026 hatte die Fahrplanauskunft noch keine Daten ab dem 13.12.2026. Die Zeiten von 2026 zeigen wir deshalb nicht."],
    timetableBasis: "Fahrplan 2026 (Abfragen für 7. bis 12.12.2026); Fahrplan ab 13.12.2026 noch nicht geprüft",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen Bremen nach Oldenburg kostet",
    paragraphs: [
      "Einen amtlichen Festpreis für die Strecke haben wir nicht gefunden. Taxi-Ruf Bremen nennt in seiner Festpreisliste {fact:festpreis-taxiruf}.",
      "TaxiTeilen nennt als Richtpreis {richtpreis_both}, berechnet nach dem Bremer Taxitarif. Laut unserer Recherche kostet das Taxi vom Flughafen nach Oldenburg etwa {fare_range_from_hub}. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}, jeweils inklusive Servicegebühr.",
    ],
    facts: [
      {
        id: "festpreis-taxiruf",
        label: "Festpreis Oldenburg laut Taxi-Ruf Bremen",
        value: "135 €",
        note: "veröffentlichte Festpreisliste der Zentrale",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S4", "S5"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen legt der Initiator den Treffpunkt beim Anlegen der Fahrt fest, zum Beispiel am Ausgang der Ankunftshalle. Landet jemand später, klärt ihr das im Gruppenchat.",
      "Für die Fahrt zum Flughafen ist der Oldenburger Hauptbahnhof ein einfacher Abholort. In dieser Richtung bestellt der Initiator am besten bei einer Oldenburger Zentrale; die Nummern stehen unter Taxizentralen, Taxi-Ruf Bremen ist die zweite Wahl.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Wer nach dem letzten Anschluss landet, wartet sonst bis zum Morgen in Bremen. Leg die Fahrt deshalb vor dem Abflug an; Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Bremen nach Oldenburg?",
      a: "Einen amtlichen Festpreis haben wir nicht gefunden; Taxi-Ruf Bremen nennt {fact:festpreis-taxiruf}. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today} und am Ende voraussichtlich {p4_expected}.",
      sourceIds: ["S4"],
    },
    {
      q: "Wie komme ich nachts vom Flughafen Bremen nach Oldenburg?",
      a: "Mit der Straßenbahn 6 zum Bremer Hauptbahnhof und weiter mit der RS3. Im Fahrplan 2026 hatte die letzte Straßenbahn in den Nächten Montag bis Donnerstag erst am Morgen Anschluss; die Zeiten ab dem 13.12.2026 prüfen wir gerade. Mit dem Taxi bist du in etwa {duration_min} Minuten da.",
      sourceIds: ["S1"],
    },
    {
      q: "Gibt es einen Transfer vom Flughafen Bremen nach Oldenburg?",
      a: "Der Flughafen nennt den Luftibus-Transfer Oldenburg, Telefon 0441 81114. Mit TaxiTeilen teilst du dir ein normales Taxi mit Leuten, die zur selben Zeit landen oder abfliegen.",
      sourceIds: ["S1"],
    },
    {
      q: "Was zahle ich zu zweit oder zu dritt?",
      a: "Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}, jeweils inklusive {fee_percent} Servicegebühr. Der Preis hängt an den Plätzen, die der Initiator anbietet; bleibt ein Platz frei, ändert sich dein Anteil nicht.",
    },
  ],
  doNotClaim: ["bis zu 75", "4,80 €", "2,70 €", "2,30 €", "Nachts fährt nichts", "keine Taxis"],
  sources: [
    {
      id: "S1",
      title: "Flughafen Bremen, Anreise",
      url: "https://www.bremen-airport.com/am-flughafen/anreise-parken/anreise",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar bei bahn.de), Flughafen Bremen → Oldenburg Hbf, 10.12.2026 ab 22 Uhr (Fahrplan 2026)",
      url: "https://www.bahn.de/buchung/start",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar bei bahn.de), Flughafen Bremen → Oldenburg Hbf, 08.12.2026 ab 23 Uhr (Fahrplan 2026)",
      url: "https://www.bahn.de/buchung/start",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Taxi-Ruf Bremen, Tarife und Festpreise",
      url: "https://www.taxi-ruf-bremen.de/tarife",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Taxi-Ruf Bremen, Taxi-Tarifordnung gültig ab 01.11.2026",
      url: "https://www.taxi-ruf-bremen.de/fileadmin/user_upload/Taxi-Tarifordnung_01.11.2026.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
