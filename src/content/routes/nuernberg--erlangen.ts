import type { RouteContent } from "../types";

/**
 * Flughafen Nürnberg ↔ Erlangen. Facts: verified-facts.json → NUE:erlangen
 * (needs_recheck false, VGN bus 30 timetable from 13.12.2026, read from a
 * dense table, ±1 min). Price basis: product_price_checks NUE:erlangen
 * (Nürnberg tariff = new Erlangen tariff, in force 21.12.2026, abgerundet).
 */
const route: RouteContent = {
  kind: "route",
  routeKey: "NUE:erlangen",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Nürnberg ↔ Erlangen: zu viert {p4_today_span} p. P.",
    description:
      "Flughafen Nürnberg nach Erlangen im geteilten Taxi: Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Mitfahrer. Letzter Bus 30 um {fact:letzter-bus30}.",
    h1: "Taxi teilen: Flughafen Nürnberg ↔ Erlangen",
    primaryQueries: ["taxi flughafen nürnberg nach erlangen", "taxi erlangen nürnberg flughafen preis"],
  },
  intro: [
    "Für die Taxifahrt vom Flughafen Nürnberg nach Erlangen nennt TaxiTeilen einen Richtpreis von {richtpreis_from_hub}, für {distance_km} Kilometer und etwa {duration_min} Minuten. Zu viert zahlst du heute {p4_today_from_hub} inklusive Servicegebühr und Puffer, am Ende voraussichtlich {p4_expected_from_hub}. Mit dem Bus 30 kommst du nur bis kurz nach Mitternacht nach Erlangen: Der letzte fährt jeden Tag um {fact:letzter-bus30}.",
  ],
  facts: [
    {
      id: "preisbasis",
      label: "Grundlage des Richtpreises",
      value: "Taxitarif Nürnberg, gleiche Sätze wie der neue Erlanger Tarif, abgerundet",
      stand: "2026-12-12",
      sourceIds: ["S2", "S3"],
      needsRecheck: false,
    },
    {
      id: "tarif-erlangen",
      label: "Taxitarifordnung Erlangen",
      value: "dieselben Sätze wie in Nürnberg",
      note: "Fassung vom 26.11.2026, in Kraft ab 21.12.2026",
      stand: "2026-12-12",
      sourceIds: ["S3"],
      needsRecheck: false,
    },
    {
      id: "pflichtfahrgebiet",
      label: "Pflichtfahrgebiet des Nürnberger Tarifs",
      value: "Nürnberg, Fürth, Erlangen, Schwabach und Teile von acht Landkreisen",
      stand: "2026-12-12",
      sourceIds: ["S2"],
      needsRecheck: false,
    },
  ],
  fromHub: {
    heading: "Vom Flughafen nach Erlangen: Bus 30 und die Nacht danach",
    hasHardNightGap: true,
    paragraphs: [
      "Der Bus 30 fährt vom Flughafen nach Erlangen, zuletzt jeden Tag um {fact:letzter-bus30}. Danach fährt er erst am Morgen wieder: montags bis freitags um {fact:erster-bus30}, am Wochenende später.",
      "Landest du nach Mitternacht, bleibt bis zum Morgen das Taxi. Laut Flughafen stehen rund um die Uhr Taxen bereit. Verbindungen über den Nürnberger Hauptbahnhof haben wir für diese Seite nicht geprüft.",
    ],
    facts: [
      {
        id: "letzter-bus30",
        label: "Letzter Bus 30 nach Erlangen",
        value: "0:08 Uhr",
        note: "täglich; an Erlangen Hbf 0:37 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
      {
        id: "erster-bus30",
        label: "Erster Bus 30 am Morgen",
        value: "4:05 Uhr",
        note: "Montag bis Freitag, fährt bis Erlangen Arcaden; samstags 5:28 Uhr, sonntags und an Feiertagen 6:08 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Erlangen Hbf",
        last: "Bus 30 um 0:08 Uhr, an 0:37 Uhr (täglich)",
        first: "Bus 30 um 4:05 Uhr (Mo bis Fr), 5:28 Uhr (Sa), 6:08 Uhr (So, Feiertag)",
        gap: "werktags ca. 0:10 bis 4:05 Uhr, am Wochenende länger",
        stand: "2026-12-12",
        sourceIds: ["S1"],
        needsRecheck: false,
      },
    ],
    notes: ["Die Zeiten stammen aus einer dichten Fahrplantabelle und können um eine Minute abweichen."],
    timetableBasis: "Fahrplan ab 13.12.2026 (VGN-Fahrplan Bus 30)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S4"],
    needsRecheck: false,
  },
  taxiContext: {
    heading: "Was ein Taxi nach Erlangen kostet",
    paragraphs: [
      "Erlangen liegt im Pflichtfahrgebiet des Nürnberger Taxitarifs. Vom Flughafen fährt das Taxi also nach Taxameter: {fact:tarif}. Einen Nachtzuschlag gibt es nicht. Die neue Erlanger Taxitarifordnung, die ab 21.12.2026 gilt, hat dieselben Sätze.",
      "Den Richtpreis von TaxiTeilen haben wir nach diesem Tarif berechnet. Er gilt in beide Richtungen, abgerechnet wird der Beleg; für die Fahrt zum Flughafen bestellt der Initiator bei der Erlanger Zentrale, die bei den Taxizentralen zuerst steht.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Taxitarifordnung Nürnberg",
        value: "Mindestfahrpreis 4,90 €; erster Kilometer 5,10 €, Kilometer 2 bis 5 je 2,70 €, danach 2,20 € pro Kilometer; Wartezeit 40 € pro Stunde",
        note: "kein Nachtzuschlag",
        stand: "2026-12-12",
        sourceIds: ["S2"],
        needsRecheck: false,
      },
    ],
    sourceIds: ["S2", "S3"],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen legt der Initiator den Treffpunkt in der Fahrt fest, am einfachsten am Taxistand. Für die Fahrt zum Flughafen gibt er den Abholort in Erlangen an, zum Beispiel am Hauptbahnhof oder an einer Adresse, auf die ihr euch im Gruppenchat einigt.",
    ],
    sourceIds: ["S4"],
  },
  localTips: [
    "Für einen frühen Flug: Die Strecke gilt auch von Erlangen zum Flughafen, zum selben Richtpreis. Leg die Fahrt am Vorabend an, dann bleibt Zeit, bis sich jemand dazubucht.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Nürnberg nach Erlangen?",
      a: "Bei TaxiTeilen gilt ein Richtpreis von {richtpreis_from_hub}, berechnet nach dem Nürnberger Tarif. Zu viert zahlst du heute {p4_today_from_hub} und am Ende voraussichtlich {p4_expected_from_hub}, zu zweit voraussichtlich {p2_expected_from_hub}.",
      sourceIds: ["S2"],
    },
    {
      q: "Wann fährt der letzte Bus vom Flughafen Nürnberg nach Erlangen?",
      a: "Der Bus 30 fährt jeden Tag zuletzt um {fact:letzter-bus30} und ist um 0:37 Uhr am Erlanger Hauptbahnhof. Der erste fährt montags bis freitags um {fact:erster-bus30}. Stand: {stand}.",
      sourceIds: ["S1"],
    },
    {
      q: "Was kostet die Fahrt von Erlangen zum Flughafen?",
      a: "Derselbe Richtpreis von {richtpreis_to_hub}; die Strecke gilt in beide Richtungen. Der Initiator bestellt das Taxi bei der Erlanger Zentrale.",
    },
    {
      q: "Gilt in Erlangen ein anderer Taxitarif als in Nürnberg?",
      a: "Ab 21.12.2026 gilt in Erlangen eine neue Taxitarifordnung mit denselben Sätzen wie in Nürnberg. Erlangen liegt außerdem im Pflichtfahrgebiet des Nürnberger Tarifs.",
      sourceIds: ["S2", "S3"],
    },
  ],
  doNotClaim: ["bis zu 75"],
  sources: [
    {
      id: "S1",
      title: "VGN-Fahrplan Bus 30, gültig ab 13.12.2026",
      url: "https://www.vgn.de/ib/site/publication/ttb/vgn:13030:H:j27:1-1796959402.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "Taxitarifordnung Nürnberg (84. Nachtrag)",
      url: "https://www.nuernberg.de/imperia/md/zentral/dokumente/stadtrecht/320_801.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Taxitarifordnung Erlangen, Fassung vom 26.11.2026",
      url: "https://erlangen.de/uwao-api/faila/files/bypath/Dokumente/Stadtrecht/220_10_taxitarifordnung.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "Flughafen Nürnberg, Anreise (Buslinien, Taxi)",
      url: "https://www.airport-nuernberg.de/de/anreise",
      accessed: "2026-12-12",
    },
  ],
};

export default route;
