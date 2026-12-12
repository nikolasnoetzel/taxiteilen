/**
 * Publish gate (content-strategy.md §6.3, owner decisions of 12.12.2026).
 *
 * A route page is indexable only if ALL of these hold:
 *   1. the snapshot has the route (active, fixed price, minutes, km);
 *   2. its content file exists and its night block (`fromHub`) has verified
 *      facts: needsRecheck false, a Stand and at least one source that is
 *      listed in the page's sources;
 *   3. at least one active taxi company is listed for the route;
 *   4. it is not waiting for an owner decision (content flag, or the route is
 *      in PRICE_DECISION_PENDING below).
 * An airport page is indexable iff its content file exists and its main city
 * route passes. Everything else is still built, with noindex, and is left out
 * of sitemap.xml and llms.txt.
 */
import type { AirportContent, RouteContent, Source, TimetableSection } from "./types";
import type { SnapAirport, SnapRoute } from "./snapshot";

/**
 * Routes whose fixed price is above an official or airport figure
 * (verified-facts.json → product_price_checks, flagged "yes", "owner decision"
 * or "borderline"). They stay noindex until the owner decides on the price,
 * whatever the content file says. Remove a key here once the price is settled.
 */
export const PRICE_DECISION_PENDING: ReadonlySet<string> = new Set([
  "MUC:muenchen", // 110 € vs. Streckenfestpreis Flughafen ↔ Zone Hauptbahnhof 96 €
  "DRS:dresden", // 50 € vs. Festpreis Flughafen → Hauptbahnhof 39 €
  "BER:berlin", // 80 € vs. Richtwert ca. 58–63 € (berlin.de)
  "BRE:bremen", // 25 € vs. rund 18 € (Flughafen)
  "DUS:duesseldorf", // 40 € vs. Hbf ca. 34 €, Zentrum ca. 32 € (borderline)
]);

export interface GateResult {
  indexable: boolean;
  /** Human-readable reasons; empty when indexable. */
  failures: string[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function checkTimetable(block: TimetableSection | undefined, sources: Source[], label: string): string[] {
  if (!block) return [`${label}: missing`];
  const out: string[] = [];
  if (block.needsRecheck) out.push(`${label}: needsRecheck is true (timetable not verified for the current period)`);
  if (!block.stand || !ISO_DATE.test(block.stand)) out.push(`${label}: no valid Stand`);
  const ids = new Set(sources.filter((s) => /^https:\/\//.test(s.url)).map((s) => s.id));
  const resolved = block.sourceIds.filter((id) => ids.has(id));
  if (resolved.length === 0) out.push(`${label}: no source that resolves to an https URL in sources`);
  return out;
}

export function routeGate(snap: SnapRoute | undefined, content: RouteContent | undefined): GateResult {
  const failures: string[] = [];
  if (!snap) failures.push("route not in snapshot");
  else if (!(snap.fixedPriceCents > 0) || !(snap.durationMin > 0) || snap.distanceKm == null) {
    failures.push("snapshot lacks price, minutes or km");
  }
  if (!content) failures.push("no content file");
  else {
    failures.push(...checkTimetable(content.fromHub, content.sources, "fromHub"));
    if (content.sources.length === 0) failures.push("no sources");
    if (content.ownerDecisionPending) failures.push("ownerDecisionPending");
  }
  if (snap && snap.companies.length === 0) failures.push("no active taxi company");
  if (snap && PRICE_DECISION_PENDING.has(snap.key) && !failures.includes("ownerDecisionPending")) {
    failures.push("price decision pending (PRICE_DECISION_PENDING)");
  }
  return { indexable: failures.length === 0, failures };
}

export function airportGate(
  snap: SnapAirport | undefined,
  content: AirportContent | undefined,
  mainRouteContent: RouteContent | undefined,
): GateResult {
  const failures: string[] = [];
  if (!snap) failures.push("airport not in snapshot");
  if (!content) failures.push("no content file");
  else {
    if (content.ownerDecisionPending) failures.push("ownerDecisionPending");
    if (content.sources.length === 0) failures.push("no sources");
  }
  if (snap && !snap.mainRoute) failures.push("no main city route");
  else if (snap?.mainRoute) {
    const main = routeGate(snap.mainRoute, mainRouteContent);
    failures.push(...main.failures.map((f) => `main route ${snap.mainRoute!.key}: ${f}`));
  }
  return { indexable: failures.length === 0, failures };
}
