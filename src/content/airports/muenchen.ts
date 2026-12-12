import type { AirportContent } from "../types";

/**
 * Flughafen München. Copy: research/copy/flughafen-muenchen.md. Facts:
 * verified-facts.json → MUC (Stand 12.12.2026). Not used: the S1 times (not
 * in verified-facts.json), the airport's "S8 24/7" claim (contradicted by DB
 * and MVV), "kein MVV-Nachtbus" (excluded claim).
 *
 * Prices: since 12.12.2026 TaxiTeilen uses the official 96 € Streckenfestpreis
 * Flughafen ↔ Zone Hauptbahnhof for MUC ↔ München; Landshut and Augsburg are
 * computed from the destination city's tariff (product_price_checks). No owner
 * decision pending. gate.ts PRICE_DECISION_PENDING still lists MUC:muenchen
 * until the snapshot carries the new price.
 */
const muenchen: AirportContent = {
  kind: "airport",
  airportSlug: "muenchen",
  hubCode: "MUC",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen München: Kosten, Festpreis, letzte S-Bahn | TaxiTeilen",
    description:
      "Taxi vom Flughafen München zum Hauptbahnhof: {fact:festpreis-hbf} amtlicher Festpreis, geteilt zu viert {p4_rider} pro Mitfahrer. Letzte S8 um {fact:letzte-s8}, nächste um {fact:erste-s8}.",
    h1: "Taxi vom Flughafen München: Kosten, letzte S-Bahn und Taxi teilen",
    primaryQueries: [
      "taxi flughafen münchen kosten",
      "taxi flughafen münchen festpreis",
      "was kostet ein taxi vom flughafen münchen zum hauptbahnhof",
      "letzte s bahn flughafen münchen",
    ],
  },
  intro: [
    "Ein Taxi vom Flughafen München zum Hauptbahnhof kostet laut Münchner Taxitarifordnung {fact:festpreis-hbf} Festpreis, zu jeder Uhrzeit; teilt ihr es zu viert über TaxiTeilen, zahlt jeder Mitfahrer {p4_rider} inklusive Servicegebühr. Die letzte S-Bahn in die Stadt fährt jede Nacht um {fact:letzte-s8}, in den Nächten auf Samstag und Sonntag zusätzlich um {fact:letzte-s8-we}; danach kommt die nächste S8 erst um {fact:erste-s8}. Mit TaxiTeilen teilst du dir das Taxi nach München, Landshut oder Augsburg mit Leuten, die zur selben Zeit landen.",
  ],
  facts: [
    {
      id: "festpreis-hbf",
      label: "Amtlicher Festpreis Flughafen ↔ Zone Hauptbahnhof",
      value: "96,00 €",
      note: "zu jeder Uhrzeit",
      stand: "2026-12-12",
      sourceIds: ["S9", "S10"],
      needsRecheck: false,
    },
    {
      id: "festpreis-messe",
      label: "Amtlicher Festpreis Flughafen ↔ Zone Messe",
      value: "90,00 €",
      stand: "2026-12-12",
      sourceIds: ["S9", "S10"],
      needsRecheck: false,
    },
    {
      id: "nachtzuschlag",
      label: "Nachtzuschlag im Taxi",
      value: "keiner",
      note: "Die Münchner Taxitarifordnung sieht keinen vor.",
      stand: "2026-12-12",
      sourceIds: ["S9"],
      needsRecheck: false,
    },
    {
      id: "taxistaende",
      label: "Taxistände",
      value: "Abflug- und Ankunftsbereich von Terminal 1 und Terminal 2",
      note: "Taxi-Servicepoint auf Ebene 03 in Terminal 2",
      stand: "2026-12-12",
      sourceIds: ["S11"],
      needsRecheck: false,
    },
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen München kostet",
    paragraphs: [
      "Die Münchner Taxitarifordnung legt für den Flughafen zwei Festpreise fest, die zu jeder Uhrzeit gelten: {fact:festpreis-hbf} zwischen Flughafen und Zone Hauptbahnhof und {fact:festpreis-messe} zwischen Flughafen und Zone Messe.",
      "Für alle anderen Ziele läuft der Taxameter: {fact:taxameter}. Einen Nachtzuschlag sieht die Tarifordnung nicht vor. Hand- und Reisegepäck kostet nichts extra, ein Fahrrad {fact:fahrrad}. Ab dem fünften Fahrgast im Großraumtaxi kommen pauschal {fact:grossraum} dazu, auch auf die Festpreise.",
      "Für Taxis aus dem Landkreis Freising gelten laut dessen Taxitarifordnung dieselben Sätze und dieselben Festpreise. Nach dieser Verordnung ist der Preis für Fahrten über das Pflichtfahrgebiet hinaus, etwa nach Landshut oder Augsburg, frei zu vereinbaren, und zwar vor Fahrtantritt. Kommt keine Vereinbarung zustande, gilt der Tarif.",
      "TaxiTeilen übernimmt für die Strecke nach München den amtlichen Festpreis zur Zone Hauptbahnhof: {muenchen.fixed_price} für das ganze Taxi. Für Landshut und Augsburg haben wir den Festpreis nach dem Taxitarif der jeweiligen Stadt für die Fahrt zum Flughafen berechnet und abgerundet. Ab Flughafen kann der Taxameter dorthin mehr anzeigen; der Initiator vereinbart den Preis deshalb vor der Fahrt.",
    ],
    facts: [
      {
        id: "taxameter",
        label: "Taxameter (Taxitarifordnung München)",
        value: "mindestens 5,90 €, 2,70 € pro Kilometer bis 7 Kilometer, danach 2,50 € pro Kilometer, Wartezeit 39 € pro Stunde",
        stand: "2026-12-12",
        sourceIds: ["S9"],
        needsRecheck: false,
      },
      {
        id: "fahrrad",
        label: "Zuschlag Fahrrad",
        value: "7,50 €",
        stand: "2026-12-12",
        sourceIds: ["S9"],
        needsRecheck: false,
      },
      {
        id: "grossraum",
        label: "Großraumtaxi ab dem fünften Fahrgast",
        value: "10,00 €",
        note: "pauschal, auch auf die Festpreise",
        stand: "2026-12-12",
        sourceIds: ["S9"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Letzte S-Bahn und Nachtverbindungen ab Flughafen München",
    hasHardNightGap: true,
    paragraphs: [
      "Die S8 fährt nicht die ganze Nacht. Laut Fahrplanauskunft des MVV fährt nach der S8 um {fact:letzte-s8} (in den Nächten auf Samstag und Sonntag nach der um {fact:letzte-s8-we}) keine Verbindung zum Hauptbahnhof, bis um {fact:erste-s8} die erste S8 fährt.",
    ],
    facts: [
      {
        id: "letzte-s8",
        label: "Letzte S8 zum Hauptbahnhof, jede Nacht",
        value: "1:24 Uhr",
        note: "an München Hbf 2:04 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3", "S6"],
        needsRecheck: false,
      },
      {
        id: "letzte-s8-we",
        label: "Zusätzliche S8 in den Nächten auf Samstag und Sonntag",
        value: "1:44 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "erste-s8",
        label: "Erste S8 am Morgen",
        value: "4:04 Uhr",
        note: "an München Hbf 4:44 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S3"],
        needsRecheck: false,
      },
      {
        id: "lh-bus",
        label: "Lufthansa Express Bus ab Terminal 2",
        value: "alle 20 Minuten von 6:25 bis 22:25 Uhr",
        note: "etwa 45 Minuten zum Hauptbahnhof; ab Terminal 1D zuletzt um 22:33 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S8"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "München Hbf",
        last: "S8 um 1:24 Uhr, an 2:04 Uhr (jede Nacht); Nächte auf Sa und So zusätzlich 1:44 Uhr",
        first: "S8 um 4:04 Uhr, an 4:44 Uhr",
        gap: "ca. 1:25 bis 4:04 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1", "S2", "S3", "S6"],
        needsRecheck: false,
      },
      {
        destination: "Landshut Hbf",
        last: "RE22 direkt um 23:16 Uhr (an 23:50) und 0:21 Uhr (an 0:56). Danach Bus 635 ab Terminalstraße Mitte um 0:43 Uhr nach Freising, weiter mit RB33 um 1:25 Uhr, an 1:53 Uhr",
        first: "RE22 um 4:28 Uhr, an 5:02 Uhr",
        gap: "ca. 0:45 bis 4:28 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4", "S6"],
        needsRecheck: false,
      },
      {
        destination: "Augsburg Hbf",
        last: "Kein Direktzug; Umstieg in München-Pasing oder am Hauptbahnhof",
        first: "S8 und ICE ab München-Pasing",
        gap: "Zeiten nach dem Fahrplanwechsel noch nicht vollständig geprüft",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: true,
      },
    ],
    notes: [
      "Die Zeiten gelten für die Nacht von Dienstag, 15.12., auf Mittwoch, 16.12.2026. Die Nacht von Freitag auf Samstag (18./19.12.2026) ist bis auf die zusätzliche S8 um {fact:letzte-s8-we} gleich.",
      "Der Lufthansa Express Bus fährt vom Terminal 2 zum Hauptbahnhof {fact:lh-bus}.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (MVV-Fahrplanauskunft für die Nächte 15./16. und 18./19.12.2026)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4", "S6"],
    needsRecheck: false,
  },
  waysIntoTown: {
    heading: "Vom Flughafen München in die Stadt: S-Bahn, Bus, Taxi",
    rows: [
      {
        mode: "S8",
        travelTime: "etwa 40 Minuten bis Hauptbahnhof",
        night: "letzte Abfahrt {fact:letzte-s8} (Nächte auf Sa und So {fact:letzte-s8-we}), erste {fact:erste-s8}",
        sourceIds: ["S1", "S2"],
      },
      {
        mode: "Lufthansa Express Bus ab Terminal 2",
        travelTime: "etwa 45 Minuten bis Hauptbahnhof",
        night: "{fact:lh-bus}",
        sourceIds: ["S8"],
      },
      {
        mode: "Taxi",
        travelTime: "je nach Verkehr",
        night: "{fact:festpreis-hbf} Festpreis zur Zone Hauptbahnhof, sonst Taxameter",
        sourceIds: ["S9"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Festpreis geteilt durch die Plätze, Anteil vorab bezahlt",
      },
    ],
    paragraphs: [
      "Fahrdienst- und Carsharing-Apps gibt es in München auch. Ob nachts ein Fahrzeug in deiner Nähe frei ist, weißt du erst, wenn du gelandet bist. Wer nach Mitternacht landet und planen will, legt die Fahrt vorher an.",
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen München gibt es Taxistände im Abflug- und im Ankunftsbereich von Terminal 1 und Terminal 2, außerdem einen Taxi-Servicepoint auf Ebene 03 in Terminal 2. Den genauen Treffpunkt legt der Initiator in der Fahrt fest. Am einfachsten ist der Taxistand im Ankunftsbereich des Terminals, in dem ihr landet; landet ihr in verschiedenen Terminals, klärt ihr das im Gruppenchat.",
    ],
    sourceIds: ["S11"],
  },
  localTips: [
    "Wenn du spät landest, leg die Fahrt an, bevor du abfliegst. Anlegen und Buchen geht bei TaxiTeilen bis 60 Minuten vor der Abfahrt.",
    "Laut Stadt München sind die beiden großen Taxizentralen in der Regel rund um die Uhr besetzt. Ihre Nummern stehen bei den Strecken.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen München zum Hauptbahnhof?",
      a: "{fact:festpreis-hbf} Festpreis zur Zone Hauptbahnhof, zu jeder Uhrzeit (Taxitarifordnung München, Stand {stand}). Im Großraumtaxi kommen ab dem fünften Fahrgast {fact:grossraum} dazu.",
      sourceIds: ["S9"],
    },
    {
      q: "Wann fährt die letzte S-Bahn vom Flughafen München?",
      a: "Die letzte S8 fährt jede Nacht um {fact:letzte-s8} und ist um 2:04 Uhr am Hauptbahnhof. In den Nächten auf Samstag und Sonntag fährt zusätzlich eine S8 um {fact:letzte-s8-we}. Die nächste S8 fährt um {fact:erste-s8}. Stand: {stand}, Fahrplan ab 13.12.2026.",
      sourceIds: ["S1", "S2"],
    },
    {
      q: "Gibt es nachts einen Zuschlag im Taxi?",
      a: "Nein. Die Münchner Taxitarifordnung kennt keinen Nachtzuschlag. Extra kosten nur Fahrräder, sperrige Gegenstände und Großraumtaxis ab dem fünften Fahrgast.",
      sourceIds: ["S9"],
    },
    {
      q: "Was kostet ein Taxi vom Flughafen München nach Landshut oder Augsburg?",
      a: "Dafür gibt es keinen amtlichen Festpreis; den Preis vereinbarst du vor der Fahrt mit dem Taxi, sonst gilt der Tarif. Bei TaxiTeilen rechnen wir mit {landshut.fixed_price} nach Landshut und {augsburg.fixed_price} nach Augsburg. Zu viert zahlt jeder Mitfahrer {landshut.p4_rider} beziehungsweise {augsburg.p4_rider}.",
      sourceIds: ["S10"],
    },
    {
      q: "Wo ist der Taxistand am Flughafen München?",
      a: "Im Abflug- und im Ankunftsbereich von Terminal 1 und Terminal 2. In Terminal 2 gibt es auf Ebene 03 einen Taxi-Servicepoint.",
      sourceIds: ["S11"],
    },
    {
      q: "Kann ich mir das Taxi spontan am Flughafen teilen?",
      a: "Bei TaxiTeilen legst du eine Fahrt spätestens 60 Minuten vor der Abfahrt an oder buchst einen Platz. Am besten machst du das, bevor du abfliegst; dann sehen andere Reisende die Fahrt rechtzeitig.",
    },
  ],
  doNotClaim: ["Die S8 fährt rund um die Uhr", "endet in Moosburg", "kein MVV-Nachtbus", "bis zu 75"],
  images: [
    {
      id: "C09",
      alt: "Hellelfenbeinfarbene Mercedes-Taxis warten in einer Reihe unter dem Vordach am Flughafen München.",
      author: "stux (Pixabay), via Wikimedia Commons",
      licence: "CC0 1.0",
      licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/deed.de",
      sourceUrl:
        "https://commons.wikimedia.org/wiki/File:%D0%A2%D0%B0%D0%BA%D1%81%D0%B8_%D0%B2_%D0%9C%D1%8E%D0%BD%D1%85%D0%B5%D0%BD%D0%B5.jpg",
      modifications: "zugeschnitten und verkleinert",
      creditRequired: false,
    },
    {
      id: "U40",
      alt: "Schild „Ausgang Exit – Terminal 1 A–E, F“ im Flughafen München.",
      author: "Waldemar Brandt",
      licence: "Unsplash-Lizenz",
      licenceUrl: "https://unsplash.com/license",
      sourceUrl: "https://unsplash.com/photos/ausgang-exit-signage-kHBtydeNIpM",
      modifications: "zugeschnitten und verkleinert",
      creditRequired: false,
    },
  ],
  sources: [
    {
      id: "S1",
      title: "MVV-Fahrplanauskunft, Abfahrten Flughafen München, Nacht 15./16.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A09178%3A3240&mode=direct&itdDate=20261215&itdTime=2300&limit=80&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "MVV-Fahrplanauskunft, Abfahrten Flughafen München, Nacht 18./19.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A09178%3A3240&mode=direct&itdDate=20261218&itdTime=2300&limit=80&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "MVV-Fahrplanauskunft, Flughafen München → München Hbf, 16.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A09178%3A3240&type_destination=any&name_destination=de%3A09162%3A100&itdDate=20261216&itdTime=0100&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "MVV-Fahrplanauskunft, Flughafen München → Landshut Hbf, 15.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A09178%3A3240&type_destination=any&name_destination=de%3A09261%3A64&itdDate=20261215&itdTime=2300&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "MVV-Fahrplanauskunft, Flughafen München → Augsburg Hbf, 15.12.2026",
      url: "https://efa.mvv-muenchen.de/ng/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A09178%3A3240&type_destination=any&name_destination=de%3A09761%3A100&itdDate=20261215&itdTime=2300&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "DB-Aushang Abfahrt München Flughafen Terminal (Abgleich)",
      url: "https://www.bahnhof.de/downloads/schedule/Regeltafel_1822.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Deutsche Bahn, Presseinformation vom 07.12.2026: S-Bahn München, Fahrplan 2027",
      url: "https://www.deutschebahn.com/de/presse/presse-regional/pr-muenchen-de/aktuell/presseinformationen/Fahrplanwechsel-Das-bringt-2027-fuer-Fahrgaeste-der-S-Bahn-Muenchen--14108786",
      accessed: "2026-12-12",
    },
    {
      id: "S8",
      title: "Lufthansa Express Bus, Fahrplan",
      url: "https://www.airportbus-muenchen.de/de",
      accessed: "2026-12-12",
    },
    {
      id: "S9",
      title: "Taxitarifordnung München (Fassung nach Änderung vom 19.05.2026)",
      url: "https://stadt.muenchen.de/rathaus/stadtrecht/vorschrift/410/version8/0.html",
      accessed: "2026-12-12",
    },
    {
      id: "S10",
      title: "Taxitarifordnung Landkreis Freising vom 05.06.2026",
      url: "https://www.kreis-freising.de/fileadmin/user_upload/Aemter/Strassenverkehrsamt/Strassenverkehrsrecht/PBefG/2026-06-10_FSTTO_final.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S11",
      title: "Flughafen München, Taxi-Servicepoint und Taxistände",
      url: "https://www.munich-airport.de/taxi-service-point-807041",
      accessed: "2026-12-12",
    },
    {
      id: "S12",
      title: "Stadt München, Taxi-Anbieter und Telefonnummern",
      url: "https://www.muenchen.de/verkehr/taxi-muenchen-anbieter-preise-telefonnummer-standplaetze",
      accessed: "2026-12-12",
    },
  ],
};

export default muenchen;
