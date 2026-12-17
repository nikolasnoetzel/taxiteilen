import type { AirportContent } from "../types";

/**
 * Flughafen Frankfurt. Facts: verified-facts.json → FRA (Stand 12.12.2026).
 *
 * No hard night gap to Frankfurt, Mainz or Wiesbaden: the S8 runs every
 * night (RMV), hourly or half-hourly on weeknights. Darmstadt has a Mo–Do gap
 * and needs a recheck (AirLiner timetable from 13.12.2026 not found), so its
 * times are never shown. The page says so plainly and pitches price per head,
 * luggage, waiting time and door to door (content-strategy §8).
 *
 * Taxis: the airport says taxis wait around the clock at the terminals and at
 * the Fernbahnhof; never claim a shortage. The airport names no fare, so the
 * page uses the Frankfurt tariff (IHK, in force 18.12.2024).
 *
 * Prices since 12.12.2026 (docs/routes.md): Frankfurt and Darmstadt are
 * calculated from the tariffs, Mainz and Wiesbaden from the fixed prices the
 * local taxi centres publish, all rounded down. The copy assumes the new
 * snapshot.
 */
const frankfurt: AirportContent = {
  kind: "airport",
  airportSlug: "frankfurt",
  hubCode: "FRA",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Frankfurt: Kosten, Festpreis, S-Bahn nachts | TaxiTeilen",
    description:
      "Taxi vom Flughafen Frankfurt: {fact:tarif}. In die Innenstadt mit TaxiTeilen zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Person. Die S8 fährt auch nachts.",
    h1: "Taxi vom Flughafen Frankfurt: Kosten, S-Bahn nachts und Taxi teilen",
    primaryQueries: [
      "taxi flughafen frankfurt kosten",
      "taxi flughafen frankfurt festpreis",
      "was kostet ein taxi vom flughafen frankfurt zum hauptbahnhof",
      "flughafen frankfurt ankunft nach 23 uhr",
      "s bahn frankfurt flughafen nachts",
      "sammeltaxi flughafen frankfurt",
    ],
  },
  intro: [
    "Ein Taxi vom Flughafen Frankfurt in die Innenstadt fährt nach dem Frankfurter Tarif: {fact:tarif}. Einen festen Fahrpreis nennt der Flughafen nicht, die Fahrt dauert laut Flughafen {fact:fahrzeit}. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today} und am Ende voraussichtlich {p4_expected}.",
    "Zum Hauptbahnhof, nach Mainz und nach Wiesbaden fährt die S8 auch nachts, unter der Woche stündlich oder halbstündlich. Das geteilte Taxi lohnt sich hier mit Gepäck, zu mehreren und für Adressen abseits der S-Bahn. Ab Flughafen nennen wir als Richtpreis nach Mainz {mainz.richtpreis_from_hub}, nach Wiesbaden {wiesbaden.richtpreis_from_hub} und nach Darmstadt {darmstadt.richtpreis_from_hub} fürs ganze Taxi.",
  ],
  facts: [
    {
      id: "fahrzeit",
      label: "Taxifahrt aus Frankfurt, laut Flughafen",
      value: "20 bis 30 Minuten",
      note: "je nach Verkehr; einen Fahrpreis nennt der Flughafen nicht",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Frankfurt kostet",
    paragraphs: [
      "Im Frankfurter Taxi läuft der Taxameter nach dem städtischen Tarif: {fact:tarif}. Wartezeit im Verkehr kostet {fact:wartezeit}. Einen festen Preis in die Stadt nennt der Flughafen nicht.",
      "Bestellst du ein Frankfurter Taxi vor, darf es dir einen Festpreis anbieten: {fact:festpreis-vorbestellt}. Ohne Vorbestellung läuft der Taxameter.",
      "Nach Mainz und Wiesbaden veröffentlichen die Taxizentralen dort eigene Festpreise. Die Mainzer Funktaxizentrale nennt für die Fahrt aus der Altstadt und Neustadt zum Terminal 1 einen Festpreis von {fact:festpreis-mainz}, die Wiesbadener Taxi-Zentrale einen Festpreis {fact:festpreis-wiesbaden}.",
      "Der Richtpreis von TaxiTeilen in die Frankfurter Innenstadt liegt bei {richtpreis_from_hub}, berechnet nach dem Frankfurter Tarif. Für Mainz und Wiesbaden haben wir die Richtpreise zum Flughafen ({mainz.richtpreis_to_hub} und {wiesbaden.richtpreis_to_hub}) aus den Festpreisen der Zentralen abgeleitet, für Darmstadt ({darmstadt.richtpreis_to_hub}) aus den Taxitarifen von Darmstadt und Frankfurt. Abgerechnet wird immer der Betrag laut Beleg.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Frankfurter Taxitarif",
        value: "Grundpreis 4,00 €, 2,40 € je km",
        note: "in Kraft seit 18.12.2024",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "wartezeit",
        label: "Wartezeit im Frankfurter Taxi",
        value: "38 € pro Stunde",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "festpreis-vorbestellt",
        label: "Festpreis bei Vorbestellung in Frankfurt",
        value: "2,40 € bis 4,00 € je km, ohne Grundpreis",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "festpreis-mainz",
        label: "Festpreis der Funktaxizentrale Mainz, Altstadt und Neustadt → Terminal 1",
        value: "62 bis 63 €",
        note: "Stand der Seite 12.11.2026",
        stand: "2026-12-12",
        sourceIds: ["S10"],
        needsRecheck: false,
      },
      {
        id: "festpreis-wiesbaden",
        label: "Festpreis der Wiesbadener Taxi-Zentrale, Mitte, Nord und Süd ↔ Flughafen",
        value: "ab 54 €",
        note: "in beide Richtungen; Stand der Seite 13.05.2026",
        stand: "2026-12-12",
        sourceIds: ["S11"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Nach 23 Uhr am Flughafen Frankfurt: S-Bahn nachts",
    hasHardNightGap: false,
    paragraphs: [
      "Vom Flughafen Frankfurt kommst du auch nachts mit der S-Bahn weg. Laut RMV fährt die S8 von Montag bis Freitag jede Nacht, stündlich oder halbstündlich. In den Nächten auf Samstag und Sonntag und vor Feiertagen fahren S1 bis S6 und S8 durchgehend.",
      "In der Nacht auf Mittwoch fährt die S8 zum Hauptbahnhof unter anderem um {fact:s8-hbf-mi}. Einige dieser Fahrten starten am Fernbahnhof, etwa 5 Minuten zu Fuß. In der Nacht auf Samstag fährt sie {fact:s8-hbf-sa}.",
      "Nach Mainz und Wiesbaden fährt die S8 in Nächten unter der Woche nach etwa 1:30 Uhr stündlich. Nach Darmstadt steigst du in Frankfurt um, und in den Nächten Montag bis Donnerstag gibt es dabei eine Lücke. Deren Zeiten prüfen wir für den neuen Fahrplan noch.",
    ],
    facts: [
      {
        id: "s8-hbf-mi",
        label: "S8 zum Hauptbahnhof, Nacht auf Mittwoch (Auswahl)",
        value: "0:01, 1:01, 1:29, 2:00, 2:29, 3:00 und 3:29 Uhr",
        note: "einige dieser Abfahrten ab Fernbahnhof, etwa 5 Minuten Fußweg",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "s8-hbf-sa",
        label: "S8 zum Hauptbahnhof, Nacht auf Samstag",
        value: "alle 30 Minuten von 0:00 bis 4:30 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S5"],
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
        destination: "Frankfurt Hbf",
        last: "S8 die ganze Nacht; Nacht auf Mi u. a. 1:01, 2:00, 3:00 und 3:29 Uhr, Nacht auf Sa alle 30 Minuten",
        first: "durchgehend",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4", "S5"],
        needsRecheck: false,
      },
      {
        destination: "Mainz Hbf",
        last: "S8 die ganze Nacht; Nacht auf Mi 0:33, 1:03, 1:34, 2:30 und 3:30 Uhr",
        first: "durchgehend, unter der Woche nach etwa 1:30 Uhr stündlich",
        stand: "2026-12-12",
        sourceIds: ["S6"],
        needsRecheck: false,
      },
      {
        destination: "Wiesbaden Hbf",
        last: "S8 die ganze Nacht; Nacht auf Mi u. a. 0:33 Uhr (an 1:13 Uhr) und 2:30 Uhr (an 3:13 Uhr)",
        first: "durchgehend, unter der Woche nach etwa 1:30 Uhr stündlich",
        stand: "2026-12-12",
        sourceIds: ["S7"],
        needsRecheck: false,
      },
      {
        destination: "Darmstadt Hbf",
        last: "wird geprüft",
        first: "wird geprüft",
        gap: "Nächte Mo–Do",
        stand: "2026-12-12",
        sourceIds: ["S8", "S9"],
        needsRecheck: true,
      },
    ],
    notes: [
      "Geprüft mit der bundesweiten Fahrplanauskunft für die Nächte auf Mittwoch, 16.12.2026, und auf Samstag, 19.12.2026.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (Daten für 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S3", "S4", "S5", "S6", "S7"],
    needsRecheck: false,
  },
  waysIntoTown: {
    heading: "Vom Flughafen Frankfurt in die Stadt: S-Bahn, Bus, Taxi",
    rows: [
      {
        mode: "S8 zum Hauptbahnhof",
        travelTime: "etwa 13 bis 16 Minuten",
        night: "auch nachts, unter der Woche stündlich oder halbstündlich, am Wochenende durchgehend",
        sourceIds: ["S3", "S4"],
      },
      {
        mode: "S8 nach Mainz",
        travelTime: "etwa 22 bis 25 Minuten",
        night: "auch nachts, unter der Woche nach etwa 1:30 Uhr stündlich",
        sourceIds: ["S6"],
      },
      {
        mode: "S8 nach Wiesbaden",
        travelTime: "etwa 40 bis 43 Minuten",
        night: "auch nachts, unter der Woche nach etwa 1:30 Uhr stündlich",
        sourceIds: ["S7"],
      },
      {
        mode: "AirLiner nach Darmstadt",
        travelTime: "ab Terminal 1, Platz 14",
        night: "fährt nicht die ganze Nacht; Fahrplan ab Dezember 2026 wird geprüft",
        sourceIds: ["S9"],
      },
      {
        mode: "Taxi",
        travelTime: "aus Frankfurt laut Flughafen 20 bis 30 Minuten",
        night: "rund um die Uhr an den Terminals und am Fernbahnhof; Frankfurter Tarif",
        sourceIds: ["S1", "S2"],
      },
      {
        mode: "Fahrdienst-App",
        travelTime: "wie Taxi",
        night: "eigene Abholzonen an Terminal 1 (P31) und Terminal 3 (P62)",
        sourceIds: ["S1"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Richtpreis geteilt durch die Plätze, echter Preis nach Beleg",
      },
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Taxis stehen laut Flughafen rund um die Uhr an den Terminals und am Fernbahnhof. Frankfurt hat mehrere Terminals, deshalb legt der Initiator den Treffpunkt in der Fahrt fest, am einfachsten den Taxistand an dem Terminal, an dem er landet.",
      "Im Gruppenchat sagt ihr euch, an welchem Terminal ihr ankommt und wann ihr draußen seid.",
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
    "Unter der Woche fährt die S8 nachts teils nur stündlich. Landest du kurz nach einer Abfahrt, wartest du bis zu einer Stunde; das Taxi ist in etwa {duration_min} Minuten in der Innenstadt.",
    "Nach Wiesbaden braucht die S8 über Mainz 40 bis 43 Minuten, das Taxi etwa {wiesbaden.duration_min} Minuten.",
    "Leg die Fahrt vor dem Abflug an und trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Frankfurt zum Hauptbahnhof?",
      a: "Der Flughafen nennt keinen Preis. Gerechnet wird nach dem Frankfurter Tarif, {fact:tarif}; die Fahrt aus Frankfurt dauert laut Flughafen {fact:fahrzeit}. Bei TaxiTeilen liegt der Richtpreis in die Innenstadt bei {richtpreis_from_hub}; zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}, zu dritt {p3_expected_from_hub}.",
      sourceIds: ["S1", "S2"],
    },
    {
      q: "Gibt es am Flughafen Frankfurt einen Taxi-Festpreis?",
      a: "Einen amtlichen Festpreis für die Fahrt in die Stadt haben wir nicht gefunden. Bestellst du ein Frankfurter Taxi vor, darf es einen Festpreis anbieten: {fact:festpreis-vorbestellt}. Bei TaxiTeilen kennst du vorher den Richtpreis, in die Innenstadt {richtpreis_from_hub} fürs ganze Taxi; abgerechnet wird der Beleg.",
      sourceIds: ["S2"],
    },
    {
      q: "Wie komme ich nach 23 Uhr vom Flughafen Frankfurt in die Stadt?",
      a: "Mit der S8, sie fährt auch nachts. In der Nacht auf Mittwoch fährt sie zum Hauptbahnhof unter anderem um {fact:s8-hbf-mi}, in der Nacht auf Samstag {fact:s8-hbf-sa}. Taxis stehen laut Flughafen rund um die Uhr bereit. Stand {stand}.",
      sourceIds: ["S1", "S4", "S5"],
    },
    {
      q: "Gibt es ein Sammeltaxi vom Flughafen Frankfurt?",
      a: "Mit TaxiTeilen teilst du ein normales Taxi mit anderen, die in dieselbe Richtung wollen. Der Initiator legt die Fahrt an, jeder Mitfahrer zahlt seinen Anteil mit Puffer vorab, abgerechnet wird nach dem Beleg. Zu viert zahlst du ab Flughafen in die Innenstadt heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub}; voraussichtlich nach Mainz {mainz.p4_expected_from_hub}, nach Wiesbaden {wiesbaden.p4_expected_from_hub}, nach Darmstadt {darmstadt.p4_expected_from_hub}.",
    },
  ],
  doNotClaim: [
    "bis zu 75",
    "Nachts fährt keine Bahn vom Flughafen Frankfurt in die Stadt.",
    "Am Flughafen Frankfurt gibt es nachts keine Taxis.",
    "keine Taxis",
    "allen zwei Terminals",
  ],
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
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim RMV), Flughafen Frankfurt → Frankfurt Hbf, 16.12.2026 ab 1:20 Uhr",
      url: "https://www.rmv.de/c/de/fahrplan",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim RMV), Abfahrten Flughafen Frankfurt Regionalbahnhof, 19.12.2026 ab 0:00 Uhr",
      url: "https://www.rmv.de/c/de/fahrplan",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim RMV), Flughafen Frankfurt → Mainz Hbf, 16.12.2026 ab 2:00 Uhr",
      url: "https://www.rmv.de/c/de/fahrplan",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim RMV), Flughafen Frankfurt → Wiesbaden Hbf, 16.12.2026 ab 2:00 Uhr",
      url: "https://www.rmv.de/c/de/fahrplan",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar beim RMV), Flughafen Frankfurt → Darmstadt Hbf, 16.12.2026 ab 2:00 Uhr",
      url: "https://www.rmv.de/c/de/fahrplan",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "HEAG mobilo, AirLiner Flughafen Frankfurt ↔ Darmstadt, Flyer (Fahrplan gültig ab 14.12.2025)",
      url: "https://www.heagmobilo.de/wp-content/uploads/2025/12/AirLiner-Flyer-2026.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S10",
      title: "Allgemeine Funktaxizentrale Mainz, Taxitarife",
      url: "https://www.taxi-mainz.de/taxitarife/",
      accessed: "2026-12-12",
    },
    {
      id: "S11",
      title: "Wiesbadener Taxi-Zentrale, Flughafentransfer",
      url: "https://www.taxiwiesbaden.de/flughafentransfer/",
      accessed: "2026-12-12",
    },
  ],
};

export default frankfurt;
