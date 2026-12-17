import type { RouteContent } from "../types";

/**
 * Flughafen Stuttgart ↔ Stuttgart. Facts: verified-facts.json → STR:stuttgart
 * has needs_recheck true (S2 times from the 2026 DB poster), so no departure
 * time is printed and the page is noindex.
 *
 * Price basis (product_price_checks STR:stuttgart): Stuttgart tariff RVO 1/15,
 * both directions, rounded down. Tariff numbers are verified (confidence
 * medium) and shown with their source.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "STR:stuttgart",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Stuttgart ↔ Hauptbahnhof: zu viert {p4_today_span} p. P.",
    description:
      "Flughafen Stuttgart zum Hauptbahnhof im geteilten Taxi: Richtpreis {richtpreis_from_hub} nach Stuttgarter Tarif, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Kein Nachtzuschlag.",
    h1: "Taxi teilen: Flughafen Stuttgart ↔ Stuttgart",
    primaryQueries: ["taxi stuttgart hauptbahnhof flughafen preis", "taxi flughafen stuttgart kosten"],
  },
  intro: [
    "Für die Taxifahrt vom Flughafen Stuttgart in die Stadt nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected_from_hub}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle.",
    "Den Richtpreis haben wir nach dem Stuttgarter Taxitarif berechnet, der keinen Nachtzuschlag kennt. Die S2 fährt direkt zum Hauptbahnhof, macht in den Nächten unter der Woche aber mehrere Stunden Pause.",
  ],
  facts: [
    {
      id: "preisbasis",
      label: "Grundlage des Richtpreises",
      value: "Taxitarif Stuttgart (Rechtsverordnung 1/15), abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S2", "S3"],
      needsRecheck: false,
    },
    {
      id: "nachtzuschlag",
      label: "Nachtzuschlag im Taxi",
      value: "keiner",
      stand: "2026-12-12",
      sourceIds: ["S2"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach Stuttgart: letzte S-Bahn und Nachtlücke",
    hasHardNightGap: true,
    paragraphs: [
      "Die S2 fährt vom Flughafen ohne Umstieg zum Stuttgarter Hauptbahnhof. In den Nächten von Montag bis Donnerstag fährt sie nach der letzten Abfahrt mehrere Stunden lang nicht; wer dann landet, kommt nur mit dem Taxi in die Stadt.",
      "In den Nächten auf Samstag und Sonntag fuhr die S2 im Fahrplan 2026 auch nachts. Ob das im neuen Fahrplan so bleibt und wann genau die Züge fahren, prüfen wir gerade. Bis dahin zeigen wir keine Zeiten.",
    ],
    facts: [
      {
        id: "letzte-s2",
        label: "Letzte S2 in den Nächten Montag bis Donnerstag",
        value: "0:38 Uhr, an Stuttgart Hbf 1:05 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: true,
      },
      {
        id: "s2-wochenende",
        label: "S2 in den Nächten auf Samstag und Sonntag",
        value: "stündlich 1:08, 2:08, 3:08 und 4:08 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: true,
      },
      {
        id: "erste-s2",
        label: "Erste S2 am Morgen",
        value: "5:08 Uhr, an Stuttgart Hbf 5:35 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Stuttgart Hbf",
        last: "S2 (Fahrplan 2026)",
        first: "S2 (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: true,
      },
    ],
    timetableBasis: "Fahrplan 2026 (DB-Aushang gültig ab 14.12.2025)",
    stand: "2026-12-12",
    sourceIds: ["S1"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi in die Stuttgarter Innenstadt kostet",
    paragraphs: [
      "Für Fahrten vom Flughafen nach Stuttgart gilt die Stuttgarter Tarifverordnung, weil der Flughafen auf den Gemarkungen von Leinfelden-Echterdingen und Filderstadt liegt: {fact:tarif}. Einen Nachtzuschlag gibt es nicht.",
      "Nach diesem Tarif haben wir den Richtpreis von {richtpreis_to_hub} für die {distance_km} Kilometer zum Hauptbahnhof berechnet. Er gilt in beide Richtungen; abgerechnet wird der Beleg. Wollt ihr zu einer Adresse weit weg vom Hauptbahnhof, sprecht das vorher im Gruppenchat ab.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Taxitarif Stuttgart (Rechtsverordnung 1/15)",
        value: "Grundpreis 4,20 €, Mindestfahrpreis 4,30 €; bis 4 Kilometer 3,00 € pro Kilometer, danach 2,50 €; Wartezeit 38 € pro Stunde",
        note: "Verordnung vom 01.10.2022; eine neuere Fassung wurde nicht gefunden",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: false,
      },
      {
        id: "grossraum",
        label: "Großraumtaxi ab fünf Fahrgästen",
        value: "7,00 €",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S2", "S3"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den genauen Treffpunkt am Flughafen legt der Initiator in der Fahrt fest. Für die Fahrt zum Flughafen gibt er den Abholort in Stuttgart an, zum Beispiel am Hauptbahnhof.",
    ],
    sourceIds: [],
  },
  localTips: [
    "Für Stuttgart steht die Taxi-Auto-Zentrale in der Liste. Der Initiator ruft an, sobald alle gelandet sind und ihr euer Gepäck habt.",
    "Seid ihr fünf oder mehr, braucht ihr ein Großraumtaxi; dafür kommen laut Tarif {fact:grossraum} dazu. Das klärt der Initiator vorher im Gruppenchat.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Stuttgart zum Hauptbahnhof?",
      a: "Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_to_hub}, berechnet nach dem Stuttgarter Tarif. Zu viert zahlst du heute {p4_today}. Voraussichtlich zahlst du zu zweit {p2_expected}, zu dritt {p3_expected} und zu viert {p4_expected}, jeweils inklusive {fee_percent} Servicegebühr.",
      sourceIds: ["S2"],
    },
    {
      q: "Ist das Taxi in Stuttgart nachts teurer?",
      a: "Nein. Der Stuttgarter Tarif kennt keinen Nachtzuschlag. Abgerechnet wird bei TaxiTeilen ohnehin der Betrag laut Beleg.",
      sourceIds: ["S2"],
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen Stuttgart in die Stadt?",
      a: "Unter der Woche fährt die S2 nach der letzten Abfahrt mehrere Stunden lang nicht, am Wochenende fuhr sie im Fahrplan 2026 auch nachts. Die genauen Zeiten für den neuen Fahrplan prüfen wir gerade.",
      sourceIds: ["S1"],
    },
    {
      q: "Wie lange dauert die Taxifahrt vom Flughafen in die Stadt?",
      a: "Etwa {duration_min} Minuten für {distance_km} Kilometer, je nach Verkehr.",
    },
  ],
  doNotClaim: ["S2 fährt die ganze Nacht", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "DB-Aushang Abfahrt Stuttgart Flughafen/Messe, gültig ab 14.12.2025 (Fahrplan 2026)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_1824.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Landeshauptstadt Stuttgart, Rechtsverordnung 1/15 über Beförderungsentgelte im Taxenverkehr (01.10.2022)",
      url: "https://www.stuttgart.de/medien/ibs/1-15.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Taxi-Auto-Zentrale Stuttgart, Taxitarif",
      url: "https://taxi-auto-zentrale.de/taxitarif-taxirechner",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
