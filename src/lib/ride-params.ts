// URL parameters of the app pages (/fahrt/:id, /suche, /fahrt-erstellen):
// checked before they reach a query, and built the same way everywhere.
import type { RideDirection } from "@/integrations/supabase/types";

/** The canonical uuid form every id in our links has (ride groups, routes). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * true for a well-formed uuid. Anything else would only get a 400 from
 * PostgREST ("invalid input syntax for type uuid"), so pages treat it as
 * "not found" right away instead of querying.
 */
export function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** "to_hub" | "from_hub", or undefined for anything else. */
export function parseDirection(value: string | null | undefined): RideDirection | undefined {
  return value === "to_hub" || value === "from_hub" ? value : undefined;
}

/** true for a real calendar day written as YYYY-MM-DD (no 2026-02-30). */
export function isIsoDay(value: string | null | undefined): value is string {
  const m = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

export interface RidePreset {
  routeId?: string;
  direction?: RideDirection;
  date?: string;
}

/** Query string (without "?") for a route, direction and day; empty when nothing is set. */
export function ridePresetQuery({ routeId, direction, date }: RidePreset): string {
  const query = new URLSearchParams();
  if (routeId) {
    query.set("route", routeId);
    query.set("richtung", direction ?? "to_hub");
  }
  if (date) query.set("datum", date);
  return query.toString();
}

/** "Fahrt anbieten" with the route, direction and day already picked. */
export function createRideHref(preset: RidePreset): string {
  const query = ridePresetQuery(preset);
  return query ? `/fahrt-erstellen?${query}` : "/fahrt-erstellen";
}

/** The ride search for a route, direction and day (all optional). */
export function searchHref(preset: RidePreset): string {
  const query = ridePresetQuery(preset);
  return query ? `/suche?${query}` : "/suche";
}
