import type { AirportContent } from "../types";

/**
 * Flughafen Bremen. Facts: verified-facts.json → BRE (Stand 12.12.2026).
 *
 * Both routes have needs_recheck: true (2026 timetable, the planner had no
 * data from 13.12.2026 yet). Timetable facts below keep the 2026 values for
 * the facts owner but are flagged needsRecheck, so the pages print
 * "wird geprüft". Update the values before clearing the flags.
 *
 * Not used: any Bremen tariff number (official text not reachable, third-party
 * values excluded), the weekend night bus N12 detail and the tram travel time
 * (both only in the 2026 data).
 *
 * Price since 12.12.2026: BRE ↔ Bremen uses the airport's figure (rund 18 €),
 * BRE ↔ Oldenburg is calculated from the Bremen tariff and rounded down
 * (docs/routes.md). No tariff numbers are printed (hub note in verified-facts).
 */
const bremen: AirportContent = {
  kind: "airport",
  airportSlug: "bremen",
  hubCode: "BRE",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preise am 12.12.2026 gesenkt (Bremen 18 €, Oldenburg 120 €); die Copy setzt den neuen Snapshot voraus. Noindex, bis der Fahrplan ab 13.12.2026 für beide Strecken geprüft ist (needsRecheck).",
  seo: {
    title: "Taxi Flughafen Bremen: Kosten und letzte Straßenbahn | TaxiTeilen",
    description:
      "Taxi vom Bremer Hauptbahnhof zum Flughafen: laut Flughafen {fact:taxi-hbf}, {fact:taxi-hbf-fahrzeit}. Straßenbahn 6 in die Stadt. Taxi teilen nach Bremen oder Oldenburg.",
    h1: "Taxi vom Flughafen Bremen: Kosten, Straßenbahn und Taxi teilen",
    primaryQueries: ["taxikosten bremen flughafen", "taxi bremen flughafen hauptbahnhof", "taxi zum flughafen bremen kosten"],
  },
  intro: [
    "Ein Taxi vom Bremer Hauptbahnhof zum Flughafen kostet laut Flughafen Bremen {fact:taxi-hbf} und braucht {fact:taxi-hbf-fahrzeit}. Ohne Taxi fährst du mit der Straßenbahn 6 zwischen Flughafen und Hauptbahnhof; wann sie nach dem Fahrplanwechsel am 13.12.2026 nachts zuletzt fährt, prüfen wir gerade.",
    "Mit TaxiTeilen teilst du dir das Taxi nach Bremen oder Oldenburg. Nach Bremen rechnen wir {fixed_price} fürs ganze Taxi, den Richtwert des Flughafens; zu viert zahlt jeder Mitfahrer {p4_rider}. Nach Oldenburg sind es {oldenburg.fixed_price}, zu viert {oldenburg.p4_rider} pro Mitfahrer.",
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
    {
      id: "nachtflug",
      label: "Nachtflüge",
      value: "Für den Flughafen Bremen gilt eine Nachtflugbeschränkung.",
      note: "Zur Zahl der Taxis in der Nacht sagt der Flughafen nichts.",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Bremen kostet",
    paragraphs: [
      "Der Flughafen Bremen nennt für ein Taxi vom Hauptbahnhof {fact:taxi-hbf} bei {fact:taxi-hbf-fahrzeit} Fahrzeit. Tarifzahlen drucken wir für Bremen nicht ab, weil wir den amtlichen Text der Tarifordnung nicht abrufen konnten.",
      "TaxiTeilen übernimmt für die Strecke nach Bremen den Richtwert des Flughafens: {fixed_price} für das ganze Taxi. Den Preis nach Oldenburg ({oldenburg.distance_km} km) haben wir nach dem Bremer Taxitarif berechnet und abgerundet: {oldenburg.fixed_price}. Taxi-Ruf Bremen nennt für Oldenburg einen Festpreis von {fact:festpreis-taxiruf-oldenburg}.",
    ],
    facts: [
      {
        id: "festpreis-taxiruf-oldenburg",
        label: "Festpreis Oldenburg laut Taxi-Ruf Bremen",
        value: "135 €",
        note: "veröffentlichte Festpreisliste der Zentrale",
        stand: "2026-12-12",
        sourceIds: ["S6"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Nachts vom Flughafen Bremen in die Stadt und nach Oldenburg",
    hasHardNightGap: true,
    paragraphs: [
      "Vom Flughafen fährt die Straßenbahn 6 der BSAG zum Bremer Hauptbahnhof. Nach Oldenburg steigst du dort in die Regio-S-Bahn RS3 um.",
      "Im Fahrplan 2026 fuhr die Straßenbahn nachts mehrere Stunden nicht, und nach Oldenburg gab es in den Nächten Montag bis Donnerstag nach der letzten Bahn erst am Morgen wieder Anschluss. Die Zeiten für den Fahrplan ab 13.12.2026 prüfen wir gerade; bis dahin stehen hier keine Uhrzeiten.",
    ],
    facts: [
      {
        id: "letzte-6",
        label: "Letzte Straßenbahn 6 zum Hauptbahnhof",
        value: "23:44 Uhr, an Hauptbahnhof-Nord 0:02 Uhr (Fahrplan 2026, Mo–Do)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
      {
        id: "erste-6",
        label: "Erste Straßenbahn 6 am Morgen",
        value: "5:04 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
      {
        id: "letzte-oldenburg",
        label: "Letzte Verbindung nach Oldenburg Hbf",
        value: "23:04 Uhr mit Straßenbahn 6 und RS3, an 0:53 Uhr (Fahrplan 2026, Mo–Do)",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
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
      {
        destination: "Oldenburg Hbf",
        last: "Straßenbahn 6 und RS3 ab Bremen Hbf",
        first: "Straßenbahn 6 und RS3 ab Bremen Hbf",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: true,
      },
    ],
    notes: ["Am 12.12.2026 hatte die Fahrplanauskunft noch keine Daten ab dem 13.12.2026. Die Zeiten von 2026 übernehmen wir nicht, weil sie nicht mehr gelten müssen."],
    timetableBasis: "Fahrplan 2026 (Abfragen für 8. bis 12.12.2026); Fahrplan ab 13.12.2026 noch nicht geprüft",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4", "S5"],
    needsRecheck: true,
  },
  waysIntoTown: {
    heading: "Vom Flughafen Bremen in die Stadt: Straßenbahn, Taxi, Transfer",
    rows: [
      {
        mode: "Straßenbahn 6 (BSAG)",
        travelTime: "bis Hauptbahnhof",
        night: "Zeiten für den Fahrplan ab 13.12.2026 werden geprüft",
        sourceIds: ["S1"],
      },
      {
        mode: "Straßenbahn 6 und RS3 nach Oldenburg",
        travelTime: "Umstieg am Hauptbahnhof",
        night: "Zeiten werden geprüft",
      },
      {
        mode: "Luftibus-Transfer nach Oldenburg",
        night: "vom Flughafen genannt, Buchung unter Telefon 0441 81114",
        sourceIds: ["S1"],
      },
      {
        mode: "Taxi",
        travelTime: "circa 15 Minuten ab Hauptbahnhof",
        night: "laut Flughafen {fact:taxi-hbf} ab Hauptbahnhof",
        sourceIds: ["S1"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Festpreis geteilt durch die Plätze, Anteil vorab bezahlt",
      },
    ],
    paragraphs: [
      "Bei TaxiTeilen steht die Fahrt schon vor dem Abflug fest, mit Festpreis und deinem Anteil. Der Initiator bestellt das Taxi und bezahlt den Fahrer; du hast deinen Anteil vorab bezahlt.",
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den Treffpunkt legt der Initiator beim Anlegen der Fahrt fest, zum Beispiel am Ausgang der Ankunftshalle. Landet jemand später, klärt ihr das im Gruppenchat. Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Bis in die Bremer Innenstadt ist es nicht weit. Tagsüber ist die Straßenbahn 6 meist die einfachere Wahl; das geteilte Taxi lohnt sich spät abends, mit viel Gepäck und vor allem nach Oldenburg.",
    "Leg die Fahrt an, bevor du abfliegst. Anlegen und Buchen geht bei TaxiTeilen bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Bremen zum Hauptbahnhof?",
      a: "Laut Flughafen Bremen kostet ein Taxi vom Hauptbahnhof zum Flughafen {fact:taxi-hbf}, die Fahrt dauert {fact:taxi-hbf-fahrzeit}. Bei TaxiTeilen kostet die Strecke nach Bremen {fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {p4_rider}.",
      sourceIds: ["S1"],
    },
    {
      q: "Welche Bahn fährt vom Flughafen Bremen in die Stadt?",
      a: "Die Straßenbahn 6 der BSAG fährt vom Flughafen zum Hauptbahnhof. Die Nachtzeiten für den Fahrplan ab 13.12.2026 prüfen wir gerade; bis dahin findest du sie in der Fahrplanauskunft.",
      sourceIds: ["S1"],
    },
    {
      q: "Was kostet ein Taxi vom Flughafen Bremen nach Oldenburg?",
      a: "Einen amtlichen Festpreis haben wir nicht gefunden. Taxi-Ruf Bremen nennt einen Festpreis von {fact:festpreis-taxiruf-oldenburg}. Bei TaxiTeilen rechnen wir {oldenburg.fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {oldenburg.p4_rider}, zu dritt {oldenburg.p3_rider}.",
      sourceIds: ["S6"],
    },
    {
      q: "Gibt es einen Transfer vom Flughafen Bremen nach Oldenburg?",
      a: "Der Flughafen nennt den Luftibus-Transfer Oldenburg, Telefon 0441 81114. Mit TaxiTeilen teilst du dir ein normales Taxi mit Leuten, die zur selben Zeit fliegen.",
      sourceIds: ["S1"],
    },
  ],
  doNotClaim: ["bis zu 75", "4,80 €", "2,30 €", "Nachts fährt nichts"],
  sources: [
    {
      id: "S1",
      title: "Flughafen Bremen, Anreise",
      url: "https://www.bremen-airport.com/am-flughafen/anreise-parken/anreise",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "EFA-Fahrplanauskunft, Flughafen Bremen → Bremen Hbf, 12.12.2026 ab 0:30 Uhr (Fahrplan 2026)",
      url: "https://www.efa.de/efa/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:04011:13863&type_destination=any&name_destination=de:04011:13927&itdDate=20261212&itdTime=0030",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "EFA-Fahrplanauskunft, Abfahrten Flughafen Bremen, 11.12.2026 ab 23 Uhr (Fahrplan 2026)",
      url: "https://www.efa.de/efa/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de:04011:13863&mode=direct&itdDate=20261211&itdTime=2300&limit=40&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "EFA-Fahrplanauskunft, Flughafen Bremen → Oldenburg Hbf, 10.12.2026 ab 22 Uhr (Fahrplan 2026)",
      url: "https://www.efa.de/efa/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:04011:13863&type_destination=any&name_destination=de:03403:16750&itdDate=20261210&itdTime=2200",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "EFA-Fahrplanauskunft, Flughafen Bremen → Oldenburg Hbf, 08.12.2026 ab 23 Uhr (Fahrplan 2026)",
      url: "https://www.efa.de/efa/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:04011:13863&type_destination=any&name_destination=de:03403:16750&itdDate=20261208&itdTime=2300",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Taxi-Ruf Bremen, Tarife und Festpreise",
      url: "https://www.taxi-ruf-bremen.de/tarife",
      accessed: "2026-12-12",
    },
  ],
};

export default bremen;
