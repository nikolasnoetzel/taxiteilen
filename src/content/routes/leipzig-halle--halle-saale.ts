import type { RouteContent } from "../types";

/**
 * Flughafen Leipzig/Halle ↔ Halle (Saale). Facts: verified-facts.json →
 * LEJ:halle-saale has needs_recheck true (S5 from the 2026 DB poster), so no
 * departure time and no gap length is printed and the page is noindex.
 *
 * Price basis (product_price_checks LEJ:halle-saale): Halle Flughafentarif,
 * TTVO § 4 / Anlage 2, both directions, rounded down. docs/routes.md lists
 * Halle as a close case (empty night ride slightly below our price).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "LEJ:halle-saale",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Leipzig ↔ Halle (Saale): zu viert {p4_today_span} p. P.",
    description:
      "Flughafen Leipzig/Halle nach Halle im geteilten Taxi: Richtpreis {richtpreis_from_hub} nach Flughafentarif, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Nachts lange S-Bahn-Pause.",
    h1: "Taxi teilen: Flughafen Leipzig/Halle ↔ Halle (Saale)",
    primaryQueries: ["taxi flughafen leipzig nach halle", "taxi von halle zum flughafen leipzig kosten"],
  },
  intro: [
    "Für die Taxifahrt vom Flughafen Leipzig/Halle nach Halle (Saale) nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected_from_hub}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle.",
    "Mit der S-Bahn bist du tagsüber in {fact:fahrzeit} am Hallenser Hauptbahnhof. Nachts fährt nach Halle mehrere Stunden lang keine S-Bahn und auch kein Nachtbus.",
  ],
  facts: [
    {
      id: "preisbasis",
      label: "Grundlage des Richtpreises",
      value: "Flughafentarif der Taxitarifverordnung Halle (§ 4, Anlage 2), abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S3"],
      needsRecheck: false,
    },
    {
      id: "fahrzeit",
      label: "Fahrzeit S-Bahn Halle Hbf ↔ Flughafen",
      value: "10 Minuten",
      note: "S5 und S5X im Halbstundentakt, Angabe des Flughafens",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach Halle: letzte S-Bahn und Nachtlücke",
    hasHardNightGap: true,
    paragraphs: [
      "Nach Halle fährt die S5 nachts deutlich früher zum letzten Mal als nach Leipzig. Danach gibt es jede Nacht mehrere Stunden lang keine Verbindung: Der Nachtbus NXL fährt nur nach Leipzig.",
      "Landest du in dieser Lücke, kommst du nur mit dem Taxi nach Halle. Ein Platz im geteilten Taxi kostet zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}.",
      "Die genauen Zeiten der S5 prüfen wir für den Fahrplan ab 13.12.2026 gerade. Bis dahin zeigen wir sie nicht.",
    ],
    facts: [
      {
        id: "letzte-s5",
        label: "Letzte S5 nach Halle Hbf",
        value: "0:21 Uhr, an Halle Hbf 0:32 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: true,
      },
      {
        id: "erste-s5",
        label: "Erste S5 am Morgen",
        value: "4:46 Uhr, an Halle Hbf 4:57 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Halle (Saale) Hbf",
        last: "S5",
        first: "S5",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: true,
      },
    ],
    timetableBasis: "Fahrplan 2026 (DB-Aushang gültig ab 10.10.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi nach Halle kostet",
    paragraphs: [
      "Die Taxitarifverordnung der Stadt Halle hat in Anlage 2 einen eigenen Flughafentarif für Fahrten zwischen Halle und dem Flughafen Leipzig/Halle. Danach haben wir unseren Richtpreis von {richtpreis_both} berechnet. Abgerechnet wird der Betrag laut Beleg.",
      "Nachts auf leeren Straßen kann der Taxameter etwas darunter bleiben. Für eine Adresse weit außerhalb der Innenstadt sprecht ihr den Weg vorher im Gruppenchat ab.",
    ],
    sourceIds: ["S3"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den genauen Treffpunkt am Flughafen legt der Initiator in der Fahrt fest. Für die Fahrt zum Flughafen gibt er den Abholort in Halle an.",
    ],
    sourceIds: [],
  },
  localTips: [
    "Tagsüber ist die S-Bahn nach Halle die schnellste Verbindung. Das geteilte Taxi lohnt sich nachts, mit viel Gepäck oder für eine Adresse abseits der S-Bahn.",
    "Wer nachts nach Halle muss, legt die Fahrt am besten schon vor dem Abflug an. Plätze buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Leipzig nach Halle?",
      a: "Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_from_hub}, berechnet nach dem Flughafentarif der Stadt Halle. Zu viert zahlst du heute {p4_today}. Voraussichtlich zahlst du zu zweit {p2_expected} und zu viert {p4_expected}, jeweils inklusive {fee_percent} Servicegebühr.",
      sourceIds: ["S3"],
    },
    {
      q: "Was kostet ein Taxi von Halle zum Flughafen Leipzig?",
      a: "Derselbe Richtpreis von {richtpreis_to_hub}; der Hallenser Flughafentarif gilt in beide Richtungen. Der Initiator bestellt das Taxi bei einer Zentrale in Halle.",
      sourceIds: ["S3"],
    },
    {
      q: "Fährt nachts ein Bus vom Flughafen Leipzig/Halle nach Halle?",
      a: "Nein. Der Nachtbus NXL fährt nur zum Leipziger Hauptbahnhof. Nach der letzten S5 nach Halle bleibt bis zum Morgen nur das Taxi.",
      sourceIds: ["S1"],
    },
    {
      q: "Wie lange dauert die Fahrt vom Flughafen nach Halle?",
      a: "Mit dem Taxi etwa {duration_min} Minuten für {distance_km} Kilometer, mit der S-Bahn {fact:fahrzeit} bis Halle Hbf.",
      sourceIds: ["S1"],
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
      title: "Stadt Halle (Saale), Taxitarifverordnung (in Kraft seit 01.06.2026)",
      url: "https://halle.de/fileadmin/Binaries/Verwaltung/Stadtpolitik_und_Ortsrecht/Satzungen_und_Verordnungen/GB_OB/FB_Sicherheit/SR_305-7_Taxitarifverordnung.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
