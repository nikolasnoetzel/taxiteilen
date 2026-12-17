import type { RouteContent } from "../types";

/**
 * Flughafen Stuttgart ↔ Tübingen. Facts: verified-facts.json → STR:tuebingen
 * has needs_recheck true (X82 PDF from 15.12.2024, 828 PDF from 15.09.2025,
 * rail 2026), so no departure time is printed and the page is noindex.
 * do_not_claim: "X82 ist die frühere Linie 828.", "Am Wochenende gibt es
 * nachts keinen Bus nach Tübingen."
 *
 * Price basis (product_price_checks STR:tuebingen): Stuttgart tariff for
 * Flughafen → Tübingen as reference, rounded down. docs/routes.md: the meter
 * from Tübingen to the airport can come in higher (estimate not printed);
 * Tübingen is also listed as a close case for empty night rides.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "STR:tuebingen",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Stuttgart ↔ Tübingen: zu viert {p4_today_span} p. P.",
    description:
      "Flughafen Stuttgart nach Tübingen im geteilten Taxi: Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Nachts unter der Woche fährt kein Airport-Sprinter.",
    h1: "Taxi teilen: Flughafen Stuttgart ↔ Tübingen",
    primaryQueries: [
      "taxi flughafen stuttgart tübingen",
      "taxi stuttgart flughafen tübingen kosten",
      "was kostet ein taxi vom flughafen stuttgart nach tübingen",
    ],
  },
  intro: [
    "Für die Taxifahrt vom Flughafen Stuttgart nach Tübingen nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected_from_hub}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle.",
    "Ohne Taxi fährst du mit dem Expressbus X82 direkt zum Tübinger Hauptbahnhof oder mit S-Bahn und Regionalzug über Stuttgart. In den Nächten unter der Woche fährt nach dem letzten Bus bis zum Morgen keiner mehr.",
  ],
  facts: [
    {
      id: "frei-vereinbar",
      label: "Taxipreis ab Flughafen nach Tübingen",
      value: "vor Fahrtantritt frei zu vereinbaren",
      note: "Tübingen liegt außerhalb des Stuttgarter Tarifgebiets",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
    {
      id: "preisbasis",
      label: "Grundlage des TaxiTeilen-Richtpreises",
      value: "Taxitarif Stuttgart, Fahrt Flughafen → Tübingen als Referenz, abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
    {
      id: "tarif-lkr-tuebingen",
      label: "Taxitarif für Taxis aus Tübingen",
      value: "Taxitarifverordnung Landkreis Tübingen, in Kraft seit 01.11.2026",
      stand: "2026-12-12",
      sourceIds: ["S6"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach Tübingen: Airport-Sprinter und Bahn",
    hasHardNightGap: true,
    paragraphs: [
      "Der Expressbus X82 ist ein Airport-Sprinter und fährt vom Flughafen ohne Umstieg zum Tübinger Hauptbahnhof. In den Nächten auf Samstag und Sonntag und vor einigen Feiertagen fährt zusätzlich die Linie 828, ebenfalls ein Airport-Sprinter, auch nach Mitternacht.",
      "Mit der Bahn fährst du mit der S2 zum Stuttgarter Hauptbahnhof und steigst dort in den Regionalzug nach Tübingen um. In den Nächten von Montag bis Donnerstag fährt nach der letzten Verbindung mehrere Stunden lang weder Bus noch Bahn; dann bleibt das Taxi.",
      "Die genauen Zeiten prüfen wir für den Fahrplan ab 13.12.2026 gerade. Bis dahin zeigen wir sie nicht.",
    ],
    facts: [
      {
        id: "letzter-x82",
        label: "Letzter X82 ab Flughafen",
        value: "23:48 Uhr, an Tübingen Hbf 0:51 Uhr (Fahrplan ab 15.12.2024)",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: true,
      },
      {
        id: "linie-828",
        label: "Linie 828 in den Nächten auf Samstag und Sonntag",
        value: "0:50, 1:50, 2:50 und 3:50 Uhr (Fahrplan ab 15.09.2025)",
        stand: "2026-12-12",
        sourceIds: ["S1", "S3"],
        needsRecheck: true,
      },
      {
        id: "letzte-bahn",
        label: "Letzte Bahnverbindung, Nächte Montag bis Donnerstag",
        value: "S2 0:08 Uhr, MEX 12 ab Stuttgart Hbf 0:48 Uhr, an Tübingen 1:50 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S4", "S7"],
        needsRecheck: true,
      },
      {
        id: "erster-x82",
        label: "Erster X82 am Morgen",
        value: "4:48 Uhr Montag bis Freitag, 5:48 Uhr samstags, 6:48 Uhr sonntags",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Tübingen Hbf",
        last: "Expressbus X82; am Wochenende nachts Linie 828",
        first: "Expressbus X82",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3"],
        needsRecheck: true,
      },
    ],
    timetableBasis: "X82: Fahrplan gültig ab 15.12.2024; 828: Fahrplan gültig ab 15.09.2025; Bahn: Fahrplan 2026 (DB-Aushänge)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4", "S7"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi nach Tübingen kostet",
    paragraphs: [
      "Der Stuttgarter Taxitarif gilt ab Flughafen nur bis Stuttgart und in den Landkreis Esslingen. Für Tübingen ist der Preis laut Verordnung vor Fahrtantritt frei zu vereinbaren.",
      "Unseren Richtpreis von {richtpreis_from_hub} haben wir nach dem Stuttgarter Tarif für die Fahrt vom Flughafen nach Tübingen berechnet; nachts auf leeren Straßen kann der Taxameter etwas darunter bleiben. Vereinbart der Initiator den Preis vor dem Einsteigen mit dem Fahrer, wissen alle vorher, was das Taxi kostet.",
      "Für Taxis aus Tübingen gilt die Taxitarifverordnung des Landkreises Tübingen. Zum Flughafen nennen wir deshalb einen Richtpreis von {richtpreis_to_hub}. Vereinbart der Initiator den Preis bei der Bestellung mit der Zentrale, steht der Betrag vorher fest.",
    ],
    sourceIds: ["S5", "S6"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den genauen Treffpunkt am Flughafen legt der Initiator in der Fahrt fest. Für die Fahrt zum Flughafen gibt er den Abholort in Tübingen an, zum Beispiel am Hauptbahnhof.",
    ],
    sourceIds: [],
  },
  localTips: [
    "Zuerst stehen die beiden Tübinger Zentralen in der Liste, dann die Taxi-Auto-Zentrale Stuttgart. Für die Fahrt ab Flughafen ruft der Initiator am besten zuerst in Stuttgart an.",
    "Landest du in einer Nacht auf Samstag oder Sonntag, fährt die Linie 828 auch nach Mitternacht nach Tübingen. Das Taxi lohnt sich dann vor allem mit viel Gepäck oder für eine Adresse abseits des Hauptbahnhofs.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Stuttgart nach Tübingen?",
      a: "Ab Flughafen ist der Preis nach Tübingen frei zu vereinbaren. Der Richtpreis von TaxiTeilen liegt bei {richtpreis_from_hub}, berechnet nach dem Stuttgarter Tarif. Zu viert zahlst du heute {p4_today_from_hub}. Voraussichtlich zahlst du zu zweit {p2_expected_from_hub} und zu viert {p4_expected_from_hub}, jeweils inklusive {fee_percent} Servicegebühr.",
      sourceIds: ["S5"],
    },
    {
      q: "Was kostet ein Taxi von Tübingen zum Flughafen Stuttgart?",
      a: "Bei TaxiTeilen gilt zum Flughafen ein Richtpreis von {richtpreis_to_hub}. Ein Taxi aus Tübingen fährt nach dem Tarif des Landkreises Tübingen, der für diese Richtung mehr ergeben kann; der Initiator vereinbart den Preis deshalb bei der Bestellung.",
      sourceIds: ["S6"],
    },
    {
      q: "Fährt nachts ein Bus vom Flughafen Stuttgart nach Tübingen?",
      a: "In den Nächten auf Samstag und Sonntag ja, mit der Linie 828. Unter der Woche fährt nach dem letzten X82 bis zum Morgen kein Bus. Die genauen Zeiten für den neuen Fahrplan prüfen wir gerade.",
      sourceIds: ["S1", "S3"],
    },
    {
      q: "Wie lange dauert die Taxifahrt vom Flughafen nach Tübingen?",
      a: "Etwa {duration_min} Minuten für {distance_km} Kilometer, je nach Verkehr.",
    },
  ],
  doNotClaim: [
    "X82 ist die frühere Linie 828",
    "Am Wochenende gibt es nachts keinen Bus nach Tübingen",
    "bis zu 75",
  ],
  sources: [
    {
      id: "S1",
      title: "FMO, Airport-Sprinter",
      url: "https://www.fmobus.de/angebot/rbb-Airport-Sprinter",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Fahrplan Expressbus X82 (gültig ab 15.12.2024)",
      url: "https://assets.static-bahn.de/dam/jcr:42382b8a-7310-4ff7-b6fb-73ea24ded8b1/X82_ohne%20Baustelle.2024-12-12-08-37-31.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Fahrplan Linie 828 (gültig ab 15.09.2025)",
      url: "https://assets.static-bahn.de/dam/jcr:ee0273f4-46e7-4c88-996d-ee9c82947591/828_ab_15.09.2025-10-08-10-57-38.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "DB-Aushang Abfahrt Stuttgart Hbf, gültig ab 14.06.2026 (Fahrplan 2026)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_6071.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Landeshauptstadt Stuttgart, Rechtsverordnung 1/15 über Beförderungsentgelte im Taxenverkehr (01.10.2022)",
      url: "https://www.stuttgart.de/medien/ibs/1-15.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Landkreis Tübingen, Taxitarifverordnung (in Kraft seit 01.11.2026)",
      url: "https://www.kreis-tuebingen.de/site/LRA-Tuebingen-Internet-2022/get/documents_E-565664843/lra_tuebingen/Objekte_Internet/01%20Kreisrecht/Taxitarifverordnung_LkTue_bf.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "DB-Aushang Abfahrt Stuttgart Flughafen/Messe, gültig ab 14.12.2025 (Fahrplan 2026)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_1824.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
