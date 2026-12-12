import type { AirportContent } from "../types";

/**
 * Flughafen Dortmund. Facts: verified-facts.json → DTM (Stand 12.12.2026).
 * DTM:dortmund has needs_recheck false (VRR data for 15./16.12.2026, timetable
 * from 13.12.2026) and a hard gap after the last bus at 22:30.
 *
 * Taxis: the airport says there are always enough taxis at the rank, so the
 * page never claims a taxi shortage; the pitch is price and the missing bus.
 *
 * Not used: the tariff amounts from the IHK overview (tariff of 29.07.2022),
 * because product_price_checks names a new Dortmund tariff in force since
 * 01.09.2026 whose amounts are not in verified-facts.json.
 *
 * Price since 12.12.2026: the airport's Richtwert to the Hauptbahnhof (ca. 35 €),
 * docs/routes.md. The copy assumes the refreshed snapshot.
 */
const dortmund: AirportContent = {
  kind: "airport",
  airportSlug: "dortmund",
  hubCode: "DTM",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf den Flughafen-Richtwert gesenkt (35 €); nachts zeigt der Taxameter laut Flughafen ca. 10 % mehr (knapper Fall laut docs/routes.md).",
  seo: {
    title: "Taxi Dortmund Flughafen: Preise, Taxistand, letzter Bus | TaxiTeilen",
    description:
      "Taxi vom Flughafen Dortmund zum Hauptbahnhof: laut Flughafen {fact:richtwert-hbf}, nachts etwa 10 % mehr. Letzter Bus {fact:bus490}. Taxi teilen mit TaxiTeilen.",
    h1: "Taxi vom Flughafen Dortmund: Preise, letzter Bus und Taxi teilen",
    primaryQueries: ["taxi dortmund flughafen preise", "taxi dortmund flughafen kosten", "mitfahrgelegenheit dortmund flughafen"],
  },
  intro: [
    "Ein Taxi vom Flughafen Dortmund zum Hauptbahnhof kostet laut Flughafen {fact:richtwert-hbf}; von 22 bis 6 Uhr und an Sonn- und Feiertagen etwa 10 % mehr. Mit Bus und Bahn wird es abends knapp: Der AirportExpress fährt zuletzt um {fact:airportexpress}, der letzte Bus 490 mit Anschluss an die U47 um {fact:bus490}.",
    "Landen dürfen Flugzeuge regulär bis 23 Uhr, verspätete mit Genehmigung bis 23:30 Uhr. Wer spät ankommt, steht also oft nach dem letzten Bus am Ausgang. Mit TaxiTeilen teilst du dir das Taxi in die Stadt: {fixed_price} fürs ganze Taxi, zu viert zahlt jeder Mitfahrer {p4_rider}.",
  ],
  facts: [
    {
      id: "richtwert-hbf",
      label: "Taxi zum Dortmunder Hauptbahnhof, laut Flughafen",
      value: "ca. 35 €",
      note: "von 22 bis 6 Uhr sowie an Sonn- und Feiertagen innerhalb von Dortmund und nach Unna und Holzwickede ca. 10 % mehr; Angabe des Flughafens mit Stand Februar 2024",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "landungen",
      label: "Landungen am Flughafen Dortmund",
      value: "regulär 6:00 bis 23:00 Uhr",
      note: "Flüge mit planmäßiger Landung bis 23:00 Uhr dürfen mit Genehmigung noch bis 23:30 Uhr landen.",
      stand: "2026-12-12",
      sourceIds: ["S2"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Dortmund kostet",
    paragraphs: [
      "Der Flughafen nennt für die Fahrt zum Dortmunder Hauptbahnhof {fact:richtwert-hbf}. Von 22 bis 6 Uhr sowie an Sonn- und Feiertagen kostet die Fahrt innerhalb von Dortmund und nach Unna und Holzwickede etwa 10 % mehr. Die Angabe des Flughafens hat den Stand Februar 2024; in Dortmund gilt inzwischen ein neuer Taxitarif ({fact:tarif-neu}).",
      "TaxiTeilen übernimmt den Richtwert des Flughafens als Festpreis: {fixed_price} fürs ganze Taxi, tagsüber wie nachts. Nachts kann der Taxameter deshalb etwas mehr zeigen als der Festpreis.",
    ],
    facts: [
      {
        id: "tarif-neu",
        label: "Taxitarif Dortmund",
        value: "neue Fassung vom 09.07.2026, in Kraft seit 01.09.2026",
        stand: "2026-12-12",
        sourceIds: ["S7"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Abends vom Flughafen Dortmund in die Stadt: letzter Bus und Nachtlücke",
    hasHardNightGap: true,
    paragraphs: [
      "Der AirportExpress fährt ohne Halt zum Hauptbahnhof, zuletzt um {fact:airportexpress}. Der AirportShuttle zum Bahnhof Holzwickede fährt zuletzt um {fact:shuttle}. Am längsten kommst du mit dem Bus 490 nach Aplerbeck und der U47 weiter: zuletzt um {fact:bus490}.",
      "Danach bleibt nur ein Fußweg zum Bahnhof Holzwickede: {fact:fussweg}. Von etwa 22:30 bis 5 Uhr gibt es sonst keine Verbindung in die Stadt.",
      "Am Morgen fährt der erste AirportExpress {fact:erste}.",
    ],
    facts: [
      {
        id: "airportexpress",
        label: "AirportExpress zum Hauptbahnhof, letzte Fahrt",
        value: "21:15 Uhr",
        note: "etwa 22 Minuten ohne Halt; eigener Fahrpreis 10 €, kein VRR-Tarif",
        stand: "2026-12-12",
        sourceIds: ["S3", "S5"],
        needsRecheck: false,
      },
      {
        id: "shuttle",
        label: "AirportShuttle zum Bahnhof Holzwickede, letzte Fahrt",
        value: "20:49 Uhr",
        note: "Fahrpreis 3 €, weiter mit der RB59",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "bus490",
        label: "Bus 490 und U47 zum Hauptbahnhof, letzte Fahrt",
        value: "22:30 Uhr (an Hauptbahnhof 23:09 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S5", "S6"],
        needsRecheck: false,
      },
      {
        id: "fussweg",
        label: "Zu Fuß zum Bahnhof Holzwickede",
        value: "1,8 km, etwa 28 Minuten, dann RB59 um 23:36 oder 0:36 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S6"],
        needsRecheck: false,
      },
      {
        id: "erste",
        label: "Erste Fahrten am Morgen",
        value: "um 5:00 Uhr (Mo–Sa) bzw. 6:00 Uhr (So)",
        note: "AirportShuttle ab 6:05 Uhr (Mo–Fr), 6:19 Uhr (Sa), 5:49 Uhr (So); Bus 490 ab 6:28 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4", "S6"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Dortmund Hbf",
        last: "Bus 490 und U47 um 22:30 Uhr (an 23:09 Uhr); AirportExpress zuletzt 21:15 Uhr",
        first: "AirportExpress um 5:00 Uhr (Mo–Sa), 6:00 Uhr (So)",
        gap: "etwa 22:30 bis 5:00 Uhr; danach nur zu Fuß nach Holzwickede (1,8 km) und RB59 um 23:36 oder 0:36 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S3", "S5", "S6"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit den Fahrplänen des Flughafens und den VRR-Daten für die Nacht vom 15. auf den 16.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VRR-Daten für 15./16.12.2026); AirportExpress und AirportShuttle laut Fahrplänen des Flughafens",
    stand: "2026-12-12",
    sourceIds: ["S3", "S4", "S5", "S6"],
    needsRecheck: false,
  },
  waysIntoTown: {
    heading: "Vom Flughafen Dortmund in die Stadt: Bus, Shuttle, Taxi",
    rows: [
      {
        mode: "AirportExpress",
        travelTime: "etwa 22 Minuten bis Hbf",
        night: "zuletzt um {fact:airportexpress}; eigener Fahrpreis, kein VRR-Tarif",
        sourceIds: ["S3", "S5"],
      },
      {
        mode: "Bus 490 und U47",
        travelTime: "mit Umstieg in Aplerbeck",
        night: "zuletzt um {fact:bus490}",
        sourceIds: ["S5", "S6"],
      },
      {
        mode: "AirportShuttle und RB59",
        travelTime: "Umstieg in Holzwickede",
        night: "Shuttle zuletzt um {fact:shuttle}",
        sourceIds: ["S4"],
      },
      {
        mode: "Zu Fuß und RB59",
        travelTime: "1,8 km bis Holzwickede",
        night: "RB59 um 23:36 oder 0:36 Uhr",
        sourceIds: ["S6"],
      },
      {
        mode: "Taxi",
        travelTime: "Taxistand neben Ausgang Ost",
        night: "laut Flughafen {fact:richtwert-hbf} bis Hbf, nachts etwa 10 % mehr",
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
      "Der Taxistand liegt auf der Ankunftsebene direkt neben dem Ausgang Ost. Laut Flughafen stehen dort immer genug Taxis. Am einfachsten trefft ihr euch dort; den Treffpunkt legt der Initiator in der Fahrt fest.",
    ],
    facts: [
      {
        id: "taxistand",
        label: "Taxistand",
        value: "Ankunftsebene, direkt neben dem Ausgang Ost",
        note: "Laut Flughafen sind immer ausreichend Fahrzeuge vor Ort. Am Flughafen ansässig ist das Unternehmen Airport Taxi Dortmund.",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Landest du nach 21 Uhr, ist der AirportExpress meist schon weg. Leg die Fahrt vor dem Abflug an, dann können andere auf demselben Flug einen Platz buchen; Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Dortmund zum Hauptbahnhof?",
      a: "Laut Flughafen {fact:richtwert-hbf}, von 22 bis 6 Uhr und an Sonn- und Feiertagen etwa 10 % mehr. Bei TaxiTeilen kostet die Strecke {fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {p4_rider}, zu dritt {p3_rider}.",
      sourceIds: ["S1"],
    },
    {
      q: "Wann fährt der letzte Bus vom Flughafen Dortmund?",
      a: "Der AirportExpress zum Hauptbahnhof fährt zuletzt um {fact:airportexpress}. Der letzte Bus 490 mit Anschluss an die U47 fährt um {fact:bus490}. Danach kommst du nur noch zu Fuß zum Bahnhof Holzwickede ({fact:fussweg}). Stand {stand}.",
      sourceIds: ["S3", "S6"],
    },
    {
      q: "Gibt es am Flughafen Dortmund nachts Taxis?",
      a: "Ja. Der Taxistand liegt auf der Ankunftsebene neben dem Ausgang Ost; laut Flughafen sind dort immer ausreichend Fahrzeuge vor Ort.",
      sourceIds: ["S1"],
    },
    {
      q: "Bis wann landen Flüge in Dortmund?",
      a: "Regulär bis 23 Uhr. Flüge, die planmäßig bis 23 Uhr landen sollten, dürfen mit Genehmigung des Flughafens noch bis 23:30 Uhr landen.",
      sourceIds: ["S2"],
    },
  ],
  doNotClaim: ["bis zu 75", "Am Flughafen Dortmund gibt es nachts keine Taxis.", "keine Taxis", "4,50 €", "1,95 €"],
  sources: [
    {
      id: "S1",
      title: "Dortmund Airport, Taxi und Transfer",
      url: "https://dortmund-airport.de/taxi-und-transfer",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Dortmund Airport, Betriebszeiten",
      url: "https://dortmund-airport.de/nachbarn/betriebszeiten",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Dortmund Airport, Fahrplan AirportExpress",
      url: "https://cdn0.scrvt.com/airportdtm/b948bc350555b292/17dff467d8b1/fahrplan_airportexpress_stt2026_beide-richtungen.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Dortmund Airport, Fahrplan AirportShuttle Holzwickede",
      url: "https://cdn0.scrvt.com/airportdtm/4caebc6388a7dfe0/c5ce54b640ae/fahrplan_airportshuttle_stt2026_beide-richtungen.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Dortmund Airport, Bus und Bahn",
      url: "https://dortmund-airport.de/bus-und-bahn",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "VRR-Fahrplanauskunft, Flughafen Dortmund → Dortmund Hbf, 15.12.2026 ab 23:30 Uhr",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:05913:108&type_destination=any&name_destination=de:05913:131&itdDate=20261215&itdTime=2330&itdTripDateTimeDepArr=dep",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Stadt Dortmund, Bekanntmachung Taxitarif (09.07.2026)",
      url: "https://www.dortmund.de/dortmund/projekte/rathaus/publikationen/downloads/dobeka-30-2026.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default dortmund;
