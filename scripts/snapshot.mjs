#!/usr/bin/env node
/**
 * Route snapshot for the prerendered SEO pages: src/content/routes.snapshot.json.
 *
 * Not part of `npm run build`. The build reads the committed snapshot, so a
 * build is reproducible and every price change shows up as a reviewable diff.
 *
 *   node scripts/snapshot.mjs            refresh the snapshot from the live
 *                                        Supabase REST API (read-only GETs with
 *                                        VITE_SUPABASE_URL + VITE_SUPABASE_PUBLISHABLE_KEY
 *                                        from the environment or .env)
 *   node scripts/snapshot.mjs --check    compare live data with the snapshot;
 *                                        exits 1 if prices, minutes, km, the
 *                                        active flag or the set of routes differ
 *                                        (taxi company changes are reported as
 *                                        warnings; add --strict to fail on them)
 *   node scripts/snapshot.mjs --from <raw.json>
 *                                        build the snapshot from a raw export
 *                                        ({ hubs, cities, routes, taxi_companies,
 *                                        route_taxi_companies? }) instead of the API
 *
 * Only public tables with "Public read" RLS are read: hubs, cities, routes,
 * taxi_companies, route_taxi_companies. Nothing is written to Supabase.
 *
 * `fetchedAt` only changes when the data changes, so sitemap <lastmod> values
 * derived from it stay honest. `routeChangedAt` keeps, per route id, the
 * date ("YYYY-MM-DD") that route's public data last changed (hub, city,
 * price, minutes, km, active flag, linked taxi companies); routes whose data
 * is unchanged keep their previous date. Route pages use it as <lastmod>,
 * airport pages the newest date of their routes.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT_PATH = path.join(root, "src/content/routes.snapshot.json");

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const STRICT = args.includes("--strict");
const fromIdx = args.indexOf("--from");
const FROM = fromIdx >= 0 ? args[fromIdx + 1] : null;

function readEnv() {
  const env = { ...process.env };
  const file = path.join(root, ".env");
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  return env;
}

async function fetchTable(baseUrl, key, table, query = "select=*") {
  const url = `${baseUrl.replace(/\/+$/, "")}/rest/v1/${table}?${query}`;
  const res = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" } });
  if (!res.ok) throw new Error(`GET ${table}: HTTP ${res.status}`);
  return res.json();
}

async function fetchLive() {
  const env = readEnv();
  const baseUrl = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!baseUrl || !key) throw new Error("VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are required (.env or environment)");
  const [hubs, cities, routes, taxi_companies, route_taxi_companies] = await Promise.all([
    fetchTable(baseUrl, key, "hubs"),
    fetchTable(baseUrl, key, "cities"),
    fetchTable(baseUrl, key, "routes"),
    fetchTable(baseUrl, key, "taxi_companies"),
    fetchTable(baseUrl, key, "route_taxi_companies"),
  ]);
  return { hubs, cities, routes, taxi_companies, route_taxi_companies };
}

/** Route price columns of the receipt model (public, "Public read" RLS on routes). */
export const PRICE_FIELDS = [
  "richtpreis_to_hub_cents",
  "richtpreis_from_hub_cents",
  "large_vehicle_surcharge_cents",
  "fare_low_to_hub_cents",
  "fare_low_from_hub_cents",
  "fare_high_to_hub_cents",
  "fare_high_from_hub_cents",
];

const byStr = (f) => (a, b) => String(f(a)).localeCompare(String(f(b)), "en");

/**
 * Deterministic, trimmed snapshot. Inactive taxi companies are dropped; when
 * the raw data has no route_taxi_companies, the links are derived with the
 * rule of supabase/migrations/20261210110000_routes_germany.sql (city side
 * priority 1, hub city priority 2).
 */
