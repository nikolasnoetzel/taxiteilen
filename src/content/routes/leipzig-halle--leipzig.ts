import type { RouteContent } from "../types";

/**
 * Flughafen Leipzig/Halle ↔ Leipzig. Facts: verified-facts.json → LEJ:leipzig
 * has needs_recheck true (S5 from the 2026 DB poster, NXL times without a
 * validity date), so no departure time is printed and the page is noindex.
 *
 * Price basis (product_price_checks LEJ:leipzig): Leipzig Flughafentarif,
 * BefEntgVO § 2 Abs. 5, both directions, cheaper direction Hbf → Flughafen,
 * rounded down. docs/routes.md lists Leipzig as a close case: an empty night
 * ride can come in slightly below our price, the copy says so. No tariff
 * numbers (taxi_tariff_note).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "LEJ:leipzig",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Leipzig ↔ Hauptbahnhof: zu viert {p4_today_span} p. P.",
    description:
      "Flughafen Leipzig/Halle nach Leipzig im geteilten Taxi: Richtpreis {richtpreis_from_hub} nach Flughafentarif, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Nachts S5-Lücke und Nachtbus NXL.",
    h1: "Taxi teilen: Flughafen Leipzig/Halle ↔ Leipzig",
    primaryQueries: ["taxi leipzig flughafen hauptbahnhof kosten", "kosten taxi leipzig flughafen innenstadt"],
  },
  intro: [
    "Für die Taxifahrt vom Flughafen Leipzig/Halle nach Leipzig nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected_from_hub}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle.",
    "Tagsüber bist du mit der S-Bahn schneller: S5 und S5X brauchen bis zum Hauptbahnhof {fact:fahrzeit}. Nachts fährt sie nicht durch, und der Nachtbus NXL fährt nur wenige Male.",
  ],
  facts: [
    {
      id: "preisbasis",
      label: "Grundlage des Richtpreises",
      value: "Flughafentarif der Leipziger Verordnung über Beförderungsentgelte (§ 2 Abs. 5), Fahrt Hauptbahnhof → Flughafen, abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S3"],
      needsRecheck: false,
    },
    {
      id: "fahrzeit",
      label: "Fahrzeit S-Bahn Leipzig Hbf ↔ Flughafen",
      value: "14 Minuten",
      note: "S5 und S5X im Halbstundentakt, Angabe des Flughafens",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach Leipzig: letzte S-Bahn und Nachtbus NXL",
    hasHardNightGap: true,
    paragraphs: [
      "Die S5 fährt nachts nicht durch. Nach der letzten S-Bahn bleibt laut Flughafen der Nachtbus NXL der Leipziger Verkehrsbetriebe zum Hauptbahnhof, im MDV-Tarif, aber nur wenige Male pro Nacht.",
      "Landest du zwischen zwei Fahrten des NXL, wartest du lange. Das Taxi ist dann für die {distance_km} Kilometer der direkte Weg, auch zu Adressen abseits des Hauptbahnhofs.",
      "Die genauen Zeiten von S5 und NXL prüfen wir für den Fahrplan ab 13.12.2026 gerade. Bis dahin zeigen wir sie nicht.",
    ],
    facts: [
      {
        id: "letzte-s5",
        label: "Letzte S5 zum Leipziger Hauptbahnhof",
        value: "1:10 Uhr, an Leipzig Hbf (tief) 1:23 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: true,
      },
      {
        id: "nxl",
        label: "Nachtbus NXL ab Flughafen",
        value: "1:35 und 3:05 Uhr laut Flughafen, ohne Gültigkeitsangabe",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: true,
      },
      {
        id: "erste-s5",
        label: "Erste S5 am Morgen",
        value: "4:14 Uhr, an Leipzig Hbf 4:27 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Leipzig Hbf",
        last: "S5, danach Nachtbus NXL",
        first: "S5",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: true,
      },
    ],
    timetableBasis: "Fahrplan 2026 (DB-Aushang gültig ab 10.10.2026); Nachtbus NXL laut Flughafen ohne Gültigkeitszeitraum",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi nach Leipzig kostet",
    paragraphs: [
      "Die Leipziger Verordnung über Beförderungsentgelte hat einen eigenen Flughafentarif für Fahrten zwischen Leipzig und dem Flughafen. Danach haben wir unseren Richtpreis von {richtpreis_to_hub} für die Fahrt vom Hauptbahnhof zum Flughafen berechnet. Er gilt in beide Richtungen.",
      "Nachts auf leeren Straßen kann der Taxameter etwas darunter bleiben. In der Gegenrichtung, vom Flughafen in die Stadt, kann er mehr anzeigen. Abgerechnet wird der Beleg: Weniger als der Richtpreis bringt jedem mehr zurück, mehr teilen sich alle zu gleichen Teilen. Wollt ihr zu einer Adresse weit weg vom Hauptbahnhof, sprecht das vorher im Gruppenchat ab.",
    ],
    sourceIds: ["S3"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den genauen Treffpunkt am Flughafen legt der Initiator in der Fahrt fest. Für die Fahrt zum Flughafen gibt er den Abholort in Leipzig an, zum Beispiel am Hauptbahnhof.",
    ],
    sourceIds: [],
  },
  localTips: [
    "Das Leipziger Funktaxi 4884 steht in der Liste oben. Der Initiator ruft an, sobald alle gelandet sind und ihr euer Gepäck habt.",
    "Fliegst du früh ab Leipzig, leg die Fahrt in Richtung Flughafen an. Plätze buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Leipzig zum Hauptbahnhof?",
      a: "Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_from_hub}, berechnet nach dem Leipziger Flughafentarif. Zu viert zahlst du heute {p4_today}. Voraussichtlich zahlst du zu zweit {p2_expected}, zu dritt {p3_expected} und zu viert {p4_expected}, jeweils inklusive {fee_percent} Servicegebühr.",
      sourceIds: ["S3"],
    },
    {
      q: "Gibt es nachts einen Bus vom Flughafen Leipzig in die Stadt?",
      a: "Ja, den Nachtbus NXL zum Hauptbahnhof, laut Flughafen im MDV-Tarif. Er fährt nur wenige Male pro Nacht; die Zeiten für den neuen Fahrplan prüfen wir gerade.",
      sourceIds: ["S1"],
    },
    {
      q: "Wie lange dauert die Fahrt vom Flughafen in die Leipziger Innenstadt?",
      a: "Mit dem Taxi etwa {duration_min} Minuten für {distance_km} Kilometer. Mit der S-Bahn {fact:fahrzeit} bis zum Hauptbahnhof.",
      sourceIds: ["S1"],
    },
    {
      q: "Gilt der Preis auch vom Hauptbahnhof zum Flughafen?",
      a: "Ja. Der Richtpreis von {richtpreis_to_hub} gilt in beide Richtungen. Berechnet haben wir ihn für genau diese Fahrt, vom Hauptbahnhof zum Flughafen.",
      sourceIds: ["S3"],
    },
  ],
  doNotClaim: ["S-Bahn fährt die ganze Nacht", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "Flughafen Leipzig/Halle, Anreise mit Bus und Bahn (S5, S5X, Nachtbus NXL)",
      url: "https://www.leipzig-halle-airport.de/anreise-abreise/bus-bahn/",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "DB-Aushang Abfahrt Flughafen Leipzig/Halle, gültig ab 10.10.2026 (Fahrplan 2026)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_8015.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Stadt Leipzig, Verordnung über Beförderungsentgelte im Taxenverkehr",
      url: "https://www.leipzig.de/service-portal/satzungen/details/satzung/3-10-2/download",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
