import type { AirportContent } from "../types";

/**
 * Flughafen Stuttgart. Facts: verified-facts.json → STR. Both routes have
 * needs_recheck true (S2 times from the 2026 DB poster, X82/828 from PDFs of
 * 2024/2025), so no departure time is printed and the airport page stays
 * noindex until STR:stuttgart passes the gate. The airport website was
 * blocked (HTTP 403): no airport statement is used, also not the S-Bahn
 * frequency from a search excerpt in research/facts/stuttgart.md.
 *
 * Tariff (verified, confidence medium): RVO Stuttgart 1/15 of 01.10.2022 for
 * rides from Leinfelden-Echterdingen and Filderstadt to Stuttgart and the
 * Landkreis Esslingen; beyond that the fare is "vor Fahrtantritt frei zu
 * vereinbaren". Price basis (product_price_checks): STR:stuttgart from that
 * tariff, STR:tuebingen from the same tariff for Flughafen → Tübingen.
 */
const stuttgart: AirportContent = {
  kind: "airport",
  airportSlug: "stuttgart",
  hubCode: "STR",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Stuttgart: Kosten, Tarif, letzte S-Bahn",
    description:
      "Taxi vom Flughafen Stuttgart in die Stadt: Richtpreis {richtpreis_from_hub} bei TaxiTeilen, zu viert heute {p4_today_from_hub}, ca. {p4_expected_from_hub} pro Person. Nach Tübingen {tuebingen.richtpreis_from_hub}. Tarif ohne Nachtzuschlag.",
    h1: "Taxi vom Flughafen Stuttgart: Kosten, letzte S-Bahn und Taxi teilen",
    primaryQueries: [
      "taxi flughafen stuttgart kosten",
      "was kostet ein taxi vom flughafen stuttgart nach tübingen",
      "letzte s bahn flughafen stuttgart",
      "nachtbus flughafen stuttgart",
    ],
  },
  intro: [
    "Ein Taxi vom Flughafen Stuttgart in die Stadt hat bei TaxiTeilen einen Richtpreis von {richtpreis_from_hub} für das ganze Taxi, nach Tübingen {tuebingen.richtpreis_from_hub}. Zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} bis Stuttgart und {tuebingen.p4_expected_from_hub} bis Tübingen, inklusive Servicegebühr; abgerechnet wird nach dem Beleg. In die Stadt fährt die S2 direkt zum Hauptbahnhof, nach Tübingen der Expressbus X82; beide fahren unter der Woche nachts nicht durch.",
  ],
  facts: [
    {
      id: "tarif-gebiet",
      label: "Taxitarif ab Flughafen",
      value: "Stuttgarter Tarif für Fahrten nach Stuttgart und in den Landkreis Esslingen",
      note: "gilt für Fahrten aus Leinfelden-Echterdingen und Filderstadt, wo der Flughafen liegt",
      stand: "2026-12-12",
      sourceIds: ["S2"],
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
    {
      id: "frei-vereinbar",
      label: "Fahrten weiter hinaus, etwa nach Tübingen",
      value: "Preis vor Fahrtantritt frei zu vereinbaren",
      stand: "2026-12-12",
      sourceIds: ["S2"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Stuttgart kostet",
    paragraphs: [
      "Der Flughafen liegt auf den Gemarkungen von Leinfelden-Echterdingen und Filderstadt. Für Fahrten von dort nach Stuttgart und in den Landkreis Esslingen gilt die Stuttgarter Tarifverordnung: {fact:tarif}. Einen Nachtzuschlag gibt es nicht; ab fünf Fahrgästen kommt der Zuschlag fürs Großraumtaxi dazu, {fact:grossraum}.",
      "Für Fahrten über dieses Gebiet hinaus, also auch nach Tübingen, ist der Preis laut Verordnung vor Fahrtantritt frei zu vereinbaren.",
      "TaxiTeilen hat beide Richtpreise nach diesem Tarif berechnet: ab Flughafen {richtpreis_from_hub} nach Stuttgart und {tuebingen.richtpreis_from_hub} nach Tübingen, jeweils für das ganze Taxi.",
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
  },
  night: {
    heading: "Letzte S-Bahn und Nachtbus ab Flughafen Stuttgart",
    hasHardNightGap: true,
    paragraphs: [
      "Die S2 fährt vom Flughafen direkt zum Stuttgarter Hauptbahnhof. In den Nächten von Montag bis Donnerstag fährt sie nach Mitternacht mehrere Stunden lang nicht. In den Nächten auf Samstag und Sonntag fuhr sie im Fahrplan 2026 auch nachts.",
      "Nach Tübingen fährt der Expressbus X82, ein Airport-Sprinter, direkt bis zum Tübinger Hauptbahnhof. In den Nächten auf Samstag und Sonntag fährt zusätzlich die Linie 828, ebenfalls ein Airport-Sprinter.",
      "Die genauen Zeiten prüfen wir für den Fahrplan ab 13.12.2026 gerade. Bis dahin zeigen wir sie nicht.",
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
      {
        destination: "Tübingen Hbf",
        last: "Expressbus X82; am Wochenende nachts Linie 828",
        first: "Expressbus X82",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5", "S6"],
        needsRecheck: true,
      },
    ],
    timetableBasis: "S2: Fahrplan 2026 (DB-Aushang gültig ab 14.12.2025); X82: Fahrplan gültig ab 15.12.2024; 828: Fahrplan gültig ab 15.09.2025",
    stand: "2026-12-12",
    sourceIds: ["S1", "S4", "S5", "S6"],
    needsRecheck: true,
  },
  waysIntoTown: {
    heading: "Vom Flughafen Stuttgart in die Stadt: S-Bahn, Bus, Taxi",
    rows: [
      {
        mode: "S2",
        travelTime: "direkt bis Stuttgart Hbf",
        night: "unter der Woche nachts mehrere Stunden Pause; Zeiten für den neuen Fahrplan werden geprüft",
        sourceIds: ["S1"],
      },
      {
        mode: "Expressbus X82 nach Tübingen",
        travelTime: "direkt bis Tübingen Hbf",
        night: "unter der Woche nachts Pause; am Wochenende nachts Linie 828",
        sourceIds: ["S4", "S5", "S6"],
      },
      {
        mode: "Taxi",
        travelTime: "je nach Verkehr",
        night: "Stuttgarter Tarif ohne Nachtzuschlag; nach Tübingen Preis vorher vereinbaren",
        sourceIds: ["S2"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Richtpreis {richtpreis_from_hub} nach Stuttgart, {tuebingen.richtpreis_from_hub} nach Tübingen",
      },
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den genauen Treffpunkt am Flughafen legt der Initiator in der Fahrt fest. Landet ihr mit verschiedenen Flügen, klärt ihr im Gruppenchat, wer wo wartet.",
      "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
    ],
    sourceIds: [],
  },
  localTips: [
    "Unter der Woche ist die Nacht das Problem: Wer spät landet, hat bis zum Morgen weder S2 noch X82. Leg die Fahrt dann schon vor dem Abflug an, damit andere einen Platz buchen können.",
    "Nach Tübingen ist der Preis ab Flughafen frei zu vereinbaren. Der Initiator vereinbart deshalb vor dem Einsteigen einen Preis mit dem Fahrer.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Stuttgart in die Innenstadt?",
      a: "Am Stand fährt das Taxi nach dem Stuttgarter Tarif ohne Nachtzuschlag. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_from_hub} für das ganze Taxi; zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} inklusive {fee_percent} Servicegebühr.",
      sourceIds: ["S2"],
    },
    {
      q: "Was kostet ein Taxi vom Flughafen Stuttgart nach Tübingen?",
      a: "Ab Flughafen ist der Preis nach Tübingen laut Verordnung vor der Fahrt frei zu vereinbaren. Der Richtpreis von TaxiTeilen liegt bei {tuebingen.richtpreis_from_hub} für das ganze Taxi, berechnet nach dem Stuttgarter Tarif. Zu viert zahlst du heute {tuebingen.p4_today_from_hub}, voraussichtlich {tuebingen.p4_expected_from_hub}.",
      sourceIds: ["S2"],
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen Stuttgart?",
      a: "Unter der Woche fährt die S2 nach Mitternacht mehrere Stunden lang nicht, am Wochenende fuhr sie im Fahrplan 2026 auch nachts. Die genauen Zeiten für den neuen Fahrplan prüfen wir gerade.",
      sourceIds: ["S1"],
    },
    {
      q: "Gibt es einen Nachtbus vom Flughafen Stuttgart?",
      a: "Nach Tübingen fährt in den Nächten auf Samstag und Sonntag die Linie 828. Zu Nachtbussen in die Stuttgarter Innenstadt haben wir keine geprüften Angaben.",
      sourceIds: ["S5", "S6"],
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
    {
      id: "S4",
      title: "FMO, Airport-Sprinter",
      url: "https://www.fmobus.de/angebot/rbb-Airport-Sprinter",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Fahrplan Expressbus X82 (gültig ab 15.12.2024)",
      url: "https://assets.static-bahn.de/dam/jcr:42382b8a-7310-4ff7-b6fb-73ea24ded8b1/X82_ohne%20Baustelle.2024-12-12-08-37-31.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Fahrplan Linie 828 (gültig ab 15.09.2025)",
      url: "https://assets.static-bahn.de/dam/jcr:ee0273f4-46e7-4c88-996d-ee9c82947591/828_ab_15.09.2025-10-08-10-57-38.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default stuttgart;
