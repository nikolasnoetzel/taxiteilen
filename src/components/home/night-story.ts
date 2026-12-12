/**
 * The night-arrival story on the home page (copy/home.md, "Nachts am
 * Flughafen"). Example route Hamburg Airport ↔ Kiel.
 *
 * Numbers of our product (fixed price, per-person prices, km) are
 * placeholders filled from the route snapshot and src/lib/pricing.ts.
 * Timetable times are facts from facts/verified-facts.json (route HAM:kiel,
 * needs_recheck: false, Stand 12.12.2026) and are printed through {fact:id},
 * so a fact that needs a recheck shows "wird geprüft" instead of a time.
 *
 * No blanket claims ("keine Taxis", "nichts fährt"): excluded_claims in
 * verified-facts.json. App names are never named.
 */
import type { Fact, Source } from "@/content/types";

export const STORY_ROUTE_KEY = "HAM:kiel";
export const STORY_STAND = "2026-12-12";

/** Timetable basis, printed in the small print. */
export const STORY_TIMETABLE_BASIS =
  "Zeiten für die Nacht von Dienstag, 15.12., auf Mittwoch, 16.12.2026 (Fahrplan ab 13.12.2026) und den Kielius-Winterfahrplan November bis Februar";

export const STORY_SOURCES: Source[] = [
  {
    id: "S1",
    url: "https://kielius-onlinebuchung.de/media/Sol/pdf/2026/KIELIUS_Aktualisierung_Winterfahrplan_2026.pdf",
    title: "Kielius Fahrplan, gültig von November bis Februar",
    accessed: "2026-12-12",
  },
  {
    id: "S2",
    url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A02000%3A92053&mode=direct&itdDate=20261215&itdTime=2330&limit=40&useRealtime=0",
    title: "Fahrplanauskunft, Abfahrten Bushaltestelle Hamburg Airport, 15.12.2026",
    accessed: "2026-12-12",
  },
  {
    id: "S3",
    url: "https://efa.vrr.de/vrr/XML_DM_REQUEST?outputFormat=rapidJSON&type_dm=any&name_dm=de%3A02000%3A99651&mode=direct&itdDate=20261215&itdTime=2330&limit=30&useRealtime=0",
    title: "Fahrplanauskunft, Abfahrten S-Bahn Hamburg Airport, Nacht 15./16.12.2026",
    accessed: "2026-12-12",
  },
  {
    id: "S4",
    url: "https://efa.vrr.de/vrr/XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin=de%3A02000%3A99651&type_destination=any&name_destination=de%3A01002%3A49079&itdDate=20261216&itdTime=0300&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&useRealtime=0",
    title: "Fahrplanauskunft, Hamburg Airport nach Kiel Hbf, Morgen 16.12.2026",
    accessed: "2026-12-12",
  },
];

export const STORY_FACTS: Fact[] = [
  {
    id: "kielius-last",
    label: "Letzter Kielius-Bus ab Hamburg Airport",
    value: "23:45 Uhr",
    stand: STORY_STAND,
    sourceIds: ["S1", "S2"],
    needsRecheck: false,
  },
  {
    id: "s1-last",
    label: "Letzte S1 zum Hamburger Hauptbahnhof",
    value: "0:14 Uhr",
    stand: STORY_STAND,
    sourceIds: ["S3"],
    needsRecheck: false,
  },
  {
    id: "rail-first-kiel",
    label: "Früheste Ankunft in Kiel mit der Bahn",
    value: "6:55 Uhr",
    stand: STORY_STAND,
    sourceIds: ["S4"],
    needsRecheck: false,
  },
  {
    id: "kielius-first",
    label: "Nächster Kielius-Bus",
    value: "7:15 Uhr",
    stand: STORY_STAND,
    sourceIds: ["S1"],
    needsRecheck: false,
  },
];

/** The story, paragraph by paragraph. */
export const STORY_PARAGRAPHS: string[] = [
  "Es ist Dienstagnacht, 0:35 Uhr. Du stehst am {hub_name}, dein Flug hatte Verspätung und dein Koffer kam als einer der letzten aufs Band. Du willst nach {city_name}.",
  "Der letzte Kielius-Bus ist um {fact:kielius-last} gefahren, die letzte S-Bahn zum Hauptbahnhof um {fact:s1-last}. Mit der Bahn wärst du frühestens um {fact:rail-first-kiel} in {city_name}. Der nächste Bus fährt um {fact:kielius-first}.",
  "Die Carsharing-App zeigt dir vielleicht ein freies Auto am anderen Ende der Stadt, und in der Fahrdienst-App will um diese Uhrzeit vielleicht niemand {distance_km} Kilometer fahren. Dann bleibt das Taxi. Für diese Strecke rechnen wir mit {fixed_price}.",
  "Am Gepäckband standen drei Leute, die auch nach {city_name} wollten. Hättet ihr euch vorher gefunden, würde jetzt jeder von ihnen {p4_rider} zahlen, und wer das Taxi bestellt hat, trägt netto {p4_initiator_net}.",
  "Dafür ist TaxiTeilen da. Du legst die Fahrt an, solange du noch am Abflughafen sitzt, und die anderen finden sie.",
];

/** Small print under the section (besides Stand, sources and the timetable sentence). */
export const STORY_NOTES: string[] = [
  "Am 24. und 31.12. fährt der Kielius um {fact:kielius-last} nicht.",
  "{fixed_price} ist der Festpreis, mit dem TaxiTeilen die Strecke rechnet. Die Preise pro Person enthalten die Servicegebühr von {fee_percent}.",
];
