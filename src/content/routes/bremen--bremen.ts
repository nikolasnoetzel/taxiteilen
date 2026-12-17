import type { RouteContent } from "../types";

/**
 * Flughafen Bremen ↔ Bremen. Facts: verified-facts.json → BRE:bremen
 * (needs_recheck true, has_hard_night_gap true, timetable basis 2026) and the
 * airport's taxi statement.
 *
 * The timetable values below are from the 2026 timetable and stay hidden
 * ("wird geprüft") until someone checks the timetable from 13.12.2026 and
 * clears needsRecheck. No Bremen tariff numbers (excluded claim).
 *
 * Price since 12.12.2026: the airport's figure (rund 18 €), docs/routes.md.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "BRE:bremen",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf den Flughafen-Richtwert gesenkt (18 €); die Copy setzt den neuen Snapshot voraus. Noindex bis zur Fahrplanprüfung ab 13.12.2026.",
  seo: {
    title: "Taxi Bremen Flughafen ↔ Hauptbahnhof: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Bremen ↔ Hauptbahnhof: laut Flughafen {fact:taxi-hbf}. Geteilt zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Straßenbahn 6 als Alternative, Stand {stand}.",
    h1: "Taxi teilen: Flughafen Bremen ↔ Bremer Innenstadt",
    primaryQueries: ["taxi bremen flughafen hauptbahnhof", "taxikosten bremen hbf zum flughafen"],
  },
  intro: [
    "Ein Taxi zwischen dem Bremer Hauptbahnhof und dem Flughafen kostet laut Flughafen Bremen {fact:taxi-hbf} und braucht {fact:taxi-hbf-fahrzeit}. Bei TaxiTeilen ist das der Richtpreis fürs ganze Taxi, {richtpreis_to_hub}; teilen sich vier Leute das Taxi, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Preis laut Beleg. Ohne Taxi fährst du mit der Straßenbahn 6 direkt zum Hauptbahnhof.",
    "Auf der kurzen Strecke ist der Betrag pro Kopf klein. Das geteilte Taxi lohnt sich vor allem spät abends, wenn keine Straßenbahn mehr fährt, und mit viel Gepäck.",
  ],
  facts: [
    {
      id: "taxi-hbf",
      label: "Taxi Hauptbahnhof → Flughafen, laut Flughafen",
      value: "rund 18 €",
      note: "Angabe ohne Datum",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "taxi-hbf-fahrzeit",
      label: "Fahrzeit im Taxi ab Hauptbahnhof, laut Flughafen",
      value: "circa 15 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Bremen in die Stadt: Straßenbahn 6",
    hasHardNightGap: true,
    paragraphs: [
      "Vom Flughafen fährt die Straßenbahn 6 der BSAG direkt zum Hauptbahnhof und weiter Richtung Universität. Eine Nachtlinie hält am Flughafen nicht.",
      "Im Fahrplan 2026 fuhr die Straßenbahn nachts mehrere Stunden lang nicht; in den Nächten am Wochenende kam man mit der letzten Bahn und dem Nachtbus N12 ab Gastfeldstraße noch in die Innenstadt. Die Zeiten für den Fahrplan ab 13.12.2026 prüfen wir gerade, deshalb stehen hier keine Uhrzeiten.",
      "In der Lücke bleibt nur das Taxi. Für die {distance_km} Kilometer braucht es etwa {duration_min} Minuten.",
    ],
    facts: [
      {
        id: "letzte-6",
        label: "Letzte Straßenbahn 6 zum Hauptbahnhof",
        value: "23:24 und 23:44 Uhr, an Hauptbahnhof-Nord 23:42 bzw. 0:02 Uhr (Fahrplan 2026, Mo–Do)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
      {
        id: "erste-6",
        label: "Erste Verbindung am Morgen",
        value: "Straßenbahn 6 ab 5:04 Uhr; Samstagmorgen 4:44 Uhr mit Straßenbahn 6 und Bus 120 (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
      {
        id: "luecke",
        label: "Nachtlücke am Flughafen",
        value: "etwa 0:00 bis 5:00 Uhr, am Wochenende etwa 0:15 bis 4:45 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Bremen Hbf",
        last: "Straßenbahn 6",
        first: "Straßenbahn 6",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
    ],
    notes: ["Am 12.12.2026 hatte die Fahrplanauskunft noch keine Daten ab dem 13.12.2026. Die Zeiten von 2026 zeigen wir deshalb nicht."],
    timetableBasis: "Fahrplan 2026 (Abfragen für 10. bis 12.12.2026); Fahrplan ab 13.12.2026 noch nicht geprüft",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi zwischen Flughafen und Hauptbahnhof kostet",
    paragraphs: [
      "Der Flughafen Bremen nennt für die Fahrt vom Hauptbahnhof {fact:taxi-hbf} bei {fact:taxi-hbf-fahrzeit} Fahrzeit. Diesen Betrag nimmt TaxiTeilen als Richtpreis fürs ganze Taxi, in beide Richtungen: {richtpreis_to_hub}. Bezahlt wird am Ende, was auf dem Beleg steht, zu gleichen Teilen für alle.",
      "Zu viert zahlst du heute {p4_today}. Voraussichtlich zahlst du zu viert {p4_expected}, zu dritt {p3_expected} und zu zweit {p2_expected}, jeweils inklusive Servicegebühr. Tarifzahlen für Bremen drucken wir nicht ab, weil wir den amtlichen Text der Tarifordnung nicht abrufen konnten.",
    ],
    sourceIds: ["S1"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen legt der Initiator den Treffpunkt beim Anlegen der Fahrt fest, zum Beispiel am Ausgang der Ankunftshalle. Landet jemand später, klärt ihr das im Gruppenchat.",
      "Für die Fahrt zum Flughafen ist der Hauptbahnhof ein einfacher Treffpunkt. Das Taxi bestellt der Initiator dorthin, etwa bei Taxi-Ruf Bremen; die Nummer steht unter Taxizentralen.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Tagsüber ist die Straßenbahn 6 meist die einfachere Wahl. Wenn du spät landest, leg die Fahrt vor dem Abflug an; Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Bremen zum Hauptbahnhof?",
      a: "Laut Flughafen Bremen {fact:taxi-hbf}, die Fahrt dauert {fact:taxi-hbf-fahrzeit}. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today} und am Ende voraussichtlich {p4_expected}.",
      sourceIds: ["S1"],
    },
    {
      q: "Wie komme ich nachts vom Flughafen Bremen in die Stadt?",
      a: "Mit der Straßenbahn 6 zum Hauptbahnhof, solange sie fährt. Im Fahrplan 2026 fuhr sie nachts mehrere Stunden nicht; die Zeiten ab dem 13.12.2026 prüfen wir gerade. In dieser Zeit bleibt das Taxi, allein oder geteilt.",
      sourceIds: ["S1"],
    },
    {
      q: "Wer bestellt und bezahlt das Taxi?",
      a: "Der Initiator. Er bestellt das Taxi, zum Beispiel bei Taxi-Ruf Bremen, und bezahlt den Fahrer. Die Mitfahrer zahlen ihren Anteil vorab bei TaxiTeilen; der Initiator bekommt ihn frühestens 48 Stunden nach der Abfahrt ausgezahlt.",
    },
    {
      q: "Gilt der Preis auch vom Hauptbahnhof zum Flughafen?",
      a: "Ja. Der Richtpreis von {richtpreis_to_hub} gilt in beide Richtungen.",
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
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar bei bahn.de), Flughafen Bremen → Bremen Hbf, 12.12.2026 ab 0:30 Uhr (Fahrplan 2026)",
      url: "https://www.bahn.de/buchung/start",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar bei bahn.de), Abfahrten Flughafen Bremen, 11.12.2026 ab 23 Uhr (Fahrplan 2026)",
      url: "https://www.bahn.de/buchung/start",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
