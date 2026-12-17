import type { RouteContent } from "../types";

/**
 * Flughafen München ↔ München. Facts: verified-facts.json → MUC:muenchen
 * (needs_recheck false, confidence high, Stand 12.12.2026). Copy follows
 * research/copy/flughafen-muenchen.md.
 *
 * Price: since 12.12.2026 TaxiTeilen uses the official Streckenfestpreis
 * Flughafen ↔ Zone Hauptbahnhof (96 €, product_price_checks MUC:muenchen), so
 * no owner decision is pending in content. The page stays noindex while
 * gate.ts PRICE_DECISION_PENDING lists MUC:muenchen (remove it once the
 * snapshot carries the new price).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "MUC:muenchen",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen München ↔ Hauptbahnhof: zu viert {p4_today_span} p. P.",
    description:
      "Flughafen München zum Hauptbahnhof im geteilten Taxi: {fact:festpreis-hbf} amtlicher Festpreis, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Letzte S8 {fact:letzte-s8}, am Wochenende {fact:letzte-s8-we}.",
    h1: "Taxi teilen: Flughafen München ↔ München",
    primaryQueries: ["taxi flughafen münchen innenstadt kosten"],
  },
  intro: [
    "Für die Taxifahrt vom Flughafen München nach München nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected_from_hub}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle.",
    "Das ist der amtliche Festpreis der Münchner Taxitarifordnung zwischen Flughafen und Zone Hauptbahnhof, der zu jeder Uhrzeit gilt. Nachts fährt die letzte S8 unter der Woche um {fact:letzte-s8}, in den Nächten auf Samstag und Sonntag um {fact:letzte-s8-we}, die nächste erst um {fact:erste-s8}.",
  ],
  facts: [
    {
      id: "festpreis-hbf",
      label: "Amtlicher Festpreis Flughafen ↔ Zone Hauptbahnhof",
      value: "96,00 €",
      note: "zu jeder Uhrzeit; für andere Adressen läuft der Taxameter",
      stand: "2026-12-12",
      sourceIds: ["S6"],
      needsRecheck: false,
    },
    {
      id: "nachtzuschlag",
      label: "Nachtzuschlag im Taxi",
      value: "keiner",
      stand: "2026-12-12",
      sourceIds: ["S6"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach München: letzte S-Bahn und Nachtlücke",
    hasHardNightGap: true,
    paragraphs: [
      "Die S8 fährt nicht die ganze Nacht. Nach der S8 um {fact:letzte-s8} (in den Nächten auf Samstag und Sonntag nach der um {fact:letzte-s8-we}) zeigt die MVV-Fahrplanauskunft keine Verbindung zum Hauptbahnhof, bis um {fact:erste-s8} die erste S8 fährt.",
      "Landest du in dieser Lücke, bleibt das Taxi. Leg die Fahrt an, bevor du abfliegst, dann können andere, die zur selben Zeit landen, einen Platz buchen.",
    ],
    facts: [
      {
        id: "letzte-s8",
        label: "Letzte S8 zum Hauptbahnhof unter der Woche",
        value: "1:24 Uhr",
        note: "an München Hbf 2:04 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S3", "S4"],
        needsRecheck: false,
      },
      {
        id: "letzte-s8-we",
        label: "Zusätzliche S8 in den Nächten auf Samstag und Sonntag",
        value: "1:44 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "erste-s8",
        label: "Erste S8 am Morgen",
        value: "4:04 Uhr",
        note: "an München Hbf 4:44 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S3"],
        needsRecheck: false,
      },
      {
        id: "lh-bus",
        label: "Lufthansa Express Bus ab Terminal 2",
        value: "alle 20 Minuten von 6:25 bis 22:25 Uhr",
        note: "etwa 45 Minuten zum Hauptbahnhof; ab Terminal 1D zuletzt um 22:33 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
    ],
    notes: [
      "Die Zeiten gelten für die Nacht von Dienstag, 15.12., auf Mittwoch, 16.12.2026. Die Nacht von Freitag auf Samstag ist bis auf die zusätzliche S8 um {fact:letzte-s8-we} gleich.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (MVV-Fahrplanauskunft für die Nächte 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi nach München kostet",
    paragraphs: [
      "Zwischen Flughafen und Zone Hauptbahnhof gilt der amtliche Festpreis von {fact:festpreis-hbf}, zu jeder Uhrzeit und ohne Nachtzuschlag. Für andere Adressen in München läuft der Taxameter.",
      "TaxiTeilen übernimmt diesen Festpreis als Richtpreis: {richtpreis_from_hub} für das ganze Taxi. Er gilt für die Fahrt zur Zone Hauptbahnhof. Wollt ihr zu Adressen weiter draußen, läuft im Taxi der Taxameter; ihr sprecht das vorher im Gruppenchat ab, und abgerechnet wird, was auf dem Beleg steht.",
    ],
    sourceIds: ["S6"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Taxistände gibt es im Abflug- und im Ankunftsbereich von Terminal 1 und Terminal 2. Den genauen Treffpunkt legt der Initiator in der Fahrt fest; landet ihr in verschiedenen Terminals, klärt ihr das im Gruppenchat.",
    ],
    sourceIds: ["S7"],
  },
  localTips: [
    "Laut Stadt München sind die Taxizentralen in der Regel rund um die Uhr besetzt. Der Initiator ruft an, sobald alle gelandet sind und ihr euer Gepäck habt.",
    "Der Lufthansa Express Bus fährt ab Terminal 2 zuletzt um 22:25 Uhr zum Hauptbahnhof. Wer später landet, hat unter der Woche bis {fact:letzte-s8} die S8, in den Nächten auf Samstag und Sonntag bis {fact:letzte-s8-we}, und danach das Taxi.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen München in die Innenstadt?",
      a: "Zur Zone Hauptbahnhof gilt laut Taxitarifordnung ein Festpreis von {fact:festpreis-hbf}, zu jeder Uhrzeit. Für andere Adressen läuft der Taxameter. TaxiTeilen übernimmt den Festpreis als Richtpreis; zu viert zahlst du heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub}.",
      sourceIds: ["S6"],
    },
    {
      q: "Was zahle ich, wenn wir zu viert fahren?",
      a: "Als Mitfahrer zahlst du heute {p4_today_from_hub}, darin {p4_buffer_from_hub} Puffer. Kostet das Taxi den Festpreis, zahlst du am Ende {p4_expected_from_hub} inklusive {fee_percent} Servicegebühr, der Rest kommt zurück. Der Initiator trägt genauso einen Platz wie du.",
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen München in die Stadt?",
      a: "Unter der Woche fährt die letzte S8 um {fact:letzte-s8}, in den Nächten auf Samstag und Sonntag um {fact:letzte-s8-we}. Die nächste S8 fährt um {fact:erste-s8}. Stand: {stand}.",
      sourceIds: ["S1", "S2"],
    },
    {
      q: "Wo treffen wir uns am Flughafen?",
      a: "Den Treffpunkt legt der Initiator in der Fahrt fest, meist am Taxistand im Ankunftsbereich des Terminals, in dem ihr landet.",
      sourceIds: ["S7"],
    },
  ],
  doNotClaim: ["Die S8 fährt rund um die Uhr", "kein MVV-Nachtbus", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "MVV-Fahrplanauskunft, Abfahrten Flughafen München, Nacht 15./16.12.2026",
      url: "https://www.mvv-muenchen.de/fahrt-planen/fahrtinformationen/uebersicht-fahrplanauskunft",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "MVV-Fahrplanauskunft, Abfahrten Flughafen München, Nacht 18./19.12.2026",
      url: "https://www.mvv-muenchen.de/fahrt-planen/fahrtinformationen/uebersicht-fahrplanauskunft",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "MVV-Fahrplanauskunft, Flughafen München → München Hbf, 16.12.2026",
      url: "https://www.mvv-muenchen.de/fahrt-planen/fahrtinformationen/uebersicht-fahrplanauskunft",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "DB-Aushang Abfahrt München Flughafen Terminal (Abgleich)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_1822.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Lufthansa Express Bus, Fahrplan",
      url: "https://www.airportbus-muenchen.de/de",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Taxitarifordnung München (Fassung nach Änderung vom 19.05.2026)",
      url: "https://stadt.muenchen.de/rathaus/stadtrecht/vorschrift/410/version8/0.html",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Flughafen München, Taxi-Servicepoint und Taxistände",
      url: "https://www.munich-airport.de/taxi-service-point-807041",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Stadt München, Taxi-Anbieter und Telefonnummern",
      url: "https://www.muenchen.de/verkehr/taxi-muenchen-anbieter-preise-telefonnummer-standplaetze",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
