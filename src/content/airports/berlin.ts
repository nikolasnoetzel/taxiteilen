import type { AirportContent } from "../types";

/**
 * Flughafen BER. Facts: verified-facts.json → BER (Stand 12.12.2026).
 * BER:berlin has no night gap (FEX, N60, N7, S9 at weekends); the page says
 * so and pitches door to door, luggage and the price per head. BER:potsdam has
 * a gap on Mo–Do nights.
 *
 * Not used: X7/X71 times (never verified), "ab 2027 dürfen Berliner Taxis am
 * BER nicht mehr warten" (excluded claim), the 2022 figure of 400 taxis
 * (dated), S9/N60 travel times (not in verified-facts.json).
 *
 * Price: since 12.12.2026 BER ↔ Berlin is derived from the berlin.de Richtwert
 * (Alexanderplatz ca. 58 €, rounded down; docs/routes.md). The page states the
 * official figure; no owner decision is pending for price reasons.
 */
const berlin: AirportContent = {
  kind: "airport",
  airportSlug: "berlin",
  hubCode: "BER",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis BER ↔ Berlin am 12.12.2026 auf den berlin.de-Richtwert gesenkt (55 €). Die Copy setzt den neuen Snapshot voraus. Neu prüfen: Regeln für Taxis am BER ab 01.01.2027.",
  seo: {
    title: "Taxi Flughafen BER: Kosten, Festpreis, Nachtbus | TaxiTeilen",
    description:
      "Taxi vom BER ins Zentrum: Richtwert laut berlin.de {fact:richtwerte}. Nachts fahren FEX und Nachtbus N60. Taxi teilen nach Berlin oder Potsdam mit TaxiTeilen.",
    h1: "Taxi vom Flughafen BER: Kosten, Nachtbus und Taxi teilen",
    primaryQueries: [
      "taxi flughafen berlin kosten",
      "taxi flughafen berlin zentrum kosten",
      "ber taxi festpreis",
      "nachtbus flughafen berlin",
    ],
  },
  intro: [
    "Für ein Taxi zwischen der Berliner City und dem Flughafen BER nennt berlin.de als Richtwert {fact:richtwerte}. Ab BER rechnet jedes Taxi nach Tarifstufe 3 mit {fact:zuschlag-ber} Zuschlag; einen Nachttarif gibt es nicht. Nach Mitternacht fährt der FEX noch etwa stündlich zum Hauptbahnhof und der Nachtbus N60 alle 30 Minuten zum Alexanderplatz (Stand {stand}).",
    "Mit TaxiTeilen teilst du dir das Taxi nach Berlin oder Potsdam. Nach Berlin rechnen wir {fixed_price} fürs ganze Taxi, zu viert zahlt jeder Mitfahrer {p4_rider}; nach Potsdam {potsdam.fixed_price}, zu viert {potsdam.p4_rider} pro Mitfahrer.",
  ],
  facts: [
    {
      id: "richtwerte",
      label: "Richtwert Taxi City → BER (berlin.de)",
      value: "ca. 58 bis 63 €",
      note: "ca. 58 € ab City-Ost (Alexanderplatz), ca. 63 € ab City-West (Bahnhof Zoo), Normaltarif",
      stand: "2026-12-12",
      sourceIds: ["S10"],
      needsRecheck: false,
    },
    {
      id: "festpreis-korridor",
      label: "Berliner Festpreis-Korridor für Fahrten ab BER",
      value: "galt laut Senat im Mai 2024 noch nicht für Fahrten ab BER nach Berlin",
      note: "Eine neuere amtliche Aussage haben wir nicht gefunden.",
      stand: "2026-12-12",
      sourceIds: ["S11"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am BER kostet",
    paragraphs: [
      "Für alle Fahrten ab BER gilt seit dem 20.12.2022 die Tarifstufe 3: {fact:tarifstufe-3}. Dazu kommt bei jeder Fahrt ab BER ein Zuschlag von {fact:zuschlag-ber}. Einen eigenen Nachttarif ab BER gibt es nicht.",
      "Für die Fahrt aus der Stadt zum BER nennt berlin.de Richtwerte von {fact:richtwerte}, weniger ab dem Alexanderplatz, mehr ab dem Bahnhof Zoo. Den Berliner Festpreis-Korridor gab es im Mai 2024 noch nicht für Fahrten ab BER; eine neuere amtliche Aussage haben wir nicht gefunden.",
      "TaxiTeilen rechnet die Strecke nach Berlin mit {fixed_price} für das ganze Taxi. Den Preis haben wir aus dem Richtwert von berlin.de für den Alexanderplatz abgeleitet und auf volle fünf Euro abgerundet. Nach Potsdam ({potsdam.distance_km} km) rechnen wir {potsdam.fixed_price}, berechnet nach dem Potsdamer Taxitarif.",
    ],
    facts: [
      {
        id: "tarifstufe-3",
        label: "Tarifstufe 3, gilt für alle Fahrten ab BER",
        value: "Grundpreis 4,30 €, 2,60 € je km bis 5 km, danach 2,00 € je km",
        note: "seit 20.12.2022",
        stand: "2026-12-12",
        sourceIds: ["S8", "S10"],
        needsRecheck: false,
      },
      {
        id: "zuschlag-ber",
        label: "Zuschlag für jede Fahrt ab BER",
        value: "1,50 €",
        stand: "2026-12-12",
        sourceIds: ["S8", "S10"],
        needsRecheck: false,
      },
      {
        id: "nachttarif",
        label: "Eigener Nachttarif ab BER",
        value: "keiner",
        stand: "2026-12-12",
        sourceIds: ["S9"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Nachtbus, FEX und S9: nachts vom BER nach Berlin und Potsdam",
    hasHardNightGap: false,
    paragraphs: [
      "Nach Berlin gibt es am BER keine Nachtlücke. In den Nächten Montag bis Donnerstag fährt der FEX nach Mitternacht um {fact:fex-nacht} zum Hauptbahnhof, danach wieder alle 15 Minuten. Der Nachtbus N60 fährt {fact:n60} zum Alexanderplatz, der N7 {fact:n7}.",
      "In den Nächten auf Samstag und Sonntag fährt zusätzlich die S9 durchgehend alle 30 Minuten in die Stadt. Unter der Woche fährt sie {fact:s9}.",
      "Nach Potsdam wird es nach Mitternacht umständlich. Die letzte RB22 fährt um {fact:rb22}; danach kommst du in den Nächten Montag bis Donnerstag nur über Berlin weiter, mit ein bis drei Umstiegen. Der Flughafenbus BER2 fährt {fact:ber2}.",
    ],
    facts: [
      {
        id: "fex-nacht",
        label: "FEX zum Hauptbahnhof nach Mitternacht (Nächte Mo–Do)",
        value: "0:31, 1:22, 2:31, 3:31 und 4:01 Uhr",
        note: "etwa 23 Minuten bis Hauptbahnhof; ab 4:01 Uhr alle 15 Minuten",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3"],
        needsRecheck: false,
      },
      {
        id: "n60",
        label: "Nachtbus N60 zum Alexanderplatz (Nächte Mo–Do)",
        value: "alle 30 Minuten von etwa 0:57 bis 3:27 Uhr",
        note: "in der Nacht auf Samstag bis 3:57 Uhr, in der Nacht auf Sonntag bis 4:57 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S3", "S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "n7",
        label: "Nachtbus N7",
        value: "alle 30 Minuten nach U Rudow",
        note: "in den Nächten Sonntag bis Donnerstag weiter bis Rathaus Spandau; am Wochenende nur zwischen BER und U Rudow",
        stand: "2026-12-12",
        sourceIds: ["S1", "S6"],
        needsRecheck: false,
      },
      {
        id: "s9",
        label: "S9 in die Stadt (Nächte Mo–Do)",
        value: "zuletzt um 1:19 Uhr (bis Ostbahnhof), wieder ab 3:59 Uhr",
        note: "in den Nächten auf Samstag und Sonntag durchgehend alle 30 Minuten",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4", "S5"],
        needsRecheck: false,
      },
      {
        id: "rb22",
        label: "Letzte RB22 nach Potsdam",
        value: "etwa 0:24 Uhr",
        note: "an Potsdam Hbf etwa 1:11 bis 1:14 Uhr; in manchen Nächten endet sie in Golm, weiter mit Bus 91",
        stand: "2026-12-12",
        sourceIds: ["S1", "S12", "S13"],
        needsRecheck: false,
      },
      {
        id: "ber2",
        label: "Flughafenbus BER2 nach Potsdam (zuschlagpflichtig)",
        value: "zuletzt um 23:08 Uhr, wieder ab 4:10 Uhr",
        note: "etwa 60 Minuten, 16 Fahrten am Tag",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Berlin Hauptbahnhof",
        last: "FEX um 0:31, 1:22, 2:31 und 3:31 Uhr (Nächte Mo–Do)",
        first: "FEX um 4:01 Uhr, danach alle 15 Minuten",
        stand: "2026-12-12",
        sourceIds: ["S1", "S3"],
        needsRecheck: false,
      },
      {
        destination: "Alexanderplatz",
        last: "Nachtbus N60 alle 30 Minuten bis 3:27 Uhr (Mo–Do), Nacht auf Sa bis 3:57 Uhr, Nacht auf So bis 4:57 Uhr",
        first: "S9 in die Stadt ab 3:59 Uhr (Mo–Do); am Wochenende fährt sie durch",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4", "S5"],
        needsRecheck: false,
      },
      {
        destination: "Potsdam Hbf",
        last: "RB22 um etwa 0:24 Uhr, an etwa 1:11 bis 1:14 Uhr. Über Berlin (Mo–Do): 0:31 Uhr (an 1:42), 1:22 Uhr (an 3:28)",
        first: "Über Berlin um 3:31 und 4:01 Uhr; Flughafenbus BER2 ab 4:10 Uhr",
        gap: "Mo–Do etwa 0:30 bis 4:00 Uhr nur mit 1 bis 3 Umstiegen; Nächte auf Sa und So über Berlin die ganze Nacht",
        stand: "2026-12-12",
        sourceIds: ["S1", "S12", "S13", "S14"],
        needsRecheck: false,
      },
    ],
    notes: [
      "Geprüft für die Nächte vom 14. bis 20.12.2026 mit den Fahrplandaten des VBB. Am Wochenende fahren N60 und S9 länger; die Zeilen oben nennen die Nächte Montag bis Donnerstag, wo nichts anderes steht.",
      "Der Flughafenbus BER2 nach Potsdam kostet einen Zuschlag zum normalen Fahrschein.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (VBB-Daten für die Nächte 14. bis 20.12.2026, N7-Fahrplan gültig ab 13.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4", "S5", "S6", "S12", "S13", "S14"],
    needsRecheck: false,
  },
  waysIntoTown: {
    heading: "Vom BER in die Stadt: FEX, S-Bahn, Nachtbus, Taxi",
    rows: [
      {
        mode: "FEX (Flughafen-Express)",
        travelTime: "etwa 23 Minuten bis Hauptbahnhof",
        night: "Mo–Do nach Mitternacht um {fact:fex-nacht}, danach alle 15 Minuten",
        sourceIds: ["S1", "S3"],
      },
      {
        mode: "S9",
        night: "{fact:s9}; in den Nächten auf Sa und So durchgehend",
        sourceIds: ["S3", "S4"],
      },
      {
        mode: "Nachtbusse N60 und N7",
        night: "N60 {fact:n60} zum Alexanderplatz, N7 {fact:n7}",
        sourceIds: ["S1", "S6"],
      },
      {
        mode: "RB22 und Flughafenbus BER2 nach Potsdam",
        travelTime: "BER2 etwa 60 Minuten",
        night: "letzte RB22 um {fact:rb22}, BER2 {fact:ber2}",
        sourceIds: ["S1", "S12"],
      },
      {
        mode: "Taxi",
        travelTime: "je nach Verkehr",
        night: "Tarifstufe 3 plus {fact:zuschlag-ber} Zuschlag, kein Nachttarif",
        sourceIds: ["S8", "S9"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Festpreis geteilt durch die Plätze, Anteil vorab bezahlt",
      },
    ],
    paragraphs: [
      "Ob nachts über eine Fahrdienst- oder Carsharing-App ein Auto in deiner Nähe frei ist und was es kostet, siehst du erst nach der Landung. Eine geteilte Fahrt legst du vor dem Abflug an; deinen Anteil kennst du dann schon.",
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den genauen Treffpunkt legt der Initiator in der Fahrt fest; am einfachsten ist der Taxistand am Terminal. Kommt ihr zu verschiedenen Zeiten an, sprecht ihr euch im Gruppenchat ab. Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
      "Das Taxi am BER darf euch nicht ablehnen, wenn ihr nach Berlin oder Potsdam wollt: {fact:befoerderungspflicht}.",
    ],
    facts: [
      {
        id: "befoerderungspflicht",
        label: "Beförderungspflicht ab BER",
        value: "jedes Ziel in Berlin und im Landkreis Dahme-Spreewald, außerdem unter anderem Potsdam, Teltow und Erkner",
        stand: "2026-12-12",
        sourceIds: ["S7"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S7"],
  },
  localTips: [
    "Zum Hauptbahnhof bist du mit dem FEX auch nachts in etwa 23 Minuten. Das geteilte Taxi ist die Wahl, wenn du mit Koffern bis vor die Haustür willst, abseits von FEX und N60 wohnst oder nach Potsdam musst.",
    "Leg die Fahrt an, bevor du abfliegst. Anlegen und Buchen geht bei TaxiTeilen bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen BER ins Zentrum?",
      a: "Als Richtwert nennt berlin.de {fact:richtwerte} für die Fahrt zwischen City und BER. Ab BER rechnet das Taxi nach Tarifstufe 3 ({fact:tarifstufe-3}) plus {fact:zuschlag-ber} Zuschlag. Bei TaxiTeilen kostet die Strecke nach Berlin {fixed_price} fürs ganze Taxi; zu viert zahlt jeder Mitfahrer {p4_rider}.",
      sourceIds: ["S8", "S10"],
    },
    {
      q: "Gibt es am BER einen Taxi-Festpreis?",
      a: "Der Berliner Festpreis-Korridor galt laut Senat im Mai 2024 noch nicht für Fahrten vom BER nach Berlin. Eine neuere amtliche Aussage haben wir nicht gefunden (Stand {stand}). Für alle Fahrten ab BER gilt die Tarifstufe 3.",
      sourceIds: ["S11", "S8"],
    },
    {
      q: "Fährt nachts ein Bus vom Flughafen BER in die Stadt?",
      a: "Ja. Der Nachtbus N60 fährt {fact:n60} zum Alexanderplatz, der N7 {fact:n7}. Der FEX fährt in den Nächten Montag bis Donnerstag um {fact:fex-nacht} zum Hauptbahnhof. Stand {stand}.",
      sourceIds: ["S1", "S3", "S6"],
    },
    {
      q: "Was kostet ein Taxi vom BER nach Potsdam?",
      a: "Einen amtlichen Festpreis nach Potsdam haben wir nicht gefunden; ab BER gilt die Tarifstufe 3. Bei TaxiTeilen kostet die Strecke {potsdam.fixed_price} fürs ganze Taxi. Zu viert zahlt jeder Mitfahrer {potsdam.p4_rider}, zu dritt {potsdam.p3_rider}.",
      sourceIds: ["S8"],
    },
    {
      q: "Gibt es am BER nachts einen Zuschlag im Taxi?",
      a: "Einen eigenen Nachttarif ab BER gibt es nicht. Jede Fahrt ab BER kostet aber {fact:zuschlag-ber} Zuschlag, egal zu welcher Uhrzeit.",
      sourceIds: ["S9", "S10"],
    },
  ],
  doNotClaim: [
    "Nachts fährt nichts vom BER nach Berlin.",
    "Am BER gibt es nachts keine Taxis.",
    "ohne Bestellung warten",
    "400 Taxis",
    "bis zu 75",
  ],
  sources: [
    {
      id: "S1",
      title: "Flughafen BER, Anreise mit Bus und Bahn (englisch)",
      url: "https://ber.berlin-airport.de/en/getting-here/public-transport.html",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "VBB-Fahrplandaten, Abfahrten Flughafen BER, Nacht 14./15.12.2026",
      url: "https://v6.vbb.transport.rest/stops/900260009/departures?when=2026-12-14T23:30:00%2B01:00&duration=330&results=1000",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "VBB-Fahrplandaten, Abfahrten Flughafen BER, 15.12.2026 ab 21 Uhr (Nacht 15./16.12.2026)",
      url: "https://v6.vbb.transport.rest/stops/900260009/departures?when=2026-12-15T21:00:00%2B01:00&duration=600&results=1000",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "VBB-Fahrplandaten, Abfahrten Flughafen BER, Nacht 18./19.12.2026",
      url: "https://v6.vbb.transport.rest/stops/900260009/departures?when=2026-12-18T23:30:00%2B01:00&duration=360&results=1000",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "VBB-Fahrplandaten, Abfahrten Flughafen BER, Nacht 19./20.12.2026",
      url: "https://v6.vbb.transport.rest/stops/900260009/departures?when=2026-12-19T23:30:00%2B01:00&duration=480&results=1000",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "BVG, Fahrplan Nachtbus N7, gültig ab 13.12.2026",
      url: "https://www.bvg.de/dam/jcr:a05c7137-cb05-4ae2-9a83-a634dce40dfc/N7_2026-12-13.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Flughafen BER, Taxi (englisch)",
      url: "https://ber.berlin-airport.de/en/getting-here/taxi.html",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Senatskanzlei Berlin, Pressemitteilung vom 08.11.2022 zum Taxitarif",
      url: "https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2022/pressemitteilung.1262657.php",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "Senatskanzlei Berlin, Pressemitteilung vom 03.05.2022 zum Flughafentarif BER",
      url: "https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2022/pressemitteilung.1202040.php",
      accessed: "2026-12-12",
    },
    {
      id: "S10",
      title: "berlin.de, Taxi in Berlin: Telefonnummern, Preise, Regeln (aktualisiert 01.07.2026)",
      url: "https://www.berlin.de/tourismus/infos/1756978-1721039-taxi-telefonnummern-preise-regeln.html",
      accessed: "2026-12-12",
    },
    {
      id: "S11",
      title: "Senatskanzlei Berlin, Pressemitteilung vom 28.05.2024 zu Taxi-Festpreisen",
      url: "https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2024/pressemitteilung.1450737.php",
      accessed: "2026-12-12",
    },
    {
      id: "S12",
      title: "VBB-Fahrplandaten, Verbindungen BER → Potsdam Hbf, Nacht 14./15.12.2026",
      url: "https://v6.vbb.transport.rest/journeys?from=900260009&to=900230999&departure=2026-12-15T00:00:00%2B01:00",
      accessed: "2026-12-12",
    },
    {
      id: "S13",
      title: "VBB-Fahrplandaten, Verbindungen BER → Potsdam Hbf, Nacht 15./16.12.2026",
      url: "https://v6.vbb.transport.rest/journeys?from=900260009&to=900230999&departure=2026-12-16T00:00:00%2B01:00",
      accessed: "2026-12-12",
    },
    {
      id: "S14",
      title: "VBB-Fahrplandaten, Verbindungen BER → Potsdam Hbf, Nacht 18./19.12.2026",
      url: "https://v6.vbb.transport.rest/journeys?from=900260009&to=900230999&departure=2026-12-19T00:45:00%2B01:00",
      accessed: "2026-12-12",
    },
    {
      id: "S15",
      title: "Landeshauptstadt Potsdam, Taxitarifverordnung (in Kraft 01.02.2023)",
      url: "https://www.potsdam.de/system/files/documents/taxitarifverordnung_02_2023.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default berlin;
