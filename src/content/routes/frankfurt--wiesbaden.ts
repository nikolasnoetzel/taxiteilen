import type { RouteContent } from "../types";

/**
 * Flughafen Frankfurt ↔ Wiesbaden. Facts: verified-facts.json → FRA:wiesbaden
 * (needs_recheck false, has_hard_night_gap false, confidence high, timetable
 * from 13.12.2026), the airport's taxi statement, the Frankfurt tariff and the
 * fixed price the Wiesbadener Taxi-Zentrale publishes (taxiwiesbaden.de, Stand
 * der Seite 13.05.2026, both directions).
 *
 * No night gap, but the S8 takes 40–43 minutes via Mainz and runs hourly on
 * weeknights after about 1:30, while the taxi takes about 25 minutes. The
 * page pitches that, honestly (content-strategy §8).
 *
 * Price since 12.12.2026: Wiesbaden centre's fixed price "ab 54 €", rounded
 * down (docs/routes.md). Copy assumes the refreshed snapshot.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "FRA:wiesbaden",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Frankfurt ↔ Wiesbaden: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Frankfurt ↔ Wiesbaden: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Taxi etwa {duration_min} Minuten, S8 nachts 40 bis 43 Minuten.",
    h1: "Taxi teilen: Flughafen Frankfurt ↔ Wiesbaden",
    primaryQueries: [
      "taxi flughafen frankfurt wiesbaden",
      "taxi wiesbaden frankfurt flughafen preis",
      "taxi wiesbaden frankfurt flughafen festpreis",
    ],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Frankfurt und Wiesbaden nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Die Wiesbadener Taxi-Zentrale nennt einen Festpreis {fact:festpreis-wiesbaden}.",
    "Nachts fährt die S8 nach Wiesbaden, braucht über Mainz aber 40 bis 43 Minuten und fährt unter der Woche nach etwa 1:30 Uhr nur stündlich. Mit dem Taxi bist du in etwa {duration_min} Minuten da.",
  ],
  facts: [
    {
      id: "festpreis-wiesbaden",
      label: "Festpreis der Wiesbadener Taxi-Zentrale, Mitte, Nord und Süd ↔ Flughafen",
      value: "ab 54 €",
      note: "in beide Richtungen; Stand der Seite 13.05.2026",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Frankfurt nach Wiesbaden: S8 über Mainz",
    hasHardNightGap: false,
    paragraphs: [
      "Die S8 fährt vom Flughafen über Mainz zum Wiesbadener Hauptbahnhof, in etwa 40 bis 43 Minuten. In der Nacht auf Mittwoch fährt sie zum Beispiel um {fact:s8-wiesbaden-mi}; eine weitere S8 nach Wiesbaden fährt um 4:30 Uhr.",
      "Nach etwa 1:30 Uhr fährt sie in Nächten unter der Woche stündlich, in der Nacht auf Samstag etwa alle 30 Minuten. Eine Lücke gibt es nach Wiesbaden also nicht, aber mit Wartezeit kann die Fahrt nachts länger als eine Stunde dauern.",
    ],
    facts: [
      {
        id: "s8-wiesbaden-mi",
        label: "S8 nach Wiesbaden Hbf, Nacht auf Mittwoch (Auswahl)",
        value: "0:33 Uhr (an 1:13 Uhr) und 2:30 Uhr (an 3:13 Uhr)",
        note: "Fahrzeit etwa 40 bis 43 Minuten; weitere S8 nach Wiesbaden um 4:30 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "rmv-nacht",
        label: "S-Bahn nachts laut RMV",
        value: "S8 Montag bis Freitag jede Nacht, stündlich oder halbstündlich",
        note: "in den Nächten auf Samstag und Sonntag und vor Feiertagen S1 bis S6 und S8 durchgehend",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Wiesbaden Hbf, Nacht auf Mi",
        last: "S8 die ganze Nacht, u. a. 0:33 Uhr (an 1:13 Uhr), 2:30 Uhr (an 3:13 Uhr) und 4:30 Uhr",
        first: "durchgehend, nach etwa 1:30 Uhr stündlich",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        destination: "Wiesbaden Hbf, Nacht auf Sa",
        last: "S8 etwa alle 30 Minuten",
        first: "durchgehend",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit der bundesweiten Fahrplanauskunft für die Nacht auf Mittwoch, 16.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026",
    stand: "2026-12-12",
    sourceIds: ["S3", "S4"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen Frankfurt nach Wiesbaden kostet",
    paragraphs: [
      "Die Wiesbadener Taxi-Zentrale nennt für Fahrten zwischen Wiesbaden-Mitte, -Nord oder -Süd und dem Flughafen einen Festpreis {fact:festpreis-wiesbaden}, in beide Richtungen. TaxiTeilen nennt als Richtpreis {richtpreis_both}; zum Flughafen haben wir ihn aus diesem Festpreis abgeleitet. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}.",
      "Für die Fahrt ab Flughafen bestellst du als Initiator am besten ein Wiesbadener Taxi zum Festpreis vor. Vom Frankfurter Taxistand läuft der Frankfurter Tarif, {fact:tarif}, und der kann auf {distance_km} Kilometern deutlich mehr ergeben.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Frankfurter Taxitarif, gilt ab Taxistand am Flughafen",
        value: "Grundpreis 4,00 €, 2,40 € je km",
        note: "in Kraft seit 18.12.2024",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S2", "S5"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen stehen laut Flughafen rund um die Uhr Taxis an den Terminals und am Fernbahnhof. Bestellt der Initiator ein Wiesbadener Taxi vor, legt er den Treffpunkt in der Fahrt fest und sagt im Gruppenchat, an welchem Terminal ihr wartet.",
      "Für die Fahrt zum Flughafen holt euch das Taxi an einem Ort in Wiesbaden ab, den der Initiator festlegt, zum Beispiel am Hauptbahnhof. Bestellt wird bei der Wiesbadener Taxizentrale; die Nummer steht unter Taxizentralen.",
    ],
    facts: [
      {
        id: "taxis-rund-um-die-uhr",
        label: "Taxis am Flughafen",
        value: "rund um die Uhr an den Terminals und am Fernbahnhof",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Nachts ist das Taxi nach Wiesbaden deutlich schneller als die S8: etwa {duration_min} statt 40 bis 43 Minuten, ohne Warten auf die nächste Bahn.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Frankfurt nach Wiesbaden?",
      a: "Die Wiesbadener Taxi-Zentrale nennt einen Festpreis {fact:festpreis-wiesbaden}. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today}, am Ende voraussichtlich {p4_expected}, zu dritt voraussichtlich {p3_expected}.",
      sourceIds: ["S5"],
    },
    {
      q: "Gibt es einen Taxi-Festpreis von Wiesbaden zum Flughafen Frankfurt?",
      a: "Ja. Die Wiesbadener Taxi-Zentrale nennt für Wiesbaden-Mitte, -Nord und -Süd einen Festpreis {fact:festpreis-wiesbaden}, in beide Richtungen. Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_both}; abgerechnet wird der Beleg.",
      sourceIds: ["S5"],
    },
    {
      q: "Wie komme ich nachts vom Flughafen Frankfurt nach Wiesbaden?",
      a: "Mit der S8 über Mainz, in etwa 40 bis 43 Minuten; in der Nacht auf Mittwoch fährt sie zum Beispiel um {fact:s8-wiesbaden-mi}. Nach etwa 1:30 Uhr fährt sie unter der Woche stündlich. Mit dem Taxi bist du in etwa {duration_min} Minuten da. Stand {stand}.",
      sourceIds: ["S3", "S4"],
    },
    {
      q: "Was zahle ich als Initiator auf der Strecke nach {city_name}?",
      a: "Du bezahlst den Fahrer und bekommst die Anteile der Mitfahrer frühestens 48 Stunden nach der Abfahrt ausgezahlt: Nach der Fahrt lädst du ein Foto vom Taxibeleg hoch, wir prüfen es, und die Mitfahrer können sich melden, wenn etwas nicht stimmt. Den echten Taxipreis laut Beleg teilen sich alle Plätze zu gleichen Teilen, auch deiner; einen freien Platz trägst du mit. Wird das Taxi teurer als {cap_to_hub}, teilen sich alle den Mehrbetrag, bis zum {topup_limit}n des Richtpreises.",
    },
  ],
  doNotClaim: ["bis zu 75", "Am Flughafen Frankfurt gibt es nachts keine Taxis.", "keine Taxis"],
  sources: [
    {
      id: "S1",
      title: "Frankfurt Airport, Mit Fahrdiensten und Carsharing",
      url: "https://www.frankfurt-airport.com/de/anreise-parken/an-und-abreise/mit-fahrdiensten-carsharing.html",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "IHK Frankfurt am Main, Festpreis bei Taxis in Frankfurt eingeführt (Stand Januar 2025)",
      url: "https://www.frankfurt-main.ihk.de/branchenthemen/verkehr-logistik/verkehr-logistik-aktuell/festpreis-bei-taxis-in-frankfurt-eingefuehrt-6420100",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "RMV, Nachtverkehr Frankfurt Rhein-Main",
      url: "https://www.rmv.de/c/en/timetables/networks/night-travel/night-travel-frankfurtrheinmain",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim RMV), Flughafen Frankfurt → Wiesbaden Hbf, 16.12.2026 ab 2:00 Uhr",
      url: "https://www.rmv.de/c/de/fahrplan",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Wiesbadener Taxi-Zentrale, Flughafentransfer",
      url: "https://www.taxiwiesbaden.de/flughafentransfer/",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
