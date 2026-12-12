import type { RouteContent } from "../types";

/**
 * Flughafen München ↔ Augsburg. Facts: verified-facts.json → MUC:augsburg has
 * needs_recheck true (ICE times 2027 checked for one night only, regional
 * trains still 2026), so the night block shows "wird geprüft" and the page
 * stays noindex. The S8 times at the airport come from MUC:muenchen (2027,
 * verified) and are shown outside the recheck block.
 *
 * Price basis (product_price_checks MUC:augsburg): Augsburg city tariff,
 * direction Augsburg → Flughafen, rounded down. The meter estimate for the
 * other direction (docs/routes.md) is not printed.
 * do_not_claim: "Erste Ankunft in Augsburg 05:52 mit RE16 (fährt nicht mehr)."
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "MUC:augsburg",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen München ↔ Augsburg: {p4_rider} pro Person | TaxiTeilen",
    description:
      "Flughafen München nach Augsburg im geteilten Taxi: {fixed_price} Festpreis, zu viert {p4_rider} pro Mitfahrer. Ohne Direktzug, nachts mit Umstieg in München.",
    h1: "Taxi teilen: Flughafen München ↔ Augsburg",
    primaryQueries: ["taxi augsburg münchen flughafen preis", "taxi von augsburg nach münchen flughafen kosten"],
  },
  intro: [
    "TaxiTeilen rechnet die Taxifahrt vom Flughafen München nach Augsburg mit {fixed_price} Festpreis, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr.",
    "Einen Direktzug nach Augsburg gibt es nicht. Du fährst mit der S-Bahn nach München-Pasing oder zum Hauptbahnhof und steigst dort um; nachts bleiben dafür nur wenige Verbindungen.",
  ],
  facts: [
    {
      id: "preis-ab-flughafen",
      label: "Taxipreis ab Flughafen nach Augsburg",
      value: "vor Fahrtantritt frei zu vereinbaren",
      note: "kommt keine Vereinbarung zustande, gilt der Tarif",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
    {
      id: "preisbasis",
      label: "Grundlage des TaxiTeilen-Festpreises",
      value: "Taxitarif der Stadt Augsburg, Fahrt Augsburg → Flughafen, abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S6"],
      needsRecheck: false,
    },
    {
      id: "letzte-s8",
      label: "Letzte S8 ab Flughafen, jede Nacht",
      value: "1:24 Uhr",
      note: "in den Nächten auf Samstag und Sonntag zusätzlich 1:44 Uhr; erste S8 am Morgen 4:04 Uhr",
      stand: "2026-12-12",
      sourceIds: ["S8"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach Augsburg: Umstieg in München",
    hasHardNightGap: true,
    paragraphs: [
      "Nach Augsburg fährst du mit der S8 oder S1 nach München und steigst in München-Pasing oder am Hauptbahnhof in einen Regionalzug oder ICE um. Für die ICE-Verbindungen brauchst du eine Fernverkehrsfahrkarte.",
      "Welche Verbindung nachts als letzte in Augsburg ankommt und wann morgens die erste fährt, prüfen wir für den neuen Fahrplan gerade. Die Zeiten aus dem alten Fahrplan zeigen wir deshalb nicht. Fest steht: Die S-Bahn am Flughafen pausiert nachts, die letzte S8 steht oben unter „Auf einen Blick“.",
    ],
    facts: [
      {
        id: "letzte-verbindung",
        label: "Letzte Verbindung nach Augsburg Hbf",
        value: "mit ICE ab München-Pasing (Fahrplan 2027, eine Nacht geprüft); mit Regionalzug ab München Hbf (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3"],
        needsRecheck: true,
      },
      {
        id: "erste-verbindung",
        label: "Erste Verbindung am Morgen",
        value: "S8 und ICE ab München-Pasing (Fahrplan 2027, eine Nacht geprüft)",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: true,
      },
    ],
    timetableBasis: "ICE-Verbindungen: Fahrplan ab 13.12.2026, nur die Nacht 15./16.12.2026 geprüft; Regionalzüge: Fahrplan 2026 (DB-Aushang)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi nach Augsburg kostet",
    paragraphs: [
      "Für Augsburg gibt es ab Flughafen keinen amtlichen Festpreis. Laut Taxitarifordnung des Landkreises Freising ist der Preis für Fahrten über das Pflichtfahrgebiet hinaus, etwa nach Augsburg, vor Fahrtantritt frei zu vereinbaren; ohne Vereinbarung gilt der Tarif.",
      "Unseren Festpreis von {fixed_price} haben wir nach dem Taxitarif der Stadt Augsburg für die Fahrt von Augsburg zum Flughafen berechnet und abgerundet. Ab Flughafen kann der Taxameter für die {distance_km} Kilometer deutlich mehr anzeigen. Der Initiator vereinbart den Preis deshalb vor dem Einsteigen mit dem Fahrer oder bestellt ein Taxi bei Taxi Augsburg vor.",
    ],
    sourceIds: ["S5", "S6", "S7"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Taxistände gibt es im Abflug- und im Ankunftsbereich von Terminal 1 und Terminal 2, einen Taxi-Servicepoint auf Ebene 03 in Terminal 2. Den genauen Treffpunkt legt der Initiator in der Fahrt fest. Für die Fahrt zum Flughafen gibt er den Abholort in Augsburg an.",
    ],
    sourceIds: ["S4"],
  },
  localTips: [
    "Mit {duration_min} Minuten im Taxi ist Augsburg die längste Strecke ab dem Flughafen München. Bei mehreren Koffern spart dir das Taxi den Umstieg in Pasing mitten in der Nacht.",
    "Wer früh von Augsburg fliegt, legt die Fahrt in Richtung Flughafen an. Plätze buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi von Augsburg zum Flughafen München?",
      a: "Bei TaxiTeilen {fixed_price} für das ganze Taxi, in beide Richtungen, berechnet nach dem Augsburger Taxitarif. Zu dritt zahlt jeder Mitfahrer {p3_rider}, zu viert {p4_rider}, jeweils inklusive {fee_percent} Servicegebühr.",
      sourceIds: ["S6"],
    },
    {
      q: "Gibt es einen Direktzug vom Flughafen München nach Augsburg?",
      a: "Nein. Du fährst mit der S-Bahn nach München-Pasing oder zum Hauptbahnhof und steigst dort um. Die Nachtzeiten für den neuen Fahrplan prüfen wir gerade.",
      sourceIds: ["S1", "S8"],
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen München?",
      a: "Die letzte S8 fährt jede Nacht um {fact:letzte-s8}, in den Nächten auf Samstag und Sonntag zusätzlich um 1:44 Uhr. Die erste S8 am Morgen fährt um 4:04 Uhr. Stand: {stand}.",
      sourceIds: ["S8"],
    },
    {
      q: "Muss ich den Preis mit dem Taxifahrer absprechen?",
      a: "Ja, das macht der Initiator vor dem Einsteigen. Ohne Absprache gilt der Tarif, und der kann ab Flughafen über dem Festpreis liegen.",
      sourceIds: ["S5"],
    },
  ],
  doNotClaim: ["Erste Ankunft in Augsburg 05:52", "RE16", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "MVV-Fahrplanauskunft, Flughafen München → Augsburg Hbf, Nacht 15./16.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A09178%3A3240&type_destination=any&name_destination=de%3A09761%3A100&itdDate=20261215&itdTime=2300&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "MVV-Fahrplanauskunft, Flughafen München → Augsburg Hbf, Nacht 15./16.12.2026, zweite Abfrage",
      url: "https://efa.mvv-muenchen.de/ng/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A09178%3A3240&type_destination=any&name_destination=de%3A09761%3A100&itdDate=20261216&itdTime=0130&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "DB-Aushang Abfahrt München Hbf, Fahrplan 2026",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_4234.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Flughafen München, Taxi-Servicepoint und Taxistände",
      url: "https://www.munich-airport.de/taxi-service-point-807041",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Taxitarifordnung Landkreis Freising vom 05.06.2026",
      url: "https://www.kreis-freising.de/fileadmin/user_upload/Aemter/Strassenverkehrsamt/Strassenverkehrsrecht/PBefG/2026-06-10_FSTTO_final.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Taxitarifordnung Stadt Augsburg (in Kraft seit 20.01.2025)",
      url: "https://www.augsburg.de/fileadmin/user_upload/buergerservice_rathaus/rathaus/stadtrecht/pdf/32/3221.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Taxi Augsburg eG, Tarif",
      url: "https://taxi-augsburg.de/tarif.html",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "MVV-Fahrplanauskunft, Abfahrten Flughafen München, Nacht 15./16.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A09178%3A3240&mode=direct&itdDate=20261215&itdTime=2300&limit=80&useRealtime=0",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
