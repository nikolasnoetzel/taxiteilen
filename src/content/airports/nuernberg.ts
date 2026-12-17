import type { AirportContent } from "../types";

/**
 * Flughafen Nürnberg. Facts: verified-facts.json → NUE (Stand 12.12.2026):
 * U2, N12 and bus 30 from the VGN timetables valid from 13.12.2026, the
 * airport's "Rund um die Uhr" taxi statement and the Nürnberg tariff
 * (84. Nachtrag). Wording: "letzte U-Bahn", never "letzte S-Bahn".
 *
 * Price basis (product_price_checks NUE:nuernberg): Richtwert of the
 * Congress- und Tourismus-Zentrale (ca. 28 €), abgerundet; NUE:erlangen from
 * the Nürnberg/Erlangen tariff. No owner decision pending.
 */
const nuernberg: AirportContent = {
  kind: "airport",
  airportSlug: "nuernberg",
  hubCode: "NUE",
  stand: "2026-12-12",
  ownerDecisionPending: false,
  seo: {
    title: "Taxi Flughafen Nürnberg: Preise, Nachtbus, letzte U-Bahn",
    description:
      "Taxi vom Flughafen Nürnberg in die Stadt: Richtpreis {richtpreis_from_hub} bei TaxiTeilen, zu viert heute {p4_today_from_hub}, ca. {p4_expected_from_hub} pro Person. Letzte U2 um {fact:letzte-u2}, am Wochenende Nachtbus N12.",
    h1: "Taxi vom Flughafen Nürnberg: Preise, letzte U-Bahn und Taxi teilen",
    primaryQueries: [
      "taxi nürnberg flughafen preise",
      "taxi flughafen nürnberg hauptbahnhof",
      "nachtbus flughafen nürnberg",
      "letzte u bahn flughafen nürnberg",
    ],
  },
  intro: [
    "Ein Taxi vom Flughafen Nürnberg in die Stadt hat bei TaxiTeilen einen Richtpreis von {richtpreis_from_hub} für das ganze Taxi; zu viert zahlst du heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} inklusive Servicegebühr, abgerechnet nach dem Beleg. Die U2 fährt jede Nacht zuletzt um {fact:letzte-u2} zum Hauptbahnhof, danach fährt nur in den Nächten auf Samstag, Sonntag und vor Feiertagen der Nachtbus N12. Taxis stehen laut Flughafen rund um die Uhr bereit.",
  ],
  facts: [
    {
      id: "richtwert",
      label: "Richtwert Taxi Flughafen → Stadt",
      value: "ca. 28 €",
      note: "Angabe der Congress- und Tourismus-Zentrale Nürnberg",
      stand: "2026-12-12",
      sourceIds: ["S6"],
      needsRecheck: false,
    },
    {
      id: "taxis-24h",
      label: "Taxis am Flughafen",
      value: "rund um die Uhr",
      note: "„Rund um die Uhr stehen am Flughafen Nürnberg Taxen für Sie bereit.“",
      stand: "2026-12-12",
      sourceIds: ["S1"],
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
  ],
  taxiCost: {
    heading: "Was ein Taxi am Flughafen Nürnberg kostet",
    paragraphs: [
      "Am Stand fährt das Taxi nach der Nürnberger Taxitarifordnung: {fact:tarif}. Einen Nachtzuschlag gibt es nicht. Zuschläge fallen nur für größere Gruppen und besondere Fahrzeuge an: {fact:zuschlaege}.",
      "Bei bestellten Fahrten darf ein Festpreis laut Tarifordnung {fact:festpreis-korridor} liegen. Der Tarif gilt im ganzen Pflichtfahrgebiet, also auch für Fahrten nach Fürth, Erlangen und Schwabach.",
      "Die Congress- und Tourismus-Zentrale Nürnberg nennt für ein Taxi vom Flughafen in die Stadt {fact:richtwert}. Der Richtpreis von TaxiTeilen liegt bei {richtpreis_from_hub} für das ganze Taxi, abgeleitet aus diesem Richtwert. Nach Erlangen nennen wir {erlangen.richtpreis_from_hub}, berechnet nach dem Tarif. Abgerechnet wird der Betrag laut Beleg.",
    ],
    facts: [
      {
        id: "tarif",
        label: "Taxitarifordnung Nürnberg",
        value: "Mindestfahrpreis 4,90 €; erster Kilometer 5,10 €, Kilometer 2 bis 5 je 2,70 €, danach 2,20 € pro Kilometer; Wartezeit 40 € pro Stunde",
        note: "kein Nachtzuschlag; zuletzt geändert am 12.05.2026",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
      {
        id: "zuschlaege",
        label: "Zuschläge",
        value: "3 € ab fünf Personen oder für einen Kombi, 10 € ab sieben Personen oder für ein Rollstuhlfahrzeug",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
      {
        id: "festpreis-korridor",
        label: "Festpreis bei bestellten Fahrten",
        value: "bis zu 25 % über dem Taxameterpreis",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
      {
        id: "pflichtfahrgebiet",
        label: "Pflichtfahrgebiet",
        value: "Nürnberg, Fürth, Erlangen, Schwabach und Teile von acht Landkreisen",
        stand: "2026-12-12",
        sourceIds: ["S5"],
        needsRecheck: false,
      },
    ],
  },
  night: {
    heading: "Letzte U-Bahn und Nachtbus ab Flughafen Nürnberg",
    hasHardNightGap: true,
    paragraphs: [
      "Die U2 fährt jede Nacht zuletzt um {fact:letzte-u2} zum Hauptbahnhof. Die erste U2 am Morgen fährt um {fact:erste-u2}.",
      "In den Nächten auf Samstag und Sonntag, vor Feiertagen und in einigen weiteren Nächten fährt der Nachtbus N12 vom Flughafen zum Hauptbahnhof, um {fact:n12}. In den Nächten von Montag bis Donnerstag fährt nach der letzten U2 weder U-Bahn noch N12 zum Hauptbahnhof.",
      "Nach Erlangen fährt der Bus 30, zuletzt jeden Tag um {fact:letzter-bus30}.",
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
        note: "Nächte auf Samstag und Sonntag, vor Feiertagen und in weiteren Sondernächten; an Hauptbahnhof 26 Minuten später",
        stand: "2026-12-12",
        sourceIds: ["S3"],
        needsRecheck: false,
      },
      {
        id: "letzter-bus30",
        label: "Letzter Bus 30 nach Erlangen",
        value: "0:08 Uhr",
        note: "täglich; an Erlangen Hbf 0:37 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    rows: [
      {
        destination: "Nürnberg Hbf",
        last: "U2 um 0:55 Uhr, an 1:08 Uhr (jede Nacht); Nächte auf Sa, So und vor Feiertagen danach N12 um 1:28, 2:28, 3:28 und 4:28 Uhr",
        first: "U2 um 4:42 Uhr (Mo bis Fr), 4:56 Uhr (Sa, So, Feiertag)",
        gap: "Nächte Mo bis Do ca. 0:55 bis 4:42 Uhr",
        stand: "2026-12-12",
        sourceIds: ["S2", "S3"],
        needsRecheck: false,
      },
      {
        destination: "Erlangen Hbf",
        last: "Bus 30 um 0:08 Uhr, an 0:37 Uhr (täglich)",
        first: "Bus 30 um 4:05 Uhr (Mo bis Fr, bis Erlangen Arcaden), 5:28 Uhr (Sa), 6:08 Uhr (So, Feiertag)",
        gap: "werktags ca. 0:10 bis 4:05 Uhr, am Wochenende länger",
        stand: "2026-12-12",
        sourceIds: ["S4"],
        needsRecheck: false,
      },
    ],
    notes: [
      "Die Zeiten der Linie 30 stammen aus einer dichten Fahrplantabelle und können um eine Minute abweichen.",
    ],
    timetableBasis: "Fahrplan ab 13.12.2026 (VGN-Fahrpläne U2, N12 und Bus 30)",
    stand: "2026-12-12",
    sourceIds: ["S1", "S2", "S3", "S4"],
    needsRecheck: false,
  },
  waysIntoTown: {
    heading: "Vom Flughafen Nürnberg in die Stadt: U2, Bus, Taxi",
    rows: [
      {
        mode: "U2",
        travelTime: "12 Minuten bis Hauptbahnhof",
        night: "zuletzt {fact:letzte-u2}, erste {fact:erste-u2}",
        sourceIds: ["S1", "S2"],
      },
      {
        mode: "Nachtbus N12",
        travelTime: "26 Minuten bis Hauptbahnhof",
        night: "nur Nächte auf Sa, So und vor Feiertagen: {fact:n12}",
        sourceIds: ["S3"],
      },
      {
        mode: "Bus 30 nach Erlangen",
        travelTime: "etwa 30 Minuten bis Erlangen Hbf",
        night: "zuletzt {fact:letzter-bus30}",
        sourceIds: ["S4"],
      },
      {
        mode: "Taxi",
        travelTime: "je nach Verkehr",
        night: "rund um die Uhr am Flughafen; Taxameter nach Nürnberger Tarif, kein Nachtzuschlag",
        sourceIds: ["S1", "S5"],
      },
      {
        mode: "Taxi teilen mit TaxiTeilen",
        travelTime: "wie Taxi",
        night: "Richtpreis {richtpreis_from_hub} in die Stadt, abgerechnet wird der Beleg",
      },
    ],
    paragraphs: [
      "Laut Flughafen verbinden die Buslinien 30, 33 und N12 den Flughafen mit Erlangen, Fürth und Nürnberg. Ob nachts über eine Fahrdienst-App ein Wagen frei ist, siehst du erst nach der Landung.",
    ],
  },
  meetingPoint: {
    heading: "Wo ihr euch trefft",
    paragraphs: [
      "Am Flughafen Nürnberg stehen laut Flughafen rund um die Uhr Taxen bereit. Den genauen Treffpunkt legt der Initiator in der Fahrt fest, am einfachsten am Taxistand.",
      "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
    ],
    sourceIds: ["S1"],
  },
  localTips: [
    "Bis zur letzten U2 bist du in 12 Minuten am Hauptbahnhof. Das geteilte Taxi lohnt sich in den Nächten unter der Woche nach {fact:letzte-u2}, mit viel Gepäck oder für eine Adresse abseits der U-Bahn.",
    "Für Fürth, Erlangen und Schwabach gilt derselbe Nürnberger Tarif, weil sie im Pflichtfahrgebiet liegen.",
  ],
  faq: [
    {
      q: "Was kostet ein Taxi vom Flughafen Nürnberg in die Stadt?",
      a: "Die Congress- und Tourismus-Zentrale Nürnberg nennt {fact:richtwert}. Bei TaxiTeilen liegt der Richtpreis bei {richtpreis_from_hub} für das ganze Taxi, zu viert heute {p4_today_from_hub}, ca. {p4_expected_from_hub} pro Person.",
      sourceIds: ["S6"],
    },
    {
      q: "Wann fährt die letzte U-Bahn vom Flughafen Nürnberg?",
      a: "Die letzte U2 fährt jede Nacht um {fact:letzte-u2} und ist um 1:08 Uhr am Hauptbahnhof. Die erste fährt um {fact:erste-u2}. Stand: {stand}, Fahrplan ab 13.12.2026.",
      sourceIds: ["S2"],
    },
    {
      q: "Gibt es einen Nachtbus vom Flughafen Nürnberg?",
      a: "Ja, den N12, aber nur in den Nächten auf Samstag und Sonntag, vor Feiertagen und in einigen Sondernächten. Er fährt um {fact:n12} zum Hauptbahnhof.",
      sourceIds: ["S3"],
    },
    {
      q: "Gibt es nachts Taxis am Flughafen Nürnberg?",
      a: "Ja. Laut Flughafen stehen rund um die Uhr Taxen bereit. Einen Nachtzuschlag kennt der Nürnberger Tarif nicht.",
      sourceIds: ["S1", "S5"],
    },
    {
      q: "Was kostet ein Taxi vom Flughafen Nürnberg nach Erlangen?",
      a: "Bei TaxiTeilen liegt der Richtpreis bei {erlangen.richtpreis_from_hub} für das ganze Taxi, berechnet nach dem Nürnberger Tarif; zu viert zahlst du heute {erlangen.p4_today_from_hub}, voraussichtlich {erlangen.p4_expected_from_hub}.",
      sourceIds: ["S5"],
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
      title: "VGN-Fahrplan Bus 30, gültig ab 13.12.2026",
      url: "https://www.vgn.de/ib/site/publication/ttb/vgn:13030:H:j27:1-1796959402.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Taxitarifordnung Nürnberg (84. Nachtrag)",
      url: "https://www.nuernberg.de/imperia/md/zentral/dokumente/stadtrecht/320_801.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Congress- und Tourismus-Zentrale Nürnberg, Anreise mit dem Flugzeug",
      url: "https://tourismus.nuernberg.de/en/information/arrival-/-public-transport/by-plane/",
      accessed: "2026-12-12",
    },
  ],
};

export default nuernberg;
