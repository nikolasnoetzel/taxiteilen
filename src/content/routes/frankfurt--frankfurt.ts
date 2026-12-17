import type { RouteContent } from "../types";

/**
 * Flughafen Frankfurt ↔ Frankfurt am Main. Facts: verified-facts.json →
 * FRA:frankfurt (needs_recheck false, has_hard_night_gap false, confidence
 * high, timetable from 13.12.2026), the airport's taxi statement and the
 * Frankfurt tariff (IHK, in force 18.12.2024).
 *
 * No night gap: the S8 runs all night (RMV), so the page says so and pitches
 * luggage, waiting time and price per head (content-strategy §8).
 * do_not_claim from verified-facts is in doNotClaim.
 *
 * Price since 12.12.2026: Frankfurt tariff for the cheaper direction
 * Hbf → Flughafen, rounded down (docs/routes.md). From the airport the meter
 * can show more; the copy says so and points the initiator to a pre-booked
 * fixed price. The copy assumes the refreshed snapshot.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "FRA:frankfurt",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Frankfurt ↔ Zentrum: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Frankfurt ↔ Innenstadt: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Die S8 fährt auch nachts zum Hauptbahnhof. Stand {stand}.",
    h1: "Taxi teilen: Flughafen Frankfurt ↔ Frankfurt Innenstadt",
    primaryQueries: ["taxi flughafen frankfurt innenstadt", "taxi frankfurt flughafen innenstadt preis"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Frankfurt und der Innenstadt nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Allein fährst du nach dem Frankfurter Tarif, {fact:tarif}.",
    "Nachts kommst du hier auch mit der Bahn weg: Die S8 fährt zum Hauptbahnhof, unter der Woche stündlich oder halbstündlich. Das geteilte Taxi lohnt sich mit Gepäck, zu mehreren und für Adressen abseits der S-Bahn.",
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
  fromHub: {
    heading: "S-Bahn nachts: vom Flughafen Frankfurt zum Hauptbahnhof",
    hasHardNightGap: false,
    paragraphs: [
      "Die S8 fährt vom Flughafen auch nachts zum Hauptbahnhof. Laut RMV fährt sie von Montag bis Freitag jede Nacht, stündlich oder halbstündlich. In den Nächten auf Samstag und Sonntag und vor Feiertagen fahren die S-Bahnen durchgehend.",
      "In der Nacht auf Mittwoch fährt die S8 zum Hauptbahnhof unter anderem um {fact:s8-hbf-mi}. Einige dieser Fahrten starten am Fernbahnhof, etwa 5 Minuten zu Fuß. In der Nacht auf Samstag fährt sie {fact:s8-hbf-sa}.",
      "Länger als etwa eine Stunde wartest du in den geprüften Nächten nicht. Mit Gepäck, nach einem langen Flug oder mit einem Ziel abseits der S-Bahn ist das Taxi trotzdem bequemer, und zu viert kostet es pro Kopf heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}.",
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
        destination: "Frankfurt Hbf, Nacht auf Mi",
        last: "S8 die ganze Nacht, u. a. 0:01, 1:01, 1:29, 2:00, 2:29, 3:00 und 3:29 Uhr",
        first: "durchgehend",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        destination: "Frankfurt Hbf, Nacht auf Sa",
        last: "S8 alle 30 Minuten von 0:00 bis 4:30 Uhr",
        first: "durchgehend",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
    ],
    notes: [
      "Geprüft mit der bundesweiten Fahrplanauskunft für die Nächte auf Mittwoch, 16.12.2026, und auf Samstag, 19.12.2026.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (Daten für 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S3", "S4", "S5"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen in die Frankfurter Innenstadt kostet",
    paragraphs: [
      "Ab Flughafen läuft der Taxameter nach dem Frankfurter Tarif: {fact:tarif}, Wartezeit im Verkehr {fact:wartezeit}. Einen festen Preis in die Stadt nennt der Flughafen nicht; die Fahrt dauert laut Flughafen {fact:fahrzeit}.",
      "TaxiTeilen nennt als Richtpreis {richtpreis_both}, berechnet nach dem Frankfurter Tarif. Zu Zielen weiter draußen kann der Taxameter mehr zeigen; dann teilen sich alle den Mehrbetrag zu gleichen Teilen.",
      "Als Initiator kannst du das Taxi vorbestellen und nach einem Festpreis fragen, dann wissen alle vorher, was es kostet. Das ist in Frankfurt erlaubt: {fact:festpreis-vorbestellt}. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}.",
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
    ],
    sourceIds: ["S2"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Taxis stehen laut Flughafen rund um die Uhr an den Terminals und am Fernbahnhof. Frankfurt hat mehrere Terminals: Der Initiator legt den Treffpunkt in der Fahrt fest, am einfachsten den Taxistand an seinem Terminal. Im Gruppenchat sagt ihr euch, wann ihr draußen seid.",
      "Für die Fahrt zum Flughafen legt der Initiator den Abholort fest, zum Beispiel den Hauptbahnhof, und bestellt bei Taxi Frankfurt eG, der Taxi-Vereinigung Frankfurt oder Main Taxi Frankfurt. Die Nummern stehen unter Taxizentralen.",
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
    "Unter der Woche fährt die S8 nachts teils nur stündlich. Landest du kurz nach einer Abfahrt, wartest du bis zu einer Stunde; das Taxi ist in etwa {duration_min} Minuten in der Stadt.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Frankfurt in die Innenstadt?",
      a: "Der Flughafen nennt keinen Preis; es gilt der Frankfurter Tarif, {fact:tarif}. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today}, am Ende voraussichtlich {p4_expected}, zu dritt voraussichtlich {p3_expected}.",
      sourceIds: ["S2"],
    },
    {
      q: "Was kostet ein Taxi vom Frankfurter Hauptbahnhof zum Flughafen?",
      a: "Nach dem Frankfurter Tarif zahlst du {fact:tarif}, dazu Wartezeit im Verkehr. Daraus haben wir unseren Richtpreis von {richtpreis_both} berechnet. Abgerechnet wird der Betrag laut Beleg.",
      sourceIds: ["S2"],
    },
    {
      q: "Fährt nachts eine S-Bahn vom Flughafen Frankfurt in die Stadt?",
      a: "Ja. Die S8 fährt auch nachts zum Hauptbahnhof, in der Nacht auf Mittwoch zum Beispiel um {fact:s8-hbf-mi}, in der Nacht auf Samstag {fact:s8-hbf-sa}. Stand {stand}.",
      sourceIds: ["S3", "S4", "S5"],
    },
    {
      q: "Was zahle ich als Initiator auf der Strecke nach {city_name}?",
      a: "Du bezahlst den Fahrer und bekommst die Anteile der Mitfahrer frühestens 48 Stunden nach der Abfahrt ausgezahlt: Nach der Fahrt lädst du ein Foto vom Taxibeleg hoch, wir prüfen es, und die Mitfahrer können sich melden, wenn etwas nicht stimmt. Den echten Taxipreis laut Beleg teilen sich alle Plätze zu gleichen Teilen, auch deiner; einen freien Platz trägst du mit. Wird das Taxi teurer als {cap_to_hub}, teilen sich alle den Mehrbetrag, bis zum {topup_limit}n des Richtpreises.",
    },
  ],
  doNotClaim: [
    "bis zu 75",
    "Nachts fährt keine Bahn vom Flughafen Frankfurt in die Stadt.",
    "Am Flughafen Frankfurt gibt es nachts keine Taxis.",
    "keine Taxis",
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
  ],
};

export default route;
