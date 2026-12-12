import type { NightGuideContent } from "../types";

/**
 * /ratgeber/nachts-gelandet-kein-anschluss. The airport table is generated
 * from the night blocks of the airport content files (src/content/airports/*):
 * one row per airport with its main route, "wird geprüft" where a fact needs
 * a recheck. Draft until all 13 airports have content.
 */
const nightGuide: NightGuideContent = {
  status: "draft",
  updated: "2026-12-12",
  datePublished: "2026-12-12",
  seo: {
    title: "Nachts gelandet, keine Bahn mehr: letzte Abfahrten an {airports_count} Flughäfen",
    description:
      "Letzte und erste Bahn an {airports_count} deutschen Flughäfen, mit Stand und Quelle. Was du tun kannst, wenn du nach Mitternacht landest.",
    h1: "Nachts gelandet, keine Bahn mehr: letzte Abfahrten an {airports_count} Flughäfen",
  },
  intro: [
    "Die Tabelle zeigt für jeden Flughafen die letzte und die erste Verbindung in die Stadt. Fährt die Bahn die ganze Nacht, steht das dort auch.",
  ],
  before: [
    {
      id: "vor-dem-abflug",
      heading: "Vor dem Abflug",
      paragraphs: [
        "Schau nach, wann die letzte Bahn ab deinem Zielflughafen fährt, und plan die Zeit bis zum Ausgang mit Gepäck ein. Landest du knapp davor oder danach, leg eine Fahrt auf TaxiTeilen an, solange du noch am Abflughafen sitzt. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
      ],
    },
  ],
  after: [
    {
      id: "nach-der-landung",
      heading: "Nach der Landung",
      paragraphs: [
        "Wo die Taxistände sind und welche Taxizentralen wir empfehlen, steht auf jeder Flughafen- und Streckenseite.",
      ],
    },
  ],
  sources: [],
};

export default nightGuide;
