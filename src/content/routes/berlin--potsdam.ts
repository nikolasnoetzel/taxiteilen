import type { RouteContent } from "../types";

/**
 * Flughafen BER ↔ Potsdam. Facts: verified-facts.json → BER:potsdam
 * (needs_recheck false, has_hard_night_gap true, confidence medium,
 * status corrected) and the BER taxi statements and tariff.
 *
 * No official taxi figure for Potsdam exists in verified-facts.json, so the
 * page names the tariff only and does not estimate a fare.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "BER:potsdam",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen BER ↔ Potsdam: zu viert {p4_today_span} p. P.",
    description:
      "Taxi BER ↔ Potsdam teilen: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Letzte RB22 {fact:rb22}, danach nur mit Umstiegen. Stand {stand}.",
    primaryQueries: ["taxi flughafen ber nach potsdam", "taxi potsdam flughafen ber"],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen BER und Potsdam nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Mit der Bahn fährt die letzte RB22 um {fact:rb22}; danach brauchst du in den Nächten Montag bis Donnerstag ein bis drei Umstiege über Berlin (Stand {stand}).",
  ],
  facts: [
    {
      id: "befoerderungspflicht",
      label: "Beförderungspflicht ab BER",
      value: "gilt auch für Potsdam",
      note: "außerdem für jedes Ziel in Berlin und im Landkreis Dahme-Spreewald, für Teltow und Erkner",
      stand: "2026-12-12",
      sourceIds: ["S6"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom BER nach Potsdam: letzte RB22 und Umwege über Berlin",
    hasHardNightGap: true,
    paragraphs: [
      "Direkt fährt die RB22, laut Flughafen stündlich von 4 bis 0:30 Uhr. Die letzte fährt um {fact:rb22}. Der Flughafenbus BER2 braucht etwa eine Stunde und fährt {fact:ber2}.",
      "Danach geht es in den Nächten Montag bis Donnerstag nur noch über Berlin: mit FEX oder S9 in die Stadt und weiter mit S7, Bus oder Nachtbus. Die Fahrplanauskunft zeigt bis etwa 4 Uhr Verbindungen mit ein bis drei Umstiegen, die 1¼ bis 2 Stunden dauern. Mit dem Taxi sind es etwa {duration_min} Minuten.",
      "In den Nächten auf Samstag und Sonntag fahren S-Bahn und Regionalzüge über Berlin die ganze Nacht; rechne mit 1 bis 1¾ Stunden und ein bis drei Umstiegen.",
    ],
    facts: [
      {
        id: "rb22",
        label: "Letzte RB22 nach Potsdam",
        value: "etwa 0:24 Uhr",
        note: "an Potsdam Hbf etwa 1:11 bis 1:14 Uhr; in manchen Nächten (geprüft: 15. bis 17.12.2026) endet sie in Golm, weiter mit Bus 91 ab Pirschheide, an Potsdam Hbf etwa 1:14 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3"],
        needsRecheck: false,
      },
      {
        id: "ber2",
        label: "Flughafenbus BER2 (zuschlagpflichtig)",
        value: "zuletzt um 23:08 Uhr, wieder ab 4:10 Uhr",
        note: "etwa 60 Minuten bis Potsdam Hbf, 16 Fahrten am Tag",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
      {
        id: "ueber-berlin",
        label: "Über Berlin nach Mitternacht (Nächte Mo–Do)",
        value: "0:31 Uhr (FEX + S7, an 1:42 Uhr), 1:22 Uhr (FEX + Bus M48 + N16, an 3:28 Uhr), 2:31 Uhr (an 4:28 Uhr)",
        note: "um 2:31 Uhr mit einer ICE-Fahrkarte schon an 3:47 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: false,
      },
      {
        id: "erste",
        label: "Erste Verbindungen am Morgen",
        value: "über Berlin um 3:31 und 4:01 Uhr, BER2 um 4:10 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Potsdam Hbf, Nächte Mo–Do",
        last: "RB22 um etwa 0:24 Uhr, an etwa 1:11 bis 1:14 Uhr",
        first: "über Berlin um 3:31 und 4:01 Uhr; BER2 ab 4:10 Uhr",
        gap: "etwa 0:30 bis 4:00 Uhr nur mit 1 bis 3 Umstiegen und 1¼ bis 2 Stunden Fahrzeit",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3"],
        needsRecheck: false,
      },
      {
        destination: "Potsdam Hbf, Nächte auf Sa und So",
        last: "RB22 um etwa 0:24 Uhr",
        first: "S-Bahn und Regionalzüge über Berlin die ganze Nacht",
        gap: "keine; etwa 1 bis 1¾ Stunden mit 1 bis 3 Umstiegen",
        stand: "2026-12-12",
        sourceIds: ["S1", "S4"],
        needsRecheck: false,
      },
    ],
    notes: ["Geprüft mit den VBB-Fahrplandaten für die Nächte vom 14. bis 20.12.2026. Für den BER2 zahlst du einen Zuschlag zum normalen Fahrschein."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VBB-Daten für die Nächte 14. bis 20.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom BER nach Potsdam kostet",
    paragraphs: [
      "Für alle Fahrten ab BER gilt die Tarifstufe 3: {fact:tarifstufe-3}, dazu {fact:zuschlag-ber} Zuschlag. Einen eigenen Nachttarif gibt es nicht. Einen amtlichen Festpreis nach Potsdam haben wir nicht gefunden.",
      "TaxiTeilen nennt als Richtpreis {richtpreis_both}. Die Preise haben wir nach dem Potsdamer Taxitarif berechnet; laut unserer Recherche kostet das Taxi ab BER etwa {fare_range_from_hub}. Zeigt der Taxameter mehr, teilen sich alle den Mehrbetrag. Fragt der Initiator bei der Bestellung nach einem Festpreis, wissen alle vorher, was das Taxi kostet. Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}.",
    ],
    facts: [
      {
        id: "tarifstufe-3",
        label: "Tarifstufe 3, gilt für alle Fahrten ab BER",
        value: "Grundpreis 4,30 €, 2,60 € je km bis 5 km, danach 2,00 € je km",
        note: "seit 20.12.2022",
        stand: "2026-12-12",
        sourceIds: ["S7", "S5"],
        needsRecheck: false,
      },
      {
        id: "zuschlag-ber",
        label: "Zuschlag für jede Fahrt ab BER",
        value: "1,50 €",
        stand: "2026-12-12",
        sourceIds: ["S7", "S5"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S5", "S7", "S8", "S9"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am BER trefft ihr euch dort, wo der Initiator es in der Fahrt festlegt, am einfachsten am Taxistand vor dem Terminal. Das Taxi am Stand darf die Fahrt nach Potsdam nicht ablehnen.",
      "In Potsdam legt der Initiator den Abholort für die Fahrt zum BER fest, zum Beispiel den Hauptbahnhof. Für diese Richtung bestellt er am besten bei der Potsdamer Taxi-Genossenschaft; die Nummer steht unter Taxizentralen.",
    ],
    sourceIds: ["S6"],
  },
  localTips: [
    "Ohne Auto ist Potsdam nach Mitternacht vom BER aus ein langer Weg. Legst du die Fahrt vor dem Abflug an, können andere, die zur selben Zeit landen, einen Platz buchen.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen BER nach Potsdam?",
      a: "Einen amtlichen Festpreis haben wir nicht gefunden; das Taxi rechnet nach Tarifstufe 3 ({fact:tarifstufe-3}) plus {fact:zuschlag-ber} Zuschlag. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today} und am Ende voraussichtlich {p4_expected}.",
      sourceIds: ["S7", "S5"],
    },
    {
      q: "Muss mich ein Taxi am BER nach Potsdam fahren?",
      a: "Ja. Laut Flughafen müssen Taxis ab BER jedes Ziel in Berlin und im Landkreis Dahme-Spreewald anfahren, außerdem unter anderem Potsdam, Teltow und Erkner.",
      sourceIds: ["S6"],
    },
    {
      q: "Wie komme ich nachts vom BER nach Potsdam?",
      a: "Die letzte direkte RB22 fährt um {fact:rb22}. Danach fährst du in den Nächten Montag bis Donnerstag über Berlin: {fact:ueber-berlin}. In den Nächten auf Samstag und Sonntag fahren S-Bahn und Regionalzüge über Berlin die ganze Nacht. Stand {stand}.",
      sourceIds: ["S2", "S3", "S4"],
    },
    {
      q: "Was zahle ich zu zweit oder zu dritt?",
      a: "Zu dritt zahlst du heute {p3_today}, voraussichtlich {p3_expected}, zu zweit {p2_expected}, jeweils inklusive {fee_percent} Servicegebühr. Der Preis hängt an den Plätzen, die der Initiator anbietet; bleibt ein Platz frei, ändert sich dein Anteil nicht.",
    },
  ],
  doNotClaim: ["ohne Bestellung warten", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "Flughafen BER, Anreise mit Bus und Bahn (englisch)",
      url: "https://ber.berlin-airport.de/en/getting-here/public-transport.html",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "VBB-Fahrplandaten, Verbindungen BER → Potsdam Hbf, Nacht 14./15.12.2026",
      url: "https://www.vbb.de/fahrinfo/",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "VBB-Fahrplandaten, Verbindungen BER → Potsdam Hbf, Nacht 15./16.12.2026",
      url: "https://www.vbb.de/fahrinfo/",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "VBB-Fahrplandaten, Verbindungen BER → Potsdam Hbf, Nacht 18./19.12.2026",
      url: "https://www.vbb.de/fahrinfo/",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "berlin.de, Taxi in Berlin: Telefonnummern, Preise, Regeln (aktualisiert 01.07.2026)",
      url: "https://www.berlin.de/tourismus/infos/1756978-1721039-taxi-telefonnummern-preise-regeln.html",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Flughafen BER, Taxi (englisch)",
      url: "https://ber.berlin-airport.de/en/getting-here/taxi.html",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Senatskanzlei Berlin, Pressemitteilung vom 08.11.2022 zum Taxitarif",
      url: "https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2022/pressemitteilung.1262657.php",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Senatskanzlei Berlin, Pressemitteilung vom 03.05.2022 zum Flughafentarif BER",
      url: "https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2022/pressemitteilung.1202040.php",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "Landeshauptstadt Potsdam, Taxitarifverordnung (in Kraft 01.02.2023)",
      url: "https://www.potsdam.de/system/files/documents/taxitarifverordnung_02_2023.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
