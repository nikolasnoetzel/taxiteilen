import type { AirportContent } from "../types";

/**
 * Flughafen Leipzig/Halle. Facts: verified-facts.json → LEJ. Both routes have
 * needs_recheck true (S5 times from the 2026 DB poster, NXL times without a
 * validity date), so no departure time is printed anywhere and the airport
 * page stays noindex until LEJ:leipzig passes the gate.
 *
 * Shown without recheck: the airport's own statements (S5/S5X every half
 * hour, 14 min from Leipzig Hbf, 10 min from Halle Hbf, NXL night bus exists,
 * LVB, MDV tariff). Not shown: any tariff number (taxi_tariff_note: "Keine
 * Tarifzahlen veröffentlichen"), the third-party tariff figures and the meter
 * estimates in research/facts/leipzig-halle.md.
 *
 * Price basis (product_price_checks): LEJ:leipzig from the Leipzig
 * Flughafentarif (BefEntgVO § 2 Abs. 5), LEJ:halle-saale from the Halle
 * Flughafentarif (TTVO § 4 / Anlage 2), both rounded down.
 */
const leipzigHalle: AirportContent = {
  kind: "airport",
  airportSlug: "leipzig-halle",
  hubCode: "LEJ",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Leipzig/Halle: Kosten, letzte S-Bahn, Nachtbus",
    description:
      "Taxi vom Flughafen Leipzig/Halle nach Leipzig: Richtpreis {richtpreis_from_hub} bei TaxiTeilen, zu viert heute {p4_today_from_hub}, ca. {p4_expected_from_hub} pro Person. Nach Halle {halle-saale.richtpreis_from_hub}. S5 und Nachtbus NXL.",
    h1: "Taxi vom Flughafen Leipzig/Halle: Kosten, letzte S-Bahn und Taxi teilen",
    primaryQueries: [
      "taxi leipzig flughafen kosten",
      "taxi leipzig flughafen hauptbahnhof kosten",
      "kosten taxi leipzig flughafen innenstadt",
      "nachtbus flughafen leipzig",
    ],
  },
  intro: [
    "Ein Taxi vom Flughafen Leipzig/Halle nach Leipzig hat bei TaxiTeilen einen Richtpreis von {richtpreis_from_hub} für das ganze Taxi, nach Halle {halle-saale.richtpreis_from_hub}. Zu viert zahlst du bis Leipzig heute {p4_today_from_hub} und voraussichtlich {p4_expected_from_hub}, bis Halle heute {halle-saale.p4_today_from_hub} und voraussichtlich {halle-saale.p4_expected_from_hub}, inklusive Servicegebühr; abgerechnet wird nach dem Beleg. Tagsüber bist du mit der S-Bahn in {fact:fahrzeit-leipzig} am Leipziger Hauptbahnhof; nachts fährt sie nicht durch.",
  ],
  facts: [
    {
      id: "s-bahn",
      label: "S-Bahn zum Flughafen",
      value: "S5 und S5X im Halbstundentakt",
      note: "Angabe des Flughafens",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "fahrzeit-leipzig",
      label: "Fahrzeit S-Bahn ab Leipzig Hbf",
      value: "14 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "fahrzeit-halle",
      label: "Fahrzeit S-Bahn ab Halle Hbf",
      value: "10 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "lage",
      label: "Lage des Flughafens",
      value: "Schkeuditz, Landkreis Nordsachsen",
      stand: "2026-12-12",
      sourceIds: ["S6"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Leipzig/Halle kostet",
    paragraphs: [
      "Der Flughafen liegt in Schkeuditz, zwischen Leipzig und Halle. Einen Richtwert für die Taxifahrt in die Städte nennt er auf seiner Anreiseseite nicht.",
      "Leipzig und Halle haben in ihren Taxitarifen jeweils einen eigenen Flughafentarif für Fahrten zwischen Stadt und Flughafen. Danach haben wir unsere Richtpreise berechnet: {richtpreis_from_hub} nach Leipzig und {halle-saale.richtpreis_from_hub} nach Halle, jeweils für das ganze Taxi und in beide Richtungen.",
      "Der Leipziger Stadtrat hat im Juli 2026 höhere Taxipreise beschlossen. Laut Leipziger Internet Zeitung endete damit der gemeinsame Mitteldeutsche Taxitarif; Halle hat eine eigene Taxitarifverordnung.",
    ],
    facts: [
      {
        id: "preisbasis-leipzig",
        label: "Grundlage des Richtpreises nach Leipzig",
        value: "Flughafentarif der Leipziger Verordnung über Beförderungsentgelte (§ 2 Abs. 5), abgerundet",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "preisbasis-halle",
        label: "Grundlage des Richtpreises nach Halle",
        value: "Flughafentarif der Taxitarifverordnung Halle (§ 4, Anlage 2), abgerundet",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "tarif-leipzig-2026",
        label: "Taxitarif Leipzig",
        value: "höhere Preise, vom Stadtrat am 2. Juli 2026 beschlossen",
        note: "damit endete laut Bericht der Mitteldeutsche Taxitarif",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Letzte S-Bahn und Nachtbus ab Flughafen Leipzig/Halle",
    hasHardNightGap: true,
    paragraphs: [
      "Die S5 und S5X fahren nachts nicht durch. Nach Leipzig fährt die letzte S-Bahn deutlich später als nach Halle. Danach fährt laut Flughafen noch der Nachtbus NXL der Leipziger Verkehrsbetriebe zum Leipziger Hauptbahnhof, aber nur wenige Male pro Nacht.",
      "Nach Halle gibt es nach der letzten S-Bahn jede Nacht mehrere Stunden lang keine Verbindung. Wer dann landet, kommt nur mit dem Taxi nach Halle.",
      "Die genauen Abfahrtszeiten prüfen wir für den Fahrplan ab 13.12.2026 gerade. Bis dahin zeigen wir sie nicht.",
    ],
    facts: [
      {
        id: "nxl",
        label: "Nachtbus NXL zum Leipziger Hauptbahnhof",
        value: "zwei Fahrten pro Nacht laut Flughafen, Zeiten ohne Gültigkeitsangabe",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Leipzig Hbf",
        last: "S5 (Fahrplan 2026), danach Nachtbus NXL",
        first: "S5 (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: true,
      },
      {
        destination: "Halle (Saale) Hbf",
        last: "S5 (Fahrplan 2026)",
        first: "S5 (Fahrplan 2026)",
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
  waysIntoTown: {
    heading: "Vom Flughafen Leipzig/Halle in die Stadt: S-Bahn, Nachtbus, Taxi",
    rows: [
      {
        mode: "S5 und S5X",
        travelTime: "14 Minuten bis Leipzig Hbf, 10 Minuten bis Halle Hbf",
        night: "fährt nachts nicht durch; die Zeiten für den neuen Fahrplan werden geprüft",
        sourceIds: ["S1"],
      },
      {
        mode: "Nachtbus NXL",
        travelTime: "bis Leipzig Hbf",
        night: "wenige Fahrten pro Nacht, nur nach Leipzig",
        sourceIds: ["S1"],
      },
      {
        mode: "Taxi",
        travelTime: "je nach Verkehr",
        night: "etwa {duration_min} Minuten nach Leipzig und {halle-saale.duration_min} Minuten nach Halle; einen Richtwert für den Preis nennt der Flughafen nicht",
        sourceIds: ["S1"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Richtpreis {richtpreis_from_hub} nach Leipzig, {halle-saale.richtpreis_from_hub} nach Halle",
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
    "Nach Halle ist die Nachtlücke länger als nach Leipzig, und es fährt kein Nachtbus. Wer spät nach Halle will, legt die Fahrt am besten schon vor dem Abflug an.",
    "Für Halle ruft der Initiator zuerst eine Hallenser Zentrale an, für Leipzig das Leipziger Funktaxi. Die Nummern stehen auf den Seiten der beiden Strecken.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Leipzig zum Hauptbahnhof?",
      a: "Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_from_hub} für das ganze Taxi, berechnet nach dem Leipziger Flughafentarif. Zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}, zu zweit {p2_expected_from_hub}, jeweils inklusive {fee_percent} Servicegebühr.",
      sourceIds: ["S3"],
    },
    {
      q: "Was kostet ein Taxi vom Flughafen Leipzig/Halle nach Halle?",
      a: "Bei TaxiTeilen liegt der Richtpreis bei {halle-saale.richtpreis_from_hub} für das ganze Taxi, berechnet nach dem Flughafentarif der Stadt Halle. Zu viert zahlst du heute {halle-saale.p4_today_from_hub}, voraussichtlich {halle-saale.p4_expected_from_hub}.",
      sourceIds: ["S4"],
    },
    {
      q: "Gibt es einen Nachtbus vom Flughafen Leipzig?",
      a: "Ja, laut Flughafen fährt der Nachtbus NXL der Leipziger Verkehrsbetriebe im MDV-Tarif zum Leipziger Hauptbahnhof, allerdings nur wenige Male pro Nacht. Die Abfahrtszeiten für den neuen Fahrplan prüfen wir gerade. Nach Halle fährt nachts kein Bus.",
      sourceIds: ["S1"],
    },
    {
      q: "Wie lange fährt die S-Bahn vom Flughafen nach Leipzig?",
      a: "Die S5 und S5X brauchen laut Flughafen {fact:fahrzeit-leipzig} bis zum Leipziger Hauptbahnhof und fahren tagsüber im Halbstundentakt. Nachts gibt es eine Lücke; die genauen Zeiten prüfen wir für den neuen Fahrplan.",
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
      title: "Stadt Leipzig, Verordnung über Beförderungsentgelte im Taxenverkehr",
      url: "https://www.leipzig.de/service-portal/satzungen/details/satzung/3-10-2/download",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Stadt Halle (Saale), Taxitarifverordnung (in Kraft seit 01.06.2026)",
      url: "https://halle.de/fileadmin/Binaries/Verwaltung/Stadtpolitik_und_Ortsrecht/Satzungen_und_Verordnungen/GB_OB/FB_Sicherheit/SR_305-7_Taxitarifverordnung.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Leipziger Internet Zeitung, 13.07.2026: Taxipreise in Leipzig steigen",
      url: "https://www.l-iz.de/wirtschaft/mobilitaet/2026/07/stadtrat-tagte-die-taxipreise-in-leipzig-steigen-um-75-prozent-664023",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Wikipedia, Flughafen Leipzig/Halle",
      url: "https://de.wikipedia.org/wiki/Flughafen_Leipzig/Halle",
      accessed: "2026-12-12",
    },
  ],
};

export default leipzigHalle;
