import type { SnapRoute } from "@/content/snapshot";

export type Direction = "from_hub" | "to_hub";

/** Deep link into the search with route and direction preselected (the app reads ?route=&richtung=). */
export function searchHref(r: SnapRoute, direction: Direction): string {
  return `/suche?route=${r.id}&richtung=${direction}`;
}

/** Deep link into "Fahrt anlegen" with route and direction preselected. */
export function createHref(r: SnapRoute, direction: Direction): string {
  return `/fahrt-erstellen?route=${r.id}&richtung=${direction}`;
}

/** "Vom Flughafen nach Kiel" / "Von Kiel zum Flughafen". */
export function directionLabel(r: SnapRoute, direction: Direction): string {
  return direction === "from_hub" ? `Vom Flughafen nach ${r.city.name}` : `Von ${r.city.name} zum Flughafen`;
}
