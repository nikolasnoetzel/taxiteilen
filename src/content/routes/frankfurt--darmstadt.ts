import type { RouteContent } from "../types";

/**
 * Flughafen Frankfurt ↔ Darmstadt. Facts: verified-facts.json → FRA:darmstadt
 * (needs_recheck TRUE, has_hard_night_gap true, confidence medium). The rail
 * times come from the 2027 data, but the AirLiner timetable from 13.12.2026
 * was not found (flyer valid from 14.12.2025), so the route is marked for a
 * recheck: no clock times on this page, the gate keeps it noindex.
 *
 * Hidden facts (needsRecheck true, printed as "wird geprüft"): last and first
 * rail connection, the Mo–Do gap, first and last AirLiner.
 *
 * Price since 12.12.2026: calculated from the Darmstadt and Frankfurt
 * tariffs (both directions about the same), rounded down (docs/routes.md).
 * Copy assumes the refreshed snapshot.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "FRA:darmstadt",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Frankfurt ↔ Darmstadt: {p4_rider} pro Person | TaxiTeilen",
    description:
      "Taxi Flughafen Frankfurt ↔ Darmstadt: {fixed_price} fürs Taxi, zu viert {p4_rider} pro Mitfahrer. Nachts unter der Woche fährt eine Zeit lang keine Bahn.",
    h1: "Taxi teilen: Flughafen Frankfurt ↔ Darmstadt",
    primaryQueries: ["taxi flughafen frankfurt darmstadt", "taxi darmstadt frankfurt flughafen preis"],
  },
  intro: [
    "Bei TaxiTeilen kostet die Taxifahrt zwischen dem Flughafen Frankfurt und Darmstadt {fixed_price} fürs ganze Taxi, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr. Den Preis haben wir nach den Taxitarifen von Darmstadt und Frankfurt berechnet und abgerundet.",
    "Mit der Bahn steigst du nach Darmstadt in Frankfurt um, und in den Nächten Montag bis Donnerstag fährt eine Zeit lang gar keine Verbindung. Der AirLiner fährt direkt ab Terminal 1, aber nicht die ganze Nacht.",
  ],
  facts: [],
  fromHub: {
    heading: "Nachts vom Flughafen Frankfurt nach Darmstadt: AirLiner und Bahn",
    hasHardNightGap: true,
    paragraphs: [
      "Direkt fährt der AirLiner von HEAG mobilo ab Terminal 1, Platz 14, zum Darmstädter Hauptbahnhof. Er fährt nicht die ganze Nacht.",
      "Mit der Bahn nimmst du die S8 nach Frankfurt und steigst dort in die S6 oder einen Regionalzug nach Darmstadt um. In den Nächten Montag bis Donnerstag gibt es dabei eine Lücke mitten in der Nacht; in der Nacht auf Samstag fährt stündlich eine Verbindung.",
      "Wer in der Lücke landet oder mit Gepäck nicht umsteigen will, fährt mit dem geteilten Taxi in etwa {duration_min} Minuten bis vor die Tür.",
    ],
    facts: [
      {
        id: "bahn-letzte",
        label: "Letzte Bahnverbindung, Nächte Mo–Do",
        value: "1:01 Uhr mit S8 und S6 (an 1:56 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: true,
      },
      {
        id: "bahn-erste",
        label: "Erste Bahnverbindung, Nächte Mo–Do",
        value: "3:29 Uhr mit S8 und RB68 (an 4:25 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: true,
      },
      {
        id: "airliner",
        label: "AirLiner ab Terminal 1, Platz 14",
        value: "zuletzt 0:02 Uhr, wieder ab 4:47 Uhr",
        note: "Fahrplan gültig ab 14.12.2025",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Darmstadt Hbf, Bahn, Nächte Mo–Do",
        last: "wird geprüft",
        first: "wird geprüft",
        gap: "wird geprüft",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: true,
      },
      {
        destination: "Darmstadt Hbf, AirLiner",
        last: "wird geprüft",
        first: "wird geprüft",
        gap: "wird geprüft",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: true,
      },
    ],
    timetableBasis: "Bahn: Fahrplan ab 13.12.2026; AirLiner: Fahrplan ab 13.12.2026 noch nicht gefunden",
    stand: "2026-12-12",
    sourceIds: ["S3", "S4", "S5"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen Frankfurt nach Darmstadt kostet",
    paragraphs: [
      "Ab Flughafen fährt ein Frankfurter Taxi nach dem Frankfurter Tarif, {fact:tarif}. Für die Fahrt aus Darmstadt gilt der Darmstädter Taxitarif. Einen veröffentlichten Festpreis für die Strecke haben wir nicht gefunden.",
      "TaxiTeilen rechnet {fixed_price} fürs ganze Taxi, in beide Richtungen. Wir haben beide Tarife durchgerechnet, sie ergeben fast denselben Betrag, und dann abgerundet. Zu dritt zahlt jeder Mitfahrer {p3_rider}, zu zweit {p2_rider}.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Frankfurter Taxitarif, gilt ab Taxistand am Flughafen",
        value: "Grundpreis 4,00 €, 2,40 € je km",
        note: "in Kraft seit 18.12.2024",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "tarif-darmstadt",
        label: "Taxitarif Darmstadt",
        value: "in Kraft seit 02.09.2022",
        stand: "2026-12-12",
        sourceIds: ["S6"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S2", "S6"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen stehen laut Flughafen rund um die Uhr Taxis an den Terminals und am Fernbahnhof. Den Treffpunkt legt der Initiator in der Fahrt fest; im Gruppenchat sagt ihr euch, an welchem Terminal ihr ankommt.",
      "Für die Fahrt zum Flughafen bestellt der Initiator bei der Taxi Zentrale Darmstadt und legt einen Abholort fest, zum Beispiel den Hauptbahnhof. Die Frankfurter Zentralen sind die zweite Wahl; alle Nummern stehen unter Taxizentralen.",
    ],
    facts: [
      {
        id: "taxis-rund-um-die-uhr",
        label: "Taxis am Flughafen",
        value: "rund um die Uhr an den Terminals und am Fernbahnhof",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "In den Nächten Montag bis Donnerstag fährt eine Zeit lang keine Bahn nach Darmstadt. Dann bringt dich das geteilte Taxi bis vor die Tür, zu viert für {p4_rider} pro Person.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Frankfurt nach Darmstadt?",
      a: "Ab Flughafen läuft der Frankfurter Tarif, {fact:tarif}. Bei TaxiTeilen kostet die Strecke {fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {p4_rider}, zu dritt {p3_rider}.",
      sourceIds: ["S2"],
    },
    {
      q: "Was kostet ein Taxi von Darmstadt zum Flughafen Frankfurt?",
      a: "Aus Darmstadt gilt der Darmstädter Taxitarif; nach unserer Rechnung kommt fast derselbe Betrag heraus wie ab Flughafen. Bei TaxiTeilen gilt ein Festpreis von {fixed_price} fürs ganze Taxi, in beide Richtungen.",
      sourceIds: ["S6"],
    },
    {
      q: "Wie komme ich nachts vom Flughafen Frankfurt nach Darmstadt?",
      a: "Direkt mit dem AirLiner ab Terminal 1, Platz 14, solange er fährt. Mit der Bahn fährst du mit der S8 nach Frankfurt und steigst dort um; in den Nächten Montag bis Donnerstag gibt es eine Lücke mitten in der Nacht. Die Uhrzeiten für den neuen Fahrplan prüfen wir gerade.",
      sourceIds: ["S4", "S5"],
    },
    {
      q: "Was zahle ich als Initiator?",
      a: "Du bezahlst den Fahrer und bekommst die Anteile der Mitfahrer 48 Stunden nach der Abfahrt ausgezahlt. Sind alle vier Plätze gebucht, trägst du netto {p4_initiator_net}; jeder freie Platz kommt dazu. Zahlst du dem Fahrer mehr als {fixed_price}, trägst du auch die Differenz.",
    },
  ],
  doNotClaim: ["bis zu 75", "Am Flughafen Frankfurt gibt es nachts keine Taxis.", "keine Taxis"],
  sources: [
    {
      id: "S1",
      title: "Frankfurt Airport, Mit Fahrdiensten und Carsharing",
      url: "https://www.frankfurt-airport.com/de/anreise-parken/an-und-abreise/mit-fahrdiensten-carsharing.html",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "IHK Frankfurt am Main, Festpreis bei Taxis in Frankfurt eingeführt (Stand Januar 2025)",
      url: "https://www.frankfurt-main.ihk.de/branchenthemen/verkehr-logistik/verkehr-logistik-aktuell/festpreis-bei-taxis-in-frankfurt-eingefuehrt-6420100",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "RMV, Nachtverkehr Frankfurt Rhein-Main",
      url: "https://www.rmv.de/c/en/timetables/networks/night-travel/night-travel-frankfurtrheinmain",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Fahrplanauskunft (bundesweite Daten), Flughafen Frankfurt → Darmstadt Hbf, 16.12.2026 ab 2:00 Uhr",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:06412:2930&type_destination=any&name_destination=de:06411:4734&itdDate=20261216&itdTime=0200&itdTripDateTimeDepArr=dep",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "HEAG mobilo, AirLiner Flughafen Frankfurt ↔ Darmstadt, Flyer (Fahrplan gültig ab 14.12.2025)",
      url: "https://www.heagmobilo.de/wp-content/uploads/2025/12/AirLiner-Flyer-2026.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Wissenschaftsstadt Darmstadt, Taxitarif",
      url: "https://www.darmstadt.de/fileadmin/Dateistruktur2024/04_RATHAUS/04_Stadtrecht-Satzungen/Alphabetisches_Sachregister/300_bis_399/321.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
