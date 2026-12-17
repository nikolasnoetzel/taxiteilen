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
      "Taxi vom Flughafen Hamburg in die Stadt: Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Letzte S1 {fact:letzte-s1} (Fr/Sa {fact:letzte-s1-fr}), erste {fact:erste-s1}.",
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
    "Für ein Taxi von Hamburg Airport (Flughafen Hamburg) zum Hauptbahnhof nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub} für das ganze Taxi; teilen sich vier Leute die Fahrt, zahlst du heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub} inklusive Servicegebühr. Abgerechnet wird der echte Preis laut Beleg. Die S1 fährt nachts zuletzt um {fact:letzte-s1}, in der Nacht auf Samstag um {fact:letzte-s1-fr}, und morgens wieder ab {fact:erste-s1}.",
    "Von Hamburg Airport teilst du dir das Taxi nach Hamburg, Kiel oder Lübeck mit Leuten, die zur selben Zeit landen. Deinen Platz buchst du vorab und siehst dabei den Richtpreis und was du heute zahlst. Abgerechnet wird nach dem echten Taxibeleg, geteilt zu gleichen Teilen.",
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
      "Den Richtpreis von TaxiTeilen für die Strecke in die Stadt haben wir nach der Taxenordnung für die Fahrt vom Flughafen zum Hauptbahnhof berechnet: {richtpreis_from_hub} für das ganze Taxi. Nach Kiel nennen wir {kiel.richtpreis_from_hub}, nach Lübeck {luebeck.richtpreis_from_hub}. Abgerechnet wird immer der Betrag laut Beleg, zu gleichen Teilen für alle.",
    ],
    facts: [
      {
        id: "taxenordnung",
        label: "Hamburger Taxenordnung",
        value: "gültig ab 01.02.2025",
        stand: "2026-12-12",
        sourceIds: ["S7"],
        needsRecheck: false,
      },
      {
        id: "festpreise-hamburg",
        label: "Festpreise im Hamburger Taxi",
        value: "seit Februar 2025",
        note: "laut Stadt Hamburg",
        stand: "2026-12-12",
        sourceIds: ["S6"],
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
        sourceIds: ["S8", "S9"],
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
        sourceIds: ["S8", "S9", "S10", "S11"],
        needsRecheck: false,
      },
      {
        destination: "Lübeck Hbf",
        last: "Keine Direktverbindung; S1 zum Hauptbahnhof, dort RE8 oder RE80",
        first: "Zeiten für den neuen Fahrplan noch nicht geprüft",
        stand: "2026-12-12",
        sourceIds: ["S12", "S4"],
        needsRecheck: true,
      },
    ],
    notes: [
      "Die Bahnzeiten gelten für die Nächte von Dienstag auf Mittwoch (15./16.12.2026) und von Freitag auf Samstag (18./19.12.2026). Andere Nächte haben wir nicht einzeln geprüft.",
      "Am 24. und 31. Dezember fahren die Kielius-Busse um 21:15 und 23:45 Uhr nicht.",
    ],
    timetableBasis:
      "Fahrplan ab 13.12.2026 (bundesweite Fahrplandaten für die Nächte 15./16. und 18./19.12.2026); Kielius-Winterfahrplan November bis Februar",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4", "S8", "S9", "S10", "S11"],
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
        travelTime: "von uns nicht geprüft",
        night: "vom Flughafen genannt; Abfahrtszeiten von uns nicht geprüft",
        sourceIds: ["S5"],
      },
      {
        mode: "Taxi",
        travelTime: "je nach Verkehr",
        night: "an den Taxiständen vor Terminal 1 und 2; Taxameter nach Hamburger Taxenordnung",
        sourceIds: ["S5", "S7"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Richtpreis {richtpreis_from_hub} bis zum Hauptbahnhof, echter Preis laut Beleg geteilt durch die Plätze",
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
      a: "Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_from_hub} für das ganze Taxi bis zum Hauptbahnhof, berechnet nach der Hamburger Taxenordnung. Zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}, zu dritt {p3_expected_from_hub}. Ein Taxi, das du allein am Stand nimmst, fährt nach Taxameter.",
      sourceIds: ["S7"],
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
      a: "Laut Hamburg Airport kannst du für Ziele außerhalb Hamburgs einen Festpreis mit dem Taxi vereinbaren. Bei TaxiTeilen liegt der Richtpreis ab Flughafen nach Kiel bei {kiel.richtpreis_from_hub} und nach Lübeck bei {luebeck.richtpreis_from_hub}; zu viert zahlst du nach Kiel heute {kiel.p4_today_from_hub} und voraussichtlich {kiel.p4_expected_from_hub}, nach Lübeck heute {luebeck.p4_today_from_hub} und voraussichtlich {luebeck.p4_expected_from_hub}. Ein vereinbarter Festpreis steht dann auch auf dem Beleg.",
      sourceIds: ["S5"],
    },
    {
      q: "Wo ist der Taxistand am Hamburg Airport?",
      a: "Vor Terminal 1 und Terminal 2, jeweils im Ankunftsbereich.",
      sourceIds: ["S5"],
    },
    {
      q: "Kann ich mir am Hamburger Flughafen ein Taxi mit anderen teilen?",
      a: "Ja. Bei TaxiTeilen legt der Initiator eine Fahrt an und bestellt das Taxi, die Mitfahrer buchen einen Platz und zahlen ihren Anteil vorab. Zu viert zahlst du ab Flughafen in die Stadt heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}, nach Kiel {kiel.p4_expected_from_hub}; abgerechnet wird der echte Preis laut Beleg.",
    },
  ],
  doNotClaim: ["Die S1 fährt die ganze Nacht", "SH-Tarif", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Abfahrten S-Bahn Hamburg Airport, Nacht 15./16.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Abfahrten S-Bahn Hamburg Airport, Nacht 18./19.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Hamburg Airport → Hamburg Hbf, 16.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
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
      id: "S6",
      title: "Stadt Hamburg, Taxifahren in Hamburg",
      url: "https://www.hamburg.de/politik-und-verwaltung/behoerden/bvm/die-themen-der-behoerde/fuer-taxi-fahrgaeste/taxifahren-in-hamburg-414852",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Hamburger Taxenordnung, gültig ab 01.02.2025",
      url: "https://www.hamburg.de/resource/blob/1012264/a78519b486f2ab00dfe2b72411cbe683/taxi-taxenordnung-download-02-2025-data.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Kielius, Winterfahrplan „Gültig von November bis Februar“",
      url: "https://kielius-onlinebuchung.de/media/Sol/pdf/2026/KIELIUS_Aktualisierung_Winterfahrplan_2026.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Abfahrten Bushaltestelle Hamburg Airport, 15.12.2026 (Kielius 23:45 Uhr)",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S10",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Hamburg Airport → Kiel Hbf, Nacht 15./16.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S11",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim hvv), Hamburg Airport → Kiel Hbf, erste Verbindungen 16.12.2026",
      url: "https://www.hvv.de/de/fahrplaene/abruf-fahrplaninfos/fahrplanauskunft-webseite",
      accessed: "2026-12-12",
    },
    {
      id: "S12",
      title: "DB-Aushang Abfahrt Hamburg Hbf, Fahrplan 2026 (für Lübeck, wird für 2027 geprüft)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_2514.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default hamburg;
