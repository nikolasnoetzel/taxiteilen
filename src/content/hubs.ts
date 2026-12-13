/**
 * Static data per airport (hub) that the database does not have: the URL
 * slug, the name people search for, and the nearby airports for internal
 * links (tech-plan §5). Keyed by IATA code (hubs.code).
 *
 * URL: /flughafen/{slug}. Route pages: /flughafen/{slug}/{cities.slug}.
 */
export interface AirportMeta {
  code: string;
  /** URL slug. Never change a published slug without a redirect. */
  slug: string;
  /** Name people type into search, e.g. "Flughafen Hamburg" (the DB calls it "Hamburg Airport"). */
  searchName: string;
  /** Short place name for titles: "Taxi Flughafen {titleName} ↔ Kiel". */
  titleName: string;
  /** 1–3 nearby airports for "Weitere Flughäfen" (by slug). */
  nearby: string[];
}

export const AIRPORTS: Record<string, AirportMeta> = {
  BER: { code: "BER", slug: "berlin", searchName: "Flughafen BER", titleName: "BER", nearby: ["leipzig-halle", "dresden"] },
  BRE: { code: "BRE", slug: "bremen", searchName: "Flughafen Bremen", titleName: "Bremen", nearby: ["hamburg", "hannover"] },
  CGN: { code: "CGN", slug: "koeln-bonn", searchName: "Flughafen Köln/Bonn", titleName: "Köln/Bonn", nearby: ["duesseldorf", "dortmund"] },
  DRS: { code: "DRS", slug: "dresden", searchName: "Flughafen Dresden", titleName: "Dresden", nearby: ["leipzig-halle", "berlin"] },
  DTM: { code: "DTM", slug: "dortmund", searchName: "Flughafen Dortmund", titleName: "Dortmund", nearby: ["duesseldorf", "koeln-bonn"] },
  DUS: { code: "DUS", slug: "duesseldorf", searchName: "Flughafen Düsseldorf", titleName: "Düsseldorf", nearby: ["koeln-bonn", "dortmund"] },
  FRA: { code: "FRA", slug: "frankfurt", searchName: "Flughafen Frankfurt", titleName: "Frankfurt", nearby: ["stuttgart"] },
  HAJ: { code: "HAJ", slug: "hannover", searchName: "Flughafen Hannover", titleName: "Hannover", nearby: ["hamburg", "bremen"] },
  HAM: { code: "HAM", slug: "hamburg", searchName: "Flughafen Hamburg", titleName: "Hamburg", nearby: ["bremen", "hannover"] },
  LEJ: { code: "LEJ", slug: "leipzig-halle", searchName: "Flughafen Leipzig/Halle", titleName: "Leipzig/Halle", nearby: ["dresden", "berlin"] },
  MUC: { code: "MUC", slug: "muenchen", searchName: "Flughafen München", titleName: "München", nearby: ["nuernberg"] },
  NUE: { code: "NUE", slug: "nuernberg", searchName: "Flughafen Nürnberg", titleName: "Nürnberg", nearby: ["muenchen"] },
  STR: { code: "STR", slug: "stuttgart", searchName: "Flughafen Stuttgart", titleName: "Stuttgart", nearby: ["frankfurt"] },
};

export const AIRPORT_BY_SLUG: Record<string, AirportMeta> = Object.fromEntries(
  Object.values(AIRPORTS).map((a) => [a.slug, a]),
);
