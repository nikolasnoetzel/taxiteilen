/**
 * Placeholders in content copy. Numbers of the product are never typed into
 * content; they are filled in here from the snapshot and the receipt-model
 * math (src/content/prices.ts on top of src/lib/settlement-v2.ts).
 *
 * Syntax:
 *   {richtpreis_to_hub}      the page's own route (route page; on an airport
 *                            page: the hub's main city route)
 *   {landshut.p4_today}      another route of the same airport, by city slug
 *   {HAM:kiel.p4_today}      any route, by route key
 *   {fact:last-s8}           value of the fact with that id on this page
 *                            ("wird geprüft" when it needs a recheck)
 *   {stand}                  the page's Stand date, "12.12.2026"
 *   {fee_percent} {buffer_percent} {topup_limit} {airports_count} {routes_count}
 *   {wait_minutes} {wait_max_minutes}  waiting time at the meeting point
 *                            (AGB § 8 Abs. 6, supabase/functions/_shared/policy.ts)
 *
 * Route variables (ROUTE_VARS), receipt model (D2.E.2). Without suffix the
 * direction to the airport, with suffix _from_hub the direction from the
 * airport:
 *   richtpreis_to_hub, richtpreis_from_hub, richtpreis_both ("45 € in beide
 *   Richtungen" or "160 € zum Flughafen, 210 € vom Flughafen"),
 *   fare_range_to_hub / _from_hub ("149 € bis 170 €", taxi fare),
 *   cap_to_hub / _from_hub (fare covered by today's payment),
 *   max_fare_to_hub / _from_hub (highest fare split among all),
 *   above_cap_fare / _from_hub (example fare above the cap),
 *   p2..p4_today, _expected, _max, _seat, _fee, _buffer, _range, _topup_max,
 *   p4_above_cap_pay, p4_above_cap_topup (each also with _from_hub),
 *   distance_km, duration_min, hub_name, hub_search_name, city_name, airport_code.
 *
 * Our old fixed price ({fixed_price}, {p4_rider}, {p4_initiator_net}) is gone
 * on purpose: an official taxi tariff Festpreis is quoted through {fact:id}.
 * An unknown placeholder throws, which fails the prerender build and the tests.
 */
import type { Fact } from "./types";
import { DEMOCRATIC_BUFFER_PCT, DEMOCRATIC_TOPUP_MAX_PCT } from "@/lib/settlement-v2";
import { NO_SHOW_WAIT_MAX_MINUTES, NO_SHOW_WAIT_MINUTES } from "../../supabase/functions/_shared/policy";
import { FEE_PERCENT, formatEur, receiptSeatPrice, SEAT_COUNTS, type Direction } from "./prices";
import { getSnapRoute, SNAP_AIRPORTS, SNAP_ROUTES, type SnapRoute } from "./snapshot";

export const RECHECK_TEXT = "wird geprüft";

const PER_SEAT_VARS = ["today", "expected", "max", "seat", "fee", "buffer", "range", "topup_max"] as const;
const DIR_SUFFIX: Record<Direction, string> = { to_hub: "", from_hub: "_from_hub" };

