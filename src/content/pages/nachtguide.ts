import type { NightGuideContent } from "../types";

/**
 * /ratgeber/nachts-gelandet-kein-anschluss. The airport table is generated
 * from the night blocks of the airport content files (src/content/airports/*):
 * one row per airport with its main route, "wird geprüft" where a fact needs
 * a recheck. The prose below names only verified, non-recheck facts
 * (verified-facts.json: FRA:frankfurt, HAJ:hannover, BER:berlin without a
 * night gap; NUE:nuernberg N12 on weekend nights; MUC, NUE and STR tariffs
 * without night surcharge).
 *
 * Status: ready. All 13 airport files exist and rows[0] of every airport is
 * its main city (checked 12.12.2026); rows with a recheck show "wird geprüft"
 * (content-strategy §3.1). Set back to "draft" to take the guide offline.
 * Title, description and h1 name no airport count: not every airport has
 * verified times yet (live audit F22), so "an allen 13 Flughäfen" would
 * promise more than the table shows.
 */
const nightGuide: NightGuideContent = {
  status: "ready",
  updated: "2026-12-17",
  datePublished: "2026-12-12",
  seo: {
    title: "Nachts gelandet, keine Bahn mehr: letzte Abfahrten am Flughafen",
    description:
      "Letzte und erste Bahn an deutschen Flughäfen, mit Stand und Quelle. Was du tun kannst, wenn du nach Mitternacht landest und keine Bahn mehr fährt.",
    h1: "Nachts gelandet, keine Bahn mehr: letzte Abfahrten an deutschen Flughäfen",
  },
  intro: [
    "Die Tabelle listet {airports_count} Flughäfen. Wo wir die Zeiten geprüft haben, stehen dort die letzte und die erste Verbindung in die Stadt, mit Stand und Quelle. Wo die Bahn die ganze Nacht fährt, steht das dort auch. Wo wir den neuen Fahrplan noch prüfen, steht „wird geprüft“.",
  ],
  before: [
    {
      id: "vor-dem-abflug",
      heading: "Vor dem Abflug",
      paragraphs: [
        "Schau nach, wann die letzte Verbindung ab deinem Zielflughafen fährt, und rechne die Zeit bis zum Ausgang mit Gepäck großzügig ein. Landest du knapp davor oder danach, leg eine Fahrt auf TaxiTeilen an, solange du noch am Abflughafen sitzt. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
        "Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
      ],
    },
    {
      id: "wochentage",
      heading: "Unter der Woche ist die Lücke oft länger",
      paragraphs: [
        "An mehreren Flughäfen fahren Nachtbusse nur in den Nächten auf Samstag und Sonntag. In Nürnberg zum Beispiel fährt der Nachtbus N12 nach der letzten U2 nur am Wochenende und vor Feiertagen zum Hauptbahnhof; in den Nächten von Montag bis Donnerstag fährt nach der letzten U2 weder U-Bahn noch N12 zum Hauptbahnhof. Schau deshalb auf den Wochentag deiner Landung.",
      ],
    },
  ],
  after: [
    {
      id: "nach-der-landung",
      heading: "Nach der Landung",
      paragraphs: [
        "Wo die Taxistände sind und welche Taxizentralen wir für jede Strecke empfehlen, steht auf jeder Flughafen- und Streckenseite. Bei einer geteilten Fahrt ruft der Initiator die Zentrale an, sobald alle gelandet sind; im Gruppenchat stimmt ihr euch ab.",
      ],
    },
    {
      id: "ohne-luecke",
      heading: "Wo die Bahn die ganze Nacht fährt",
      paragraphs: [
        "In Frankfurt fährt die S8 jede Nacht zum Hauptbahnhof, in Hannover die S5, und vom BER kommst du mit Bahn und Nachtbus durchgehend nach Berlin. Dort brauchst du nachts kein Taxi, um in die Stadt zu kommen.",
        "Ein geteiltes Taxi lohnt sich dort trotzdem, wenn du viel Gepäck hast, zu einer Adresse abseits der Bahn willst oder nach einem langen Flug nicht umsteigen möchtest.",
      ],
    },
    {
      id: "nachtzuschlag",
      heading: "Ist das Taxi nachts teurer?",
      paragraphs: [
        "Das regelt jede Stadt in ihrem Taxitarif. In München, Nürnberg und Stuttgart sehen die Tarife keinen Nachtzuschlag vor. Bei TaxiTeilen gilt nachts dieselbe Regel wie tagsüber: Alle teilen den echten Preis laut Beleg zu gleichen Teilen.",
      ],
    },
  ],
  sources: [
    {
      id: "S1",
      title: "VGN-Fahrplan Nachtbus N12, gültig ab 13.12.2026",
      url: "https://www.vgn.de/ib/site/publication/ttb/vgn:16Y12:H:j27:1-1796959638.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S2",
      title: "RMV, Nachtverkehr Frankfurt/Rhein-Main",
      url: "https://www.rmv.de/c/en/timetables/networks/night-travel/night-travel-frankfurtrheinmain",
      accessed: "2026-12-12",
    },
    {
      id: "S3",
      title: "Hannover Airport, Anreise",
      url: "https://www.hannover-airport.de/verkehrsanbindung/anreise/",
      accessed: "2026-12-12",
    },
    {
      id: "S4",
      title: "BER, Anreise mit öffentlichen Verkehrsmitteln",
      url: "https://ber.berlin-airport.de/en/getting-here/public-transport.html",
      accessed: "2026-12-12",
    },
    {
      id: "S5",
      title: "Taxitarifordnung München (Fassung nach Änderung vom 19.05.2026)",
      url: "https://stadt.muenchen.de/rathaus/stadtrecht/vorschrift/410/version8/0.html",
      accessed: "2026-12-12",
    },
    {
      id: "S6",
      title: "Taxitarifordnung Nürnberg (84. Nachtrag)",
      url: "https://www.nuernberg.de/imperia/md/zentral/dokumente/stadtrecht/320_801.pdf",
      accessed: "2026-12-12",
    },
    {
      id: "S7",
      title: "Landeshauptstadt Stuttgart, Rechtsverordnung 1/15 über Beförderungsentgelte im Taxenverkehr (01.10.2022)",
      url: "https://www.stuttgart.de/medien/ibs/1-15.pdf",
      accessed: "2026-12-12",
    },
  ],
};

export default nightGuide;
