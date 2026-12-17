import type { AirportContent } from "../types";

/**
 * Flughafen Köln/Bonn. Facts: verified-facts.json → CGN (Stand 12.12.2026).
 *
 * Both routes have needs_recheck: true (S19/RB26 from the 2026 poster, SB60
 * from an undated PDF). Those times stay hidden ("wird geprüft"); the copy only
 * says what is structural: S19 ran all night to Köln, SB60 and RB26 to Bonn
 * had a night break, Bonn's night buses do not serve the airport.
 * Köln has no night gap: the page says so and pitches price, luggage and
 * door to door (content-strategy §8).
 *
 * Prices since 12.12.2026: Köln calculated from the Kölner Taxitarif, Bonn
 * from the Bonner Taxitarif (cheaper direction), both rounded down
 * (docs/routes.md). The copy assumes the refreshed snapshot.
 */
const koelnBonn: AirportContent = {
  kind: "airport",
  airportSlug: "koeln-bonn",
  hubCode: "CGN",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preise am 12.12.2026 gesenkt (Köln 50 €, Bonn 65 €). Noindex, bis die Fahrpläne ab 13.12.2026 geprüft sind (beide Strecken needsRecheck). Neu prüfen: Kölner Tarifstufe ab 01.03.2027.",
  seo: {
    title: "Taxi Flughafen Köln/Bonn: Kosten, Tarif, S-Bahn nachts | TaxiTeilen",
    description:
      "Taxi am Flughafen Köln/Bonn: {fact:tarif}, kein Nachtzuschlag. Bahn und Bus laut Flughafen rund um die Uhr. Taxi teilen nach Köln oder Bonn.",
    h1: "Taxi vom Flughafen Köln/Bonn: Kosten, S-Bahn nachts und Taxi teilen",
    primaryQueries: [
      "taxi flughafen köln bonn festpreis",
      "was kostet ein taxi vom flughafen köln nach bonn",
      "nachtbus flughafen köln bonn",
      "mitfahrgelegenheit flughafen köln bonn",
    ],
  },
  intro: [
    "Ein Taxi ab dem Flughafen Köln/Bonn rechnet nach dem Kölner Taxitarif: {fact:tarif}, ohne Nachtzuschlag. Das gilt auch für Fahrten nach Bonn, denn Bonn gehört zum Pflichtfahrgebiet. Nach Köln fuhr die S19 im Fahrplan 2026 die ganze Nacht; nach Bonn hatten Schnellbus und Bahn nachts eine Pause.",
    "Mit TaxiTeilen teilst du dir das Taxi nach Köln oder Bonn. Ab Flughafen nach Köln liegt unser Richtpreis bei {richtpreis_from_hub}, zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}; nach Bonn bei {bonn.richtpreis_from_hub}, zu viert ca. {bonn.p4_expected_from_hub} pro Person.",
  ],
  facts: [
    {
      id: "rund-um-die-uhr",
      label: "Bahn und Bus am Flughafen, laut Flughafen",
      value: "rund um die Uhr S-Bahn-, Regional- und Buslinien",
      note: "unter anderem ab Köln, Bonn und Bergisch Gladbach; ein Schnellbus fährt zum Hauptbahnhof Bonn",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "taxi-spuren",
      label: "Taxis am Flughafen",
      value: "Die Fahrzeuge von Taxiruf Köln warten auf den Taxi-Spuren vor den Terminals.",
      note: "Einen Fahrpreis nennt der Flughafen nicht.",
      stand: "2026-12-12",
      sourceIds: ["S2"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Köln/Bonn kostet",
    paragraphs: [
      "Der Kölner Taxitarif gilt für Fahrten ab dem Flughafen nach Köln, nach Bonn und in den Rhein-Sieg-Kreis: {fact:tarif}. Einen Nachtzuschlag gibt es nicht. Wartezeit kostet {fact:wartezeit}, ein Großraumtaxi oder mehr als vier Fahrgäste {fact:grossraum} extra.",
      "Bestellst du das Taxi vorher, darf die Zentrale einen Festpreis anbieten. Er darf {fact:festpreis-korridor} vom Taxameterpreis abweichen.",
      "Der Richtpreis von TaxiTeilen nach Köln liegt bei {richtpreis_from_hub} für das ganze Taxi, berechnet nach dem Kölner Taxitarif. Nach Bonn ({bonn.distance_km} km) nennen wir {bonn.richtpreis_from_hub}, zum Flughafen {bonn.richtpreis_to_hub}. Abgerechnet wird immer der Betrag laut Beleg.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Kölner Taxitarif",
        value: "Grundpreis 4,90 €, 2,90 € je km",
        note: "gilt bis 28.02.2027; ab 01.03.2027 Grundpreis 5,00 € und 3,00 € je km",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "nachtzuschlag",
        label: "Nachtzuschlag",
        value: "keiner",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "wartezeit",
        label: "Wartezeit",
        value: "0,60 € je Minute",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "grossraum",
        label: "Zuschlag Großraumtaxi oder mehr als vier Fahrgäste",
        value: "6,00 €",
        note: "ab 01.03.2027 7,00 €",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "pflichtfahrgebiet",
        label: "Pflichtfahrgebiet",
        value: "Köln, Bonn und Rhein-Sieg-Kreis (ohne Windeck, Eitorf, Ruppichteroth)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "festpreis-korridor",
        label: "Festpreis bei Bestellung, erlaubte Abweichung vom Taxameterpreis",
        value: "bis zu 20 % nach oben oder unten",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Nachts vom Flughafen Köln/Bonn nach Köln und Bonn",
    hasHardNightGap: false,
    paragraphs: [
      "Nach Köln gibt es keine Nachtlücke. Die S19 fuhr im Fahrplan 2026 die ganze Nacht vom Flughafen zum Kölner Hauptbahnhof, abgesehen von einzelnen Baunächten.",
      "Nach Bonn ist es nachts schwieriger. Der Schnellbus SB60 fährt ab Terminal 1 zum Bonner Hauptbahnhof, die RB26 ohne Umstieg; beide hatten im Fahrplan 2026 nachts eine Pause von einigen Stunden. Die Bonner Nachtbusse starten am Hauptbahnhof Bonn und fahren den Flughafen nicht an.",
      "Die Zeiten für den Fahrplan ab 13.12.2026 prüfen wir gerade, deshalb stehen hier keine Uhrzeiten.",
    ],
    facts: [
      {
        id: "s19",
        label: "S19 zum Kölner Hauptbahnhof",
        value: "die ganze Nacht um :23 und :53, etwa 16 Minuten Fahrzeit (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: true,
      },
      {
        id: "sb60",
        label: "Schnellbus SB60 nach Bonn Hbf",
        value: "zuletzt 0:30 Uhr (an 1:09 Uhr), wieder ab 5:30 Uhr (Fahrplan ohne Gültigkeitsdatum)",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: true,
      },
      {
        id: "rb26",
        label: "RB26 nach Bonn Hbf",
        value: "zuletzt 0:38 Uhr (an 1:25 Uhr), Nächte auf Sa und So auch 1:38 Uhr; wieder ab 3:38 Uhr (Fahrplan 2026)",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: true,
      },
    ],
    rows: [
      {
        destination: "Köln Hbf",
        last: "S19 die ganze Nacht",
        first: "S19 die ganze Nacht",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: true,
      },
      {
        destination: "Bonn Hbf",
        last: "SB60 und RB26",
        first: "RB26, dann SB60",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: true,
      },
    ],
    notes: ["Grundlage ist der Fahrplan 2026, der am 12.12.2026 endete. Die Zeiten von 2026 zeigen wir deshalb nicht."],
    timetableBasis: "S19 und RB26: Aushang Fahrplan 2026 (gültig 14.06. bis 12.12.2026); SB60: Fahrplan-PDF ohne Gültigkeitsdatum; Fahrplan ab 13.12.2026 noch nicht geprüft",
    stand: "2026-12-12",
    sourceIds: ["S1", "S4", "S5", "S6"],
    needsRecheck: true,
  },
  waysIntoTown: {
    heading: "Vom Flughafen Köln/Bonn in die Stadt: S-Bahn, Bus, Taxi",
    rows: [
      {
        mode: "S19 nach Köln Hbf",
        travelTime: "direkt",
        night: "fuhr 2026 die ganze Nacht; Zeiten ab 13.12.2026 werden geprüft",
        sourceIds: ["S4"],
      },
      {
        mode: "Schnellbus SB60 nach Bonn Hbf",
        travelTime: "ab Terminal 1",
        night: "nachts einige Stunden Pause; Zeiten werden geprüft",
        sourceIds: ["S1", "S5"],
      },
      {
        mode: "RB26 nach Bonn Hbf",
        travelTime: "direkt, ohne Umstieg",
        night: "nachts einige Stunden Pause; Zeiten werden geprüft",
        sourceIds: ["S4"],
      },
      {
        mode: "Taxi",
        travelTime: "Taxi-Spuren vor den Terminals",
        night: "Kölner Tarif {fact:tarif}, kein Nachtzuschlag",
        sourceIds: ["S2", "S3"],
      },
      {
        mode: "Fahrdienst-App",
        travelTime: "eigene Abholspur zwischen den Terminals",
        night: "Verfügbarkeit und Preis siehst du erst in der App",
        sourceIds: ["S2"],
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
      "Die Taxis von Taxiruf Köln warten auf den Taxi-Spuren vor den Terminals. Den genauen Treffpunkt legt der Initiator in der Fahrt fest; landet ihr in verschiedenen Terminals, klärt ihr das im Gruppenchat.",
    ],
    sourceIds: ["S2"],
  },
  localTips: [
    "Nach Köln fährt die S19 auch nachts. Das geteilte Taxi lohnt sich, wenn du mit Gepäck bis vor die Tür willst oder abseits der S-Bahn wohnst.",
    "Nach Bonn ist das Taxi nachts oft der einzige direkte Weg. Leg die Fahrt vor dem Abflug an und trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Gibt es am Flughafen Köln/Bonn einen Taxi-Festpreis?",
      a: "Einen festen Preis für die Strecke gibt es nicht; das Taxi rechnet nach dem Kölner Tarif ({fact:tarif}). Bestellst du vorher, darf die Zentrale einen Festpreis anbieten, der {fact:festpreis-korridor} vom Taxameterpreis abweicht. Bei TaxiTeilen liegt der Richtpreis nach Köln bei {richtpreis_from_hub} fürs ganze Taxi; abgerechnet wird der Beleg.",
      sourceIds: ["S3"],
    },
    {
      q: "Was kostet ein Taxi vom Flughafen Köln nach Bonn?",
      a: "Auch nach Bonn gilt der Kölner Tarif: {fact:tarif}, ohne Nachtzuschlag. Bei TaxiTeilen liegt der Richtpreis nach Bonn bei {bonn.richtpreis_from_hub} fürs ganze Taxi; zu viert zahlst du heute {bonn.p4_today_from_hub}, voraussichtlich {bonn.p4_expected_from_hub}, zu dritt {bonn.p3_expected_from_hub}.",
      sourceIds: ["S3"],
    },
    {
      q: "Fährt nachts ein Bus vom Flughafen Köln/Bonn?",
      a: "Nach Köln fuhr im Fahrplan 2026 die S19 die ganze Nacht. Nach Bonn hatten der Schnellbus SB60 und die RB26 nachts eine Pause, und die Bonner Nachtbusse fahren den Flughafen nicht an. Die Zeiten ab dem 13.12.2026 prüfen wir gerade.",
      sourceIds: ["S1", "S6"],
    },
    {
      q: "Gibt es am Flughafen Köln/Bonn einen Nachtzuschlag im Taxi?",
      a: "Nein. Der Kölner Taxitarif kennt keinen Nachtzuschlag; nachts kostet die Fahrt so viel wie tagsüber.",
      sourceIds: ["S3"],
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
      title: "Stadt Köln, Kölner Taxitarif (9. Änderung vom 02.04.2026, Fassung ab 01.06.2026)",
      url: "https://www.stadt-koeln.de/mediaasset/content/satzungen/koelner-taxitarif_02-04-2026.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Deutsche Bahn, Abfahrtsplan Köln/Bonn Flughafen (Fahrplan 2026)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_4762.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Stadtwerke Bonn, Fahrplan Schnellbus SB60",
      url: "https://www.swb-busundbahn.de/fileadmin/fahrplandateien/linienfahrplaene/sb60.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Stadtwerke Bonn, Nachtbusse",
      url: "https://www.swb-busundbahn.de/fahrplaene/linien/nachtbus/",
      accessed: "2026-12-12",
    },
  ],
};

export default koelnBonn;
