import type { RouteContent } from "../types";

/**
 * Flughafen Hannover ↔ Hannover. Facts: verified-facts.json → HAJ:hannover
 * (needs_recheck false, no hard night gap, Stand 12.12.2026). Honest pitch per
 * content-strategy §8: the S5 runs all night and taxis wait round the clock,
 * so the page sells door to door, luggage and a known price.
 * Price basis: product_price_checks HAJ:hannover (TaxiTarif Hannover/Region,
 * Flughafen → Hauptbahnhof, abgerundet).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "HAJ:hannover",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Hannover ↔ Hauptbahnhof: zu viert {p4_today_span} p. P.",
    description:
      "Flughafen Hannover in die Stadt im geteilten Taxi: Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Nachts fährt die S5 durch, Taxis stehen rund um die Uhr.",
    h1: "Taxi teilen: Flughafen Hannover ↔ Hannover",
    primaryQueries: ["taxi flughafen hannover zum hauptbahnhof", "taxi hannover hbf flughafen kosten"],
  },
  intro: [
    "Für die Taxifahrt vom Flughafen Hannover in die Stadt nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten bis zum Hauptbahnhof. Zu viert zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer, am Ende voraussichtlich {p4_expected_from_hub}. Eine Nachtlücke gibt es auf dieser Strecke nicht: Die S5 fährt die ganze Nacht, und laut Stadt Hannover stehen rund um die Uhr Taxis vor den Terminals.",
  ],
  facts: [
    {
      id: "preisbasis",
      label: "Grundlage des Richtpreises",
      value: "Taxitarif Hannover, Fahrt Flughafen → Hauptbahnhof, abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S5", "S6"],
      needsRecheck: false,
    },
    {
      id: "taxis-24h",
      label: "Taxis am Flughafen",
      value: "rund um die Uhr, ohne Vorbestellung",
      stand: "2026-12-12",
      sourceIds: ["S4"],
      needsRecheck: false,
    },
    {
      id: "s5",
      label: "S5 zum Hauptbahnhof",
      value: "etwa 18 Minuten",
      note: "Station unter Terminal C",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen nach Hannover: S5 oder Taxi",
    hasHardNightGap: false,
    paragraphs: [
      "Die S5 fährt vom Flughafen auch nachts zum Hauptbahnhof. In der Nacht auf Mittwoch (16.12.2026) fährt sie um {fact:s5-nacht}. Kommst du kurz nach 2:06 Uhr an den Bahnsteig, wartest du bis 3:06 Uhr; das ist die längste Pause der Nacht.",
      "Vom Hauptbahnhof weiter wird es unter der Woche schwierig: Viele Stadtbusse fahren nur bis gegen 0:30 Uhr, die Nachtlinien der Üstra nur in den Nächten auf Samstag und Sonntag. Mit Gepäck und einer Adresse abseits der Innenstadt bringt dich das Taxi bis vor die Tür.",
    ],
    facts: [
      {
        id: "s5-nacht",
        label: "S5 zum Hauptbahnhof, Nacht auf Mittwoch",
        value: "0:06, 0:36, 1:06, 1:36, 2:06, 3:06, 4:06, 4:36 und 5:06 Uhr",
        note: "Fahrzeit 17 bis 18 Minuten",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "nachtstern",
        label: "Nachtsternverkehr der Üstra ab Kröpcke",
        value: "Nächte auf Samstag und Sonntag, gegen 1:45, 2:45 und 3:45 Uhr",
        note: "Linien 1, 4, 7 und 10; auch in einigen Feiertagsnächten",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    notes: [
      "Die Zeiten gelten für die Nacht von Dienstag auf Mittwoch (15./16.12.2026). Die Nacht von Freitag auf Samstag (18./19.12.2026) haben wir ebenfalls geprüft.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (bundesweite Fahrplandaten für die Nächte 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen in die Stadt kostet",
    paragraphs: [
      "Am Stand fährt das Taxi nach dem Taxitarif der Stadt Hannover: {fact:tarif}. Einen Nachtzuschlag gibt es nicht. Bestellst du mit Festpreis, liegt er laut Tarif {fact:festpreis-korridor}.",
      "Den Richtpreis von TaxiTeilen haben wir nach diesem Tarif für die Fahrt zum Hauptbahnhof berechnet. Der Tarif der Region Hannover, zu der Langenhagen mit dem Flughafen gehört, hat dieselben Sätze. Gerechnet ist eine Fahrt mit normalem Verkehr; nachts auf leeren Straßen kann der Taxameter etwas darunter bleiben. Abgerechnet wird der Betrag laut Beleg, zu gleichen Teilen für alle.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Taxitarif Landeshauptstadt Hannover",
        value: "Grundpreis 4,50 €, 2,80 € pro Kilometer, Wartezeit 35 € pro Stunde",
        note: "in Kraft seit 01.08.2025; kein Nachtzuschlag",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
      {
        id: "festpreis-korridor",
        label: "Festpreis bei Bestellung",
        value: "höchstens 10 % über oder unter dem Taxameterpreis",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S5", "S6"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Die Taxis stehen direkt vor den Terminals. Den Treffpunkt legt der Initiator in der Fahrt fest, meist den Taxistand vor dem Terminal, in dem er landet. Wer seine Flugnummer einträgt, zeigt den anderen, wann er landet.",
    ],
    sourceIds: ["S4"],
  },
  localTips: [
    "Zum Hauptbahnhof bist du mit der S5 in etwa 18 Minuten. Das geteilte Taxi lohnt sich vor allem, wenn ihr weiter als bis zum Hauptbahnhof wollt, viel Gepäck habt oder nachts nicht auf den nächsten Zug warten wollt.",
    "Der Richtpreis ist für die Fahrt zum Hauptbahnhof berechnet. Andere Adressen in Hannover sprecht ihr vor der Fahrt im Gruppenchat ab.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Hannover zum Hauptbahnhof?",
      a: "Am Stand fährt das Taxi nach Taxameter, laut Taxitarif {fact:tarif}. Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_from_hub} für das ganze Taxi; zu viert zahlst du heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub}.",
      sourceIds: ["S5"],
    },
    {
      q: "Was zahle ich zu zweit oder zu dritt?",
      a: "Bietet der Initiator zwei Plätze an, zahlst du als Mitfahrer heute {p2_today_from_hub}, voraussichtlich {p2_expected_from_hub}, bei drei Plätzen {p3_expected_from_hub}. Der echte Taxipreis wird immer auf alle angebotenen Plätze gleich verteilt, auch auf den des Initiators.",
    },
    {
      q: "Fährt nachts eine S-Bahn vom Flughafen Hannover in die Stadt?",
      a: "Ja, die S5 fährt die ganze Nacht zum Hauptbahnhof. In der Nacht auf Mittwoch fährt sie um {fact:s5-nacht}. Stand: {stand}.",
      sourceIds: ["S2"],
    },
    {
      q: "Brauche ich nachts eine Vorbestellung für das Taxi?",
      a: "Nein. Laut Stadt Hannover stehen rund um die Uhr Taxis vor den Terminals. Für ein geteiltes Taxi legst du die Fahrt auf TaxiTeilen vorher an, spätestens 60 Minuten vor der Abfahrt.",
      sourceIds: ["S4"],
    },
  ],
  doNotClaim: [
    "Nachts fährt keine S-Bahn vom Flughafen Hannover",
    "Am Flughafen Hannover gibt es nachts keine Taxis",
    "bis zu 75",
  ],
  sources: [
    {
      id: "S1",
      title: "Hannover Airport, Anreise (S5 unter Terminal C, Fahrzeiten)",
      url: "https://www.hannover-airport.de/verkehrsanbindung/anreise/",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Fahrplanauskunft (bundesweite Daten, nachprüfbar bei bahn.de), Abfahrten Hannover Flughafen, Nacht 15./16.12.2026",
      url: "https://www.bahn.de/buchung/start",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Stadt Hannover, Nachtsternverkehr",
      url: "https://www.hannover.de/Service/Mobil-in-Hannover/Nachtsternverkehr",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Stadt Hannover, Rund ums Taxi",
      url: "https://www.hannover.de/Service/Mobil-in-Hannover/Weitere-Mobilit%C3%A4tsdienste/Rund-ums-Taxi",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Verordnung über Beförderungsentgelte (TaxiTarif Landeshauptstadt Hannover), in Kraft 01.08.2025",
      url: "https://www.hannover.de/content/download/1047075/file/VO+Bef%C3%B6rderungsentgelte+TaxiTarif_26-06-2025-INTRANET.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Region Hannover, Verordnung über Beförderungsentgelte und -bedingungen, Stand Juli 2025",
      url: "https://www.hannover.de/content/download/855026/file/Verordnung%20Bef%C3%B6rderungsentgelte%20und%20-bedingungen%20Stand%20Juli%202025.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
