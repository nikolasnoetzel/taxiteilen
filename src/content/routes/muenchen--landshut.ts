import type { RouteContent } from "../types";

/**
 * Flughafen München ↔ Landshut. Facts: verified-facts.json → MUC:landshut
 * (needs_recheck false, confidence high, MVV-Fahrplanauskunft for the nights
 * 15./16. and 18./19.12.2026) and MUC taxi_tariff.freising_note.
 *
 * Price basis (product_price_checks MUC:landshut): computed from the Landshut
 * city tariff for the cheaper direction Landshut → Flughafen, rounded down.
 * The meter estimate for the other direction (docs/routes.md) is not printed.
 * do_not_claim: "Der Zug um 00:21 endet in Moosburg."
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "MUC:landshut",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen München ↔ Landshut: {p4_rider} pro Person | TaxiTeilen",
    description:
      "Flughafen München nach Landshut im geteilten Taxi: {fixed_price} Festpreis, zu viert {p4_rider} pro Mitfahrer. Letzter RE22 um {fact:letzter-re22}, erster um {fact:erster-re22}.",
    h1: "Taxi teilen: Flughafen München ↔ Landshut",
    primaryQueries: ["taxi flughafen münchen landshut", "kosten taxi landshut flughafen münchen"],
  },
  intro: [
    "TaxiTeilen rechnet die Taxifahrt vom Flughafen München nach Landshut mit {fixed_price} Festpreis, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr.",
    "Mit der Bahn fährt der RE22 ohne Umstieg nach Landshut, zuletzt um {fact:letzter-re22}. Danach bleibt noch eine Verbindung mit Bus und Umstieg in Freising, und ab etwa 0:45 Uhr fährt bis {fact:erster-re22} nichts mehr.",
  ],
  facts: [
    {
      id: "preis-ab-flughafen",
      label: "Taxipreis ab Flughafen nach Landshut",
      value: "vor Fahrtantritt frei zu vereinbaren",
      note: "kommt keine Vereinbarung zustande, gilt der Tarif",
      stand: "2026-12-12",
      sourceIds: ["S4"],
      needsRecheck: false,
    },
    {
      id: "preisbasis",
      label: "Grundlage des TaxiTeilen-Festpreises",
      value: "Taxitarif der Stadt Landshut, Fahrt Landshut → Flughafen, abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach Landshut: letzter Zug und Nachtlücke",
    hasHardNightGap: true,
    paragraphs: [
      "Der RE22 fährt vom Flughafen über Freising direkt nach Landshut. Der letzte direkte Zug fährt um {fact:letzter-re22} und ist um 0:56 Uhr am Landshuter Hauptbahnhof; der davor fährt um 23:16 Uhr.",
      "Verpasst du ihn, fährt um {fact:bus-635} noch der Bus 635 von der Haltestelle Terminalstraße Mitte nach Freising. Dort steigst du in die RB33 um 1:25 Uhr und bist um 1:53 Uhr in Landshut.",
      "Danach fährt kein Zug und kein Bus mehr nach Landshut, bis um {fact:erster-re22} der erste RE22 startet. Landest du in dieser Lücke, bleibt für die {distance_km} Kilometer das Taxi.",
    ],
    facts: [
      {
        id: "letzter-re22",
        label: "Letzter RE22 direkt nach Landshut",
        value: "0:21 Uhr",
        note: "an Landshut Hbf 0:56 Uhr; davor 23:16 Uhr, an 23:50 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3"],
        needsRecheck: false,
      },
      {
        id: "bus-635",
        label: "Letzte Verbindung: Bus 635 ab Terminalstraße Mitte",
        value: "0:43 Uhr",
        note: "an Freising 1:03 Uhr, weiter mit RB33 um 1:25 Uhr, an Landshut Hbf 1:53 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: false,
      },
      {
        id: "erster-re22",
        label: "Erster RE22 am Morgen",
        value: "4:28 Uhr",
        note: "an Landshut Hbf 5:02 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Landshut Hbf",
        last: "RE22 um 0:21 Uhr, an 0:56 Uhr; danach Bus 635 um 0:43 Uhr und RB33 ab Freising, an 1:53 Uhr",
        first: "RE22 um 4:28 Uhr, an 5:02 Uhr",
        gap: "ca. 0:45 bis 4:28 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: false,
      },
    ],
    notes: [
      "Die Zeiten gelten für die Nacht von Dienstag, 15.12., auf Mittwoch, 16.12.2026. In der Nacht von Freitag auf Samstag zeigt die Fahrplanauskunft dieselben Verbindungen.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (MVV-Fahrplanauskunft für die Nächte 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi nach Landshut kostet",
    paragraphs: [
      "Für Landshut gibt es ab Flughafen keinen amtlichen Festpreis. Laut Taxitarifordnung des Landkreises Freising ist der Preis für Fahrten über das Pflichtfahrgebiet hinaus, etwa nach Landshut, vor Fahrtantritt frei zu vereinbaren; ohne Vereinbarung gilt der Tarif.",
      "Unseren Festpreis von {fixed_price} haben wir nach dem Taxitarif der Stadt Landshut für die Fahrt von Landshut zum Flughafen berechnet und abgerundet. Ab Flughafen kann der Taxameter mehr anzeigen. Der Initiator vereinbart den Preis deshalb vor dem Einsteigen mit dem Fahrer oder bestellt ein Taxi der Landshuter Zentrale vor.",
    ],
    sourceIds: ["S4", "S5"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Taxistände gibt es im Abflug- und im Ankunftsbereich von Terminal 1 und Terminal 2, einen Taxi-Servicepoint auf Ebene 03 in Terminal 2. Den genauen Treffpunkt legt der Initiator in der Fahrt fest; landet ihr in verschiedenen Terminals, klärt ihr das im Gruppenchat.",
    ],
    sourceIds: ["S6"],
  },
  localTips: [
    "Leg die Fahrt an, bevor du abfliegst. Wer nach Landshut will und nach Mitternacht landet, sieht sie dann in der Suche und kann einen Platz buchen.",
    "Schaffst du den RE22 um {fact:letzter-re22}, brauchst du nach Landshut kein Taxi. Ein Platz im geteilten Taxi lohnt sich, wenn du später landest oder mit viel Gepäck nicht umsteigen willst.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen München nach Landshut?",
      a: "Einen amtlichen Festpreis gibt es dafür nicht; den Preis vereinbarst du vor der Fahrt, sonst gilt der Tarif. TaxiTeilen rechnet mit {fixed_price} für das ganze Taxi. Zu zweit zahlt jeder Mitfahrer {p2_rider}, zu viert {p4_rider}, jeweils inklusive {fee_percent} Servicegebühr.",
      sourceIds: ["S4", "S5"],
    },
    {
      q: "Wann fährt der letzte Zug vom Flughafen München nach Landshut?",
      a: "Der letzte RE22 ohne Umstieg fährt um {fact:letzter-re22} und kommt um 0:56 Uhr in Landshut an. Danach geht noch der Bus 635 um {fact:bus-635} nach Freising mit Anschluss an die RB33. Der erste Zug am Morgen fährt um {fact:erster-re22}. Stand: {stand}.",
      sourceIds: ["S1", "S2"],
    },
    {
      q: "Wie lange dauert die Taxifahrt vom Flughafen nach Landshut?",
      a: "Etwa {duration_min} Minuten für {distance_km} Kilometer. Mit dem RE22 brauchst du laut Fahrplan gut eine halbe Stunde, ab dem Bus 635 mit Umstieg in Freising gut eine Stunde.",
    },
    {
      q: "Gilt der Festpreis auch von Landshut zum Flughafen?",
      a: "Ja. Auf TaxiTeilen gilt {fixed_price} in beide Richtungen. Zum Flughafen bestellt der Initiator das Taxi am besten bei der Taxi-Zentrale Landshut.",
    },
  ],
  doNotClaim: ["Der Zug um 00:21 endet in Moosburg", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "MVV-Fahrplanauskunft, Flughafen München → Landshut Hbf, Nacht 15./16.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A09178%3A3240&type_destination=any&name_destination=de%3A09261%3A64&itdDate=20261215&itdTime=2300&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "MVV-Fahrplanauskunft, Flughafen München → Landshut Hbf, Nacht 18./19.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A09178%3A3240&type_destination=any&name_destination=de%3A09261%3A64&itdDate=20261219&itdTime=0000&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "DB-Aushang Abfahrt München Flughafen Terminal (Abgleich)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_1822.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Taxitarifordnung Landkreis Freising vom 05.06.2026",
      url: "https://www.kreis-freising.de/fileadmin/user_upload/Aemter/Strassenverkehrsamt/Strassenverkehrsrecht/PBefG/2026-06-10_FSTTO_final.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Taxitarifordnung Stadt Landshut",
      url: "https://landshut.de/sites/default/files/filemanager/Benutzerdaten/La55/Gewerbe%20und%20Industrie/Taxitarifordnung-TTO.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Flughafen München, Taxi-Servicepoint und Taxistände",
      url: "https://www.munich-airport.de/taxi-service-point-807041",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
