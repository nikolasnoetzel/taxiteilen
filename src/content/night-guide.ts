/**
 * Rows of the national night table (/ratgeber/nachts-gelandet-kein-anschluss):
 * one row per airport, taken from the first row of the airport's night block
 * (its main city). Airports without content, or rows that need a recheck,
 * show "wird geprüft" (content-strategy §3.1).
 */
import { SNAP_AIRPORTS } from "./snapshot";
import { getAirportContent } from "./registry";
import type { Source } from "./types";

export interface NightGuideRow {
  airportName: string;
  /** "/flughafen/muenchen#nachts" */
  href: string;
  destination: string;
  last: string;
  first: string;
  gap?: string;
  hasHardNightGap: boolean | null;
  stand?: string;
  sources: Source[];
  needsRecheck: boolean;
}

export function nightGuideRows(): NightGuideRow[] {
  return SNAP_AIRPORTS.map((a) => {
    const c = getAirportContent(a.airport.slug);
    const row = c?.night.rows?.[0];
    const base = { airportName: a.hub.name, href: `${a.path}#nachts` };
    if (!c || !row) {
      return { ...base, destination: a.mainRoute?.city.name ?? a.hub.city_name, last: "", first: "", hasHardNightGap: null, sources: [], needsRecheck: true };
    }
    const sources = row.sourceIds.map((id) => c.sources.find((s) => s.id === id)).filter((s): s is Source => Boolean(s));
    return {
      ...base,
      destination: row.destination,
      last: row.last,
      first: row.first,
      gap: row.gap,
      hasHardNightGap: c.night.hasHardNightGap,
      stand: row.stand,
      sources,
      needsRecheck: row.needsRecheck || c.night.needsRecheck,
    };
  });
}
