/**
 * Everything one airport or route page needs, resolved once: snapshot data,
 * content (if written), the gate result and the placeholder context. The
 * catalog, the templates, JSON-LD and llms generators all read from here, so
 * visible text and markup cannot diverge.
 */
import type { AirportContent, Fact, RouteContent, TimetableSection } from "./types";
import { airportGate, routeGate, type GateResult } from "./gate";
import { getAirportContent, getRouteContent } from "./registry";
import { getSnapAirport, getSnapRoute, getSnapRouteBySlugs, SNAPSHOT_DATE, type SnapAirport, type SnapRoute } from "./snapshot";
import { fill, type TemplateContext } from "./template";

export interface RoutePageData {
  snap: SnapRoute;
  content?: RouteContent;
  gate: GateResult;
  ctx: TemplateContext;
  /** Newest of content Stand and the date this route's snapshot data last changed. */
  lastmod: string;
  /** Fill a copy string with this page's placeholders. */
  t: (text: string) => string;
}

export interface AirportPageData {
  snap: SnapAirport;
  content?: AirportContent;
  gate: GateResult;
  ctx: TemplateContext;
  lastmod: string;
  t: (text: string) => string;
  /** Route page data for every route of the hub (main route first). */
  routes: RoutePageData[];
}

function blockFacts(b?: TimetableSection): Fact[] {
  return b?.facts ?? [];
}

/** All facts of a page, for {fact:id} lookups. Duplicate ids fail the build. */
export function collectFacts(c: AirportContent | RouteContent): Fact[] {
  const all: Fact[] = [...c.facts, ...(c.taxiCost?.facts ?? []), ...(c.meetingPoint.facts ?? [])];
  if (c.kind === "airport") all.push(...blockFacts(c.night));
  else all.push(...blockFacts(c.fromHub), ...blockFacts(c.toHub), ...(c.taxiContext?.facts ?? []));
  const seen = new Set<string>();
  for (const f of all) {
    if (seen.has(f.id)) throw new Error(`Duplicate fact id "${f.id}"`);
    seen.add(f.id);
  }
  return all;
}

function maxDate(...dates: (string | undefined)[]): string {
  const sorted = dates.filter((d): d is string => Boolean(d)).sort();
  return sorted.length ? sorted[sorted.length - 1] : SNAPSHOT_DATE;
}

const routeCache = new Map<string, RoutePageData>();
const airportCache = new Map<string, AirportPageData>();

export function routePageData(snap: SnapRoute): RoutePageData {
  const cached = routeCache.get(snap.key);
  if (cached) return cached;
  const content = getRouteContent(snap.key);
  const ctx: TemplateContext = {
    route: snap,
    hubCode: snap.hub.code,
    facts: content ? collectFacts(content) : [],
    stand: content?.stand ?? SNAPSHOT_DATE,
    where: `route ${snap.key}`,
  };
  const data: RoutePageData = {
    snap,
    content,
    gate: routeGate(snap, content),
    ctx,
    lastmod: maxDate(content?.stand, snap.changedAt),
    t: (text) => fill(text, ctx),
  };
  routeCache.set(snap.key, data);
  return data;
}

export function routePageDataBySlugs(airportSlug: string, citySlug: string): RoutePageData | undefined {
  const snap = getSnapRouteBySlugs(airportSlug, citySlug);
  return snap ? routePageData(snap) : undefined;
}

export function routePageDataByKey(key: string): RoutePageData | undefined {
  const snap = getSnapRoute(key);
  return snap ? routePageData(snap) : undefined;
}

export function airportPageData(slug: string): AirportPageData | undefined {
  const cached = airportCache.get(slug);
  if (cached) return cached;
  const snap = getSnapAirport(slug);
  if (!snap) return undefined;
  const content = getAirportContent(slug);
  const ctx: TemplateContext = {
    route: snap.mainRoute,
    hubCode: snap.code,
    facts: content ? collectFacts(content) : [],
    stand: content?.stand ?? SNAPSHOT_DATE,
    where: `airport ${slug}`,
  };
  const mainContent = snap.mainRoute ? getRouteContent(snap.mainRoute.key) : undefined;
  const data: AirportPageData = {
    snap,
    content,
    gate: airportGate(snap, content, mainContent),
    ctx,
    // Newest of the airport's own Stand and the change dates of its routes (not the global snapshot date).
    lastmod: maxDate(content?.stand, ...snap.routes.map((r) => r.changedAt)),
    t: (text) => fill(text, ctx),
    routes: snap.routes.map(routePageData),
  };
  airportCache.set(slug, data);
  return data;
}
