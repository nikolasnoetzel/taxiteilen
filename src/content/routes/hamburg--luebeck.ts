import type { RouteContent } from "../types";

/**
 * Hamburg Airport ↔ Lübeck. Facts: verified-facts.json → HAM:luebeck has
 * needs_recheck true (2026 timetable, RE8 times 2027 not checked), so the
 * night block is "wird geprüft" and the page stays noindex. The S1 times at
 * the airport come from HAM:hamburg (2027, verified) and are shown outside the
 * recheck block. Price basis: product_price_checks HAM:luebeck (Hamburger
 * Taxenordnung, Flughafen → Lübeck Hbf, abgerundet).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "HAM:luebeck",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Hamburg ↔ Lübeck: zu viert {p4_today_span} p. P.",
    description:
      "Hamburg Airport nach Lübeck im geteilten Taxi: Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Keine Direktbahn: S1 zum Hauptbahnhof, dort umsteigen.",
    h1: "Taxi teilen: Hamburg Airport ↔ Lübeck",
    primaryQueries: ["taxi flughafen hamburg nach lübeck", "taxi lübeck hamburg flughafen preise"],
  },
  intro: [
    "Für die Taxifahrt von Hamburg Airport nach Lübeck nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Zu viert zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer, am Ende voraussichtlich {p4_expected_from_hub}. Eine direkte Bahn gibt es nicht: Du fährst mit der S1 zum Hamburger Hauptbahnhof und steigst dort in den Regionalexpress nach Lübeck um.",
  ],
  facts: [
    {
      id: "preisbasis",
      label: "Grundlage des Richtpreises",
      value: "Hamburger Taxenordnung, Fahrt Flughafen → Lübeck Hbf, abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S4"],
      needsRecheck: false,
    },
    {
      id: "festpreis-umland",
      label: "Festpreis mit dem Taxi",
      value: "für Ziele außerhalb Hamburgs vereinbar",
      note: "über die Taxenvermittler auch vorab für bestellte Fahrten",
      stand: "2026-12-12",
      sourceIds: ["S3"],
      needsRecheck: false,
    },
    {
      id: "letzte-s1",
      label: "Letzte S1 ab Flughafen zum Hauptbahnhof, Nacht auf Mittwoch",
      value: "0:14 Uhr",
      note: "Nacht auf Samstag 0:34 Uhr; erste S1 am Morgen 4:32 Uhr",
      stand: "2026-12-12",
      sourceIds: ["S5", "S6"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach Lübeck: S1 und Regionalexpress",
    hasHardNightGap: true,
    paragraphs: [
      "Nach Lübeck fährst du mit der S1 zum Hamburger Hauptbahnhof und steigst dort in den RE8 oder RE80 um. Welche Verbindung nachts als letzte in Lübeck ankommt, prüfen wir für den neuen Fahrplan gerade; die Zeiten aus dem alten Fahrplan zeigen wir deshalb nicht.",
      "Die S1 selbst haben wir für den neuen Fahrplan geprüft, ihre letzte Abfahrt steht oben unter „Auf einen Blick“. Landest du später, kommst du mit der Bahn erst am Morgen weiter, und für die Strecke nach Lübeck bleibt das Taxi.",
    ],
    facts: [
      {
        id: "letzte-verbindung",
        label: "Letzte Verbindung nach Lübeck Hbf",
        value: "S1 0:12 Uhr, RE8 ab Hamburg Hbf 1:06 Uhr, an Lübeck Hbf 1:52 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: true,
      },
      {
        id: "erste-verbindung",
        label: "Erste Verbindung am Morgen",
        value: "S1 4:32 Uhr, RE8 5:06 Uhr, an Lübeck Hbf 5:52 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: true,
      },
    ],
    timetableBasis: "Fahrplan 2026 (DB-Aushänge); RE8-Zeiten im Fahrplan ab 13.12.2026 noch nicht geprüft",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi nach Lübeck kostet",
    paragraphs: [
      "Für Ziele außerhalb Hamburgs wie Lübeck kannst du laut Hamburg Airport mit dem Taxi einen Festpreis vereinbaren; über die Taxenvermittler fragst du ihn vorab an.",
      "Den Richtpreis von TaxiTeilen haben wir nach der Hamburger Taxenordnung für die Fahrt vom Flughafen zum Lübecker Hauptbahnhof berechnet und abgerundet; laut unserer Recherche kostet das Taxi etwa {fare_range_from_hub}. Abgerechnet wird der echte Preis laut Beleg, zu gleichen Teilen für alle. Vereinbart der Initiator bei der Bestellung einen Festpreis, wissen alle vorher, was das Taxi kostet. Für die Fahrt von Lübeck zum Flughafen bestellt der Initiator bei einer der Lübecker Zentralen, die bei den Taxizentralen zuerst stehen.",
    ],
    sourceIds: ["S3", "S4"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen stehen die Taxis vor Terminal 1 und Terminal 2 im Ankunftsbereich; den genauen Treffpunkt legt der Initiator in der Fahrt fest. Für die Fahrt zum Flughafen gibt er den Abholort in Lübeck an.",
    ],
    sourceIds: ["S3"],
  },
  localTips: [
    "Wer früh von Lübeck fliegt, legt die Fahrt in Richtung Hamburg Airport an. Plätze buchen geht bis 60 Minuten vor der Abfahrt.",
    "Lübeck hat zwei Zentralen in unserer Liste. Erreicht der Initiator die eine nicht, ruft er die andere an.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Hamburg nach Lübeck?",
      a: "Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_both}, berechnet nach der Hamburger Taxenordnung. Heute zahlst du zu viert {p4_today_from_hub}, darin {p4_buffer_from_hub} Puffer, der zurückkommt, soweit er nicht gebraucht wird. Zu viert zahlst du voraussichtlich {p4_expected}, zu dritt {p3_expected}.",
      sourceIds: ["S4"],
    },
    {
      q: "Gibt es eine direkte Bahn vom Hamburger Flughafen nach Lübeck?",
      a: "Nein. Du fährst mit der S1 zum Hamburger Hauptbahnhof und steigst dort in den Regionalexpress nach Lübeck um. Die Nachtzeiten für den neuen Fahrplan prüfen wir gerade.",
      sourceIds: ["S1", "S3"],
    },
    {
      q: "Was kostet die Fahrt von Lübeck zum Flughafen Hamburg?",
      a: "Derselbe Richtpreis von {richtpreis_to_hub}; die Strecke gilt in beide Richtungen. Der Initiator bestellt das Taxi bei einer der Lübecker Zentralen.",
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen zum Hauptbahnhof?",
      a: "In der Nacht auf Mittwoch um {fact:letzte-s1}, in der Nacht auf Samstag um 0:34 Uhr. Die erste S1 am Morgen fährt um 4:32 Uhr. Stand: {stand}.",
      sourceIds: ["S5", "S6"],
    },
  ],
  doNotClaim: ["Direktzug nach Lübeck", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "DB-Aushang Abfahrt Hamburg Hbf, Fahrplan 2026 (RE8/RE80 nach Lübeck)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_2514.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "DB-Aushang Abfahrt Hamburg Airport, Fahrplan 2026",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_2458.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Hamburg Airport, An- und Abreise (S1, Taxistände, Festpreise außerhalb Hamburgs)",
      url: "https://www.hamburg-airport.de/de/anreisen-parken/an-und-abreise-zum-airport-35172",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Hamburger Taxenordnung, gültig ab 01.02.2025",
      url: "https://www.hamburg.de/resource/blob/1012264/a78519b486f2ab00dfe2b72411cbe683/taxi-taxenordnung-download-02-2025-data.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Abfahrten S-Bahn Hamburg Airport, Nacht 15./16.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Abfahrten S-Bahn Hamburg Airport, Nacht 18./19.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
