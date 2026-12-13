import { useQuery } from "@tanstack/react-query";
import { rideData as supabase } from "@/lib/ride-data";
import type { CityRow, HubRow, RouteRow, TaxiCompanyRow } from "@/lib/ride-schema";

export interface RouteWithPlaces extends RouteRow {
  hub: HubRow;
  city: CityRow;
}

export function routeLabel(route: RouteWithPlaces, direction: "to_hub" | "from_hub"): string {
  return direction === "to_hub"
    ? `${route.city.name} → ${route.hub.name}`
    : `${route.hub.name} → ${route.city.name}`;
}

export function useRoutes() {
  return useQuery({
    queryKey: ["routes"],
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
      if (!routeId) return [];
      const { data, error } = await supabase
        .from("route_taxi_companies")
        .select("priority, taxi_companies(*)")
        .eq("route_id", routeId)
        .order("priority");
      if (error) throw error;
      return (data ?? [])
        .map((r) => r.taxi_companies as unknown as TaxiCompanyRow)
        .filter((c) => c?.active);
    },
  });
}
