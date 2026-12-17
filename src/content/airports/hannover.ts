import type { AirportContent } from "../types";

/**
 * Flughafen Hannover. Facts: verified-facts.json → HAJ (Stand 12.12.2026).
 * No hard night gap: the S5 runs all night (longest wait 60 min), and the city
 * says taxis wait round the clock. Per content-strategy §8 the page says so
 * and pitches door to door, luggage and a known price instead of a gap.
 *
 * Tariff: TaxiTarif Landeshauptstadt Hannover (in Kraft 01.08.2025); the
 * Region tariff has the same rates (product_price_checks HAJ:hannover). Our
 * price is computed from it (Flughafen → Hbf, abgerundet). Not used: bus 470
 * (excluded claim), any S5 times beyond the Tue night 15./16.12.2026.
 */
const hannover: AirportContent = {
  kind: "airport",
  airportSlug: "hannover",
  hubCode: "HAJ",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Hannover: Kosten, Tarif, S-Bahn nachts",
    description:
      "Taxi vom Flughafen Hannover in die Stadt: Richtpreis {richtpreis_from_hub} bei TaxiTeilen, zu viert heute {p4_today_from_hub}, ca. {p4_expected_from_hub} pro Person. Taxis rund um die Uhr, die S5 fährt auch nachts.",
    h1: "Taxi vom Flughafen Hannover: Kosten, S-Bahn nachts und Taxi teilen",
    primaryQueries: [
      "taxi flughafen hannover kosten",
      "taxi hannover hbf flughafen kosten",
      "taxi flughafen hannover nachts",
      "wann fährt die letzte s bahn vom flughafen hannover",
      "sammeltaxi flughafen hannover",
    ],
  },
  intro: [
    "Ein Taxi vom Flughafen Hannover zum Hauptbahnhof hat bei TaxiTeilen einen Richtpreis von {richtpreis_from_hub} für das ganze Taxi, berechnet nach dem Taxitarif der Stadt Hannover; zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} inklusive Servicegebühr, abgerechnet nach dem Beleg. Nachts musst du hier nicht auf den Morgen warten: Laut Stadt Hannover stehen rund um die Uhr Taxis vor den Terminals, und die S5 fährt die ganze Nacht, mit einer längsten Pause von {fact:laengste-pause}.",
  ],
  facts: [
    {
      id: "taxis-24h",
      label: "Taxis am Flughafen",
      value: "rund um die Uhr, direkt vor den Terminals",
      note: "ohne Vorbestellung, laut Stadt Hannover",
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
    {
      id: "betrieb-24h",
      label: "Flugbetrieb",
      value: "24 Stunden",
      note: "laut Flughafen der Verkehrsflughafen mit 24-Stunden-Betrieb für Niedersachsen, Bremen, Hamburg, Schleswig-Holstein und Mecklenburg-Vorpommern",
      stand: "2026-12-12",
      sourceIds: ["S7"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Hannover kostet",
    paragraphs: [
      "Am Stand fährt das Taxi nach Taxameter. Der Taxitarif der Landeshauptstadt Hannover kennt keinen Nachtzuschlag: {fact:tarif}. Der Tarif der Region Hannover, zu der Langenhagen mit dem Flughafen gehört, hat dieselben Sätze.",
      "Bestellst du ein Taxi zum Festpreis, liegt dieser laut Tarif {fact:festpreis-korridor}.",
      "Der Richtpreis von TaxiTeilen für die Strecke in die Stadt liegt bei {richtpreis_from_hub} für das ganze Taxi. Wir haben ihn nach dem Tarif für die Fahrt zum Hauptbahnhof berechnet, mit normalem Verkehr; bleibt der Taxameter nachts darunter, bekommst du den Unterschied zurück.",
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
      {
        id: "tarif-region",
        label: "Taxitarif Region Hannover",
        value: "dieselben Sätze wie in der Stadt",
        note: "10. Änderungsverordnung vom 09.07.2025",
        stand: "2026-12-12",
        sourceIds: ["S6"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "S-Bahn nachts: Die S5 fährt vom Flughafen Hannover durch",
    hasHardNightGap: false,
    paragraphs: [
      "Am Flughafen Hannover gibt es keine Nachtlücke wie in Hamburg oder München. In der Nacht auf Mittwoch (16.12.2026) fährt die S5 um {fact:s5-nacht} zum Hauptbahnhof, jeweils 17 bis 18 Minuten. Die längste Pause liegt zwischen 2:06 und 3:06 Uhr.",
      "Schwieriger wird es am Hauptbahnhof: Viele Stadtbusse fahren nachts nur bis gegen 0:30 Uhr, und die Nachtlinien der Üstra fahren {fact:nachtstern}. Unter der Woche ist nach Mitternacht für viele Adressen außerhalb der Innenstadt das Taxi der direkte Weg.",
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
        id: "laengste-pause",
        label: "Längste Pause der S5 in der Nacht",
        value: "60 Minuten",
        note: "zwischen 2:06 und 3:06 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "nachtstern",
        label: "Nachtsternverkehr der Üstra",
        value: "nur in den Nächten auf Samstag und Sonntag",
        note: "Linien 1, 4, 7 und 10 ab Kröpcke gegen 1:45, 2:45 und 3:45 Uhr; auch in einigen Feiertagsnächten",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Hannover Hbf",
        last: "S5 die ganze Nacht: 0:06, 0:36, 1:06, 1:36, 2:06, 3:06, 4:06 Uhr",
        first: "durchgehend",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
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
  waysIntoTown: {
    heading: "Vom Flughafen Hannover in die Stadt: S5 oder Taxi",
    rows: [
      {
        mode: "S5",
        travelTime: "etwa 18 Minuten bis Hauptbahnhof",
        night: "die ganze Nacht, längste Pause {fact:laengste-pause}",
        sourceIds: ["S1", "S2"],
      },
      {
        mode: "Taxi",
        travelTime: "etwa {duration_min} Minuten bis zum Hauptbahnhof",
        night: "rund um die Uhr vor den Terminals, ohne Vorbestellung; kein Nachtzuschlag",
        sourceIds: ["S4", "S5", "S1"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Richtpreis {richtpreis_from_hub} bis zum Hauptbahnhof, abgerechnet wird der Beleg",
      },
    ],
    paragraphs: [
      "Zum Hauptbahnhof allein ist die S5 schneller als das Taxi. Das geteilte Taxi lohnt sich, wenn ihr mit Gepäck bis vor die Tür wollt, wenn das Ziel abseits der S-Bahn liegt oder wenn du um 2 Uhr nicht eine Stunde auf den nächsten Zug warten willst.",
      "Ob nachts über eine Fahrdienst-App ein Wagen frei ist, siehst du erst nach der Landung. Das Taxi am Stand ist laut Stadt rund um die Uhr da, ohne dass du vorher bestellst.",
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Die Taxis stehen direkt vor den Terminals. Den genauen Treffpunkt legt der Initiator in der Fahrt fest, meist den Taxistand vor dem Terminal, in dem er landet. Die S-Bahn-Station liegt unter Terminal C, falls jemand von dort kommt.",
      "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
    ],
    sourceIds: ["S4", "S1"],
  },
  localTips: [
    "Weil am Stand nachts Taxis warten, kann der Initiator auch spät ein Taxi nehmen, statt es lange vorher zu bestellen. Die Fahrt auf TaxiTeilen legt er trotzdem vorher an, spätestens 60 Minuten vor der Abfahrt.",
    "Für die Fahrt von Hannover zum Flughafen gilt derselbe Festpreis. Die Nummer der Zentrale steht bei den Taxizentralen.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Hannover in die Innenstadt?",
      a: "Nach dem Taxitarif der Stadt Hannover {fact:tarif}, ohne Nachtzuschlag. Bei TaxiTeilen liegt der Richtpreis zum Hauptbahnhof bei {richtpreis_from_hub} für das ganze Taxi; zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}.",
      sourceIds: ["S5"],
    },
    {
      q: "Gibt es am Flughafen Hannover nachts Taxis?",
      a: "Ja. Laut Stadt Hannover stehen rund um die Uhr Taxis direkt vor den Terminals; du kannst dort ohne Vorbestellung einsteigen.",
      sourceIds: ["S4"],
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen Hannover?",
      a: "Eine letzte S-Bahn gibt es nicht, die S5 fährt die ganze Nacht. In der Nacht auf Mittwoch fährt sie um {fact:s5-nacht}. Stand: {stand}.",
      sourceIds: ["S2"],
    },
    {
      q: "Fährt nachts vom Hauptbahnhof ein Bus weiter?",
      a: "Der Nachtsternverkehr der Üstra fährt nur in den Nächten auf Samstag und Sonntag, mit den Linien 1, 4, 7 und 10 ab Kröpcke gegen 1:45, 2:45 und 3:45 Uhr. Unter der Woche fahren viele Stadtbusse nur bis gegen 0:30 Uhr.",
      sourceIds: ["S3"],
    },
    {
      q: "Kann ich mir am Flughafen Hannover ein Taxi teilen?",
      a: "Ja, mit TaxiTeilen. Der Initiator legt die Fahrt an und bestellt das Taxi, die Mitfahrer buchen einen Platz und zahlen ihren Anteil mit Puffer vorab. Abgerechnet wird nach dem Beleg: zu dritt heute {p3_today_from_hub}, voraussichtlich {p3_expected_from_hub} pro Person, zu viert {p4_expected_from_hub}.",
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
    {
      id: "S7",
      title: "Hannover Airport, Lärmschutz (24-Stunden-Betrieb)",
      url: "https://www.hannover-airport.de/unternehmen-airport/laermschutz/",
      accessed: "2026-12-12",
    },
  ],
};

export default hannover;
