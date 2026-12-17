import type { RouteContent } from "../types";

/**
 * Flughafen Düsseldorf ↔ Essen. Facts: verified-facts.json → DUS:essen
 * (needs_recheck false, has_hard_night_gap true, confidence high, timetable
 * from 13.12.2026) and the airport's Richtwert for Essen.
 *
 * Unique angle: the S1 at the long-distance station runs hourly all night,
 * but the SkyTrain there stops from 0:45 to 3:45.
 *
 * Price since 12.12.2026: airport Richtwert Essen Zentrum (ca. 83 €) rounded
 * down, checked against the Essen tariff (docs/routes.md).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "DUS:essen",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf 80 € gesenkt (Richtwert Essen Zentrum ca. 83 €). Die Copy setzt den neuen Snapshot voraus.",
  seo: {
    title: "Taxi Flughafen Düsseldorf ↔ Essen: zu viert {p4_today_span} p. P.",
    description:
      "Taxi Flughafen Düsseldorf ↔ Essen: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Allein laut Flughafen {fact:richtwert-essen}. Letzte Bahn {fact:s11-s6}.",
    primaryQueries: ["taxi flughafen düsseldorf essen", "taxi essen flughafen düsseldorf preis"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen Düsseldorf und Essen nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Allein nennt der Flughafen für ein Taxi ins Essener Zentrum {fact:richtwert-essen}.",
    "Mit der Bahn fährst du zuletzt um {fact:s11-s6} mit S11 und S6. Danach kommst du erst um 4:14 Uhr wieder weg, obwohl am Fernbahnhof die ganze Nacht eine S1 nach Essen fährt: Der SkyTrain dorthin steht nachts still.",
  ],
  facts: [
    {
      id: "richtwert-essen",
      label: "Taxi ins Essener Zentrum, laut Flughafen",
      value: "ca. 83 €",
      note: "etwa 30 Minuten",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "taxis-tag-nacht",
      label: "Taxis am Flughafen",
      value: "Tag und Nacht auf der Abflug- und der Ankunftsebene",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen Düsseldorf nach Essen: S11, S6 und der stille SkyTrain",
    hasHardNightGap: true,
    paragraphs: [
      "In allen geprüften Nächten fährt die letzte Verbindung um {fact:s11-s6}: mit der S11 vom Terminal und Umstieg in die S6. In der Nacht auf Samstag fahren zusätzlich Bus 721 und RE1 (an Essen Hbf 2:50 Uhr).",
      "Am Bahnhof Düsseldorf Flughafen fährt die S1 nach Essen die ganze Nacht stündlich: {fact:s1-fernbahnhof}. Die Fahrten ab 1:48 Uhr erreichst du aber nicht, denn der SkyTrain fährt {fact:skytrain}.",
      "Die erste Verbindung am Morgen fährt {fact:erste}. Mit dem Taxi bist du in etwa {duration_min} Minuten in Essen.",
    ],
    facts: [
      {
        id: "s11-s6",
        label: "Letzte Verbindung mit S11 und S6",
        value: "1:24 Uhr (an Essen Hbf 2:12 Uhr)",
        note: "in der Nacht auf Samstag zusätzlich Bus 721 und RE1 (an 2:50 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "s1-fernbahnhof",
        label: "S1 ab Bahnhof Düsseldorf Flughafen (Nacht auf Mi)",
        value: "0:48, 1:48, 2:48 und 3:48 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4"],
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
        label: "Erste Verbindung am Morgen",
        value: "4:14 Uhr mit SkyTrain und RE1 (an Essen Hbf 4:50 Uhr)",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Essen Hbf",
        last: "1:24 Uhr mit S11 und S6 (an 2:12 Uhr); in der Nacht auf Samstag zusätzlich Bus 721 und RE1 (an 2:50 Uhr)",
        first: "4:14 Uhr mit SkyTrain und RE1 (an 4:50 Uhr)",
        gap: "etwa 1:30 bis 4:15 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3", "S4"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit den VRR-Daten für die Nächte auf Mittwoch, 16.12.2026, und auf Samstag, 19.12.2026."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VRR-Daten für 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S2", "S3", "S4"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi zwischen Flughafen Düsseldorf und Essen kostet",
    paragraphs: [
      "Ab Flughafen fährst du nach dem Düsseldorfer Tarif, {fact:tarif}, dazu {fact:zuschlag-flughafen} Flughafenzuschlag. Der Flughafen nennt ins Essener Zentrum {fact:richtwert-essen}.",
      "TaxiTeilen nennt als Richtpreis {richtpreis_both}. Die Preise haben wir aus dem Richtwert des Flughafens abgeleitet und mit dem Essener Tarif gegengerechnet; laut unserer Recherche kostet das Taxi zum Flughafen etwa {fare_range_to_hub}. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Düsseldorfer Taxitarif, gilt ab Flughafen",
        value: "Grundpreis 5,00 €, 2,70 € je km, tags und nachts",
        note: "Verordnung vom 26.02.2025, in Kraft seit 01.05.2025",
        stand: "2026-12-12",
        sourceIds: ["S5", "S6"],
        needsRecheck: false,
      },
      {
        id: "zuschlag-flughafen",
        label: "Zuschlag für Fahrten vom und zum Flughafen",
        value: "2,00 €",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S1", "S5", "S7"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen stehen laut Flughafen Tag und Nacht Taxis auf der Abflug- und auf der Ankunftsebene. Den Treffpunkt legt der Initiator in der Fahrt fest, am einfachsten am Taxistand auf der Ankunftsebene.",
      "In Essen ist der Hauptbahnhof ein einfacher Abholort für die Fahrt zum Flughafen. In dieser Richtung bestellt der Initiator bei Taxi Essen oder Taxi Süd; die Düsseldorfer Zentralen sind die zweite Wahl.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Mit S11 und S6 bist du nachts knapp 50 Minuten unterwegs und musst umsteigen. Mit Gepäck oder nach der letzten Bahn ist das geteilte Taxi die einfachere Wahl.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Düsseldorf nach Essen?",
      a: "Laut Flughafen ins Essener Zentrum {fact:richtwert-essen}. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today}, am Ende voraussichtlich {p4_expected}, zu dritt voraussichtlich {p3_expected}.",
      sourceIds: ["S1"],
    },
    {
      q: "Wie komme ich nachts vom Flughafen Düsseldorf nach Essen?",
      a: "Zuletzt um {fact:s11-s6} mit S11 und S6. Danach fährt bis {fact:erste} keine Verbindung, weil der SkyTrain zum Fernbahnhof von 0:45 bis 3:45 Uhr nicht fährt. Stand {stand}.",
      sourceIds: ["S2", "S3"],
    },
    {
      q: "Warum fahre ich nachts nicht mit der S1 ab dem Fernbahnhof?",
      a: "Die S1 fährt dort zwar die ganze Nacht, aber vom Terminal kommst du nachts nicht hin: Der SkyTrain fährt {fact:skytrain}.",
      sourceIds: ["S2", "S4"],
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
      title: "VRR-Fahrplanauskunft, Flughafen Düsseldorf → Essen Hbf, 19.12.2026 ab 0:30 Uhr",
      url: "https://www.vrr.de/fahrplan-mobilitaet/fahrplanauskunft/app/",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "VRR-Fahrplanauskunft, Abfahrten Bahnhof Düsseldorf Flughafen, 16.12.2026 ab 0:30 Uhr",
      url: "https://www.vrr.de/fahrplan-mobilitaet/fahrplanauskunft/app/",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "IHK Mittlerer Niederrhein, Taxitarife in NRW (Stand November 2025)",
      url: "https://mittlerer-niederrhein.ihk.de/fileadmin/IHK_Mittlerer_Niederrhein/Dokumente/Verkehr_Mobilitaet_Logistik/taxitarife_nrw.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Landeshauptstadt Düsseldorf, Taxentarifordnung",
      url: "https://www.duesseldorf.de/stadtrecht/3/33/33-202",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Stadt Essen, Taxitarif",
      url: "https://service.essen.de/detail/-/vr-bis-detail/dokument/117448/download",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