export function normalize(raw) {
  const hubs = raw.hubs
    .map(({ id, code, name, city_name, city_id, active }) => ({ id, code, name, city_name, city_id: city_id ?? null, active }))
    .sort(byStr((h) => h.code));
  const cities = raw.cities.map(({ id, slug, name, active }) => ({ id, slug, name, active })).sort(byStr((c) => c.slug));
  const hubById = new Map(hubs.map((h) => [h.id, h]));
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const routeSortKey = (r) => `${hubById.get(r.hub_id)?.code ?? "?"}:${cityById.get(r.city_id)?.slug ?? "?"}`;
  const routes = raw.routes
    .map((r) => ({
      id: r.id,
      hub_id: r.hub_id,
      city_id: r.city_id,
      fixed_price_cents: r.fixed_price_cents,
      duration_min: r.duration_min,
      distance_km: r.distance_km ?? null,
      active: r.active,
      // Receipt model (D2.E.2): Richtpreis and research range per direction,
      // large-vehicle surcharge. The SEO pages show these, not the fixed price.
      ...Object.fromEntries(PRICE_FIELDS.map((f) => [f, r[f] ?? (f === "large_vehicle_surcharge_cents" ? 0 : null)])),
    }))
    .sort(byStr(routeSortKey));
  const taxi_companies = raw.taxi_companies
    .filter((t) => t.active)
    .map(({ id, city_id, name, phone, description }) => ({ id, city_id, name, phone, description: description ?? null }))
    .sort(byStr((t) => `${cityById.get(t.city_id)?.slug ?? "?"}:${t.name}`));
  const activeCompanyIds = new Set(taxi_companies.map((t) => t.id));

  let links;
  let derived = false;
  if (Array.isArray(raw.route_taxi_companies)) {
    links = raw.route_taxi_companies.map(({ route_id, taxi_company_id, priority }) => ({ route_id, taxi_company_id, priority }));
  } else {
    derived = true;
    links = [];
    for (const r of routes) {
      for (const t of taxi_companies) if (t.city_id === r.city_id) links.push({ route_id: r.id, taxi_company_id: t.id, priority: 1 });
      const hubCity = hubById.get(r.hub_id)?.city_id;
      if (hubCity && hubCity !== r.city_id) {
        for (const t of taxi_companies) if (t.city_id === hubCity) links.push({ route_id: r.id, taxi_company_id: t.id, priority: 2 });
      }
    }
  }
  const routeOrder = new Map(routes.map((r, i) => [r.id, i]));
  const companyOrder = new Map(taxi_companies.map((t, i) => [t.id, i]));
  const route_taxi_companies = links
    .filter((l) => activeCompanyIds.has(l.taxi_company_id) && routeOrder.has(l.route_id))
    .sort(
      (a, b) =>
        routeOrder.get(a.route_id) - routeOrder.get(b.route_id) ||
        a.priority - b.priority ||
        companyOrder.get(a.taxi_company_id) - companyOrder.get(b.taxi_company_id),
    );

  return { hubs, cities, routes, taxi_companies, route_taxi_companies, routeTaxiCompaniesDerived: derived };
}

/** Everything about one route that a route page shows. */
function routeSignature(s, r) {
  const hub = s.hubs.find((h) => h.id === r.hub_id);
  const city = s.cities.find((c) => c.id === r.city_id);
  const companies = s.route_taxi_companies
    .filter((l) => l.route_id === r.id)
    .map((l) => {
      const t = s.taxi_companies.find((x) => x.id === l.taxi_company_id);
      return [l.priority, t?.id, t?.name, t?.phone, t?.description ?? null, t?.city_id];
    });
  return JSON.stringify({
    hub: hub && [hub.code, hub.name, hub.city_name, hub.city_id, hub.active],
    city: city && [city.slug, city.name, city.active],
    route: [r.fixed_price_cents, r.duration_min, r.distance_km, r.active, ...PRICE_FIELDS.map((f) => r[f] ?? null)],
    companies,
  });
}

/**
 * Per-route change dates. A route keeps its previous date (or, for a snapshot
 * written before routeChangedAt existed, the previous fetchedAt date) while
 * its signature is unchanged; otherwise it gets `today`.
 */
export function routeChangedAt(existing, next, today) {
  const out = {};
  const oldById = new Map((existing?.routes ?? []).map((r) => [r.id, r]));
  const fallback = existing?.fetchedAt?.slice(0, 10) ?? today;
  for (const r of next.routes) {
    const o = oldById.get(r.id);
    const same = o && routeSignature(existing, o) === routeSignature(next, r);
    out[r.id] = same ? (existing.routeChangedAt?.[r.id] ?? fallback) : today;
  }
  return out;
}

function dataKey(s) {
  const { hubs, cities, routes, taxi_companies, route_taxi_companies } = s;
  return JSON.stringify({ hubs, cities, routes, taxi_companies, route_taxi_companies });
}

function routeLabel(s, r) {
  const hub = s.hubs.find((h) => h.id === r.hub_id);
  const city = s.cities.find((c) => c.id === r.city_id);
  return `${hub?.code ?? "?"}:${city?.slug ?? "?"}`;
}

