import type { RouteContent } from "../types";

/**
 * Hamburg Airport ↔ Kiel. Copy: research/copy/flughafen-hamburg-kiel.md.
 * Facts: verified-facts.json → HAM:kiel (needs_recheck false; rail 2027 via
 * DELFI, Kielius winter timetable November–February) and its
 * reverse_direction block (confidence medium, Wed 16.12.2026 only).
 *
 * Not used: "SH-Tarif" (not in verified-facts.json), the Kiel fixed prices of
 * 149–159 € behind the owner's price (search results only), Hamburg tariff
 * amounts. Editorial: re-check the Kielius summer timetable before 1 March.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "HAM:kiel",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Hamburg ↔ Kiel: {p4_rider} pro Person",
    description:
      "Hamburg Airport nach Kiel im geteilten Taxi: {fixed_price} Festpreis, zu viert {p4_rider} pro Mitfahrer. Letzter Kielius {fact:kielius-letzter}, letzte S1 {fact:letzte-s1}.",
    h1: "Taxi teilen: Hamburg Airport ↔ Kiel",
    primaryQueries: ["taxi flughafen hamburg kiel", "taxi kiel hamburg flughafen kosten", "sammeltaxi kiel hamburg flughafen"],
  },
  intro: [
    "TaxiTeilen rechnet die Taxifahrt von Hamburg Airport nach Kiel mit {fixed_price} Festpreis, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr. Nachts fährt der letzte Kielius-Bus um {fact:kielius-letzter}; die letzte Bahnverbindung startet in der Nacht auf Mittwoch um {fact:letzte-s1} und ist um 2:55 Uhr in Kiel.",
  ],
  facts: [
    {
      id: "festpreis-umland",
      label: "Festpreis mit dem Taxi",
      value: "für Ziele außerhalb Hamburgs vereinbar",
      note: "über die Taxenvermittler auch vorab für bestellte Fahrten",
      stand: "2026-12-12",
      sourceIds: ["S10"],
      needsRecheck: false,
    },
    {
      id: "deutschlandticket",
      label: "Deutschlandticket im Kielius",
      value: "gilt nicht",
      note: "Im Kielius gilt ein eigener Tarif.",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Letzter Bus und letzte Bahn von Hamburg Airport nach Kiel",
    hasHardNightGap: true,
    paragraphs: [
      "Der Kielius ist der Flughafenbus nach Kiel. Im Winterfahrplan fährt er ab Hamburg Airport {fact:kielius-takt}. Der letzte Bus um {fact:kielius-letzter} ist um 1:14 Uhr am Kieler ZOB.",
      "Mit der Bahn fährst du mit der S1 zum Hamburger Hauptbahnhof und dort mit dem RE7 nach Kiel. In der Nacht auf Mittwoch fährt die letzte S1 um {fact:letzte-s1}; am Hauptbahnhof wartest du dann gut eine Stunde auf den RE7 um 1:42 Uhr und bist um 2:55 Uhr in Kiel. In der Nacht auf Samstag fährt die letzte S1 um {fact:letzte-s1-fr}, mit Ankunft in Kiel ebenfalls um 2:55 Uhr.",
      "Verpasst du die letzte S1, kommst du mit der Bahn frühestens um 6:55 Uhr in Kiel an, mit dem Kielius um 8:49 Uhr. Für die {distance_km} Kilometer bleibt dann das Taxi.",
    ],
    facts: [
      {
        id: "kielius-letzter",
        label: "Letzter Kielius ab Hamburg Airport",
        value: "23:45 Uhr",
        note: "an Kiel ZOB 1:14 Uhr; nicht am 24. und 31.12.",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: false,
      },
      {
        id: "kielius-takt",
        label: "Kielius ab Hamburg Airport, Winterfahrplan",
        value: "alle zwei Stunden von 7:15 bis 21:15 Uhr, dann 23:45 Uhr",
        note: "gültig November bis Februar",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
      {
        id: "letzte-s1",
        label: "Letzte S1 mit Anschluss nach Kiel, Nacht auf Mittwoch",
        value: "0:14 Uhr",
        note: "RE7 ab Hamburg Hbf 1:42 Uhr, an Kiel Hbf 2:55 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S3", "S5", "S7"],
        needsRecheck: false,
      },
      {
        id: "letzte-s1-fr",
        label: "Letzte S1 in der Nacht auf Samstag",
        value: "0:34 Uhr",
        note: "RE7 ab Hamburg Hbf 1:38 Uhr, an Kiel Hbf 2:55 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4", "S8"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Kiel Hbf mit S1 und RE7",
        last: "S1 um 0:14 Uhr, RE7 ab Hamburg Hbf 1:42 Uhr, an 2:55 Uhr (Nacht auf Mi); davor S1 um 23:54 Uhr mit RE7 um 0:39 Uhr, an 1:57 Uhr",
        first: "S1 um 4:52 Uhr, RE7 ab Hamburg Hbf 5:35 Uhr, an 6:55 Uhr",
        gap: "ca. 0:15 bis 4:52 Uhr ab Flughafen",
        stand: "2026-12-12",
        sourceIds: ["S3", "S5", "S6", "S7"],
        needsRecheck: false,
      },
      {
        destination: "Kiel ZOB mit dem Kielius",
        last: "23:45 Uhr, an 1:14 Uhr (nicht am 24. und 31.12.)",
        first: "7:15 Uhr, an 8:49 Uhr",
        gap: "ca. 23:45 bis 7:15 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: false,
      },
    ],
    notes: [
      "Die Bahnzeiten gelten für die Nächte von Dienstag auf Mittwoch (15./16.12.2026) und von Freitag auf Samstag (18./19.12.2026) sowie für den Morgen des 16.12.2026. Andere Nächte haben wir nicht einzeln geprüft.",
      "Am 24. und 31. Dezember fahren die Kielius-Busse um 21:15 und 23:45 Uhr nicht. Ab März gilt beim Kielius der Sommerfahrplan.",
    ],
    timetableBasis:
      "Bahn: Fahrplan ab 13.12.2026 (DELFI-Fahrplandaten über efa.vrr.de); Kielius: Winterfahrplan, gültig November bis Februar",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"],
    needsRecheck: false,
  },
  toHub: {
    heading: "Früh morgens von Kiel zu Hamburg Airport",
    hasHardNightGap: false,
    paragraphs: [
      "Der Kielius fährt ab Kiel ZOB jeden Tag um {fact:kielius-frueh}. Danach fährt er alle zwei Stunden von 7:15 bis 19:15 Uhr; der Bus um 19:15 Uhr fährt am 24. und 31. Dezember nicht.",
      "Mit der Bahn bist du an einem Mittwoch frühestens um 5:09 Uhr am Flughafen: {fact:bahn-frueh}. Die nächsten Verbindungen kommen um 6:09 und 6:59 Uhr an.",
      "Für ein geteiltes Taxi zum Flughafen legst du die Fahrt in Richtung Hamburg Airport an. Für diese Richtung bestellt der Initiator bei der Kieler Zentrale, die bei den Taxizentralen zuerst steht.",
    ],
    facts: [
      {
        id: "kielius-frueh",
        label: "Erste Kielius-Busse ab Kiel ZOB",
        value: "2:45 Uhr (an Hamburg Airport 4:20 Uhr) und 5:15 Uhr (an 6:50 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
      {
        id: "bahn-frueh",
        label: "Erste Bahn ab Kiel Hbf, Mittwoch",
        value: "RE70 um 3:05 Uhr, Umstieg am Hamburger Hauptbahnhof in die S1 um 4:44 Uhr",
        note: "an Hamburg Airport 5:09 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S9", "S11"],
        needsRecheck: false,
      },
    ],
    notes: ["Die Bahnzeiten haben wir für Mittwoch, 16.12.2026, geprüft."],
    timetableBasis:
      "Kielius-Winterfahrplan November bis Februar; Bahn: Fahrplan ab 13.12.2026, geprüft für Mittwoch, 16.12.2026",
    stand: "2026-12-12",
    sourceIds: ["S1", "S9", "S11"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Festpreis und Taxi am Hamburg Airport",
    paragraphs: [
      "Laut Hamburg Airport stehen an den Taxiständen vor Terminal 1 und Terminal 2 im Ankunftsbereich „ausreichend Taxis bereit“. Für Fahrten zu Orten außerhalb Hamburgs kannst du einen Festpreis vereinbaren; über die Taxenvermittler lässt sich für bestellte Fahrten vorab ein Festpreis erfragen.",
      "Ohne vereinbarten Festpreis läuft der Taxameter, und der kann auf {distance_km} Kilometern über dem Festpreis von TaxiTeilen liegen. Der Initiator fragt deshalb beim Bestellen nach dem Festpreis für Kiel und vereinbart ihn vor der Abfahrt.",
    ],
    sourceIds: ["S10"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen sind die Taxistände vor Terminal 1 und Terminal 2 im Ankunftsbereich der einfachste Treffpunkt; den genauen Punkt legt der Initiator in der Fahrt fest. Landet ihr in verschiedenen Terminals, klärt ihr das im Gruppenchat. In der Gegenrichtung gibt der Initiator den Abholort in Kiel an.",
      "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
    ],
    sourceIds: ["S10"],
  },
  localTips: [
    "Hamburg Airport rät, das Taxi direkt bei der Ankunft zu bestellen, um lange Wartezeiten zu vermeiden.",
    "Die Zeiten des Kielius oben sind die des Winterfahrplans. Ab März gilt ein Sommerfahrplan, den wir dann neu prüfen.",
    "Steigt ihr in Kiel an mehreren Adressen aus, sprecht das vorher im Gruppenchat ab, damit der Initiator es beim Bestellen sagen kann.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Hamburg nach Kiel?",
      a: "TaxiTeilen rechnet die Strecke mit {fixed_price} Festpreis für das ganze Taxi. Laut Hamburg Airport kannst du für Ziele außerhalb Hamburgs mit dem Taxi einen Festpreis vereinbaren; der Initiator fragt ihn bei der Bestellung an.",
      sourceIds: ["S10"],
    },
    {
      q: "Was zahle ich, wenn wir zu viert fahren?",
      a: "Als Mitfahrer {p4_rider}, inklusive {fee_percent} Servicegebühr. Der Initiator trägt netto {p4_initiator_net}.",
    },
    {
      q: "Wann fährt der letzte Bus von Hamburg Airport nach Kiel?",
      a: "Der letzte Kielius fährt um {fact:kielius-letzter} und ist um 1:14 Uhr am Kieler ZOB, außer am 24. und 31. Dezember. Das gilt für den Winterfahrplan von November bis Februar. Stand: {stand}.",
      sourceIds: ["S1", "S2"],
    },
    {
      q: "Wann fährt die letzte Bahn vom Flughafen Hamburg nach Kiel?",
      a: "In der Nacht auf Mittwoch fährt die letzte S1 um {fact:letzte-s1}; mit dem RE7 um 1:42 Uhr ab Hamburg Hbf bist du um 2:55 Uhr in Kiel. In der Nacht auf Samstag fährt die letzte S1 um {fact:letzte-s1-fr}, Ankunft ebenfalls 2:55 Uhr. Die erste Verbindung am Morgen ist um 6:55 Uhr in Kiel.",
      sourceIds: ["S3", "S6", "S8"],
    },
    {
      q: "Gilt das Deutschlandticket im Kielius?",
      a: "Nein. Im Kielius gilt ein eigener Tarif.",
      sourceIds: ["S1"],
    },
    {
      q: "Wie komme ich früh morgens von Kiel zum Flughafen?",
      a: "Mit dem Kielius um 2:45 Uhr ab Kiel ZOB, an Hamburg Airport um 4:20 Uhr. Mit der Bahn fährt an einem Mittwoch der RE70 um 3:05 Uhr ab Kiel Hbf; mit Umstieg in die S1 bist du um 5:09 Uhr am Flughafen. Oder ihr teilt euch ein Taxi für {fixed_price}, zu viert {p4_rider} pro Mitfahrer.",
      sourceIds: ["S1", "S9"],
    },
  ],
  doNotClaim: ["SH-Tarif", "Deutschlandticket gilt im Kielius", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "Kielius, Fahrplan „Gültig von November bis Februar“ (beide Richtungen, Tarifhinweis)",
      url: "https://kielius-onlinebuchung.de/media/Sol/pdf/2026/KIELIUS_Aktualisierung_Winterfahrplan_2026.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Fahrplanauskunft (DELFI über efa.vrr.de), Abfahrten Bushaltestelle Hamburg Airport, 15.12.2026",
      url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A02000%3A92053&mode=direct&itdDate=20261215&itdTime=2330&limit=40&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Fahrplanauskunft, Abfahrten S-Bahn Hamburg Airport, Nacht 15./16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A02000%3A99651&mode=direct&itdDate=20261215&itdTime=2330&limit=30&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Fahrplanauskunft, Abfahrten S-Bahn Hamburg Airport, Nacht 18./19.12.2026",
      url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A02000%3A99651&mode=direct&itdDate=20261218&itdTime=2330&limit=40&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Fahrplanauskunft, Hamburg Airport → Kiel Hbf, Nacht 15./16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A02000%3A99651&type_destination=any&name_destination=de%3A01002%3A49079&itdDate=20261215&itdTime=2330&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Fahrplanauskunft, Hamburg Airport → Kiel Hbf, erste Verbindungen 16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A02000%3A99651&type_destination=any&name_destination=de%3A01002%3A49079&itdDate=20261216&itdTime=0300&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Fahrplanauskunft, Hamburg Hbf → Kiel Hbf (RE7 1:42 Uhr), 16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A02000%3A10950&type_destination=any&name_destination=de%3A01002%3A49079&itdDate=20261216&itdTime=0130&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Fahrplanauskunft, Hamburg Airport → Kiel Hbf, Nacht 18./19.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A02000%3A99651&type_destination=any&name_destination=de%3A01002%3A49079&itdDate=20261219&itdTime=0005&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "Fahrplanauskunft, Kiel Hbf → Hamburg Airport, ab 2:30 Uhr, 16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A01002%3A49079&type_destination=any&name_destination=de%3A02000%3A99651&itdDate=20261216&itdTime=0230&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S10",
      title: "Hamburg Airport, An- und Abreise (Taxistände, Festpreise außerhalb Hamburgs, Bestell-Tipp, Kielius)",
      url: "https://www.hamburg-airport.de/de/anreisen-parken/an-und-abreise-zum-airport-35172",
      accessed: "2026-12-12",
    },
    {
      id: "S11",
      title: "Fahrplanauskunft, Kiel Hbf → Hamburg Airport, ab 4:00 Uhr, 16.12.2026",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A01002%3A49079&type_destination=any&name_destination=de%3A02000%3A99651&itdDate=20261216&itdTime=0400&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
