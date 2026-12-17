import type { RouteContent } from "../types";

/**
 * Flughafen Dresden ↔ Dresden. Facts: verified-facts.json → DRS:dresden
 * (needs_recheck false, has_hard_night_gap true, confidence high, timetable
 * from 13.12.2026) and the Taxitarifverordnung Dresden of 26.03.2026.
 *
 * Price since 12.12.2026: the official Festpreis Flughafen ↔ Hauptbahnhof
 * (48 € until 14.01.2027; 51 € from 15.01.2027, see docs/routes.md).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "DRS:dresden",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf den amtlichen Festpreis gesetzt (48 €); ab 15.01.2027 amtlich 51 €. gate.ts PRICE_DECISION_PENDING muss DRS:dresden noch freigeben.",
  seo: {
    title: "Taxi Flughafen Dresden ↔ Innenstadt: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Dresden ↔ Hauptbahnhof zum amtlichen Festpreis {fact:festpreis-hbf}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Letzte S2 {fact:s2}, Stand {stand}.",
    h1: "Taxi teilen: Flughafen Dresden ↔ Dresden Innenstadt",
    primaryQueries: ["taxi flughafen dresden innenstadt"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Dresden und der Innenstadt nennt TaxiTeilen einen Richtpreis von {richtpreis_to_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Das ist der amtliche Festpreis zum Hauptbahnhof; teilen sich vier Leute das Taxi, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}.",
    "Mit der Bahn fährst du bis {fact:s2} mit der S2 direkt zum Hauptbahnhof. Danach geht es bis zum Morgen nur mit Umstiegen weiter, ab etwa 0:30 Uhr nur noch mit dem alita-Taxi, das du vorher anrufen musst.",
  ],
  facts: [
    {
      id: "taxistand",
      label: "Taxistand am Flughafen",
      value: "direkt neben dem Eingang zum Terminal",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Dresden zum Hauptbahnhof: letzte S2 und alita 77",
    hasHardNightGap: true,
    paragraphs: [
      "Die S2 braucht etwa 21 Minuten bis zum Hauptbahnhof und fährt zuletzt um {fact:s2}. Danach fährt noch der Bus 77 mit Umstieg in die Straßenbahn 7, zuletzt um {fact:bus77}.",
      "Später gibt es auf der Linie 77 nur das alita-Taxi bis Infineon Nord, weiter mit der Nachtstraßenbahn 7: {fact:alita}. Du bestellst es mindestens 20 Minuten vorher unter 0351 8571111; dein normaler Fahrschein gilt. Bis zum Hauptbahnhof brauchst du so fast eine Stunde.",
      "Die erste S2 am Morgen fährt um {fact:s2-erste}. Mit dem Taxi bist du in etwa {duration_min} Minuten in der Stadt, ohne Umstieg und ohne Anruf.",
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
        id: "bus77",
        label: "Letzter Bus 77 mit Straßenbahn 7",
        value: "0:22 Uhr (an Hauptbahnhof 1:05 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "alita",
        label: "alita 77 nach Infineon Nord",
        value: "Mo–Do um 0:58, 1:58 und 2:58 Uhr; Nacht auf Sa um 1:06, 1:36, 2:06, 2:36, 3:06 und 3:30 Uhr",
        note: "zum Beispiel 0:58 Uhr, an Hauptbahnhof 1:51 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S5", "S6"],
        needsRecheck: false,
      },
      {
        id: "s2-erste",
        label: "Erste S2 am Morgen",
        value: "4:47 Uhr",
        note: "erster Bus 77 um 3:52 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Dresden Hbf",
        last: "S2 um 23:47 Uhr (an 0:08 Uhr); Bus 77 und Straßenbahn 7 um 0:22 Uhr (an 1:05 Uhr)",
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
  taxiContext: {
    heading: "Der amtliche Festpreis zwischen Flughafen und Hauptbahnhof",
    paragraphs: [
      "Dresden legt für Taxis zwischen Flughafen und Hauptbahnhof einen Festpreis fest: {fact:festpreis-hbf}, in beide Richtungen und tagsüber wie nachts. Ab dem 15.01.2027 sind es {fact:festpreis-2027}. Für andere Adressen läuft der Taxameter.",
      "TaxiTeilen übernimmt den amtlichen Festpreis als Richtpreis: {richtpreis_to_hub} fürs ganze Taxi. Abgerechnet wird der Beleg, zu gleichen Teilen für alle. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}.",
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
    sourceIds: ["S2"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen liegt der Taxistand direkt neben dem Eingang zum Terminal. Dort trefft ihr euch am einfachsten; den genauen Treffpunkt legt der Initiator in der Fahrt fest.",
      "Für die Fahrt zum Flughafen ist der Hauptbahnhof der naheliegende Abholort, denn dafür gilt der Festpreis. Das Taxi bestellt der Initiator bei Taxi Dresden; die Nummer steht unter Taxizentralen.",
    ],
    sourceIds: ["S1", "S2"],
  },
  localTips: [
    "Nach der letzten Straßenbahn bist du mit dem alita-Taxi und der Nachtstraßenbahn fast eine Stunde bis zum Hauptbahnhof unterwegs. Mit Gepäck oder zu mehreren ist das geteilte Taxi in etwa {duration_min} Minuten da.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Dresden in die Innenstadt?",
      a: "Zum Hauptbahnhof gilt der amtliche Festpreis von {fact:festpreis-hbf}, tagsüber wie nachts. Bei TaxiTeilen ist das auch der Richtpreis, {richtpreis_to_hub} fürs ganze Taxi; zu viert zahlst du heute {p4_today} und am Ende voraussichtlich {p4_expected}, zu dritt voraussichtlich {p3_expected}.",
      sourceIds: ["S2"],
    },
    {
      q: "Wie komme ich nach Mitternacht vom Flughafen Dresden in die Stadt?",
      a: "Bis {fact:bus77} mit Bus 77 und Straßenbahn 7. Danach fährt nur noch das alita-Taxi der Linie 77, das du mindestens 20 Minuten vorher unter 0351 8571111 bestellst, weiter mit der Nachtstraßenbahn 7. Die erste S2 fährt um {fact:s2-erste}. Stand {stand}.",
      sourceIds: ["S4", "S6"],
    },
    {
      q: "Was zahle ich als Initiator auf der Strecke nach {city_name}?",
      a: "Du bezahlst den Fahrer und bekommst die Anteile der Mitfahrer frühestens 48 Stunden nach der Abfahrt ausgezahlt: Nach der Fahrt lädst du ein Foto vom Taxibeleg hoch, wir prüfen es, und die Mitfahrer können sich melden, wenn etwas nicht stimmt. Den echten Taxipreis laut Beleg teilen sich alle Plätze zu gleichen Teilen, auch deiner; einen freien Platz trägst du mit. Wird das Taxi teurer als {cap_to_hub}, teilen sich alle den Mehrbetrag, bis zum {topup_limit}n des Richtpreises.",
    },
    {
      q: "Ändert sich der Preis im Januar?",
      a: "Der amtliche Festpreis steigt am 15.01.2027 auf {fact:festpreis-2027}, und wir passen unseren Richtpreis dann an. Abgerechnet wird ohnehin der Betrag auf dem Beleg.",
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

export default route;
