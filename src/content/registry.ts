/**
 * Content discovery. Writers add files, nobody edits a list:
 *
 *   src/content/airports/{airportSlug}.ts           export default {…} satisfies AirportContent
 *   src/content/routes/{airportSlug}--{citySlug}.ts export default {…} satisfies RouteContent
 *
 * Airport slugs are in src/content/hubs.ts, city slugs are cities.slug in the
 * snapshot. A file whose name does not match its content, or that points to
 * an airport/route that is not in the snapshot, fails the build.
 *
 * A page without a content file is still built from snapshot data only, with
 * noindex (src/content/gate.ts).
 */
import type { AirportContent, RouteContent } from "./types";
import { AIRPORTS } from "./hubs";
import { getSnapAirport, getSnapRouteBySlugs } from "./snapshot";

const airportModules = import.meta.glob<{ default: AirportContent }>("./airports/*.ts", { eager: true });
const routeModules = import.meta.glob<{ default: RouteContent }>("./routes/*.ts", { eager: true });

function baseName(file: string): string {
  return file.replace(/^.*\//, "").replace(/\.ts$/, "");
}

function loadAirports(): Map<string, AirportContent> {
  const out = new Map<string, AirportContent>();
  for (const [file, mod] of Object.entries(airportModules)) {
    const slug = baseName(file);
    const c = mod.default;
    if (!c || c.kind !== "airport") throw new Error(`${file}: default export must be AirportContent (kind "airport")`);
    if (c.airportSlug !== slug) throw new Error(`${file}: airportSlug "${c.airportSlug}" does not match the file name`);
    if (AIRPORTS[c.hubCode]?.slug !== slug) throw new Error(`${file}: hubCode ${c.hubCode} does not belong to slug "${slug}" (src/content/hubs.ts)`);
    if (!getSnapAirport(slug)) throw new Error(`${file}: airport "${slug}" is not active in the route snapshot`);
    out.set(slug, c);
  }
  return out;
}

function loadRoutes(): Map<string, RouteContent> {
  const out = new Map<string, RouteContent>();
  for (const [file, mod] of Object.entries(routeModules)) {
    const name = baseName(file);
    const m = name.match(/^([a-z0-9-]+)--([a-z0-9-]+)$/);
    if (!m) throw new Error(`${file}: route files are named {airportSlug}--{citySlug}.ts`);
    const c = mod.default;
    if (!c || c.kind !== "route") throw new Error(`${file}: default export must be RouteContent (kind "route")`);
    const snap = getSnapRouteBySlugs(m[1], m[2]);
    if (!snap) throw new Error(`${file}: route ${m[1]}/${m[2]} is not active in the route snapshot`);
    if (c.routeKey !== snap.key) throw new Error(`${file}: routeKey "${c.routeKey}" must be "${snap.key}"`);
    out.set(snap.key, c);
  }
  return out;
}

const AIRPORT_CONTENT = loadAirports();
const ROUTE_CONTENT = loadRoutes();

/** Content for /flughafen/{slug}, or undefined if not written yet. */
export function getAirportContent(airportSlug: string): AirportContent | undefined {
  return AIRPORT_CONTENT.get(airportSlug);
}

/** Content for a route by key ("MUC:augsburg"), or undefined if not written yet. */
export function getRouteContent(routeKey: string): RouteContent | undefined {
  return ROUTE_CONTENT.get(routeKey);
}

export function allAirportContent(): AirportContent[] {
  return [...AIRPORT_CONTENT.values()];
}
export function allRouteContent(): RouteContent[] {
  return [...ROUTE_CONTENT.values()];
}
