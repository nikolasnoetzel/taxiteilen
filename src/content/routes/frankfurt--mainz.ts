import type { RouteContent } from "../types";

/**
 * Flughafen Frankfurt ↔ Mainz. Facts: verified-facts.json → FRA:mainz
 * (needs_recheck false, has_hard_night_gap false, confidence high, timetable
 * from 13.12.2026), the airport's taxi statement, the Frankfurt tariff and the
 * fixed price the Funktaxizentrale Mainz publishes (taxi-mainz.de, Stand der
 * Seite 12.11.2026).
 *
 * No night gap: the S8 runs to Mainz all night. The page says so and pitches
 * door to door, luggage and price per head (content-strategy §8).
 *
 * Price since 12.12.2026: Mainz centre's published fixed price
 * Altstadt/Neustadt → Terminal 1 (62–63 €), rounded down (docs/routes.md).
 * That price is for the trip to the airport. From the airport a Frankfurt
 * taxi runs on the Frankfurt meter, which can be more; the copy tells the
 * initiator to pre-book and ask for a fixed price. Copy assumes the new
 * snapshot.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "FRA:mainz",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Frankfurt ↔ Mainz: {p4_rider} pro Person | TaxiTeilen",
    description:
      "Taxi Flughafen Frankfurt ↔ Mainz: {fixed_price} fürs Taxi, zu viert {p4_rider} pro Mitfahrer. Die Mainzer Taxizentrale nennt {fact:festpreis-mainz}. Stand {stand}.",
    h1: "Taxi teilen: Flughafen Frankfurt ↔ Mainz",
    primaryQueries: ["taxi flughafen frankfurt mainz", "taxi mainz flughafen frankfurt kosten"],
  },
  intro: [
    "Bei TaxiTeilen kostet die Taxifahrt zwischen dem Flughafen Frankfurt und Mainz {fixed_price} fürs ganze Taxi, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr. Die Mainzer Funktaxizentrale nennt für die Fahrt aus der Altstadt oder Neustadt zum Terminal 1 einen Festpreis von {fact:festpreis-mainz}.",
    "Nachts fährt die S8 vom Flughafen direkt zum Mainzer Hauptbahnhof, in etwa 22 bis 25 Minuten. Unter der Woche fährt sie nach etwa 1:30 Uhr nur noch stündlich. Das geteilte Taxi lohnt sich mit Gepäck, zu mehreren und für Adressen abseits des Hauptbahnhofs.",
  ],
  facts: [
    {
      id: "festpreis-mainz",
      label: "Festpreis der Funktaxizentrale Mainz, Altstadt und Neustadt → Terminal 1",
      value: "62 bis 63 €",
      note: "Stand der Seite 12.11.2026",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Frankfurt nach Mainz: S8 auch nach Mitternacht",
    hasHardNightGap: false,
    paragraphs: [
      "Die S8 fährt vom Flughafen direkt zum Mainzer Hauptbahnhof, in etwa 22 bis 25 Minuten. In der Nacht auf Mittwoch fuhr sie um {fact:s8-mainz-mi}. Nach etwa 1:30 Uhr fährt sie in Nächten unter der Woche stündlich.",
      "In der Nacht auf Samstag fährt sie etwa alle 30 Minuten. Eine Lücke, in der gar nichts fährt, gibt es nach Mainz also nicht; unter der Woche wartest du nachts aber bis zu einer Stunde.",
    ],
    facts: [
      {
        id: "s8-mainz-mi",
        label: "S8 nach Mainz Hbf, Nacht auf Mittwoch",
        value: "0:33, 1:03, 1:34, 2:30 und 3:30 Uhr",
        note: "Fahrzeit etwa 22 bis 25 Minuten",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "rmv-nacht",
        label: "S-Bahn nachts laut RMV",
        value: "S8 Montag bis Freitag jede Nacht, stündlich oder halbstündlich",
        note: "in den Nächten auf Samstag und Sonntag und vor Feiertagen S1 bis S6 und S8 durchgehend",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Mainz Hbf, Nacht auf Mi",
        last: "S8 die ganze Nacht: 0:33, 1:03, 1:34, 2:30 und 3:30 Uhr",
        first: "durchgehend, nach etwa 1:30 Uhr stündlich",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        destination: "Mainz Hbf, Nacht auf Sa",
        last: "S8 etwa alle 30 Minuten",
        first: "durchgehend",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit der bundesweiten Fahrplanauskunft für die Nacht auf Mittwoch, 16.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026",
    stand: "2026-12-12",
    sourceIds: ["S3", "S4"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen Frankfurt nach Mainz kostet",
    paragraphs: [
      "Die Allgemeine Funktaxizentrale Mainz nennt für die Fahrt aus der Mainzer Altstadt oder Neustadt zum Terminal 1 einen Festpreis von {fact:festpreis-mainz}. TaxiTeilen rechnet {fixed_price} fürs ganze Taxi, in beide Richtungen; den Preis haben wir aus diesem Festpreis abgeleitet und abgerundet. Zu dritt zahlt jeder Mitfahrer {p3_rider}, zu zweit {p2_rider}.",
      "Ab Flughafen fährt ein Taxi vom Frankfurter Taxistand nach dem Frankfurter Tarif, {fact:tarif}. Auf {distance_km} Kilometern kann das deutlich mehr ergeben als unser Festpreis. Als Initiator bestellst du für die Fahrt ab Flughafen deshalb am besten vorher ein Taxi und fragst nach einem Festpreis.",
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
    ],
    sourceIds: ["S2", "S5"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen stehen laut Flughafen rund um die Uhr Taxis an den Terminals und am Fernbahnhof. Bestellt der Initiator ein Taxi vor, legt er den Treffpunkt in der Fahrt fest und sagt im Gruppenchat, an welchem Terminal ihr wartet; Frankfurt hat mehrere.",
      "Für die Fahrt zum Flughafen legt der Initiator einen Abholort in Mainz fest, zum Beispiel in der Altstadt oder Neustadt, und bestellt bei der Allgemeinen Funktaxizentrale Mainz (TAXI 910 910). Die Nummer steht unter Taxizentralen.",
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
    "Die S8 hält in Mainz am Hauptbahnhof. Für Adressen weiter draußen bringt dich das geteilte Taxi bis vor die Tür, zu viert für {p4_rider} pro Person.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Frankfurt nach Mainz?",
      a: "Die Mainzer Funktaxizentrale nennt für die Fahrt aus der Altstadt oder Neustadt zum Terminal 1 einen Festpreis von {fact:festpreis-mainz}. Bei TaxiTeilen kostet die Strecke {fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {p4_rider}, zu dritt {p3_rider}.",
      sourceIds: ["S5"],
    },
    {
      q: "Gibt es einen Taxi-Festpreis von Mainz zum Flughafen Frankfurt?",
      a: "Ja. Die Allgemeine Funktaxizentrale Mainz veröffentlicht Festpreise zum Flughafen, aus der Altstadt und Neustadt {fact:festpreis-mainz}. Bei TaxiTeilen gilt ein Festpreis von {fixed_price} fürs ganze Taxi, in beide Richtungen.",
      sourceIds: ["S5"],
    },
    {
      q: "Fährt nachts eine Bahn vom Flughafen Frankfurt nach Mainz?",
      a: "Ja, die S8. In der Nacht auf Mittwoch fuhr sie um {fact:s8-mainz-mi}, in der Nacht auf Samstag fährt sie etwa alle 30 Minuten. Die Fahrt dauert etwa 22 bis 25 Minuten. Stand {stand}.",
      sourceIds: ["S3", "S4"],
    },
    {
      q: "Was zahle ich als Initiator?",
      a: "Du bezahlst den Fahrer und bekommst die Anteile der Mitfahrer 48 Stunden nach der Abfahrt ausgezahlt. Sind alle vier Plätze gebucht, trägst du netto {p4_initiator_net}; jeder freie Platz kommt dazu. Zahlst du dem Fahrer mehr als {fixed_price}, trägst du auch die Differenz. Frag deshalb bei der Bestellung nach einem Festpreis.",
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
      title: "Fahrplanauskunft (bundesweite Daten), Flughafen Frankfurt → Mainz Hbf, 16.12.2026 ab 2:00 Uhr",
      url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de:06412:2930&type_destination=any&name_destination=de:07315:9037&itdDate=20261216&itdTime=0200&itdTripDateTimeDepArr=dep",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Allgemeine Funktaxizentrale Mainz, Taxitarife",
      url: "https://www.taxi-mainz.de/taxitarife/",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
