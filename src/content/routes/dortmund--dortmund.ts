import type { RouteContent } from "../types";

/**
 * Flughafen Dortmund ↔ Dortmund. Facts: verified-facts.json → DTM:dortmund
 * (needs_recheck false, has_hard_night_gap true, confidence high, timetable
 * from 13.12.2026) and the airport's taxi statements.
 *
 * Price since 12.12.2026: the airport's Richtwert to the Hauptbahnhof (ca. 35 €),
 * docs/routes.md. No tariff amounts: a new Dortmund tariff applies since
 * 01.09.2026 and its amounts are not in verified-facts.json.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "DTM:dortmund",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf den Flughafen-Richtwert gesenkt (35 €). Die Copy setzt den neuen Snapshot voraus.",
  seo: {
    title: "Taxi Dortmund Flughafen ↔ Hauptbahnhof: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Dortmund ↔ Hauptbahnhof: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Letzter Bus um 22:30 Uhr, Stand {stand}.",
    h1: "Taxi teilen: Flughafen Dortmund ↔ Dortmund Hauptbahnhof",
    primaryQueries: ["taxi dortmund flughafen zum hauptbahnhof"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Dortmund und der Dortmunder Innenstadt nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Allein kostet das Taxi zum Hauptbahnhof laut Flughafen {fact:richtwert-hbf}, nachts etwa 10 % mehr.",
    "Mit Bus und Bahn ist abends früh Schluss: Der letzte Bus 490 mit Anschluss an die U47 fährt um {fact:bus490}, dann erst wieder morgens. Flugzeuge landen in Dortmund aber bis 23 Uhr, verspätete bis 23:30 Uhr.",
  ],
  facts: [
    {
      id: "richtwert-hbf",
      label: "Taxi zum Dortmunder Hauptbahnhof, laut Flughafen",
      value: "ca. 35 €",
      note: "von 22 bis 6 Uhr sowie an Sonn- und Feiertagen ca. 10 % mehr; Angabe des Flughafens mit Stand Februar 2024",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "landungen",
      label: "Landungen am Flughafen Dortmund",
      value: "regulär bis 23:00 Uhr, mit Genehmigung bis 23:30 Uhr",
      stand: "2026-12-12",
      sourceIds: ["S2"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Dortmund zum Hauptbahnhof: Bus 490, U47 und der Weg nach Holzwickede",
    hasHardNightGap: true,
    paragraphs: [
      "Der AirportExpress fährt ohne Halt in etwa 22 Minuten zum Hauptbahnhof, zuletzt um {fact:airportexpress}. Danach bleibt der Bus 490 nach Aplerbeck mit Umstieg in die U47, zuletzt um {fact:bus490}.",
      "Wer später landet, hat nur noch einen Fußweg zum Bahnhof Holzwickede: {fact:fussweg}. Nach der letzten RB59 fährt bis zum Morgen nichts mehr; der erste AirportExpress kommt {fact:erste}.",
      "Mit dem Taxi bist du in etwa {duration_min} Minuten am Hauptbahnhof oder direkt an deiner Adresse.",
    ],
    facts: [
      {
        id: "airportexpress",
        label: "AirportExpress zum Hauptbahnhof, letzte Fahrt",
        value: "21:15 Uhr",
        note: "eigener Fahrpreis 10 €, kein VRR-Tarif",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4"],
        needsRecheck: false,
      },
      {
        id: "bus490",
        label: "Bus 490 und U47, letzte Fahrt",
        value: "22:30 Uhr (an Hauptbahnhof 23:09 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "fussweg",
        label: "Zu Fuß zum Bahnhof Holzwickede",
        value: "1,8 km, etwa 28 Minuten, dann RB59 um 23:36 oder 0:36 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
      {
        id: "erste",
        label: "Erster AirportExpress am Morgen",
        value: "um 5:00 Uhr (Mo–Sa) bzw. 6:00 Uhr (So)",
        note: "Bus 490 ab 6:28 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S3", "S5"],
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
        sourceIds: ["S3", "S4", "S5"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit den Fahrplänen des Flughafens und den VRR-Daten für die Nacht vom 15. auf den 16.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VRR-Daten für 15./16.12.2026); AirportExpress laut Fahrplan des Flughafens",
    stand: "2026-12-12",
    sourceIds: ["S3", "S4", "S5"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen Dortmund in die Stadt kostet",
    paragraphs: [
      "Der Flughafen nennt für die Fahrt zum Hauptbahnhof {fact:richtwert-hbf}. Von 22 bis 6 Uhr sowie an Sonn- und Feiertagen kostet sie etwa 10 % mehr. Die Angabe hat den Stand Februar 2024; in Dortmund gilt inzwischen ein neuer Taxitarif ({fact:tarif-neu}).",
      "TaxiTeilen übernimmt den Richtwert als Richtpreis: {richtpreis_to_hub} fürs ganze Taxi, in beide Richtungen. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}. Nachts kann der Taxameter etwas mehr zeigen; abgerechnet wird der Beleg, und alle teilen den Betrag zu gleichen Teilen.",
    ],
    facts: [
      {
        id: "tarif-neu",
        label: "Taxitarif Dortmund",
        value: "Fassung vom 09.07.2026, in Kraft seit 01.09.2026",
        stand: "2026-12-12",
        sourceIds: ["S6"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S1", "S6"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen liegt der Taxistand auf der Ankunftsebene direkt neben dem Ausgang Ost; laut Flughafen stehen dort immer genug Taxis. Dort trefft ihr euch am einfachsten, den genauen Treffpunkt legt der Initiator in der Fahrt fest.",
      "Für die Fahrt zum Flughafen ist der Hauptbahnhof ein einfacher Abholort. Das Taxi bestellt der Initiator bei Taxi Dortmund; die Nummer steht unter Taxizentralen.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Viele Abendflüge landen nach dem letzten AirportExpress. Leg die Fahrt deshalb vor dem Abflug an, dann können andere auf deinem Flug einen Platz buchen.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Dortmund zum Hauptbahnhof?",
      a: "Laut Flughafen {fact:richtwert-hbf}, nachts und an Sonn- und Feiertagen etwa 10 % mehr. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today} und am Ende voraussichtlich {p4_expected}.",
      sourceIds: ["S1"],
    },
    {
      q: "Wie komme ich nach 22:30 Uhr vom Flughafen Dortmund in die Stadt?",
      a: "Mit Bus und Bahn nur noch zu Fuß über Holzwickede: {fact:fussweg}. Sonst bleibt das Taxi, am Taxistand neben dem Ausgang Ost.",
      sourceIds: ["S1", "S5"],
    },
    {
      q: "Was zahle ich als Initiator auf der Strecke nach {city_name}?",
      a: "Du bezahlst den Fahrer und bekommst die Anteile der Mitfahrer frühestens 48 Stunden nach der Abfahrt ausgezahlt: Nach der Fahrt lädst du ein Foto vom Taxibeleg hoch, wir prüfen es, und die Mitfahrer können sich melden, wenn etwas nicht stimmt. Den echten Taxipreis laut Beleg teilen sich alle Plätze zu gleichen Teilen, auch deiner; einen freien Platz trägst du mit. Wird das Taxi teurer als {cap_to_hub}, teilen sich alle den Mehrbetrag, bis zum {topup_limit}n des Richtpreises.",
    },
    {
      q: "Gilt der Preis auch vom Hauptbahnhof zum Flughafen?",
      a: "Ja. Der Richtpreis von {richtpreis_to_hub} gilt in beide Richtungen. Abgerechnet wird nach dem Beleg, auch nachts.",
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
      title: "Dortmund Airport, Bus und Bahn",
      url: "https://dortmund-airport.de/bus-und-bahn",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "VRR-Fahrplanauskunft, Flughafen Dortmund → Dortmund Hbf, 15.12.2026 ab 23:30 Uhr",
      url: "https://www.vrr.de/fahrplan-mobilitaet/fahrplanauskunft/app/",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Stadt Dortmund, Bekanntmachung Taxitarif (09.07.2026)",
      url: "https://www.dortmund.de/dortmund/projekte/rathaus/publikationen/downloads/dobeka-30-2026.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
