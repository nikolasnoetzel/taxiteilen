import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { CityRow, HubRow, RouteRow, TaxiCompanyRow } from "@/integrations/supabase/types";
import { snapshot } from "@/content/snapshot";

export interface RouteWithPlaces extends RouteRow {
  hub: HubRow;
  city: CityRow;
}

export function routeLabel(route: RouteWithPlaces, direction: "to_hub" | "from_hub"): string {
  return direction === "to_hub"
    ? `${route.city.name} → ${route.hub.name}`
    : `${route.hub.name} → ${route.city.name}`;
}

export const ROUTES_QUERY_KEY = ["routes"] as const;

/**
 * The active routes of the committed snapshot (src/content/routes.snapshot.json)
 * in the shape useRoutes() returns. createQueryClient() seeds the ["routes"]
 * query with it, so the prerendered search bar already has its options and the
 * hydrating client renders the same markup; the live query then refreshes it.
 */
// Beleg-Abrechnung: Spalten, die der committete Snapshot (noch) nicht enthält.
// Bis die Live-Abfrage die echten Werte liefert, gelten sie als unbekannt.
const SNAPSHOT_SETTLEMENT_DEFAULTS = {
  richtpreis_to_hub_cents: null,
  richtpreis_from_hub_cents: null,
  large_vehicle_surcharge_cents: 0,
  fare_low_to_hub_cents: null,
  fare_low_from_hub_cents: null,
  fare_high_to_hub_cents: null,
  fare_high_from_hub_cents: null,
} satisfies Partial<RouteRow>;

export function routesFromSnapshot(): RouteWithPlaces[] {
  const created = snapshot.fetchedAt;
  const hubs = new Map(snapshot.hubs.map((h) => [h.id, { ...h, created_at: created }]));
  const cities = new Map(snapshot.cities.map((c) => [c.id, { ...c, created_at: created }]));
  const out: RouteWithPlaces[] = [];
  for (const r of snapshot.routes) {
    const hub = hubs.get(r.hub_id);
    const city = cities.get(r.city_id);
    if (!r.active || !hub || !city) continue;
    out.push({ ...SNAPSHOT_SETTLEMENT_DEFAULTS, ...r, created_at: created, hub, city });
  }
  return out;
}

/** Time the snapshot was taken: seeded data counts as stale from the start, so useRoutes() refetches on mount. */
export const ROUTES_SNAPSHOT_UPDATED_AT = Date.parse(snapshot.fetchedAt);

export function useRoutes() {
  return useQuery({
    queryKey: ROUTES_QUERY_KEY,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<RouteWithPlaces[]> => {
      const { data, error } = await supabase
        .from("routes")
        .select("*, hubs(*), cities(*)")
        .eq("active", true);
      if (error) throw error;
      return (data ?? []).map((r) => {
        const { hubs, cities, ...route } = r as unknown as RouteRow & { hubs: HubRow; cities: CityRow };
        return { ...route, hub: hubs, city: cities };
      });
    },
  });
}

export function useRouteTaxiCompanies(routeId: string | undefined) {
  return useQuery({
    queryKey: ["route-taxi-companies", routeId],
    enabled: Boolean(routeId),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<TaxiCompanyRow[]> => {
      const { data, error } = await supabase
        .from("route_taxi_companies")
        .select("priority, taxi_companies(*)")
        .eq("route_id", routeId!)
        .order("priority");
      if (error) throw error;
      return (data ?? [])
        .map((r) => r.taxi_companies as unknown as TaxiCompanyRow)
        .filter((c) => c?.active);
    },
  });
}
