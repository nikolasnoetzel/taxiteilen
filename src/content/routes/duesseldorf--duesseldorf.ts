import type { RouteContent } from "../types";

/**
 * Flughafen Düsseldorf ↔ Düsseldorf. Facts: verified-facts.json →
 * DUS:duesseldorf (needs_recheck false, has_hard_night_gap true, confidence
 * high, timetable from 13.12.2026), the airport's taxi statements and the
 * Düsseldorfer Taxitarif (in force 01.05.2025).
 *
 * The gap (about 1:30 to 3:45) comes after the last regular landings, so the
 * page says the S11 usually still runs and pitches price per head, luggage
 * and door to door (content-strategy §8).
 *
 * Price since 12.12.2026: airport Richtwert Zentrum (ca. 32 €) rounded down
 * (docs/routes.md). The copy assumes the refreshed snapshot.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "DUS:duesseldorf",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf 30 € gesenkt (Richtwert Zentrum ca. 32 €). gate.ts PRICE_DECISION_PENDING muss DUS:duesseldorf noch freigeben.",
  seo: {
    title: "Taxi Düsseldorf Flughafen ↔ Innenstadt: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Düsseldorf ↔ Innenstadt: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Allein laut Flughafen {fact:richtwert-zentrum}. Letzte S11 {fact:s11}.",
    h1: "Taxi teilen: Flughafen Düsseldorf ↔ Düsseldorf Innenstadt",
    primaryQueries: ["taxi düsseldorf flughafen innenstadt"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Düsseldorf und der Innenstadt nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Allein kostet das Taxi ins Zentrum laut Flughafen {fact:richtwert-zentrum}.",
    "Die Bahn fährt hier lange: Die S11 hält direkt am Terminal und fährt unter der Woche zuletzt um {fact:s11}. Das geteilte Taxi lohnt sich deshalb vor allem mit Gepäck, zu mehreren und für Adressen abseits von S11 und U80.",
  ],
  facts: [
    {
      id: "richtwert-zentrum",
      label: "Taxi ins Düsseldorfer Zentrum, laut Flughafen",
      value: "ca. 32 €",
      note: "etwa 15 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "richtwert-hbf",
      label: "Taxi zum Düsseldorfer Hauptbahnhof, laut Flughafen",
      value: "ca. 34 €",
      note: "etwa 20 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Düsseldorf in die Stadt: S11, U80 und Bus 721",
    hasHardNightGap: true,
    paragraphs: [
      "S11 und U80 halten direkt am Terminal. In der Nacht auf Mittwoch fährt die U80 zuletzt um {fact:u80}, der Bus 721 um 1:09 Uhr und die S11 um {fact:s11}. In der Nacht auf Samstag fährt der Bus 721 noch um 1:24 Uhr.",
      "Danach kommst du bis etwa 3:45 Uhr nicht in die Stadt. Die Regionalzüge halten am Bahnhof Düsseldorf Flughafen, und der SkyTrain dorthin fährt {fact:skytrain}. Die erste Verbindung zum Hauptbahnhof fährt {fact:erste}.",
      "Planmäßig landen Strahlflugzeuge bis 23 Uhr, verspätete bis 23:30 Uhr oder Mitternacht. Die Lücke trifft also vor allem sehr späte Ankünfte.",
    ],
    facts: [
      {
        id: "s11",
        label: "Letzte S11 zum Hauptbahnhof (Nacht auf Mi)",
        value: "1:24 Uhr (an 1:36 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: false,
      },
      {
        id: "u80",
        label: "Letzte U80 (Nacht auf Mi)",
        value: "1:03 Uhr",
        note: "wieder ab 4:03 Uhr; laut Flughafen ab 4 Uhr alle 30 Minuten",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: false,
      },
      {
        id: "skytrain",
        label: "SkyTrain zum Bahnhof Düsseldorf Flughafen",
        value: "täglich 3:45 bis 0:45 Uhr",
        note: "kein Betrieb zwischen 0:45 und 3:45 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "erste",
        label: "Erste Verbindung zum Hauptbahnhof",
        value: "3:50 Uhr mit SkyTrain und RE3 (an 4:13 Uhr)",
        note: "in der Nacht auf Samstag 3:46 Uhr (an 4:02 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Düsseldorf Hbf, Nacht auf Mi",
        last: "S11 um 1:24 Uhr (an 1:36 Uhr); U80 um 1:03 Uhr; Bus 721 um 1:09 Uhr",
        first: "3:50 Uhr mit SkyTrain und RE3 (an 4:13 Uhr); U80 ab 4:03 Uhr",
        gap: "etwa 1:30 bis 3:45 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: false,
      },
      {
        destination: "Düsseldorf Hbf, Nacht auf Sa",
        last: "Bus 721 um 1:24 Uhr (an 1:47 Uhr)",
        first: "3:46 Uhr (an 4:02 Uhr)",
        gap: "etwa 1:30 bis 3:45 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit den VRR-Daten für die Nächte auf Mittwoch, 16.12.2026, und auf Samstag, 19.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VRR-Daten für 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S2", "S3", "S6"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen in die Düsseldorfer Innenstadt kostet",
    paragraphs: [
      "In Düsseldorf gilt tags und nachts derselbe Tarif: {fact:tarif}, dazu {fact:zuschlag-flughafen} für Fahrten vom und zum Flughafen. Der Flughafen nennt ins Zentrum {fact:richtwert-zentrum}, zum Hauptbahnhof {fact:richtwert-hbf}.",
      "TaxiTeilen nennt als Richtpreis {richtpreis_both}, abgeleitet aus dem Richtwert für das Zentrum. Abgerechnet wird der echte Preis laut Beleg, zu gleichen Teilen für alle. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Düsseldorfer Taxitarif, tags und nachts",
        value: "Grundpreis 5,00 €, 2,70 € je km",
        note: "Verordnung vom 26.02.2025, in Kraft seit 01.05.2025",
        stand: "2026-12-12",
        sourceIds: ["S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "zuschlag-flughafen",
        label: "Zuschlag für Fahrten vom und zum Flughafen",
        value: "2,00 €",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S1", "S4", "S5"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Taxis stehen laut Flughafen Tag und Nacht auf der Abflug- und auf der Ankunftsebene. Am einfachsten trefft ihr euch am Taxistand auf der Ankunftsebene; den genauen Treffpunkt legt der Initiator in der Fahrt fest.",
      "Für die Fahrt zum Flughafen legt der Initiator den Abholort fest, zum Beispiel den Hauptbahnhof, und bestellt bei Rhein-Taxi oder Taxi Düsseldorf. Die Nummern stehen unter Taxizentralen.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Zur Messe gibt es ab Flughafen eine eigene Taxi-Pauschale; diese Seite gilt für die Fahrt in die Innenstadt.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Düsseldorf in die Innenstadt?",
      a: "Laut Flughafen ins Zentrum {fact:richtwert-zentrum}, zum Hauptbahnhof {fact:richtwert-hbf}. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today} und am Ende voraussichtlich {p4_expected}.",
      sourceIds: ["S1"],
    },
    {
      q: "Wann fährt die letzte Bahn vom Flughafen Düsseldorf in die Stadt?",
      a: "Unter der Woche die S11 um {fact:s11} und die U80 um {fact:u80}. In der Nacht auf Samstag fährt noch der Bus 721 um 1:24 Uhr. Danach geht es erst ab etwa 3:45 Uhr weiter. Stand {stand}.",
      sourceIds: ["S2", "S3"],
    },
    {
      q: "Kostet das Taxi in Düsseldorf nachts mehr?",
      a: "Nein. Der Düsseldorfer Tarif gilt tags und nachts gleich: {fact:tarif}, dazu {fact:zuschlag-flughafen} Flughafenzuschlag.",
      sourceIds: ["S4"],
    },
    {
      q: "Was zahle ich als Initiator auf der Strecke nach {city_name}?",
      a: "Du bezahlst den Fahrer und bekommst die Anteile der Mitfahrer frühestens 48 Stunden nach der Abfahrt ausgezahlt: Nach der Fahrt lädst du ein Foto vom Taxibeleg hoch, wir prüfen es, und die Mitfahrer können sich melden, wenn etwas nicht stimmt. Den echten Taxipreis laut Beleg teilen sich alle Plätze zu gleichen Teilen, auch deiner; einen freien Platz trägst du mit. Wird das Taxi teurer als {cap_to_hub}, teilen sich alle den Mehrbetrag, bis zum {topup_limit}n des Richtpreises.",
    },
  ],
  doNotClaim: ["bis zu 75", "Am Flughafen Düsseldorf gibt es nachts keine Taxis.", "keine Taxis"],
  sources: [
    {
      id: "S1",
      title: "Düsseldorf Airport, Taxi",
      url: "https://www.dus.com/de-de/anreisen/taxi",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Düsseldorf Airport, Bus und Bahn",
      url: "https://www.dus.com/de-de/anreisen/bus-und-bahn",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "VRR-Fahrplanauskunft, Flughafen Düsseldorf → Düsseldorf Hbf, 16.12.2026 ab 1:30 Uhr",
      url: "https://www.vrr.de/fahrplan-mobilitaet/fahrplanauskunft/app/",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "IHK Mittlerer Niederrhein, Taxitarife in NRW (Stand November 2025)",
      url: "https://mittlerer-niederrhein.ihk.de/fileadmin/IHK_Mittlerer_Niederrhein/Dokumente/Verkehr_Mobilitaet_Logistik/taxitarife_nrw.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Landeshauptstadt Düsseldorf, Taxentarifordnung",
      url: "https://www.duesseldorf.de/stadtrecht/3/33/33-202",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Düsseldorf Airport, Betriebszeiten",
      url: "https://www.dus.com/de-de/konzern/nachbarn/transparenz/flugbetrieb/betriebszeiten",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
