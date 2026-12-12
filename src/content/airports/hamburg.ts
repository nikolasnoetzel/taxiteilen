import type { AirportContent } from "../types";

/**
 * Hamburg Airport. Facts: verified-facts.json → HAM (Stand 12.12.2026):
 * S1 night times 2027 (DELFI via efa.vrr.de), the airport's taxi and fixed
 * price statements, Kielius winter timetable. Lübeck stays "wird geprüft"
 * (needs_recheck, 2026 data).
 *
 * Not used: Hamburg tariff amounts (verified-facts says do not publish), the
 * Nachtbus 606 times (never verified, only the line is named), the "SH-Tarif"
 * detail of the Kielius fare (not in verified-facts.json).
 *
 * Price basis (product_price_checks HAM:hamburg): Hamburger Taxenordnung,
 * Flughafen → Hauptbahnhof, abgerundet. No owner decision pending.
 */
const hamburg: AirportContent = {
  kind: "airport",
  airportSlug: "hamburg",
  hubCode: "HAM",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Hamburg: Kosten, Festpreis, letzte S-Bahn",
    description:
      "Taxi vom Flughafen Hamburg in die Stadt: {fixed_price} Festpreis bei TaxiTeilen, zu viert {p4_rider} pro Mitfahrer. Letzte S1 um {fact:letzte-s1}, erste um {fact:erste-s1}.",
    h1: "Taxi vom Flughafen Hamburg: Kosten, letzte S-Bahn und Taxi teilen",
    primaryQueries: [
      "taxi flughafen hamburg kosten",
      "taxi flughafen hamburg festpreis",
      "was kostet ein taxi vom flughafen hamburg zum hauptbahnhof",
      "flughafen hamburg ankunft nach 23 uhr",
      "letzte s bahn hamburg flughafen",
      "sammeltaxi flughafen hamburg",
    ],
  },
  intro: [
    "Ein Taxi von Hamburg Airport (Flughafen Hamburg) zum Hauptbahnhof kostet bei TaxiTeilen {fixed_price} Festpreis für das ganze Taxi; teilen sich vier Leute die Fahrt, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr. Die S1 fährt nachts zuletzt um {fact:letzte-s1}, in der Nacht auf Samstag um {fact:letzte-s1-fr}, und morgens wieder ab {fact:erste-s1}.",
    "Von Hamburg Airport teilst du dir das Taxi nach Hamburg, Kiel oder Lübeck mit Leuten, die zur selben Zeit landen. Deinen Platz buchst du vorab, der Preis steht vorher fest.",
  ],
  facts: [
    {
      id: "taxistaende",
      label: "Taxistände",
      value: "vor Terminal 1 und Terminal 2 im Ankunftsbereich",
      note: "Laut Hamburg Airport stehen dort „ausreichend Taxis bereit“.",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
    {
      id: "s1",
      label: "S1 zum Hauptbahnhof",
      value: "alle 10 Minuten, 25 Minuten Fahrzeit",
      note: "Angabe von Hamburg Airport; nachts siehe unten",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
    {
      id: "festpreis-umland",
      label: "Festpreis für Ziele außerhalb Hamburgs",
      value: "mit dem Taxi vereinbar",
      note: "über die Taxenvermittler auch vorab für bestellte Fahrten",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Hamburg Airport kostet",
    paragraphs: [
      "Ein Taxi, das du am Stand nimmst, rechnet nach der Hamburger Taxenordnung. Seit Februar 2025 gibt es in Hamburg laut Stadt auch Festpreise im Taxi. Die einzelnen Tarifbeträge stehen in der Taxenordnung selbst, den Link findest du unten bei den Quellen.",
      "Für Ziele außerhalb Hamburgs, etwa Kiel oder Lübeck, kannst du laut Hamburg Airport einen Festpreis mit dem Taxi vereinbaren. Über die Taxenvermittler fragst du ihn schon bei der Bestellung an.",
      "Den Festpreis von TaxiTeilen für die Strecke in die Stadt haben wir nach der Taxenordnung für die Fahrt vom Flughafen zum Hauptbahnhof berechnet und abgerundet: {fixed_price} für das ganze Taxi. Nach Kiel rechnen wir mit {kiel.fixed_price}, nach Lübeck mit {luebeck.fixed_price}.",
    ],
    facts: [
      {
        id: "taxenordnung",
        label: "Hamburger Taxenordnung",
        value: "gültig ab 01.02.2025",
        stand: "2026-12-12",
        sourceIds: ["S8"],
        needsRecheck: false,
      },
      {
        id: "festpreise-hamburg",
        label: "Festpreise im Hamburger Taxi",
        value: "seit Februar 2025",
        note: "laut Stadt Hamburg",
        stand: "2026-12-12",
        sourceIds: ["S7"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Letzte S-Bahn ab Hamburg Airport",
    hasHardNightGap: true,
    paragraphs: [
      "Die S1 fährt nachts nicht durch. In der Nacht auf Mittwoch, 16.12.2026, fährt die letzte S1 zum Hauptbahnhof um {fact:letzte-s1}, in der Nacht auf Samstag um {fact:letzte-s1-fr}. Die erste S1 am Morgen fährt um {fact:erste-s1}.",
      "Wer spät landet, rechnet am besten vom Gepäckband rückwärts: Nach der letzten S1 kommt bis zum Morgen keine S-Bahn mehr. Für die Nacht nennt der Flughafen außerdem den Nachtbus 606; seine Abfahrtszeiten haben wir nicht geprüft, schau sie vor dem Flug in der Fahrplanauskunft nach.",
      "Nach Kiel fährt im Winter der Flughafenbus Kielius, zuletzt um {fact:kielius-letzter}. Nach Lübeck gibt es keine direkte Verbindung; du fährst mit der S1 zum Hauptbahnhof und steigst dort in den Regionalexpress um.",
    ],
    facts: [
      {
        id: "letzte-s1",
        label: "Letzte S1 zum Hauptbahnhof, Nacht auf Mittwoch",
        value: "0:14 Uhr",
        note: "an Hamburg Hbf 0:37 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S3"],
        needsRecheck: false,
      },
      {
        id: "letzte-s1-fr",
        label: "Letzte S1 in der Nacht auf Samstag",
        value: "0:34 Uhr",
        note: "an Hamburg Hbf 0:57 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "erste-s1",
        label: "Erste S1 am Morgen",
        value: "4:32 Uhr",
        note: "Mittwoch; samstags 4:34 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: false,
      },
      {
        id: "kielius-letzter",
        label: "Letzter Kielius nach Kiel",
        value: "23:45 Uhr",
        note: "an Kiel ZOB 1:14 Uhr; Winterfahrplan November bis Februar; nicht am 24. und 31.12.",
        stand: "2026-12-12",
        sourceIds: ["S9", "S10"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Hamburg Hbf",
        last: "S1 um 0:14 Uhr, an 0:37 Uhr (Nacht auf Mi); Nacht auf Sa um 0:34 Uhr, an 0:57 Uhr",
        first: "S1 um 4:32 Uhr (Mi), 4:34 Uhr (Sa)",
        gap: "ca. 0:15 bis 4:32 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3"],
        needsRecheck: false,
      },
      {
        destination: "Kiel",
        last: "Kielius um 23:45 Uhr, an Kiel ZOB 1:14 Uhr. Bahn: S1 um 0:14 Uhr, RE7 ab Hamburg Hbf 1:42 Uhr, an Kiel Hbf 2:55 Uhr (Nacht auf Mi)",
        first: "Bahn: S1 um 4:52 Uhr, an Kiel Hbf 6:55 Uhr. Kielius um 7:15 Uhr, an 8:49 Uhr",
        gap: "Bahn ca. 0:15 bis 4:52 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S9", "S10", "S11", "S12"],
        needsRecheck: false,
      },
      {
        destination: "Lübeck Hbf",
        last: "Keine Direktverbindung; S1 zum Hauptbahnhof, dort RE8 oder RE80",
        first: "Zeiten für den neuen Fahrplan noch nicht geprüft",
        stand: "2026-12-12",
        sourceIds: ["S13", "S4"],
        needsRecheck: true,
      },
    ],
    notes: [
      "Die Bahnzeiten gelten für die Nächte von Dienstag auf Mittwoch (15./16.12.2026) und von Freitag auf Samstag (18./19.12.2026). Andere Nächte haben wir nicht einzeln geprüft.",
      "Am 24. und 31. Dezember fahren die Kielius-Busse um 21:15 und 23:45 Uhr nicht.",
    ],
    timetableBasis:
      "Fahrplan ab 13.12.2026 (DELFI-Fahrplandaten über efa.vrr.de für die Nächte 15./16. und 18./19.12.2026); Kielius-Winterfahrplan November bis Februar",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4", "S9", "S10", "S11", "S12"],
    needsRecheck: false,
  },
  waysIntoTown: {
    heading: "Von Hamburg Airport in die Stadt: S1, Bus, Taxi",
    rows: [
      {
        mode: "S1",
        travelTime: "25 Minuten bis Hauptbahnhof",
        night: "letzte Abfahrt {fact:letzte-s1} (Nacht auf Sa {fact:letzte-s1-fr}), erste {fact:erste-s1}",
        sourceIds: ["S1", "S2", "S5"],
      },
      {
        mode: "Nachtbus 606",
        night: "vom Flughafen genannt; Abfahrtszeiten von uns nicht geprüft",
        sourceIds: ["S5"],
      },
      {
        mode: "Taxi",
        travelTime: "je nach Verkehr",
        night: "an den Taxiständen vor Terminal 1 und 2; Taxameter nach Hamburger Taxenordnung",
        sourceIds: ["S5", "S8"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "{fixed_price} Festpreis bis zum Hauptbahnhof, geteilt durch die Plätze",
      },
    ],
    paragraphs: [
      "Fahrdienst-Apps und Carsharing-Autos gibt es in Hamburg auch. Ob nach Mitternacht eines in der Nähe frei ist, siehst du erst nach der Landung. Wer planen will, legt die geteilte Fahrt vor dem Abflug an.",
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Die Taxistände von Hamburg Airport liegen vor Terminal 1 und Terminal 2, jeweils im Ankunftsbereich. Den genauen Treffpunkt legt der Initiator in der Fahrt fest, meist den Stand vor dem Terminal, in dem er selbst landet. Landet ihr in verschiedenen Terminals, klärt ihr den Weg im Gruppenchat.",
      "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
    ],
    sourceIds: ["S5"],
  },
  localTips: [
    "Hamburg Airport rät, das Taxi direkt bei der Ankunft zu bestellen, um lange Wartezeiten zu vermeiden. Bei einer geteilten Fahrt ruft der Initiator an, sobald alle ihr Gepäck haben.",
    "Landest du nach 23 Uhr, leg die Fahrt schon vor dem Abflug an. Plätze buchen geht bis 60 Minuten vor der Abfahrt, danach nicht mehr.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Hamburger Flughafen in die Stadt?",
      a: "Bei TaxiTeilen {fixed_price} Festpreis für das ganze Taxi bis zum Hauptbahnhof, berechnet nach der Hamburger Taxenordnung. Zu viert zahlt jeder Mitfahrer {p4_rider}, zu dritt {p3_rider}. Ein Taxi, das du allein am Stand nimmst, fährt nach Taxameter.",
      sourceIds: ["S8"],
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen Hamburg?",
      a: "In der Nacht auf Mittwoch fährt die letzte S1 um {fact:letzte-s1}, in der Nacht auf Samstag um {fact:letzte-s1-fr}. Die erste S1 am Morgen fährt um {fact:erste-s1}. Stand: {stand}, Fahrplan ab 13.12.2026.",
      sourceIds: ["S1", "S2"],
    },
    {
      q: "Ich lande nach 23 Uhr. Wie komme ich vom Flughafen weg?",
      a: "Bis {fact:letzte-s1} (Nacht auf Samstag {fact:letzte-s1-fr}) mit der S1 zum Hauptbahnhof, danach mit dem Taxi oder dem Nachtbus 606, dessen Zeiten du vorher in der Fahrplanauskunft prüfst. Für ein geteiltes Taxi legst du die Fahrt vor dem Abflug an.",
      sourceIds: ["S1", "S5"],
    },
    {
      q: "Gibt es einen Festpreis für das Taxi nach Kiel oder Lübeck?",
      a: "Laut Hamburg Airport kannst du für Ziele außerhalb Hamburgs einen Festpreis mit dem Taxi vereinbaren. Bei TaxiTeilen gelten {kiel.fixed_price} nach Kiel und {luebeck.fixed_price} nach Lübeck für das ganze Taxi; zu viert zahlt jeder Mitfahrer {kiel.p4_rider} beziehungsweise {luebeck.p4_rider}.",
      sourceIds: ["S5"],
    },
    {
      q: "Wo ist der Taxistand am Hamburg Airport?",
      a: "Vor Terminal 1 und Terminal 2, jeweils im Ankunftsbereich.",
      sourceIds: ["S5"],
    },
    {
      q: "Kann ich mir am Hamburger Flughafen ein Taxi mit anderen teilen?",
      a: "Ja. Bei TaxiTeilen legt der Initiator eine Fahrt an und bestellt das Taxi, die Mitfahrer buchen einen Platz und zahlen ihren Anteil vorab. Zu viert zahlt jeder Mitfahrer nach Hamburg {p4_rider}, nach Kiel {kiel.p4_rider}.",
    },
  ],
  doNotClaim: ["Die S1 fährt die ganze Nacht", "SH-Tarif", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "Fahrplanauskunft (DELFI über efa.vrr.de), Abfahrten S-Bahn Hamburg Airport, Nacht 15./16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A02000%3A99651&mode=direct&itdDate=20261215&itdTime=2330&limit=30&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Fahrplanauskunft, Abfahrten S-Bahn Hamburg Airport, Nacht 18./19.12.2026",
      url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A02000%3A99651&mode=direct&itdDate=20261218&itdTime=2330&limit=40&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Fahrplanauskunft, Hamburg Airport → Hamburg Hbf, 16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A02000%3A99651&type_destination=any&name_destination=de%3A02000%3A10950&itdDate=20261216&itdTime=0010&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "DB-Aushang Abfahrt Hamburg Airport, Fahrplan 2026 (Abgleich)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_2458.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Hamburg Airport, An- und Abreise (S1, Busse, Taxistände, Festpreise außerhalb Hamburgs)",
      url: "https://www.hamburg-airport.de/de/anreisen-parken/an-und-abreise-zum-airport-35172",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Stadt Hamburg, Taxifahren in Hamburg",
      url: "https://www.hamburg.de/politik-und-verwaltung/behoerden/bvm/die-themen-der-behoerde/fuer-taxi-fahrgaeste/taxifahren-in-hamburg-414852",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Hamburger Taxenordnung, gültig ab 01.02.2025",
      url: "https://www.hamburg.de/resource/blob/1012264/a78519b486f2ab00dfe2b72411cbe683/taxi-taxenordnung-download-02-2025-data.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "Kielius, Winterfahrplan „Gültig von November bis Februar“",
      url: "https://kielius-onlinebuchung.de/media/Sol/pdf/2026/KIELIUS_Aktualisierung_Winterfahrplan_2026.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S10",
      title: "Fahrplanauskunft, Abfahrten Bushaltestelle Hamburg Airport, 15.12.2026 (Kielius 23:45 Uhr)",
      url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A02000%3A92053&mode=direct&itdDate=20261215&itdTime=2330&limit=40&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S11",
      title: "Fahrplanauskunft, Hamburg Airport → Kiel Hbf, Nacht 15./16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A02000%3A99651&type_destination=any&name_destination=de%3A01002%3A49079&itdDate=20261215&itdTime=2330&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S12",
      title: "Fahrplanauskunft, Hamburg Airport → Kiel Hbf, erste Verbindungen 16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A02000%3A99651&type_destination=any&name_destination=de%3A01002%3A49079&itdDate=20261216&itdTime=0300&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S13",
      title: "DB-Aushang Abfahrt Hamburg Hbf, Fahrplan 2026 (für Lübeck, wird für 2027 geprüft)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_2514.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default hamburg;
