/**
 * Typed access to the committed route snapshot (src/content/routes.snapshot.json,
 * written by scripts/snapshot.mjs). The SEO pages read product data only from
 * here, never from a live query, so the prerendered HTML and the hydrating
 * client render identical numbers.
 */
import raw from "./routes.snapshot.json";
import { AIRPORTS, type AirportMeta } from "./hubs";

export interface SnapshotHub {
  id: string;
  code: string;
  name: string;
  city_name: string;
  city_id: string | null;
  active: boolean;
}
export interface SnapshotCity {
  id: string;
  slug: string;
  name: string;
  active: boolean;
}
export interface SnapshotRoute {
  id: string;
  hub_id: string;
  city_id: string;
  fixed_price_cents: number;
  duration_min: number;
  distance_km: number | null;
  active: boolean;
  // Receipt model (D2.E.2): Richtpreis and research range per direction
  richtpreis_to_hub_cents?: number | null;
  richtpreis_from_hub_cents?: number | null;
  large_vehicle_surcharge_cents?: number | null;
  fare_low_to_hub_cents?: number | null;
  fare_low_from_hub_cents?: number | null;
  fare_high_to_hub_cents?: number | null;
  fare_high_from_hub_cents?: number | null;
}
export interface SnapshotTaxiCompany {
  id: string;
  city_id: string;
  name: string;
  phone: string;
  description: string | null;
}
export interface RouteSnapshot {
  fetchedAt: string;
  hubs: SnapshotHub[];
  cities: SnapshotCity[];
  routes: SnapshotRoute[];
  taxi_companies: SnapshotTaxiCompany[];
  route_taxi_companies: { route_id: string; taxi_company_id: string; priority: number }[];
  /**
   * Route id → "YYYY-MM-DD" when that route's data last changed (written by
   * scripts/snapshot.mjs). Missing in older snapshots: then fetchedAt's date.
   */
  routeChangedAt?: Record<string, string>;
}

/** A recommended taxi company for one route. side "city" = priority 1 (the "Kieler Prinzip"). */
export interface RouteCompany extends SnapshotTaxiCompany {
  priority: number;
  side: "city" | "hub";
}

/** Price inputs of one route (same shape as RoutePricing in _shared/settlement.ts). */
export interface RoutePricingSnap {
  fixed_price_cents: number;
  richtpreis_to_hub_cents: number | null;
  richtpreis_from_hub_cents: number | null;
  large_vehicle_surcharge_cents: number;
  fare_low_to_hub_cents: number | null;
  fare_low_from_hub_cents: number | null;
  fare_high_to_hub_cents: number | null;
  fare_high_from_hub_cents: number | null;
}

/** One active route with everything a template needs. */
export interface SnapRoute {
  /** "MUC:augsburg" */
  key: string;
  id: string;
  hub: SnapshotHub;
  city: SnapshotCity;
  airport: AirportMeta;
  /** routes.fixed_price_cents: legacy fixed-price rides only; copy shows the Richtpreis. */
  fixedPriceCents: number;
  /** Route price columns (Richtpreis per direction, fare range, large-vehicle surcharge). */
  pricing: RoutePricingSnap;
  durationMin: number;
  distanceKm: number | null;
  /** "/flughafen/muenchen/augsburg" */
  path: string;
  /** Active companies, city side first. */
  companies: RouteCompany[];
  /** "YYYY-MM-DD" when this route's data last changed (sitemap <lastmod>). */
  changedAt: string;
}

/** One airport with its active routes (main city route first, then by city name). */
export interface SnapAirport {
  code: string;
  hub: SnapshotHub;
  airport: AirportMeta;
  /** "/flughafen/muenchen" */
  path: string;
  routes: SnapRoute[];
  /** The hub's own city route (hub.city_id), used for the answer-first paragraph and the gate. */
  mainRoute: SnapRoute | null;
}

export const snapshot = raw as unknown as RouteSnapshot;

/** Snapshot date "YYYY-MM-DD" (Europe/Berlin is irrelevant at day precision here: UTC date of fetchedAt). */
export const SNAPSHOT_DATE = snapshot.fetchedAt.slice(0, 10);

