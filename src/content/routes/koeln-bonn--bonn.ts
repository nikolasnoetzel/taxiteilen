import type { RouteContent } from "../types";

/**
 * Flughafen Köln/Bonn ↔ Bonn. Facts: verified-facts.json → CGN:bonn
 * (needs_recheck true, has_hard_night_gap true; RB26 from the 2026 poster,
 * SB60 from an undated PDF) and the Kölner Taxitarif, whose Pflichtfahrgebiet
 * includes Bonn.
 *
 * Price since 12.12.2026: calculated from the Bonner Taxitarif for the cheaper
 * direction Bonn → Flughafen, rounded down (docs/routes.md). From the airport
 * the meter runs higher, so the page tells the initiator to agree a fixed
 * price or book a Bonn taxi.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "CGN:bonn",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf 65 € gesenkt (Bonner Tarif, Richtung Bonn → Flughafen); ab Flughafen läuft der Kölner Taxameter höher. Noindex bis zur Fahrplanprüfung ab 13.12.2026.",
  seo: {
    title: "Taxi Flughafen Köln/Bonn ↔ Bonn: zu viert {p4_today_span} p. P.",
    description:
      "Was kostet ein Taxi vom Flughafen Köln nach Bonn? Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Kölner Tarif ohne Nachtzuschlag.",
    primaryQueries: ["was kostet ein taxi vom flughafen köln nach bonn"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Köln/Bonn und Bonn nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Ohne Taxi fährst du mit dem Schnellbus SB60 ab Terminal 1 oder mit der RB26 zum Bonner Hauptbahnhof.",
    "Nachts wird es nach Bonn knapp: Im Fahrplan 2026 hatten Schnellbus und Bahn eine Pause von einigen Stunden, und die Bonner Nachtbusse fahren den Flughafen nicht an.",
  ],
  facts: [
    {
      id: "pflichtfahrgebiet",
      label: "Pflichtfahrgebiet des Kölner Tarifs",
      value: "Köln, Bonn und Rhein-Sieg-Kreis (ohne Windeck, Eitorf, Ruppichteroth)",
      note: "Das Taxi am Flughafen muss dich nach Bonn fahren.",
      stand: "2026-12-12",
      sourceIds: ["S4"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Köln/Bonn nach Bonn: SB60 und RB26",
    hasHardNightGap: true,
    paragraphs: [
      "Direkt nach Bonn fahren zwei Linien: der Schnellbus SB60 ab Terminal 1 zum Bonner Hauptbahnhof und die RB26 ohne Umstieg. Im Fahrplan 2026 hatten beide nachts eine Pause von einigen Stunden; der Schnellbus fuhr dabei deutlich länger nicht als die Bahn. In den Nächten auf Samstag und Sonntag fuhr eine RB26 mehr.",
      "Die Bonner Nachtbusse starten am Hauptbahnhof Bonn und fahren den Flughafen nicht an. Wer in der Pause landet, kommt nur mit dem Taxi direkt nach Bonn, in etwa {duration_min} Minuten.",
      "Die Zeiten für den Fahrplan ab 13.12.2026 prüfen wir gerade, deshalb stehen hier keine Uhrzeiten.",
    ],
    facts: [
      {
        id: "sb60",
        label: "Schnellbus SB60 nach Bonn Hbf",
        value: "zuletzt 0:30 Uhr, an 1:09 Uhr; wieder ab 5:30 Uhr (Fahrplan ohne Gültigkeitsdatum)",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: true,
      },
      {
        id: "rb26",
        label: "RB26 nach Bonn Hbf",
        value: "zuletzt 0:38 Uhr, an 1:25 Uhr; Nächte auf Sa und So auch 1:38 Uhr, an 2:25 Uhr; wieder ab 3:38 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: true,
      },
      {
        id: "luecke",
        label: "Pause ohne direkte Verbindung",
        value: "Nächte So–Do etwa 0:40 bis 3:40 Uhr ohne Bahn, SB60 von 0:30 bis 5:30 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Bonn Hbf",
        last: "SB60 und RB26",
        first: "RB26, dann SB60",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: true,
      },
    ],
    notes: ["Die RB26-Zeiten stammen aus dem Fahrplan 2026, der am 12.12.2026 endete; der SB60-Fahrplan nennt kein Gültigkeitsdatum. Die Zeiten zeigen wir deshalb nicht."],
    timetableBasis: "RB26: Aushang Fahrplan 2026 (endete 12.12.2026); SB60: Fahrplan-PDF ohne Gültigkeitsdatum; Fahrplan ab 13.12.2026 noch nicht geprüft",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S5"],
    needsRecheck: true,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen nach Bonn kostet",
    paragraphs: [
      "Bonn gehört zum Pflichtfahrgebiet des Kölner Tarifs. Ab Flughafen rechnet das Taxi deshalb nach dem Kölner Taxitarif, {fact:tarif}, ohne Nachtzuschlag.",
      "TaxiTeilen nennt als Richtpreis {richtpreis_both}, berechnet nach dem Bonner und dem Kölner Taxitarif. Laut unserer Recherche kostet das Taxi ab Flughafen etwa {fare_range_from_hub}. Als Initiator kannst du bei der Bestellung einen Festpreis vereinbaren, dann wissen alle vorher, was das Taxi kostet. Er der {fact:festpreis-korridor} vom Taxameterpreis abweichen darf, oder du bestellst ein Taxi aus Bonn.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Kölner Taxitarif, gilt ab Flughafen auch nach Bonn",
        value: "Grundpreis 4,90 €, 2,90 € je km",
        note: "gilt bis 28.02.2027; ab 01.03.2027 Grundpreis 5,00 € und 3,00 € je km; kein Nachtzuschlag",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "festpreis-korridor",
        label: "Festpreis bei Bestellung, erlaubte Abweichung vom Taxameterpreis",
        value: "bis zu 20 % nach oben oder unten",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S4", "S6"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen warten die Taxis auf den Taxi-Spuren vor den Terminals. Den genauen Treffpunkt legt der Initiator in der Fahrt fest; landet ihr in verschiedenen Terminals, klärt ihr das im Gruppenchat.",
      "Für die Fahrt zum Flughafen ist der Bonner Hauptbahnhof ein einfacher Abholort. In dieser Richtung bestellt der Initiator bei Taxi Bonn; die Kölner Zentralen sind die zweite Wahl.",
    ],
    sourceIds: ["S1", "S7"],
  },
  localTips: [
    "Leg die Fahrt vor dem Abflug an, wenn du spät landest. Wer zur selben Zeit nach Bonn will, kann dann einen Platz buchen; Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Köln nach Bonn?",
      a: "Ab Flughafen rechnet das Taxi nach dem Kölner Tarif: {fact:tarif}, ohne Nachtzuschlag. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today}, am Ende voraussichtlich {p4_expected}, zu dritt voraussichtlich {p3_expected}.",
      sourceIds: ["S4"],
    },
    {
      q: "Wie komme ich nachts vom Flughafen Köln/Bonn nach Bonn?",
      a: "Mit dem Schnellbus SB60 oder der RB26, solange sie fahren. Im Fahrplan 2026 hatten beide nachts eine Pause von einigen Stunden, und die Bonner Nachtbusse fahren den Flughafen nicht an. Die Zeiten ab dem 13.12.2026 prüfen wir gerade.",
      sourceIds: ["S1", "S5"],
    },
    {
      q: "Muss mich ein Taxi am Flughafen nach Bonn fahren?",
      a: "Ja. Bonn gehört zum Pflichtfahrgebiet des Kölner Taxitarifs, zusammen mit Köln und dem Rhein-Sieg-Kreis.",
      sourceIds: ["S4"],
    },
    {
      q: "Was zahle ich zu zweit oder zu dritt?",
      a: "Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}, jeweils inklusive {fee_percent} Servicegebühr. Der Preis hängt an den Plätzen, die der Initiator anbietet; bleibt ein Platz frei, ändert sich dein Anteil nicht.",
    },
  ],
  doNotClaim: ["bis zu 75", "Am Flughafen Köln/Bonn gibt es keine Fahrdienste.", "keine Taxis"],
  sources: [
    {
      id: "S1",
      title: "Flughafen Köln/Bonn, Anreise mit Bahn und Bus",
      url: "https://www.koeln-bonn-airport.de/fluggaeste/an-abreise/bahn-bus.html",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Stadtwerke Bonn, Fahrplan Schnellbus SB60",
      url: "https://www.swb-busundbahn.de/fileadmin/fahrplandateien/linienfahrplaene/sb60.pdf",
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
    {
      id: "S5",
      title: "Stadtwerke Bonn, Nachtbusse",
      url: "https://www.swb-busundbahn.de/fahrplaene/linien/nachtbus/",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Taxi Bonn eG, Taxitarif Bonn",
      url: "https://www.taxibonn.de/tarif.html",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Flughafen Köln/Bonn, Taxi und Fahrdienste",
      url: "https://www.koeln-bonn-airport.de/fluggaeste/an-abreise/fahrdienste.html",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
