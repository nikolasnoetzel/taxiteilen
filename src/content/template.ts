/**
 * Placeholders in content copy. Numbers of the product are never typed into
 * content; they are filled in here from the snapshot and src/lib/pricing.ts.
 *
 * Syntax:
 *   {fixed_price}            the page's own route (route page; on an airport
 *                            page: the hub's main city route)
 *   {landshut.p4_rider}      another route of the same airport, by city slug
 *   {HAM:kiel.p4_rider}      any route, by route key
 *   {fact:last-s8}           value of the fact with that id on this page
 *                            ("wird geprüft" when it needs a recheck)
 *   {stand}                  the page's Stand date, "12.12.2026"
 *   {fee_percent} {airports_count} {routes_count}
 *
 * Route variables (ROUTE_VARS): fixed_price, p2_rider, p3_rider, p4_rider,
 * p2_seat, p3_seat, p4_seat, p2_fee, p3_fee, p4_fee, p2_initiator_net,
 * p3_initiator_net, p4_initiator_net, p2_share, p3_share, p4_share,
 * distance_km, duration_min, hub_name, hub_search_name, city_name, airport_code.
 *
 * An unknown placeholder throws, which fails the prerender build and the tests.
 */
import type { Fact } from "./types";
import { FEE_PERCENT, formatEur, riderSharePercent, seatPrice, SEAT_COUNTS } from "./prices";
import { getSnapRoute, SNAP_AIRPORTS, SNAP_ROUTES, type SnapRoute } from "./snapshot";

export const RECHECK_TEXT = "wird geprüft";

export const ROUTE_VARS = [
  "fixed_price",
  ...SEAT_COUNTS.flatMap((n) => [`p${n}_rider`, `p${n}_seat`, `p${n}_fee`, `p${n}_initiator_net`, `p${n}_share`]),
  "distance_km",
  "duration_min",
  "hub_name",
  "hub_search_name",
  "city_name",
  "airport_code",
] as const;

/** "2026-12-12" → "12.12.2026". */
export function formatDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

export function routeVars(r: SnapRoute): Record<string, string> {
  const vars: Record<string, string> = {
    fixed_price: formatEur(r.fixedPriceCents),
    distance_km: r.distanceKm == null ? RECHECK_TEXT : String(r.distanceKm),
    duration_min: String(r.durationMin),
    hub_name: r.hub.name,
    hub_search_name: r.airport.searchName,
    city_name: r.city.name,
    airport_code: r.hub.code,
  };
  for (const n of SEAT_COUNTS) {
    const p = seatPrice(r.fixedPriceCents, n);
    vars[`p${n}_rider`] = formatEur(p.riderCents, "always");
    vars[`p${n}_seat`] = formatEur(p.seatCents, "always");
    vars[`p${n}_fee`] = formatEur(p.feeCents, "always");
    vars[`p${n}_initiator_net`] = formatEur(p.initiatorNetCents, "always");
    vars[`p${n}_share`] = riderSharePercent(n);
  }
  return vars;
}

export interface TemplateContext {
  /** The page's own route (route page) or the hub's main route (airport page). */
  route?: SnapRoute | null;
  /** Hub code for {citySlug.var} lookups. */
  hubCode?: string;
  /** Facts on this page, for {fact:id}. */
  facts?: Fact[];
  /** Page Stand, "YYYY-MM-DD". */
  stand?: string;
  /** Where the copy comes from, for error messages. */
  where?: string;
}

export function factText(f: Fact): string {
  if (f.needsRecheck) return RECHECK_TEXT;
  return f.value;
}

function lookup(token: string, ctx: TemplateContext): string | undefined {
  if (token.startsWith("fact:")) {
    const f = ctx.facts?.find((x) => x.id === token.slice(5));
    return f ? factText(f) : undefined;
  }
  switch (token) {
    case "stand":
      return ctx.stand ? formatDate(ctx.stand) : undefined;
    case "fee_percent":
      return `${FEE_PERCENT} %`;
    case "airports_count":
      return String(SNAP_AIRPORTS.length);
    case "routes_count":
      return String(SNAP_ROUTES.length);
  }
  const dot = token.lastIndexOf(".");
  if (dot === -1) return ctx.route ? routeVars(ctx.route)[token] : undefined;
  const scope = token.slice(0, dot);
  const name = token.slice(dot + 1);
  const route = scope.includes(":")
    ? getSnapRoute(scope)
    : ctx.hubCode
      ? getSnapRoute(`${ctx.hubCode}:${scope}`)
      : undefined;
  return route ? routeVars(route)[name] : undefined;
}

const PLACEHOLDER = /\{([A-Za-z0-9:_.-]+)\}/g;

/** Fill every {placeholder}. Throws on unknown ones (fails the build). */
export function fill(text: string, ctx: TemplateContext): string {
  return text.replace(PLACEHOLDER, (whole, token: string) => {
    const v = lookup(token, ctx);
    if (v === undefined) {
      throw new Error(`Unknown placeholder ${whole}${ctx.where ? ` in ${ctx.where}` : ""}`);
    }
    return v;
  });
}

/** Placeholder tokens used in a string (for tests and lints). */
export function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]);
}
