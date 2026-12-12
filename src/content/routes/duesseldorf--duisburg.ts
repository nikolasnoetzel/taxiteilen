import type { RouteContent } from "../types";

/**
 * Flughafen Düsseldorf ↔ Duisburg. Facts: verified-facts.json → DUS:duisburg
 * (needs_recheck false, has_hard_night_gap true, confidence high, timetable
 * from 13.12.2026) and the airport's Richtwert for Duisburg.
 *
 * Price since 12.12.2026: calculated from the Duisburger Tarif for the cheaper
 * direction Duisburg → Flughafen, rounded down; the airport's ca. 70 € is the
 * dearer direction (docs/routes.md). The page tells the initiator to book a
 * Duisburg taxi or ask for a fixed price.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "DUS:duisburg",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf 60 € gesenkt (Duisburger Tarif, Richtung Duisburg → Flughafen); ab Flughafen nennt der Flughafen ca. 70 €. Die Copy setzt den neuen Snapshot voraus.",
  seo: {
    title: "Taxi Flughafen Düsseldorf ↔ Duisburg: {p4_rider} pro Person | TaxiTeilen",
    description:
      "Taxi Flughafen Düsseldorf ↔ Duisburg: {fixed_price} fürs Taxi, zu viert {p4_rider} pro Mitfahrer. Nachts von etwa 1:30 bis 4:15 Uhr keine Bahn. Stand {stand}.",
    primaryQueries: ["taxi flughafen düsseldorf nach duisburg", "taxi duisburg düsseldorf flughafen festpreis"],
  },
  intro: [
    "Bei TaxiTeilen kostet die Taxifahrt zwischen dem Flughafen Düsseldorf und Duisburg {fixed_price} fürs ganze Taxi, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr. Allein nennt der Flughafen für ein Taxi ins Duisburger Zentrum {fact:richtwert-duisburg}.",
    "Mit der Bahn musst du nachts umsteigen, und von etwa 1:30 bis 4:15 Uhr fährt keine Verbindung nach Duisburg. Die Züge am Fernbahnhof fahren zwar, aber der SkyTrain dorthin steht nachts still.",
  ],
  facts: [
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
      id: "taxis-tag-nacht",
      label: "Taxis am Flughafen",
      value: "Tag und Nacht auf der Abflug- und der Ankunftsebene",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Düsseldorf nach Duisburg: SkyTrain, RE und S1",
    hasHardNightGap: true,
    paragraphs: [
      "Direkt fährt vom Terminal keine Bahn nach Duisburg. Unter der Woche fährst du zuletzt um 0:46 Uhr mit SkyTrain und RE6 oder um {fact:s11-s1} mit S11 und Umstieg in die S1. In der Nacht auf Samstag bleibt {fact:bus721-re1}.",
      "Regional- und Fernzüge halten am Bahnhof Düsseldorf Flughafen. Der SkyTrain dorthin fährt {fact:skytrain}, deshalb erreichst du die Züge dort nachts nicht.",
      "Die erste Verbindung am Morgen fährt {fact:erste}. Mit dem Taxi bist du in etwa {duration_min} Minuten in Duisburg.",
    ],
    facts: [
      {
        id: "letzte-re6",
        label: "Letzte Verbindung über den Fernbahnhof (Nacht auf Mi)",
        value: "0:46 Uhr mit SkyTrain und RE6 (an Duisburg Hbf 1:13 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "s11-s1",
        label: "Letzte Verbindung mit S11 und S1 (Nacht auf Mi)",
        value: "1:24 Uhr (an Duisburg Hbf 2:07 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "bus721-re1",
        label: "Letzte Verbindung in der Nacht auf Samstag",
        value: "1:24 Uhr mit Bus 721 und RE1 (an Duisburg Hbf 2:36 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "skytrain",
        label: "SkyTrain zum Bahnhof Düsseldorf Flughafen",
        value: "täglich 3:45 bis 0:45 Uhr",
        note: "kein Betrieb zwischen 0:45 und 3:45 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "erste",
        label: "Erste Verbindung am Morgen",
        value: "4:14 Uhr mit SkyTrain und RE1 (an Duisburg Hbf 4:36 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Duisburg Hbf",
        last: "0:46 Uhr mit SkyTrain und RE6 (an 1:13 Uhr) oder 1:24 Uhr mit S11 und S1 (an 2:07 Uhr); Nacht auf Sa 1:24 Uhr mit Bus 721 und RE1",
        first: "4:14 Uhr mit SkyTrain und RE1 (an 4:36 Uhr)",
        gap: "etwa 1:30 bis 4:15 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit den VRR-Daten für die Nächte auf Mittwoch, 16.12.2026, und auf Samstag, 19.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VRR-Daten für 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S2", "S3"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi zwischen Flughafen Düsseldorf und Duisburg kostet",
    paragraphs: [
      "Ab Flughafen fährst du nach dem Düsseldorfer Tarif, {fact:tarif}, dazu {fact:zuschlag-flughafen} Flughafenzuschlag. Der Flughafen nennt ins Duisburger Zentrum {fact:richtwert-duisburg}.",
      "TaxiTeilen rechnet {fixed_price} fürs ganze Taxi, in beide Richtungen. Den Preis haben wir nach dem Duisburger Tarif für die günstigere Richtung Duisburg → Flughafen berechnet und abgerundet. Ab Flughafen kann der Taxameter mehr zeigen. Als Initiator bestellst du für diese Richtung deshalb am besten ein Taxi aus Duisburg vor oder fragst bei der Bestellung nach einem Festpreis.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Düsseldorfer Taxitarif, gilt ab Flughafen",
        value: "Grundpreis 5,00 €, 2,70 € je km, tags und nachts",
        note: "Verordnung vom 26.02.2025, in Kraft seit 01.05.2025",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "zuschlag-flughafen",
        label: "Zuschlag für Fahrten vom und zum Flughafen",
        value: "2,00 €",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S1", "S4", "S6"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen stehen laut Flughafen Tag und Nacht Taxis auf der Abflug- und auf der Ankunftsebene. Den Treffpunkt legt der Initiator in der Fahrt fest, am einfachsten am Taxistand auf der Ankunftsebene.",
      "In Duisburg ist der Hauptbahnhof ein einfacher Abholort für die Fahrt zum Flughafen. In dieser Richtung bestellt der Initiator bei Taxi Duisburg; die Düsseldorfer Zentralen sind die zweite Wahl.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Unter der Woche erwischst du nach der Landung oft noch die S11 mit Umstieg in die S1. Wer nach 1:30 Uhr ankommt oder mit Gepäck nicht umsteigen will, ist mit dem geteilten Taxi in etwa {duration_min} Minuten in Duisburg.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Düsseldorf nach Duisburg?",
      a: "Laut Flughafen ins Duisburger Zentrum {fact:richtwert-duisburg}. Bei TaxiTeilen kostet die Strecke {fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {p4_rider}, zu dritt {p3_rider}.",
      sourceIds: ["S1"],
    },
    {
      q: "Gibt es einen Taxi-Festpreis von Duisburg zum Flughafen Düsseldorf?",
      a: "Einen amtlichen Festpreis haben wir nicht gefunden. Bei TaxiTeilen gilt ein Festpreis von {fixed_price} fürs ganze Taxi, in beide Richtungen, berechnet nach dem Duisburger Tarif.",
      sourceIds: ["S6"],
    },
    {
      q: "Wie komme ich nachts vom Flughafen Düsseldorf nach Duisburg?",
      a: "Unter der Woche zuletzt um 0:46 Uhr mit SkyTrain und RE6 oder um {fact:s11-s1} mit S11 und S1, in der Nacht auf Samstag um {fact:bus721-re1}. Danach fährt bis {fact:erste} keine Verbindung. Stand {stand}.",
      sourceIds: ["S3"],
    },
    {
      q: "Was zahle ich zu zweit oder zu dritt?",
      a: "Zu dritt zahlt jeder Mitfahrer {p3_rider}, zu zweit {p2_rider}, jeweils inklusive {fee_percent} Servicegebühr. Der Preis hängt an den Plätzen, die der Initiator anbietet; bleibt ein Platz frei, ändert sich dein Anteil nicht.",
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
      title: "Düsseldorf Airport, Bus und Bahn",
      url: "https://www.dus.com/de-de/anreisen/bus-und-bahn",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "VRR-Fahrplanauskunft, Flughafen Düsseldorf → Duisburg Hbf, 16.12.2026 ab 0:30 Uhr",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:05111:18517&type_destination=any&name_destination=de:05112:16032&itdDate=20261216&itdTime=0030&itdTripDateTimeDepArr=dep",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "IHK Mittlerer Niederrhein, Taxitarife in NRW (Stand November 2025)",
      url: "https://mittlerer-niederrhein.ihk.de/fileadmin/IHK_Mittlerer_Niederrhein/Dokumente/Verkehr_Mobilitaet_Logistik/taxitarife_nrw.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Landeshauptstadt Düsseldorf, Taxentarifordnung",
      url: "https://www.duesseldorf.de/stadtrecht/3/33/33-202",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Taxi Duisburg, Taxipreisrechner",
      url: "https://taxidu.de/taxi-preis-rechner/",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
