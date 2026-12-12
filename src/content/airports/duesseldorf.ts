import type { AirportContent } from "../types";

/**
 * Flughafen Düsseldorf. Facts: verified-facts.json → DUS (Stand 12.12.2026).
 * All three routes have needs_recheck false (VRR data for 15./16. and
 * 18./19.12.2026, timetable from 13.12.2026). Gaps are short and late
 * (about 1:30 to 3:45 to Düsseldorf, to 4:15 to Duisburg and Essen), after the
 * last regular landings, so the page says so and pitches price per head,
 * luggage and door to door (content-strategy §8).
 *
 * Taxis: the airport says taxis wait day and night; never claim a shortage.
 *
 * Prices since 12.12.2026 (docs/routes.md): Düsseldorf = airport Richtwert
 * Zentrum rounded down, Duisburg = Duisburger Tarif for the cheaper direction,
 * Essen = airport Richtwert rounded down. The copy assumes the new snapshot.
 */
const duesseldorf: AirportContent = {
  kind: "airport",
  airportSlug: "duesseldorf",
  hubCode: "DUS",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preise am 12.12.2026 gesenkt (Düsseldorf 30 €, Duisburg 60 €, Essen 80 €). gate.ts PRICE_DECISION_PENDING muss DUS:duesseldorf noch freigeben.",
  seo: {
    title: "Taxi Flughafen Düsseldorf: Kosten, Festpreis, Nachtbus | TaxiTeilen",
    description:
      "Taxi vom Flughafen Düsseldorf: ins Zentrum laut Flughafen {fact:richtwert-zentrum}, nach Essen {fact:richtwert-essen}. Letzte S11 um 1:24 Uhr. Taxi teilen mit TaxiTeilen.",
    h1: "Taxi vom Flughafen Düsseldorf: Kosten, letzte Bahn und Taxi teilen",
    primaryQueries: [
      "taxi flughafen düsseldorf kosten",
      "taxi festpreis flughafen düsseldorf",
      "flughafen düsseldorf ankunft nach 23 uhr",
      "düsseldorf flughafen nachtbus",
    ],
  },
  intro: [
    "Ein Taxi vom Flughafen Düsseldorf ins Zentrum kostet laut Flughafen {fact:richtwert-zentrum}, zum Hauptbahnhof {fact:richtwert-hbf}. Gerechnet wird nach dem Düsseldorfer Tarif, {fact:tarif} plus {fact:zuschlag-flughafen} Flughafenzuschlag, tags wie nachts gleich. Mit S11, U80 und Bus 721 kommst du bis etwa 1:30 Uhr in die Stadt, ab etwa 3:45 Uhr wieder.",
    "Mit TaxiTeilen teilst du dir das Taxi nach Düsseldorf, Duisburg oder Essen. Nach Düsseldorf rechnen wir {fixed_price} fürs ganze Taxi, zu viert zahlt jeder Mitfahrer {p4_rider}; nach Duisburg {duisburg.fixed_price}, nach Essen {essen.fixed_price}.",
  ],
  facts: [
    {
      id: "richtwert-zentrum",
      label: "Taxi ins Düsseldorfer Zentrum, laut Flughafen",
      value: "ca. 32 €",
      note: "etwa 15 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "richtwert-hbf",
      label: "Taxi zum Düsseldorfer Hauptbahnhof, laut Flughafen",
      value: "ca. 34 €",
      note: "etwa 20 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "richtwert-duisburg",
      label: "Taxi ins Duisburger Zentrum, laut Flughafen",
      value: "ca. 70 €",
      note: "etwa 25 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "richtwert-essen",
      label: "Taxi ins Essener Zentrum, laut Flughafen",
      value: "ca. 83 €",
      note: "etwa 30 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "landungen",
      label: "Landungen von Strahlflugzeugen",
      value: "planmäßig 6 bis 23 Uhr",
      note: "verspätet ohne Ausnahmegenehmigung bis 23:30 Uhr, Fluggesellschaften mit Basis in Düsseldorf verspätet bis 24 Uhr und von 5 bis 6 Uhr; im Oktober 2026 gab es 134 solcher Landungen zwischen 23 und 0 Uhr sowie 5 und 6 Uhr",
      stand: "2026-12-12",
      sourceIds: ["S2"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Düsseldorf kostet",
    paragraphs: [
      "In Düsseldorf gilt ein Tarif für Tag und Nacht: {fact:tarif}. Für Fahrten vom und zum Flughafen kommen {fact:zuschlag-flughafen} dazu. Einen festen Preis gibt es nur zur Messe: {fact:messe}.",
      "Der Flughafen nennt Richtwerte: ins Zentrum {fact:richtwert-zentrum}, zum Hauptbahnhof {fact:richtwert-hbf}, nach Duisburg {fact:richtwert-duisburg}, nach Essen {fact:richtwert-essen}.",
      "TaxiTeilen rechnet nach Düsseldorf {fixed_price} fürs ganze Taxi, abgeleitet aus dem Richtwert für das Zentrum und abgerundet. Nach Essen rechnen wir {essen.fixed_price}, ebenfalls aus dem Richtwert des Flughafens. Nach Duisburg sind es {duisburg.fixed_price}, berechnet nach dem Duisburger Tarif für die günstigere Richtung zum Flughafen.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Düsseldorfer Taxitarif, tags und nachts",
        value: "Grundpreis 5,00 €, 2,70 € je km",
        note: "Verordnung vom 26.02.2025, in Kraft seit 01.05.2025",
        stand: "2026-12-12",
        sourceIds: ["S3", "S9"],
        needsRecheck: false,
      },
      {
        id: "zuschlag-flughafen",
        label: "Zuschlag für Fahrten vom und zum Flughafen",
        value: "2,00 €",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "messe",
        label: "Pauschale Flughafen ↔ Messe",
        value: "25 €",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Nach 23 Uhr am Flughafen Düsseldorf: letzte S11, U80 und Bus 721",
    hasHardNightGap: true,
    paragraphs: [
      "Planmäßig landen Strahlflugzeuge in Düsseldorf bis 23 Uhr, verspätet bis 23:30 Uhr, Fluggesellschaften mit Basis in Düsseldorf bis Mitternacht. Danach kommst du meist noch mit der Bahn weg: S11 und U80 halten direkt am Terminal.",
      "In der Nacht auf Mittwoch fuhr die U80 zuletzt um {fact:u80}, der Bus 721 um 1:09 Uhr und die S11 um {fact:s11}. In der Nacht auf Samstag fuhr der Bus 721 noch um 1:24 Uhr (an 1:47 Uhr).",
      "Dann gibt es eine Lücke bis etwa 3:45 Uhr. Regional- und Fernzüge halten am separaten Bahnhof Düsseldorf Flughafen; der SkyTrain dorthin fährt {fact:skytrain}. Die erste Verbindung zum Hauptbahnhof fährt {fact:erste}.",
    ],
    facts: [
      {
        id: "s11",
        label: "Letzte S11 zum Hauptbahnhof (Nacht auf Mi)",
        value: "1:24 Uhr (an 1:36 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "u80",
        label: "Letzte U80 (Nacht auf Mi)",
        value: "1:03 Uhr",
        note: "wieder ab 4:03 Uhr; laut Flughafen ab 4 Uhr alle 30 Minuten",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "skytrain",
        label: "SkyTrain zum Bahnhof Düsseldorf Flughafen",
        value: "täglich 3:45 bis 0:45 Uhr",
        note: "kein Betrieb zwischen 0:45 und 3:45 Uhr; etwa 7 Minuten Fahrt",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "erste",
        label: "Erste Verbindung zum Hauptbahnhof",
        value: "3:50 Uhr mit SkyTrain und RE3 (an 4:13 Uhr)",
        note: "in der Nacht auf Samstag 3:46 Uhr (an 4:02 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Düsseldorf Hbf",
        last: "S11 um 1:24 Uhr (an 1:36 Uhr); Nacht auf Sa Bus 721 um 1:24 Uhr",
        first: "3:50 Uhr mit SkyTrain und RE3; Nacht auf Sa 3:46 Uhr",
        gap: "etwa 1:30 bis 3:45 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        destination: "Duisburg Hbf",
        last: "0:46 Uhr mit SkyTrain und RE6 (an 1:13 Uhr) oder 1:24 Uhr mit S11 und S1 (an 2:07 Uhr)",
        first: "4:14 Uhr mit SkyTrain und RE1 (an 4:36 Uhr)",
        gap: "etwa 1:30 bis 4:15 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4", "S6"],
        needsRecheck: false,
      },
      {
        destination: "Essen Hbf",
        last: "1:24 Uhr mit S11 und S6 (an 2:12 Uhr)",
        first: "4:14 Uhr mit SkyTrain und RE1 (an 4:50 Uhr)",
        gap: "etwa 1:30 bis 4:15 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S7", "S8"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit den VRR-Daten für die Nächte auf Mittwoch, 16.12.2026, und auf Samstag, 19.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VRR-Daten für 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S4", "S5", "S6", "S7", "S8"],
    needsRecheck: false,
  },
  waysIntoTown: {
    heading: "Vom Flughafen Düsseldorf in die Stadt: S-Bahn, U-Bahn, Bus, Taxi",
    rows: [
      {
        mode: "S11",
        travelTime: "ab Terminal, etwa 12 Minuten bis Hbf",
        night: "zuletzt um {fact:s11}",
        sourceIds: ["S4", "S5"],
      },
      {
        mode: "U80",
        travelTime: "ab Terminal",
        night: "zuletzt um {fact:u80}, ab 4 Uhr wieder alle 30 Minuten",
        sourceIds: ["S4", "S5"],
      },
      {
        mode: "Bus 721",
        night: "unter der Woche zuletzt um 1:09 Uhr, Nacht auf Sa um 1:24 Uhr",
        sourceIds: ["S5"],
      },
      {
        mode: "SkyTrain und Regionalzüge",
        travelTime: "etwa 7 Minuten zum Bahnhof Düsseldorf Flughafen",
        night: "SkyTrain fährt {fact:skytrain}",
        sourceIds: ["S4"],
      },
      {
        mode: "Taxi",
        travelTime: "Abflug- und Ankunftsebene",
        night: "Tag und Nacht; ins Zentrum laut Flughafen {fact:richtwert-zentrum}",
        sourceIds: ["S1"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Festpreis geteilt durch die Plätze, Anteil vorab bezahlt",
      },
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Taxis stehen laut Flughafen Tag und Nacht auf der Abflug- und auf der Ankunftsebene. Den genauen Treffpunkt legt der Initiator in der Fahrt fest; am einfachsten ist der Taxistand auf der Ankunftsebene.",
    ],
    facts: [
      {
        id: "taxis-tag-nacht",
        label: "Taxis am Flughafen",
        value: "Tag und Nacht auf der Abflug- und der Ankunftsebene",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Nach Düsseldorf fährt die S11 meist noch, wenn du landest. Das geteilte Taxi lohnt sich mit Gepäck, für Adressen abseits der Bahn und nach Duisburg oder Essen, wo du nachts umsteigen musst.",
    "Leg die Fahrt vor dem Abflug an und trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Düsseldorf in die Innenstadt?",
      a: "Laut Flughafen ins Zentrum {fact:richtwert-zentrum}, zum Hauptbahnhof {fact:richtwert-hbf}. Bei TaxiTeilen kostet die Strecke {fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {p4_rider}, zu dritt {p3_rider}.",
      sourceIds: ["S1"],
    },
    {
      q: "Gibt es am Flughafen Düsseldorf einen Taxi-Festpreis?",
      a: "Nur zur Messe: {fact:messe}. Sonst läuft der Taxameter, {fact:tarif} plus {fact:zuschlag-flughafen} Flughafenzuschlag. Bei TaxiTeilen steht der Preis vorher fest, nach Düsseldorf {fixed_price} fürs ganze Taxi.",
      sourceIds: ["S3"],
    },
    {
      q: "Wie komme ich nach 23 Uhr vom Flughafen Düsseldorf in die Stadt?",
      a: "Mit der S11 bis {fact:s11}, mit der U80 bis {fact:u80}; der Bus 721 fährt bis kurz nach 1 Uhr, in der Nacht auf Samstag bis 1:24 Uhr. Zwischen etwa 1:30 und 3:45 Uhr fährt keine Verbindung in die Stadt. Stand {stand}.",
      sourceIds: ["S4", "S5"],
    },
    {
      q: "Gibt es am Flughafen Düsseldorf nachts Taxis?",
      a: "Ja. Laut Flughafen stehen Tag und Nacht Taxis auf der Abflug- und auf der Ankunftsebene.",
      sourceIds: ["S1"],
    },
  ],
  doNotClaim: ["bis zu 75", "Am Flughafen Düsseldorf gibt es nachts keine Taxis.", "keine Taxis"],
  sources: [
    {
      id: "S1",
      title: "Düsseldorf Airport, Taxi",
      url: "https://www.dus.com/de-de/anreisen/taxi",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Düsseldorf Airport, Betriebszeiten",
      url: "https://www.dus.com/de-de/konzern/nachbarn/transparenz/flugbetrieb/betriebszeiten",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "IHK Mittlerer Niederrhein, Taxitarife in NRW (Stand November 2025)",
      url: "https://mittlerer-niederrhein.ihk.de/fileadmin/IHK_Mittlerer_Niederrhein/Dokumente/Verkehr_Mobilitaet_Logistik/taxitarife_nrw.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Düsseldorf Airport, Bus und Bahn",
      url: "https://www.dus.com/de-de/anreisen/bus-und-bahn",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "VRR-Fahrplanauskunft, Flughafen Düsseldorf → Düsseldorf Hbf, 16.12.2026 ab 1:30 Uhr",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:05111:18517&type_destination=any&name_destination=de:05111:18235&itdDate=20261216&itdTime=0130&itdTripDateTimeDepArr=dep",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "VRR-Fahrplanauskunft, Flughafen Düsseldorf → Duisburg Hbf, 16.12.2026 ab 0:30 Uhr",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:05111:18517&type_destination=any&name_destination=de:05112:16032&itdDate=20261216&itdTime=0030&itdTripDateTimeDepArr=dep",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "VRR-Fahrplanauskunft, Flughafen Düsseldorf → Essen Hbf, 19.12.2026 ab 0:30 Uhr",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:05111:18517&type_destination=any&name_destination=de:05113:9289&itdDate=20261219&itdTime=0030&itdTripDateTimeDepArr=dep",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "VRR-Fahrplanauskunft, Abfahrten Bahnhof Düsseldorf Flughafen, 16.12.2026 ab 0:30 Uhr",
      url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de:05111:18488&mode=direct&itdDate=20261216&itdTime=0030&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "Landeshauptstadt Düsseldorf, Taxentarifordnung",
      url: "https://www.duesseldorf.de/stadtrecht/3/33/33-202",
      accessed: "2026-12-12",
    },
  ],
};

export default duesseldorf;
