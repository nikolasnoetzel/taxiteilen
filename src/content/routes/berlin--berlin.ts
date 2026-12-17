import type { RouteContent } from "../types";

/**
 * Flughafen BER ↔ Berlin. Facts: verified-facts.json → BER:berlin
 * (needs_recheck false, has_hard_night_gap false, confidence high).
 * No night gap: the copy says so and pitches door to door, luggage and the
 * price per head (content-strategy §8).
 *
 * Price since 12.12.2026: derived from the berlin.de Richtwert (Alexanderplatz
 * ca. 58 €, rounded down). The fact box states the official figure.
 * That Richtwert is for the direction City → BER. From BER every taxi meters
 * Tarifstufe 3 plus the BER surcharge, which over the snapshot distance can
 * come out above the fixed price (research/facts/ber.md); the taxiContext
 * paragraph and the initiator FAQ say so, without a hand-typed figure.
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "BER:berlin",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  ownerDecisionNote:
    "Preis am 12.12.2026 auf den berlin.de-Richtwert gesenkt (55 €). Die Copy setzt den neuen Snapshot voraus; gate.ts PRICE_DECISION_PENDING muss BER:berlin noch freigeben.",
  seo: {
    title: "Taxi BER ↔ Berlin Zentrum: zu viert {p4_today_span} p. P.",
    description:
      "BER ↔ Berlin im geteilten Taxi: Richtpreis {richtpreis_to_hub}, zu viert heute {p4_today}, voraussichtlich {p4_expected} pro Mitfahrer. Allein laut berlin.de {fact:richtwerte}. Nachts fahren FEX und N60.",
    primaryQueries: [
      "taxi flughafen berlin zentrum kosten",
      "was kostet ein taxi vom flughafen berlin ins zentrum",
      "taxi berlin flughafen innenstadt kosten",
    ],
  },
  intro: [
    "Für die Taxifahrt zwischen dem Flughafen BER und Berlin nennt TaxiTeilen einen Richtpreis von {richtpreis_both}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Teilen sich vier Leute das Taxi zum Flughafen, zahlst du heute {p4_today} inklusive Servicegebühr und Puffer und am Ende voraussichtlich {p4_expected}. Abgerechnet wird der echte Taxipreis laut Beleg, zu gleichen Teilen für alle. Für ein Taxi zwischen City und BER nennt berlin.de als Richtwert {fact:richtwerte}; daraus haben wir unseren Richtpreis abgeleitet.",
    "Eine Nachtlücke gibt es auf dieser Strecke nicht: Der FEX fährt auch nach Mitternacht etwa stündlich zum Hauptbahnhof, der Nachtbus N60 alle 30 Minuten zum Alexanderplatz (Stand {stand}). Das geteilte Taxi bringt dich mit Gepäck ohne Umstieg bis vor die Tür.",
  ],
  facts: [
    {
      id: "richtwerte",
      label: "Richtwert Taxi City → BER (berlin.de)",
      value: "ca. 58 bis 63 €",
      note: "ca. 58 € ab City-Ost (Alexanderplatz), ca. 63 € ab City-West (Bahnhof Zoo), Normaltarif",
      stand: "2026-12-12",
      sourceIds: ["S7"],
      needsRecheck: false,
    },
    {
      id: "festpreis-korridor",
      label: "Berliner Festpreis-Korridor für Fahrten ab BER",
      value: "galt laut Senat im Mai 2024 noch nicht für Fahrten ab BER nach Berlin",
      note: "Eine neuere amtliche Aussage haben wir nicht gefunden.",
      stand: "2026-12-12",
      sourceIds: ["S8"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom BER nach Berlin: FEX, S9 und Nachtbus",
    hasHardNightGap: false,
    paragraphs: [
      "Wer nach Mitternacht am BER landet, kommt mit Bahn und Bus in die Stadt. In den Nächten Montag bis Donnerstag fährt der FEX um {fact:fex-nacht} zum Hauptbahnhof; die Fahrt dauert etwa 23 Minuten. Zum Alexanderplatz fährt der Nachtbus N60, {fact:n60}.",
      "Am Wochenende ist es noch einfacher: In den Nächten auf Samstag und Sonntag fährt die S9 durchgehend alle 30 Minuten. Unter der Woche fährt sie {fact:s9}. Der N7 fährt {fact:n7}.",
      "Das geteilte Taxi lohnt sich hier aus anderen Gründen: mit Koffern direkt bis zur Haustür, für Adressen abseits von FEX und N60, oder wenn du nach 1 Uhr nicht fast eine Stunde auf den nächsten FEX warten willst.",
    ],
    facts: [
      {
        id: "fex-nacht",
        label: "FEX zum Hauptbahnhof nach Mitternacht (Nächte Mo–Do)",
        value: "0:31, 1:22, 2:31, 3:31 und 4:01 Uhr",
        note: "etwa 23 Minuten Fahrzeit; ab 4:01 Uhr alle 15 Minuten",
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
        id: "s9",
        label: "S9 in die Stadt (Nächte Mo–Do)",
        value: "zuletzt um 1:19 Uhr (bis Ostbahnhof), wieder ab 3:59 Uhr",
        note: "in den Nächten auf Samstag und Sonntag durchgehend alle 30 Minuten",
        stand: "2026-12-12",
        sourceIds: ["S3", "S4", "S5"],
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
    ],
    notes: [
      "Geprüft für die Nächte vom 14. bis 20.12.2026. In der Nacht auf Samstag fährt der N60 bis 3:57 Uhr, in der Nacht auf Sonntag bis 4:57 Uhr.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (VBB-Daten für die Nächte 14. bis 20.12.2026, N7-Fahrplan gültig ab 13.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4", "S5", "S6"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom BER nach Berlin kostet",
    paragraphs: [
      "Ab BER rechnet jedes Taxi nach Tarifstufe 3: {fact:tarifstufe-3}, dazu {fact:zuschlag-ber} Zuschlag für jede Fahrt ab BER. Einen eigenen Nachttarif gibt es nicht, nachts kostet die Fahrt also genauso viel wie tagsüber.",
      "Der Richtpreis von TaxiTeilen liegt bei {richtpreis_both}, abgeleitet aus dem Richtwert von berlin.de für den Alexanderplatz. Laut unserer Recherche kostet das Taxi zum BER etwa {fare_range_to_hub}. Abgerechnet wird der echte Preis laut Beleg: Der Initiator bekommt von jedem Mitfahrer genau dessen gleichen Anteil.",
      "Der Richtwert von berlin.de gilt für die Fahrt aus der City zum BER. Ab BER läuft nach Tarifstufe 3 der Taxameter; für die {distance_km} Kilometer in die Innenstadt kann er mehr anzeigen als unser Richtpreis. Den Mehrbetrag teilen sich dann alle zu gleichen Teilen, auch der Initiator.",
    ],
    facts: [
      {
        id: "tarifstufe-3",
        label: "Tarifstufe 3, gilt für alle Fahrten ab BER",
        value: "Grundpreis 4,30 €, 2,60 € je km bis 5 km, danach 2,00 € je km",
        note: "seit 20.12.2022",
        stand: "2026-12-12",
        sourceIds: ["S9", "S7"],
        needsRecheck: false,
      },
      {
        id: "zuschlag-ber",
        label: "Zuschlag für jede Fahrt ab BER",
        value: "1,50 €",
        stand: "2026-12-12",
        sourceIds: ["S9", "S7"],
        needsRecheck: false,
      },
      {
        id: "nachttarif",
        label: "Eigener Nachttarif ab BER",
        value: "keiner",
        stand: "2026-12-12",
        sourceIds: ["S10"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S7", "S9", "S10"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den Treffpunkt am BER legt der Initiator in der Fahrt fest, am einfachsten am Taxistand vor dem Terminal. Das Taxi dort muss euch zu jeder Adresse in Berlin fahren; so steht es in den Regeln für Fahrten ab BER.",
    ],
    sourceIds: ["S11"],
  },
  localTips: [
    "Zum Hauptbahnhof bist du mit dem FEX in etwa 23 Minuten. Wohnst du weit weg von FEX und N60 oder hast du viel Gepäck, ist das geteilte Taxi bequemer.",
    "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen BER ins Zentrum?",
      a: "Als Richtwert nennt berlin.de {fact:richtwerte} für die Fahrt zwischen City und BER, nach Normaltarif. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_both}. Zu viert zahlst du zum Flughafen heute {p4_today}, am Ende voraussichtlich {p4_expected}, zu dritt voraussichtlich {p3_expected}.",
      sourceIds: ["S7"],
    },
    {
      q: "Was zahle ich als Initiator auf der Strecke nach {city_name}?",
      a: "Du zahlst den Fahrer und bekommst die Anteile der Mitfahrer frühestens 48 Stunden nach der Abfahrt ausgezahlt: Nach der Fahrt lädst du ein Foto vom Taxibeleg hoch, wir prüfen es, und die Mitfahrer können sich melden, wenn etwas nicht stimmt. Den echten Taxipreis laut Beleg teilen sich alle Plätze zu gleichen Teilen, auch deiner; einen freien Platz trägst du mit. Zeigt der Taxameter ab BER mehr als {cap_from_hub}, teilen sich alle den Mehrbetrag; du bleibst nicht allein darauf sitzen.",
    },
    {
      q: "Fährt nachts eine Bahn vom BER nach Berlin?",
      a: "Ja. Der FEX fährt in den Nächten Montag bis Donnerstag um {fact:fex-nacht} zum Hauptbahnhof, in den Nächten auf Samstag und Sonntag fährt die S9 durchgehend. Dazu fährt der Nachtbus N60 {fact:n60} zum Alexanderplatz. Stand {stand}.",
      sourceIds: ["S1", "S3", "S4"],
    },
    {
      q: "Gibt es nachts einen Zuschlag im Taxi ab BER?",
      a: "Einen Nachttarif gibt es nicht. Jede Fahrt ab BER kostet {fact:zuschlag-ber} Zuschlag, zu jeder Uhrzeit.",
      sourceIds: ["S9", "S10"],
    },
  ],
  doNotClaim: ["Nachts fährt nichts vom BER nach Berlin.", "Am BER gibt es nachts keine Taxis.", "ohne Bestellung warten", "bis zu 75"],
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
      url: "https://www.vbb.de/fahrinfo/",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "VBB-Fahrplandaten, Abfahrten Flughafen BER, 15.12.2026 ab 21 Uhr (Nacht 15./16.12.2026)",
      url: "https://www.vbb.de/fahrinfo/",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "VBB-Fahrplandaten, Abfahrten Flughafen BER, Nacht 18./19.12.2026",
      url: "https://www.vbb.de/fahrinfo/",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "VBB-Fahrplandaten, Abfahrten Flughafen BER, Nacht 19./20.12.2026",
      url: "https://www.vbb.de/fahrinfo/",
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
      title: "berlin.de, Taxi in Berlin: Telefonnummern, Preise, Regeln (aktualisiert 01.07.2026)",
      url: "https://www.berlin.de/tourismus/infos/1756978-1721039-taxi-telefonnummern-preise-regeln.html",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Senatskanzlei Berlin, Pressemitteilung vom 28.05.2024 zu Taxi-Festpreisen",
      url: "https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2024/pressemitteilung.1450737.php",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "Senatskanzlei Berlin, Pressemitteilung vom 08.11.2022 zum Taxitarif",
      url: "https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2022/pressemitteilung.1262657.php",
      accessed: "2026-12-12",
    },
    {
      id: "S10",
      title: "Senatskanzlei Berlin, Pressemitteilung vom 03.05.2022 zum Flughafentarif BER",
      url: "https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2022/pressemitteilung.1202040.php",
      accessed: "2026-12-12",
    },
    {
      id: "S11",
      title: "Flughafen BER, Taxi (englisch)",
      url: "https://ber.berlin-airport.de/en/getting-here/taxi.html",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