/** Route differences that change public claims (prices, minutes, km, active, route set). */
function routeDiff(oldS, newS) {
  const out = [];
  const oldById = new Map(oldS.routes.map((r) => [r.id, r]));
  const newById = new Map(newS.routes.map((r) => [r.id, r]));
  for (const r of newS.routes) {
    const o = oldById.get(r.id);
    if (!o) {
      out.push(`+ new route ${routeLabel(newS, r)} (${r.fixed_price_cents / 100} €, active=${r.active})`);
      continue;
    }
    for (const f of ["fixed_price_cents", "duration_min", "distance_km", "active", ...PRICE_FIELDS]) {
      if (o[f] !== r[f]) out.push(`~ ${routeLabel(newS, r)} ${f}: ${o[f]} → ${r[f]}`);
    }
  }
  for (const o of oldS.routes) if (!newById.has(o.id)) out.push(`- route ${routeLabel(oldS, o)} removed`);
  for (const h of newS.hubs) {
    const o = oldS.hubs.find((x) => x.id === h.id);
    if (!o) out.push(`+ new hub ${h.code}`);
    else if (o.name !== h.name || o.active !== h.active) out.push(`~ hub ${h.code}: name/active changed`);
  }
  return out;
}

function companyDiff(oldS, newS) {
  const out = [];
  const key = (t) => `${t.id}|${t.name}|${t.phone}|${t.city_id}`;
  const oldKeys = new Set(oldS.taxi_companies.map(key));
  const newKeys = new Set(newS.taxi_companies.map(key));
  for (const t of newS.taxi_companies) if (!oldKeys.has(key(t))) out.push(`+ company ${t.name} (${t.phone})`);
  for (const t of oldS.taxi_companies) if (!newKeys.has(key(t))) out.push(`- company ${t.name} (${t.phone})`);
  const linkKey = (l) => `${l.route_id}|${l.taxi_company_id}|${l.priority}`;
  const oldLinks = new Set(oldS.route_taxi_companies.map(linkKey));
  const newLinks = new Set(newS.route_taxi_companies.map(linkKey));
  const added = [...newLinks].filter((k) => !oldLinks.has(k)).length;
  const removed = [...oldLinks].filter((k) => !newLinks.has(k)).length;
  if (added || removed) out.push(`~ route_taxi_companies: ${added} added, ${removed} removed`);
  return out;
}

async function main() {
  const existing = existsSync(SNAPSHOT_PATH) ? JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) : null;
  const raw = FROM ? JSON.parse(readFileSync(path.resolve(FROM), "utf8")) : await fetchLive();
  const next = normalize(raw);

  if (CHECK) {
    if (!existing) throw new Error("No snapshot to check against");
    const routes = routeDiff(existing, next);
    const companies = companyDiff(existing, next);
    if (!routes.length && !companies.length) {
      console.log(`snapshot: up to date (${existing.routes.length} routes, fetchedAt ${existing.fetchedAt})`);
      return;
    }
    if (routes.length) console.error(`snapshot: live route data differs from the snapshot:\n  ${routes.join("\n  ")}`);
    if (companies.length) console.warn(`snapshot: taxi companies differ:\n  ${companies.join("\n  ")}`);
    console.error("Run `node scripts/snapshot.mjs` and commit src/content/routes.snapshot.json.");
    if (routes.length || (STRICT && companies.length)) process.exitCode = 1;
    return;
  }

  const unchanged = existing && dataKey(existing) === dataKey(next);
  const fetchedAt = unchanged ? existing.fetchedAt : new Date().toISOString();
  const out = {
    $comment:
      "Generated by scripts/snapshot.mjs. Do not edit by hand. Prices are public claims on the SEO pages; refresh with `node scripts/snapshot.mjs`, check with `--check`.",
    fetchedAt,
    ...next,
    routeChangedAt: routeChangedAt(existing, next, fetchedAt.slice(0, 10)),
  };
  writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(out, null, 2)}\n`);
  console.log(
    `snapshot: ${unchanged ? "unchanged" : "written"} (${next.hubs.length} hubs, ${next.routes.length} routes, ${next.taxi_companies.length} active companies, ${next.route_taxi_companies.length} links${next.routeTaxiCompaniesDerived ? ", links derived" : ""})`,
  );
}

main().catch((err) => {
  console.error(`snapshot failed: ${err?.message ?? err}`);
  process.exit(1);
});