export const ROUTE_VARS = [
  "richtpreis_to_hub",
  "richtpreis_from_hub",
  "richtpreis_both",
  ...SEAT_COUNTS.flatMap((n) => [`p${n}_today_both`, `p${n}_expected_both`, `p${n}_today_span`]),
  "fare_range_to_hub",
  "fare_range_from_hub",
  "cap_to_hub",
  "cap_from_hub",
  "max_fare_to_hub",
  "max_fare_from_hub",
  "above_cap_fare",
  "above_cap_fare_from_hub",
  ...(["", "_from_hub"] as const).flatMap((sfx) => [
    ...SEAT_COUNTS.flatMap((n) => PER_SEAT_VARS.map((v) => `p${n}_${v}${sfx}`)),
    `p4_above_cap_pay${sfx}`,
    `p4_above_cap_topup${sfx}`,
  ]),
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

/** "149 € bis 170 €" */
export function euroRange(low: number, high: number, decimals: "auto" | "always" = "auto"): string {
  return low === high ? formatEur(low, decimals) : `${formatEur(low, decimals)} bis ${formatEur(high, decimals)}`;
}

/** "1,5-fache" for 150 % */
export const TOPUP_LIMIT_TEXT = `${String(DEMOCRATIC_TOPUP_MAX_PCT / 100).replace(".", ",")}-fache`;

export function routeVars(r: SnapRoute): Record<string, string> {
  const vars: Record<string, string> = {
    distance_km: r.distanceKm == null ? RECHECK_TEXT : String(r.distanceKm),
    duration_min: String(r.durationMin),
    hub_name: r.hub.name,
    hub_search_name: r.airport.searchName,
    city_name: r.city.name,
    airport_code: r.hub.code,
  };
  for (const dir of ["to_hub", "from_hub"] as const) {
    const sfx = DIR_SUFFIX[dir];
    const p4 = receiptSeatPrice(r.pricing, dir, 4);
    const named = dir === "to_hub" ? "_to_hub" : "_from_hub";
    vars[`richtpreis${named}`] = formatEur(p4.richtpreisCents);
    vars[`fare_range${named}`] = euroRange(p4.fareLowCents, p4.fareHighCents);
    vars[`cap${named}`] = formatEur(p4.capCents);
    vars[`max_fare${named}`] = formatEur(p4.maxFareCents);
    vars[`above_cap_fare${sfx}`] = formatEur(p4.aboveCapFareCents);
    vars[`p4_above_cap_pay${sfx}`] = formatEur(p4.aboveCapPayCents, "always");
    vars[`p4_above_cap_topup${sfx}`] = formatEur(p4.aboveCapTopupCents, "always");
    for (const n of SEAT_COUNTS) {
      const p = receiptSeatPrice(r.pricing, dir, n);
      vars[`p${n}_today${sfx}`] = formatEur(p.todayCents, "always");
      vars[`p${n}_expected${sfx}`] = formatEur(p.expectedCents, "always");
      vars[`p${n}_max${sfx}`] = formatEur(p.maxCents, "always");
      vars[`p${n}_seat${sfx}`] = formatEur(p.seatCents, "always");
      vars[`p${n}_fee${sfx}`] = formatEur(p.feeCents, "always");
      vars[`p${n}_buffer${sfx}`] = formatEur(p.bufferCents, "always");
      vars[`p${n}_range${sfx}`] = euroRange(p.rangeLowCents, p.rangeHighCents, "always");
      vars[`p${n}_topup_max${sfx}`] = formatEur(p.maxTopupCents, "always");
    }
  }
  // Both directions of a "↔" route: the range from the cheaper to the dearer
  // direction (titles, descriptions), so no headline shows only the cheap side.
  for (const n of SEAT_COUNTS) {
    const [a, b] = (["to_hub", "from_hub"] as const).map((dir) => receiptSeatPrice(r.pricing, dir, n));
    vars[`p${n}_today_both`] = euroRange(Math.min(a.todayCents, b.todayCents), Math.max(a.todayCents, b.todayCents), "always");
    // Compact form for titles: "55,20 bis 72,45 €"
    const lo = Math.min(a.todayCents, b.todayCents);
    const hi = Math.max(a.todayCents, b.todayCents);
    vars[`p${n}_today_span`] = lo === hi
      ? formatEur(lo, "always")
      : `${formatEur(lo, "always").replace(/\u00a0€$/, "")} bis ${formatEur(hi, "always")}`;
    vars[`p${n}_expected_both`] = euroRange(
      Math.min(a.expectedCents, b.expectedCents),
      Math.max(a.expectedCents, b.expectedCents),
      "always",
    );
  }
  vars.richtpreis_both =
    vars.richtpreis_to_hub === vars.richtpreis_from_hub
      ? `${vars.richtpreis_to_hub} in beide Richtungen`
      : `${vars.richtpreis_to_hub} zum Flughafen, ${vars.richtpreis_from_hub} vom Flughafen`;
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
    case "buffer_percent":
      return `${DEMOCRATIC_BUFFER_PCT} %`;
    case "topup_limit":
      return TOPUP_LIMIT_TEXT;
    case "wait_minutes":
      return `${NO_SHOW_WAIT_MINUTES} Minuten`;
    case "wait_max_minutes":
      return `${NO_SHOW_WAIT_MAX_MINUTES} Minuten`;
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
