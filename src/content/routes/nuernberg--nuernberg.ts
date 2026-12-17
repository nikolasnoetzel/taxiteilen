import type { RouteContent } from "../types";

/**
 * Flughafen Nürnberg ↔ Nürnberg. Facts: verified-facts.json → NUE:nuernberg
 * (needs_recheck false, VGN timetables from 13.12.2026). Short route with a
 * fast U2: the page says so and pitches nights Mo–Do, luggage and addresses
 * off the U-Bahn. Price basis: product_price_checks NUE:nuernberg (Richtwert
 * Congress- und Tourismus-Zentrale, ca. 28 €, abgerundet; confirmed by the
 * Taxi-Zentrale Nürnberg price page).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "NUE:nuernberg",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Nürnberg ↔ Hauptbahnhof: zu viert {p4_today_span} p. P.",
    description:
      "Flughafen Nürnberg in die Stadt im geteilten Taxi: Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Letzte U2 um {fact:letzte-u2}, am Wochenende N12.",
    h1: "Taxi teilen: Flughafen Nürnberg ↔ Nürnberg",
    primaryQueries: ["taxi flughafen nürnberg hauptbahnhof", "taxi nürnberg flughafen preise"],
  },
  intro: [
    "Für die Taxifahrt vom Flughafen Nürnberg in die Stadt nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Zu viert zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer, am Ende voraussichtlich {p4_expected_from_hub}. Die letzte U2 zum Hauptbahnhof fährt jede Nacht um {fact:letzte-u2}; danach fährt nur in den Nächten auf Samstag, Sonntag und vor Feiertagen der Nachtbus N12.",
  ],
  facts: [
    {
      id: "richtwert",
      label: "Richtwert Taxi Flughafen → Stadt",
      value: "ca. 28 €",
      note: "Angabe der Congress- und Tourismus-Zentrale Nürnberg",
      stand: "2026-12-12",
      sourceIds: ["S5"],
      needsRecheck: false,
    },
    {
      id: "u2",
      label: "U2 zum Hauptbahnhof",
      value: "12 Minuten",
      note: "Angabe des Flughafens",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
    {
      id: "taxis-24h",
      label: "Taxis am Flughafen",
      value: "rund um die Uhr",
      stand: "2026-12-12",
      sourceIds: ["S1"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Nachts vom Flughafen in die Stadt: letzte U2 und N12",
    hasHardNightGap: true,
    paragraphs: [
      "Die U2 fährt jede Nacht zuletzt um {fact:letzte-u2} und ist um 1:08 Uhr am Hauptbahnhof. In den Nächten von Montag bis Donnerstag fährt danach weder U-Bahn noch Nachtbus zum Hauptbahnhof, bis um {fact:erste-u2} die erste U2 fährt.",
      "In den Nächten auf Samstag und Sonntag und vor Feiertagen fährt der Nachtbus N12 um {fact:n12}. Er braucht bis zum Hauptbahnhof 26 Minuten.",
      "Landest du unter der Woche nach der letzten U2, nimmst du das Taxi. Laut Flughafen stehen rund um die Uhr Taxen bereit; geteilt zahlst du zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub}.",
    ],
    facts: [
      {
        id: "letzte-u2",
        label: "Letzte U2 zum Hauptbahnhof",
        value: "0:55 Uhr",
        note: "jede Nacht; an Hauptbahnhof 1:08 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "erste-u2",
        label: "Erste U2 am Morgen",
        value: "4:42 Uhr",
        note: "Montag bis Freitag; samstags, sonntags und an Feiertagen 4:56 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
      {
        id: "n12",
        label: "Nachtbus N12 zum Hauptbahnhof",
        value: "1:28, 2:28, 3:28 und 4:28 Uhr",
        note: "Nächte auf Samstag und Sonntag, vor Feiertagen und in weiteren Sondernächten",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (VGN-Fahrpläne U2 und N12)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi vom Flughafen in die Stadt kostet",
    paragraphs: [
      "Am Stand fährt das Taxi nach der Nürnberger Taxitarifordnung: {fact:tarif}. Einen Nachtzuschlag gibt es nicht; Zuschläge fallen nur für größere Gruppen und besondere Fahrzeuge an.",
      "Den Richtpreis von TaxiTeilen haben wir aus dem Richtwert der Congress- und Tourismus-Zentrale abgeleitet. Die Taxi-Zentrale Nürnberg nennt auf ihrer Preisseite eine ähnliche Größenordnung.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Taxitarifordnung Nürnberg",
        value: "Mindestfahrpreis 4,90 €; erster Kilometer 5,10 €, Kilometer 2 bis 5 je 2,70 €, danach 2,20 € pro Kilometer; Wartezeit 40 € pro Stunde",
        note: "kein Nachtzuschlag; zuletzt geändert am 12.05.2026",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
      {
        id: "zuschlaege",
        label: "Zuschläge",
        value: "3 € ab fünf Personen oder für einen Kombi, 10 € ab sieben Personen oder für ein Rollstuhlfahrzeug",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S4", "S5", "S6"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Den Treffpunkt legt der Initiator in der Fahrt fest, am einfachsten am Taxistand des Flughafens. Wer seine Flugnummer einträgt, zeigt den anderen, wann er landet.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Bis zur letzten U2 bist du in 12 Minuten am Hauptbahnhof. Für eine Adresse abseits der U-Bahn, mit viel Gepäck oder unter der Woche nach Mitternacht ist das geteilte Taxi der direkte Weg.",
    "Der Richtpreis ist für die Fahrt in die Innenstadt gerechnet. Andere Adressen sprecht ihr vor der Fahrt im Gruppenchat ab.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Nürnberg zum Hauptbahnhof?",
      a: "Die Congress- und Tourismus-Zentrale Nürnberg nennt {fact:richtwert} für ein Taxi in die Stadt. Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_from_hub} für das ganze Taxi; zu viert zahlst du heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub}.",
      sourceIds: ["S5"],
    },
    {
      q: "Wann fährt die letzte U2 vom Flughafen?",
      a: "Jede Nacht um {fact:letzte-u2}, an Hauptbahnhof 1:08 Uhr. Die erste U2 fährt um {fact:erste-u2}. Stand: {stand}.",
      sourceIds: ["S2"],
    },
    {
      q: "Was zahlt jeder, wenn wir zu dritt fahren?",
      a: "Bietet der Initiator drei Plätze an, zahlst du heute {p3_today_from_hub}, voraussichtlich {p3_expected_from_hub} inklusive {fee_percent} Servicegebühr. Der Initiator trägt einen Platz wie jeder andere; zeigt der Taxameter mehr als {cap_from_hub}, teilen sich alle den Mehrbetrag.",
    },
    {
      q: "Gibt es nachts einen Zuschlag im Nürnberger Taxi?",
      a: "Nein, die Taxitarifordnung kennt keinen Nachtzuschlag. Zuschläge gibt es nur für größere Gruppen und besondere Fahrzeuge: {fact:zuschlaege}.",
      sourceIds: ["S4"],
    },
  ],
  doNotClaim: ["Am Flughafen Nürnberg gibt es nachts keine Taxis", "letzte S-Bahn", "bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "Flughafen Nürnberg, Anreise (U2, Buslinien, Taxi)",
      url: "https://www.airport-nuernberg.de/de/anreise",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "VGN-Fahrplan U2, gültig ab 13.12.2026",
      url: "https://www.vgn.de/ib/site/publication/ttb/vgn:11002:H:j27:1-1796959704.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "VGN-Fahrplan Nachtbus N12, gültig ab 13.12.2026",
      url: "https://www.vgn.de/ib/site/publication/ttb/vgn:16Y12:H:j27:1-1796959638.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Taxitarifordnung Nürnberg (84. Nachtrag)",
      url: "https://www.nuernberg.de/imperia/md/zentral/dokumente/stadtrecht/320_801.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Congress- und Tourismus-Zentrale Nürnberg, Anreise mit dem Flugzeug",
      url: "https://tourismus.nuernberg.de/en/information/arrival-/-public-transport/by-plane/",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Taxi-Zentrale Nürnberg, Preise (Tarif gültig ab 01.06.2026)",
      url: "https://www.taxi-nuernberg.de/ihretaxizentrale/unsere-preise",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
