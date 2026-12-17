import type { AirportContent } from "../types";

/**
 * Flughafen Dresden. Facts: verified-facts.json → DRS (Stand 12.12.2026).
 * DRS:dresden has needs_recheck false (VVO data for 15. and 18.12.2026,
 * timetable from 13.12.2026) and a gap without direct rail from the last S2
 * (23:47) to 4:47, counted from the last departure like at every other
 * airport (live audit F23); the alita 77 night taxi-bus needs a phone booking.
 *
 * Tariff: only the official Festpreis Flughafen ↔ Hauptbahnhof from the
 * Taxitarifverordnung of 26.03.2026 (48 € until 14.01.2027, 51 € from
 * 15.01.2027). The km tariff and the Neustadt/Messe fixed fares came from the
 * repealed 2023 version and are not used.
 *
 * Price since 12.12.2026: TaxiTeilen uses the official Festpreis (48 €);
 * docs/routes.md says to switch to 51 € on 15.01.2027.
 */
const dresden: AirportContent = {
  kind: "airport",
  airportSlug: "dresden",
  hubCode: "DRS",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf den amtlichen Festpreis gesetzt (48 €). Ab 15.01.2027 gilt amtlich 51 €: Preis in der DB umstellen und Snapshot erneuern. gate.ts PRICE_DECISION_PENDING muss DRS:dresden noch freigeben.",
  seo: {
    title: "Taxi Flughafen Dresden: Kosten, Festpreis, letzte S-Bahn | TaxiTeilen",
    description:
      "Taxi Flughafen Dresden ↔ Hauptbahnhof: amtlicher Festpreis {fact:festpreis-hbf}. Letzte S2 {fact:s2}, danach Bus 77 oder alita. Taxi teilen mit TaxiTeilen.",
    h1: "Taxi vom Flughafen Dresden: Festpreis, letzte S-Bahn und Taxi teilen",
    primaryQueries: [
      "taxi dresden flughafen kosten",
      "taxi flughafen dresden innenstadt",
      "was kostet ein taxi vom flughafen dresden in die innenstadt",
    ],
  },
  intro: [
    "Zwischen dem Flughafen Dresden und dem Hauptbahnhof gilt für Taxis ein amtlicher Festpreis von {fact:festpreis-hbf}, tagsüber wie nachts. Die S2 fährt zuletzt um {fact:s2}; danach kommst du bis zum Morgen nur mit Bus 77 und Straßenbahn 7 oder mit dem alita-Taxi der Linie 77 in die Stadt, das du vorher anrufen musst.",
    "Mit TaxiTeilen teilst du dir das Taxi in die Stadt; unser Richtpreis ist der amtliche Festpreis, und zu viert zahlst du heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub}.",
  ],
  facts: [
    {
      id: "taxistand",
      label: "Taxistand",
      value: "direkt neben dem Eingang zum Terminal",
      note: "Zur Nacht macht der Flughafen keine Angabe.",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Dresden kostet",
    paragraphs: [
      "Dresden legt für die Strecke Flughafen ↔ Hauptbahnhof einen Festpreis fest: {fact:festpreis-hbf}, in beide Richtungen und zu jeder Uhrzeit. Ab dem 15.01.2027 sind es {fact:festpreis-2027}. Für andere Ziele in der Stadt läuft der Taxameter.",
      "TaxiTeilen übernimmt den amtlichen Festpreis als Richtpreis: {richtpreis_from_hub} fürs ganze Taxi. Abgerechnet wird der Beleg. Zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}, zu dritt {p3_expected_from_hub}.",
    ],
    facts: [
      {
        id: "festpreis-hbf",
        label: "Amtlicher Festpreis Flughafen ↔ Hauptbahnhof",
        value: "48,00 €",
        note: "gültig vom 13.04.2026 bis 14.01.2027, Tag und Nacht",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "festpreis-2027",
        label: "Amtlicher Festpreis ab 15.01.2027",
        value: "51,00 €",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Nachts vom Flughafen Dresden in die Stadt: S2, Bus 77 und alita",
    hasHardNightGap: true,
    paragraphs: [
      "Die S2 fährt in etwa 21 Minuten zum Hauptbahnhof, zuletzt um {fact:s2}, wieder ab {fact:s2-erste}. Etwas länger kommst du mit dem Bus 77 und der Straßenbahn 7: zuletzt um {fact:bus77}.",
      "Danach fährt auf der Linie 77 das alita-Taxi der DVB bis zur Haltestelle Infineon Nord, mit Anschluss an die Nachtstraßenbahn 7. Du musst es mindestens 20 Minuten vorher telefonisch bestellen; dein normaler Fahrschein gilt. Abfahrten: {fact:alita}.",
      "Ohne direkte Bahn bist du von etwa 23:50 bis 4:47 Uhr. Mit dem Taxi bist du in etwa {duration_min} Minuten in der Innenstadt.",
    ],
    facts: [
      {
        id: "s2",
        label: "Letzte S2 zum Hauptbahnhof",
        value: "23:47 Uhr (an 0:08 Uhr)",
        note: "in den Nächten Mo–Do und am Wochenende gleich",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4"],
        needsRecheck: false,
      },
      {
        id: "s2-erste",
        label: "Erste S2 am Morgen",
        value: "4:47 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "bus77",
        label: "Letzter Bus 77 mit Straßenbahn 7",
        value: "0:22 Uhr (an Hauptbahnhof 1:05 Uhr)",
        note: "erster Bus 77 am Morgen um 3:52 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "alita",
        label: "alita 77 nach Infineon Nord",
        value: "Mo–Do um 0:58, 1:58 und 2:58 Uhr; Nacht auf Sa um 1:06, 1:36, 2:06, 2:36, 3:06 und 3:30 Uhr",
        note: "zum Beispiel 0:58 Uhr, an Hauptbahnhof 1:51 Uhr; Bestellung mindestens 20 Minuten vorher unter 0351 8571111",
        stand: "2026-12-12",
        sourceIds: ["S5", "S6"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Dresden Hbf",
        last: "S2 um 23:47 Uhr; Bus 77 und Straßenbahn 7 um 0:22 Uhr",
        first: "Bus 77 um 3:52 Uhr, S2 um 4:47 Uhr",
        gap: "etwa 23:50 bis 4:47 Uhr ohne direkte Bahn; bis 0:22 Uhr noch Bus 77 und Straßenbahn 7, danach nur alita 77 nach Anmeldung",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5", "S6"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit den VVO-Fahrplandaten für den 15. und 18.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VVO-Daten für 15. und 18.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S3", "S4", "S5", "S6"],
    needsRecheck: false,
  },
  waysIntoTown: {
    heading: "Vom Flughafen Dresden in die Stadt: S-Bahn, Bus, Taxi",
    rows: [
      {
        mode: "S2",
        travelTime: "etwa 21 Minuten bis Hbf",
        night: "zuletzt um {fact:s2}, wieder ab {fact:s2-erste}",
        sourceIds: ["S3", "S4"],
      },
      {
        mode: "Bus 77 und Straßenbahn 7",
        travelTime: "mit Umstieg",
        night: "zuletzt um {fact:bus77}",
        sourceIds: ["S4", "S5"],
      },
      {
        mode: "alita 77 und Straßenbahn 7",
        travelTime: "mit Umstieg in Infineon Nord",
        night: "nur nach Anruf, mindestens 20 Minuten vorher",
        sourceIds: ["S6"],
      },
      {
        mode: "Taxi",
        travelTime: "Taxistand neben dem Terminaleingang",
        night: "amtlicher Festpreis {fact:festpreis-hbf} bis Hbf",
        sourceIds: ["S1", "S2"],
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
      "Der Taxistand liegt direkt neben dem Eingang zum Terminal. Dort trefft ihr euch am einfachsten; den genauen Treffpunkt legt der Initiator in der Fahrt fest.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Landest du nach der letzten S2, ist das alita-Taxi die günstige Wahl, wenn du allein bist und Zeit hast: Es fährt bis Infineon Nord, von dort geht es mit der Straßenbahn weiter. Zu mehreren mit Gepäck ist das geteilte Taxi bequemer.",
    "Leg die Fahrt vor dem Abflug an und trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Dresden in die Innenstadt?",
      a: "Zum Hauptbahnhof gilt der amtliche Festpreis von {fact:festpreis-hbf}, ab dem 15.01.2027 {fact:festpreis-2027}. Für andere Ziele läuft der Taxameter. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today} und am Ende voraussichtlich {p4_expected}.",
      sourceIds: ["S2"],
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen Dresden?",
      a: "Die letzte S2 fährt um {fact:s2}. Danach fährt noch der Bus 77 mit Anschluss an die Straßenbahn 7, zuletzt um {fact:bus77}. Stand {stand}.",
      sourceIds: ["S4"],
    },
    {
      q: "Was ist alita 77?",
      a: "Ein Nachtangebot der DVB: Auf der Linie 77 fährt nachts ein Taxi statt des Busses, bis Infineon Nord mit Anschluss an die Straßenbahn 7. Du bestellst es mindestens 20 Minuten vorher unter 0351 8571111, dein normaler Fahrschein gilt.",
      sourceIds: ["S6"],
    },
    {
      q: "Gilt der Festpreis auch nachts?",
      a: "Ja. Der amtliche Festpreis zwischen Flughafen und Hauptbahnhof gilt tagsüber wie nachts und in beide Richtungen.",
      sourceIds: ["S2"],
    },
  ],
  doNotClaim: ["bis zu 75", "39,00 €", "26,00 €", "Bus 80", "keine Taxis"],
  sources: [
    {
      id: "S1",
      title: "Dresden Airport, Taxi companies and car rental",
      url: "https://www.dresden-airport.de/en/arrival-departure/taxi-companies-car-rental/",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Landeshauptstadt Dresden, Taxitarifverordnung vom 26.03.2026",
      url: "https://www.dresden.de/media/pdf/satzungen/verordnung_taxitarif.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Dresden Airport, Train and bus",
      url: "https://www.dresden-airport.de/en/arrival-departure/train-bus/",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "VVO-Fahrplandaten, Abfahrten Flughafen Dresden",
      url: "https://www.vvo-online.de/de/fahrplan/aktuelle-abfahrten-ankuenfte/index.cshtml",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "VVO-Fahrplandaten, Verbindungen Flughafen → Hauptbahnhof",
      url: "https://www.vvo-online.de/de/fahrplan/fahrplanauskunft/index.cshtml",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "DVB, Nachtverkehr mit alita-Taxis",
      url: "https://www.dvb.de/en-gb/timetable/night-time-travel/alita-taxis",
      accessed: "2026-12-12",
    },
  ],
};

export default dresden;
