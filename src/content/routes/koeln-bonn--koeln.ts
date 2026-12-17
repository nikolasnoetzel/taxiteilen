import type { RouteContent } from "../types";

/**
 * Flughafen Köln/Bonn ↔ Köln. Facts: verified-facts.json → CGN:koeln
 * (needs_recheck true, has_hard_night_gap false, timetable basis 2026) and the
 * Kölner Taxitarif (verified, Fassung 01.06.2026).
 *
 * No night gap: the S19 ran all night in 2026. The page says so and pitches
 * door to door, luggage and the price per head (content-strategy §8). S19
 * times stay hidden until the 2027 timetable is checked.
 *
 * Price since 12.12.2026: calculated from the Kölner Taxitarif, rounded down
 * (docs/routes.md).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "CGN:koeln",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf 50 € gesenkt (Kölner Tarif); die Copy setzt den neuen Snapshot voraus. Noindex bis zur Prüfung des S19-Fahrplans ab 13.12.2026.",
  seo: {
    title: "Taxi Köln Flughafen ↔ Innenstadt: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Köln/Bonn ↔ Köln: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Kölner Tarif ohne Nachtzuschlag. Stand {stand}.",
    h1: "Taxi teilen: Flughafen Köln/Bonn ↔ Köln Innenstadt",
    primaryQueries: ["taxi köln flughafen innenstadt preis"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Köln/Bonn und Köln nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Allein rechnet das Taxi nach dem Kölner Tarif, {fact:tarif}, ohne Nachtzuschlag.",
    "Eine Nachtlücke gibt es nach Köln nicht: Die S19 fuhr im Fahrplan 2026 die ganze Nacht zum Hauptbahnhof. Das geteilte Taxi lohnt sich, wenn du mit Koffern bis vor die Haustür willst oder in einem Viertel abseits der S-Bahn wohnst.",
  ],
  facts: [
    {
      id: "taxi-spuren",
      label: "Taxis am Flughafen",
      value: "Die Fahrzeuge von Taxiruf Köln warten auf den Taxi-Spuren vor den Terminals.",
      stand: "2026-12-12",
      sourceIds: ["S2"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Köln/Bonn nach Köln: S19",
    hasHardNightGap: false,
    paragraphs: [
      "Die S19 fuhr im Fahrplan 2026 die ganze Nacht vom Flughafen zum Kölner Hauptbahnhof, abgesehen von einzelnen Baunächten. Laut Flughafen fahren S-Bahnen, Regionalzüge und Busse rund um die Uhr.",
      "Die Zeiten für den Fahrplan ab 13.12.2026 prüfen wir gerade, deshalb stehen hier keine Uhrzeiten. Ab dem Hauptbahnhof musst du meist umsteigen; mit dem Taxi fährst du ohne Umstieg bis zur Adresse.",
    ],
    facts: [
      {
        id: "s19",
        label: "S19 zum Kölner Hauptbahnhof",
        value: "die ganze Nacht um :23 und :53, zum Beispiel 0:23 Uhr an Köln Hbf 0:39 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Köln Hbf",
        last: "S19 die ganze Nacht",
        first: "S19 die ganze Nacht",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: true,
      },
    ],
    notes: ["Grundlage ist der Aushang zum Fahrplan 2026, der am 12.12.2026 endete. Die Zeiten zeigen wir deshalb nicht."],
    timetableBasis: "Aushang Fahrplan 2026 (gültig 14.06. bis 12.12.2026); Fahrplan ab 13.12.2026 noch nicht geprüft",
    stand: "2026-12-12",
    sourceIds: ["S1", "S3"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen nach Köln kostet",
    paragraphs: [
      "Für die Fahrt gilt der Kölner Taxitarif: {fact:tarif}. Einen Nachtzuschlag gibt es nicht; Wartezeit im Stau kostet {fact:wartezeit}. Ab dem 01.03.2027 steigen Grund- und Kilometerpreis leicht.",
      "TaxiTeilen nennt als Richtpreis {richtpreis_both}, berechnet nach dem Kölner Taxitarif für die {distance_km} Kilometer. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Kölner Taxitarif",
        value: "Grundpreis 4,90 €, 2,90 € je km",
        note: "gilt bis 28.02.2027; ab 01.03.2027 Grundpreis 5,00 € und 3,00 € je km",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "nachtzuschlag",
        label: "Nachtzuschlag",
        value: "keiner",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "wartezeit",
        label: "Wartezeit",
        value: "0,60 € je Minute",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "grossraum",
        label: "Zuschlag Großraumtaxi oder mehr als vier Fahrgäste",
        value: "6,00 €",
        note: "ab 01.03.2027 7,00 €",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S4"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen warten die Taxis auf den Taxi-Spuren vor den Terminals. Den genauen Treffpunkt legt der Initiator in der Fahrt fest; landet ihr in verschiedenen Terminals, klärt ihr das im Gruppenchat.",
      "Für die Fahrt zum Flughafen legt der Initiator den Abholort in Köln fest, zum Beispiel den Hauptbahnhof. Das Taxi bestellt er bei einer Kölner Zentrale; die Nummern stehen unter Taxizentralen.",
    ],
    sourceIds: ["S2"],
  },
  localTips: [
    "Seid ihr zu fünft oder habt ihr viel Gepäck, braucht ihr ein Großraumtaxi. Dafür kommen nach dem Kölner Tarif {fact:grossraum} dazu; sag es bei der Bestellung.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Köln/Bonn in die Kölner Innenstadt?",
      a: "Das Taxi rechnet nach dem Kölner Tarif: {fact:tarif}, ohne Nachtzuschlag. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today}, am Ende voraussichtlich {p4_expected}, zu dritt voraussichtlich {p3_expected}.",
      sourceIds: ["S4"],
    },
    {
      q: "Fährt nachts eine Bahn vom Flughafen Köln/Bonn nach Köln?",
      a: "Ja. Die S19 fuhr im Fahrplan 2026 die ganze Nacht zum Kölner Hauptbahnhof. Die Zeiten ab dem 13.12.2026 prüfen wir gerade.",
      sourceIds: ["S1", "S3"],
    },
    {
      q: "Warum ein geteiltes Taxi, wenn die S-Bahn fährt?",
      a: "Mit dem Taxi fährst du mit Gepäck ohne Umstieg bis zur Haustür. Zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}; der Kölner Tarif hat keinen Nachtzuschlag.",
    },
    {
      q: "Was zahle ich als Initiator auf der Strecke nach {city_name}?",
      a: "Du bezahlst den Fahrer und bekommst die Anteile der Mitfahrer frühestens 48 Stunden nach der Abfahrt ausgezahlt: Nach der Fahrt lädst du ein Foto vom Taxibeleg hoch, wir prüfen es, und die Mitfahrer können sich melden, wenn etwas nicht stimmt. Den echten Taxipreis laut Beleg teilen sich alle Plätze zu gleichen Teilen, auch deiner; einen freien Platz trägst du mit. Wird das Taxi teurer als {cap_to_hub}, teilen sich alle den Mehrbetrag, bis zum {topup_limit}n des Richtpreises.",
    },
  ],
  doNotClaim: [
    "bis zu 75",
    "Nachts fährt keine Bahn vom Flughafen Köln/Bonn nach Köln.",
    "Am Flughafen Köln/Bonn gibt es keine Fahrdienste.",
    "keine Taxis",
  ],
  sources: [
    {
      id: "S1",
      title: "Flughafen Köln/Bonn, Anreise mit Bahn und Bus",
      url: "https://www.koeln-bonn-airport.de/fluggaeste/an-abreise/bahn-bus.html",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Flughafen Köln/Bonn, Taxi und Fahrdienste",
      url: "https://www.koeln-bonn-airport.de/fluggaeste/an-abreise/fahrdienste.html",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Deutsche Bahn, Abfahrtsplan Köln/Bonn Flughafen (Fahrplan 2026)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_4762.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Stadt Köln, Kölner Taxitarif (9. Änderung vom 02.04.2026, Fassung ab 01.06.2026)",
      url: "https://www.stadt-koeln.de/mediaasset/content/satzungen/koelner-taxitarif_02-04-2026.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
