import type { RouteContent } from "../types";

/**
 * Hamburg Airport ↔ Hamburg. Facts: verified-facts.json → HAM:hamburg
 * (needs_recheck false, Fahrplan 2027 via DELFI, Stand 12.12.2026) and the
 * airport's taxi statements. Price basis: product_price_checks HAM:hamburg
 * (Hamburger Taxenordnung, Flughafen → Hauptbahnhof, abgerundet).
 * No Hamburg tariff amounts (do not publish), no Nachtbus 606 times.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "HAM:hamburg",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Hamburg ↔ Hauptbahnhof: zu viert {p4_today_span} p. P.",
    description:
      "Hamburg Airport in die Stadt im geteilten Taxi: Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Letzte S1 {fact:letzte-s1} (Fr/Sa {fact:letzte-s1-fr}), erste {fact:erste-s1}.",
    h1: "Taxi teilen: Hamburg Airport ↔ Hamburg",
    primaryQueries: ["taxi flughafen hamburg zum hauptbahnhof", "kosten taxi hamburg flughafen innenstadt"],
  },
  intro: [
    "Für ein geteiltes Taxi von Hamburg Airport in die Stadt nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub} für das ganze Taxi, für {distance_km} Kilometer und etwa {duration_min} Minuten bis zum Hauptbahnhof. Teilen sich vier Leute die Fahrt, zahlst du heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub} inklusive Servicegebühr; abgerechnet wird der echte Preis laut Beleg. Die S1 fährt nachts zuletzt um {fact:letzte-s1}, in der Nacht auf Samstag um {fact:letzte-s1-fr}, und dann wieder ab {fact:erste-s1}.",
  ],
  facts: [
    {
      id: "preisbasis",
      label: "Grundlage des Richtpreises",
      value: "Hamburger Taxenordnung, Fahrt Flughafen → Hauptbahnhof, abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S6"],
      needsRecheck: false,
    },
    {
      id: "s1",
      label: "S1 zum Hauptbahnhof",
      value: "alle 10 Minuten, 25 Minuten Fahrzeit",
      note: "Angabe von Hamburg Airport",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
    {
      id: "taxistaende",
      label: "Taxistände",
      value: "vor Terminal 1 und Terminal 2 im Ankunftsbereich",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen in die Stadt: letzte S1 und die Stunden danach",
    hasHardNightGap: true,
    paragraphs: [
      "Tagsüber fährt die S1 laut Hamburg Airport im 10-Minuten-Takt zum Hauptbahnhof. Nachts fährt sie nicht durch: In der Nacht auf Mittwoch fährt die letzte S1 um {fact:letzte-s1}, in der Nacht auf Samstag um {fact:letzte-s1-fr}. Die erste S1 am Morgen fährt um {fact:erste-s1}.",
      "Wer danach landet, hat bis zum Morgen das Taxi oder den Nachtbus 606, den der Flughafen für die Nacht nennt. Die Zeiten des 606 haben wir nicht geprüft.",
      "Leg die Fahrt an, bevor du abfliegst. Dann sehen andere, die in derselben Stunde landen, sie rechtzeitig; Plätze buchen geht bis 60 Minuten vor der Abfahrt.",
    ],
    facts: [
      {
        id: "letzte-s1",
        label: "Letzte S1 zum Hauptbahnhof, Nacht auf Mittwoch",
        value: "0:14 Uhr",
        note: "an Hamburg Hbf 0:37 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S3"],
        needsRecheck: false,
      },
      {
        id: "letzte-s1-fr",
        label: "Letzte S1 in der Nacht auf Samstag",
        value: "0:34 Uhr",
        note: "an Hamburg Hbf 0:57 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "erste-s1",
        label: "Erste S1 am Morgen",
        value: "4:32 Uhr",
        note: "Mittwoch; samstags 4:34 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: false,
      },
    ],
    notes: [
      "Die Zeiten gelten für die Nächte von Dienstag auf Mittwoch (15./16.12.2026) und von Freitag auf Samstag (18./19.12.2026). Der DB-Aushang für 2026 zeigte zwei Minuten frühere Zeiten.",
    ],
    timetableBasis:
      "Fahrplan ab 13.12.2026 (bundesweite Fahrplandaten für die Nächte 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen in die Stadt kostet",
    paragraphs: [
      "Ein Taxi, das du allein am Stand nimmst, rechnet nach der Hamburger Taxenordnung. Seit Februar 2025 gibt es in Hamburg laut Stadt auch Festpreise im Taxi. Die Tarifbeträge stehen in der Taxenordnung, verlinkt bei den Quellen.",
      "Den Richtpreis von TaxiTeilen haben wir nach dieser Taxenordnung für die Fahrt vom Flughafen zum Hauptbahnhof berechnet und abgerundet. Gerechnet ist eine normale Fahrt mit Verkehr; bei leeren Straßen kann der Taxameter nachts darunter bleiben, dann bekommt jeder mehr vom Puffer zurück. Zeigt er mehr, etwa in der Gegenrichtung, teilen sich alle den Mehrbetrag zu gleichen Teilen. Fragt der Initiator bei der Bestellung nach einem Festpreis, wissen alle vorher, was das Taxi kostet.",
    ],
    sourceIds: ["S6", "S7"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Die Taxis stehen vor Terminal 1 und Terminal 2 im Ankunftsbereich. Den genauen Treffpunkt legt der Initiator in der Fahrt fest. Wer seine Flugnummer einträgt, zeigt den anderen, wann er landet.",
    ],
    sourceIds: ["S5"],
  },
  localTips: [
    "Hamburg Airport rät, das Taxi direkt bei der Ankunft zu bestellen, um lange Wartezeiten zu vermeiden. Der Initiator ruft am besten an, sobald ihr euer Gepäck habt.",
    "Der Richtpreis ist für die Fahrt zum Hauptbahnhof berechnet. Wollt ihr zu anderen Adressen in Hamburg, sprecht das vor der Fahrt im Gruppenchat ab.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Hamburg zum Hauptbahnhof?",
      a: "Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_both}, berechnet nach der Hamburger Taxenordnung. Teilt ihr zu viert, zahlst du heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub}, zu zweit voraussichtlich {p2_expected_from_hub}.",
      sourceIds: ["S6"],
    },
    {
      q: "Was zahlt der Initiator?",
      a: "Er zahlt keine Servicegebühr. Der echte Taxipreis laut Beleg wird auf alle angebotenen Plätze gleich verteilt, auch auf seinen; einen freien Platz trägt er mit. Zeigt der Taxameter mehr als {cap_from_hub}, teilen sich alle den Mehrbetrag zu gleichen Teilen, bis zur Höchstgrenze von {max_fare_from_hub}. Was darüber liegt, trägt der Initiator; auf die Mitfahrenden wird nie mehr als die Höchstgrenze verteilt.",
    },
    {
      q: "Wann fährt die letzte S1 vom Flughafen in die Stadt?",
      a: "In der Nacht auf Mittwoch um {fact:letzte-s1}, in der Nacht auf Samstag um {fact:letzte-s1-fr}. Die erste S1 am Morgen fährt um {fact:erste-s1}. Stand: {stand}.",
      sourceIds: ["S1", "S2"],
    },
    {
      q: "Wie lange fährt das Taxi vom Flughafen zum Hauptbahnhof?",
      a: "Wir rechnen mit etwa {duration_min} Minuten für {distance_km} Kilometer. Im Berufsverkehr dauert es länger.",
    },
  ],
  doNotClaim: ["Die S1 fährt die ganze Nacht", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Abfahrten S-Bahn Hamburg Airport, Nacht 15./16.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Abfahrten S-Bahn Hamburg Airport, Nacht 18./19.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Hamburg Airport → Hamburg Hbf, 16.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "DB-Aushang Abfahrt Hamburg Airport, Fahrplan 2026 (Abgleich)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_2458.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Hamburg Airport, An- und Abreise (S1, Nachtbus 606, Taxistände, Bestell-Tipp)",
      url: "https://www.hamburg-airport.de/de/anreisen-parken/an-und-abreise-zum-airport-35172",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Hamburger Taxenordnung, gültig ab 01.02.2025",
      url: "https://www.hamburg.de/resource/blob/1012264/a78519b486f2ab00dfe2b72411cbe683/taxi-taxenordnung-download-02-2025-data.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Stadt Hamburg, Taxifahren in Hamburg",
      url: "https://www.hamburg.de/politik-und-verwaltung/behoerden/bvm/die-themen-der-behoerde/fuer-taxi-fahrgaeste/taxifahren-in-hamburg-414852",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