function build(s: RouteSnapshot) {
  const hubById = new Map(s.hubs.map((h) => [h.id, h]));
  const cityById = new Map(s.cities.map((c) => [c.id, c]));
  const companyById = new Map(s.taxi_companies.map((t) => [t.id, t]));
  const routes: SnapRoute[] = [];
  for (const r of s.routes) {
    const hub = hubById.get(r.hub_id);
    const city = cityById.get(r.city_id);
    if (!r.active || !hub?.active || !city) continue;
    const airport = AIRPORTS[hub.code];
    if (!airport) throw new Error(`src/content/hubs.ts: no airport slug for hub ${hub.code}`);
    const companies: RouteCompany[] = s.route_taxi_companies
      .filter((l) => l.route_id === r.id)
      .map((l) => {
        const c = companyById.get(l.taxi_company_id);
        return c ? { ...c, priority: l.priority, side: c.city_id === r.city_id ? ("city" as const) : ("hub" as const) } : null;
      })
      .filter((c): c is RouteCompany => c !== null)
      .sort((a, b) => a.priority - b.priority);
    routes.push({
      key: `${hub.code}:${city.slug}`,
      id: r.id,
      hub,
      city,
      airport,
      fixedPriceCents: r.fixed_price_cents,
      pricing: {
        fixed_price_cents: r.fixed_price_cents,
        richtpreis_to_hub_cents: r.richtpreis_to_hub_cents ?? null,
        richtpreis_from_hub_cents: r.richtpreis_from_hub_cents ?? null,
        large_vehicle_surcharge_cents: r.large_vehicle_surcharge_cents ?? 0,
        fare_low_to_hub_cents: r.fare_low_to_hub_cents ?? null,
        fare_low_from_hub_cents: r.fare_low_from_hub_cents ?? null,
        fare_high_to_hub_cents: r.fare_high_to_hub_cents ?? null,
        fare_high_from_hub_cents: r.fare_high_from_hub_cents ?? null,
      },
      durationMin: r.duration_min,
      distanceKm: r.distance_km,
      path: `/flughafen/${airport.slug}/${city.slug}`,
      companies,
      changedAt: s.routeChangedAt?.[r.id]?.slice(0, 10) ?? s.fetchedAt.slice(0, 10),
    });
  }

  const airports: SnapAirport[] = [];
  for (const hub of [...s.hubs].sort((a, b) => (AIRPORTS[a.code]?.slug ?? a.code).localeCompare(AIRPORTS[b.code]?.slug ?? b.code))) {
    if (!hub.active) continue;
    const airport = AIRPORTS[hub.code];
    if (!airport) throw new Error(`src/content/hubs.ts: no airport slug for hub ${hub.code}`);
    const own = routes.filter((r) => r.hub.id === hub.id);
    const main = own.find((r) => r.city.id === hub.city_id) ?? null;
    own.sort((a, b) => (a === main ? -1 : b === main ? 1 : a.city.name.localeCompare(b.city.name, "de")));
    airports.push({ code: hub.code, hub, airport, path: `/flughafen/${airport.slug}`, routes: own, mainRoute: main });
  }
  return { routes, airports };
}

const built = build(snapshot);

/** All active routes. */
export const SNAP_ROUTES: SnapRoute[] = built.routes;
/** All active airports, sorted by airport slug (berlin, bremen, …, stuttgart). */
export const SNAP_AIRPORTS: SnapAirport[] = built.airports;

const routeByKey = new Map(SNAP_ROUTES.map((r) => [r.key, r]));
const airportBySlug = new Map(SNAP_AIRPORTS.map((a) => [a.airport.slug, a]));

export function getSnapRoute(key: string): SnapRoute | undefined {
  return routeByKey.get(key);
}
export function getSnapRouteBySlugs(airportSlug: string, citySlug: string): SnapRoute | undefined {
  const a = airportBySlug.get(airportSlug);
  return a?.routes.find((r) => r.city.slug === citySlug);
}
export function getSnapAirport(slug: string): SnapAirport | undefined {
  return airportBySlug.get(slug);
}
