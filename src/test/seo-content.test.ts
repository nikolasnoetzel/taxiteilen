import { describe, expect, it } from "vitest";
import { SITE_URL } from "@/config/site";
import { getCatalog, getCatalogEntry, contentFileNames, suffix, TITLE_MAX } from "@/content/catalog";
import { airportGate, PRICE_DECISION_PENDING, routeGate } from "@/content/gate";
import { airportPageData, routePageData } from "@/content/page-data";
import { receiptSeatPrice, schemaPrice, formatEur } from "@/content/prices";
import { allAirportContent, allRouteContent } from "@/content/registry";
import { SNAP_AIRPORTS, SNAP_ROUTES, getSnapRoute } from "@/content/snapshot";
import { fill, placeholders } from "@/content/template";
import type { AirportContent, RouteContent, TimetableSection } from "@/content/types";
import howContent from "@/content/pages/so-funktionierts";
import faqContent from "@/content/pages/faq";
import aboutContent from "@/content/pages/ueber-uns";
import guideContent from "@/content/pages/nachtguide";
import homeFaq from "@/content/pages/home-faq";
import { renderPageHead } from "@/seo/head";
import { renderSitemap } from "@/seo/sitemap";
import { renderRobots } from "@/seo/robots";
import { renderLlmsFullTxt, renderLlmsTxt } from "@/seo/llms";
import { getStaticFiles } from "@/seo/static-files";
import { getPrerenderEntries } from "@/prerender/entries";

const catalog = getCatalog();

// ---------------------------------------------------------------- helpers

const verifiedBlock = (over: Partial<TimetableSection> = {}): TimetableSection => ({
  hasHardNightGap: true,
  paragraphs: ["x"],
  timetableBasis: "Fahrplan 2026",
  stand: "2026-12-12",
  sourceIds: ["S1"],
  needsRecheck: false,
  ...over,
});

function routeContent(key: string, over: Partial<RouteContent> = {}): RouteContent {
  return {
    kind: "route",
    routeKey: key,
    stand: "2026-12-12",
    intro: ["x"],
    facts: [],
    meetingPoint: { paragraphs: ["x"], sourceIds: ["S1"] },
    faq: [],
    sources: [{ id: "S1", url: "https://example.org/fahrplan", title: "Fahrplan", accessed: "2026-12-12" }],
    ownerDecisionPending: false,
    fromHub: verifiedBlock(),
    ...over,
  };
}

/** A snapshot route with companies that is not in PRICE_DECISION_PENDING. */
const freeRoute = SNAP_ROUTES.find((r) => r.companies.length > 0 && !PRICE_DECISION_PENDING.has(r.key))!;

// ---------------------------------------------------------------- gate

describe("publish gate", () => {
  it("passes a route with verified facts, sources, companies and no pending decision", () => {
    expect(routeGate(freeRoute, routeContent(freeRoute.key))).toEqual({ indexable: true, failures: [] });
  });

  it("fails without content, without snapshot route, or without companies", () => {
    expect(routeGate(freeRoute, undefined).indexable).toBe(false);
    expect(routeGate(undefined, routeContent("XXX:nowhere")).indexable).toBe(false);
    expect(routeGate({ ...freeRoute, companies: [] }, routeContent(freeRoute.key)).failures).toContain("no active taxi company");
  });

  it("fails when the night facts need a recheck, have no Stand or no resolvable https source", () => {
    const k = freeRoute.key;
    expect(routeGate(freeRoute, routeContent(k, { fromHub: verifiedBlock({ needsRecheck: true }) })).indexable).toBe(false);
    expect(routeGate(freeRoute, routeContent(k, { fromHub: verifiedBlock({ stand: "" }) })).indexable).toBe(false);
    expect(routeGate(freeRoute, routeContent(k, { fromHub: verifiedBlock({ sourceIds: ["S9"] }) })).indexable).toBe(false);
    expect(
      routeGate(
        freeRoute,
        routeContent(k, { sources: [{ id: "S1", url: "http://example.org", title: "x", accessed: "2026-12-12" }] }),
      ).indexable,
    ).toBe(false);
  });

  it("fails when an owner decision is pending (flag or central price list)", () => {
    expect(routeGate(freeRoute, routeContent(freeRoute.key, { ownerDecisionPending: true })).indexable).toBe(false);
    // Every key on the central price list must exist and must block the page.
    for (const key of PRICE_DECISION_PENDING) {
      const snap = getSnapRoute(key)!;
      expect(snap, key).toBeDefined();
      const g = routeGate(snap, routeContent(key));
      expect(g.indexable, key).toBe(false);
      expect(g.failures.join(" "), key).toMatch(/price decision pending/);
    }
  });

  it("has no price decision pending since the prices were aligned (12.12.2026)", () => {
    // product_price_checks marks every former case "resolved: price aligned".
    for (const key of ["MUC:muenchen", "DRS:dresden", "BER:berlin", "BRE:bremen", "DUS:duesseldorf"]) {
      expect(PRICE_DECISION_PENDING.has(key), key).toBe(false);
    }
    expect(getSnapRoute("MUC:muenchen")!.fixedPriceCents).toBe(9600);
  });

  it("airport passes iff it has content and its main city route passes", () => {
    const a = SNAP_AIRPORTS.find((x) => x.mainRoute && x.mainRoute.key === freeRoute.key) ??
      SNAP_AIRPORTS.find((x) => x.mainRoute && !PRICE_DECISION_PENDING.has(x.mainRoute.key) && x.mainRoute.companies.length > 0)!;
    const main = a.mainRoute!;
    const content = { kind: "airport", ownerDecisionPending: false, sources: [{ id: "S1" }] } as unknown as AirportContent;
    expect(airportGate(a, content, routeContent(main.key)).indexable).toBe(true);
    expect(airportGate(a, undefined, routeContent(main.key)).indexable).toBe(false);
    expect(airportGate(a, content, undefined).indexable).toBe(false);
    expect(airportGate(a, { ...content, ownerDecisionPending: true }, routeContent(main.key)).indexable).toBe(false);
  });
});

// ---------------------------------------------------------------- catalog

describe("catalog", () => {
  it("has every page: home, index, 13 airports, 28 routes, 5 guides, 3 legal, 1 versioned AGB (52)", () => {
    expect(SNAP_AIRPORTS).toHaveLength(13);
    expect(SNAP_ROUTES).toHaveLength(28);
    const paths = catalog.map((e) => e.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of [
      "/",
      "/flughafen",
      "/so-funktionierts",
      "/faq",
      "/ueber-uns",
      "/ratgeber/nachts-gelandet-kein-anschluss",
      "/bildnachweise",
      "/agb",
      "/agb/receipt-2",
      "/datenschutz",
      "/impressum",
    ]) {
      expect(paths, p).toContain(p);
    }
    for (const a of SNAP_AIRPORTS) expect(paths).toContain(a.path);
    for (const r of SNAP_ROUTES) expect(paths).toContain(r.path);
    expect(catalog.filter((e) => e.kind === "airport")).toHaveLength(13);
    expect(catalog.filter((e) => e.kind === "route")).toHaveLength(28);
    expect(catalog).toHaveLength(52);
  });

  it("uses lowercase paths without trailing slash and unique titles", () => {
    for (const e of catalog) expect(e.path).toMatch(/^\/([a-z0-9-]+(\/[a-z0-9-]+)*)?$/);
    const titles = catalog.map((e) => e.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("gives every page a title, description, h1, lastmod and breadcrumbs ending at itself", () => {
    for (const e of catalog) {
      // The brand suffix is dropped only where it would push the title over TITLE_MAX.
      if (!e.title.includes("TaxiTeilen")) expect(e.title.length + " | TaxiTeilen".length, e.path).toBeGreaterThan(TITLE_MAX);
      expect(e.description.length, e.path).toBeGreaterThan(40);
      expect(e.h1, e.path).not.toBe("");
      expect(e.lastmod, e.path).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // Legal pages render no visible breadcrumb and carry none.
      if (e.path !== "/" && e.kind !== "legal") expect(e.breadcrumbs[e.breadcrumbs.length - 1]?.path, e.path).toBe(e.path);
    }
  });

  it("keeps titles short: warns above 60 characters, fails above 70 (content-strategy §4, tech-plan §4.8)", () => {
    const long = catalog.filter((e) => e.title.length > TITLE_MAX);
    if (long.length) {
      console.warn(`${long.length} title(s) over ${TITLE_MAX} characters:\n${long.map((e) => `  ${e.title.length} ${e.path}: ${e.title}`).join("\n")}`);
    }
    for (const e of catalog) expect(e.title.length, `${e.path}: ${e.title}`).toBeLessThanOrEqual(70);
  });

  it("adds the brand suffix only while the title stays within TITLE_MAX", () => {
    expect(suffix("Bildnachweise")).toBe("Bildnachweise | TaxiTeilen");
    expect(suffix("Bildnachweise | TaxiTeilen")).toBe("Bildnachweise | TaxiTeilen");
    expect(suffix("So funktioniert TaxiTeilen")).toBe("So funktioniert TaxiTeilen");
    const long = "x".repeat(55);
    expect(suffix(long)).toBe(long);
    expect(suffix(`${long} | TaxiTeilen`)).toBe(long);
  });

  it("keeps pages without content, with pending decisions or unverified facts noindex", () => {
    for (const e of catalog.filter((x) => x.kind === "route")) {
      const d = routePageData(getSnapRoute(e.routeKey!)!);
      expect(e.indexable, e.path).toBe(d.gate.indexable);
      if (!d.content || PRICE_DECISION_PENDING.has(e.routeKey!)) expect(e.indexable, e.path).toBe(false);
    }
    for (const e of catalog.filter((x) => x.kind === "airport")) {
      expect(e.indexable, e.path).toBe(airportPageData(e.airportSlug!)!.gate.indexable);
    }
    expect(getCatalogEntry("/flughafen/muenchen/muenchen")!.indexable).toBe(true);
    expect(getCatalogEntry("/flughafen/muenchen")!.indexable).toBe(true);
    expect(getCatalogEntry("/bildnachweise")!.indexable).toBe(true);
    expect(getCatalogEntry("/")!.indexable).toBe(true);
    // Legal pages carry the operator data (go-live Phase 6): indexable, still without a breadcrumb.
    for (const p of ["/agb", "/datenschutz", "/impressum"]) {
      const e = getCatalogEntry(p)!;
      expect(e.indexable, p).toBe(true);
      expect(e.gateFailures, p).toEqual([]);
      expect(e.breadcrumbs, p).toEqual([]);
    }
    // AGB in a fixed version (§ 15 Abs. 2): prerendered for the Checkout link,
    // noindex (same text as /agb), so neither in sitemap.xml nor in llms.txt.
    const versioned = getCatalogEntry("/agb/receipt-2")!;
    expect(versioned.kind).toBe("legal");
    expect(versioned.indexable).toBe(false);
    expect(versioned.gateFailures).toEqual(["versioned copy of /agb"]);
    expect(versioned.breadcrumbs).toEqual([]);
    expect(versioned.title).toBe("AGB, Fassung „receipt-2“ | TaxiTeilen");
  });

  it("lists the content file name of every airport and route", () => {
    const { airports, routes } = contentFileNames();
    expect(airports).toHaveLength(13);
    expect(routes).toHaveLength(28);
    expect(airports).toContain("src/content/airports/muenchen.ts");
    expect(routes).toContain("src/content/routes/muenchen--muenchen.ts");
    expect(routes).toContain("src/content/routes/hamburg--kiel.ts");
  });

  it("feeds the prerender list (catalog + 404)", () => {
    const entries = getPrerenderEntries();
    expect(entries).toHaveLength(catalog.length + 1);
    expect(entries[entries.length - 1].outFile).toBe("404.html");
  });
});

// ---------------------------------------------------------------- head + JSON-LD

function jsonLdOf(head: string): unknown[] {
  return [...head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}

describe("head and JSON-LD", () => {
  it("renders an absolute canonical on SITE_URL, robots matching indexable, and parseable JSON-LD", () => {
    for (const e of catalog) {
      const head = renderPageHead(e);
      const canonical = head.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
      expect(canonical, e.path).toBe(e.path === "/" ? `${SITE_URL}/` : `${SITE_URL}${e.path}`);
      expect(head.match(/<title>/g), e.path).toHaveLength(1);
      expect(head.includes("noindex"), e.path).toBe(!e.indexable);
      expect(head, e.path).toContain(`${SITE_URL}/og/default.jpg`);
      const ld = jsonLdOf(head);
      expect(ld.length, e.path).toBeGreaterThan(0);
    }
  });

  it("puts Organization + WebSite on home without placeholder contact data", () => {
    const head = renderPageHead(getCatalogEntry("/")!);
    const graph = (jsonLdOf(head)[0] as { "@graph": { "@type": string | string[] }[] })["@graph"];
    const types = graph.flatMap((n) => [n["@type"]].flat());
    expect(types).toContain("Organization");
    expect(types).toContain("WebSite");
    expect(head).not.toMatch(/telephone|"email"|example\.com|XXX/);
  });

  it("prices route Offers with the receipt model (charged today, 4 seats, from the airport)", () => {
    for (const r of SNAP_ROUTES) {
      const head = renderPageHead(getCatalogEntry(r.path)!);
      const text = JSON.stringify(jsonLdOf(head));
      const p4 = receiptSeatPrice(r.pricing, "from_hub", 4);
      expect(text, r.path).toContain(`"price":"${schemaPrice(p4.todayCents)}"`);
      expect(text, r.path).toContain("Puffer");
      expect(text, r.path).toContain("BreadcrumbList");
    }
  });

  it("adds FAQPage only where the FAQ is rendered", () => {
    const faq = JSON.stringify(jsonLdOf(renderPageHead(getCatalogEntry("/faq")!)));
    expect(faq).toContain("FAQPage");
    const muc = JSON.stringify(jsonLdOf(renderPageHead(getCatalogEntry("/flughafen/muenchen/muenchen")!)));
    expect(muc).toContain("FAQPage");
    const guide = JSON.stringify(jsonLdOf(renderPageHead(getCatalogEntry("/ratgeber/nachts-gelandet-kein-anschluss")!)));
    expect(guide).toContain("Article");
  });

  it("marks up each FAQ question+answer pair on one page only; the home FAQ repeats /faq and carries none (live audit F02)", () => {
    expect(JSON.stringify(jsonLdOf(renderPageHead(getCatalogEntry("/")!)))).not.toContain("FAQPage");
    type Q = { name: string; acceptedAnswer?: { text: string } };
    type LdNode = { "@type"?: string | string[]; "@graph"?: LdNode[]; mainEntity?: Q[] };
    const seen = new Map<string, string>();
    for (const e of catalog) {
      for (const ld of jsonLdOf(renderPageHead(e)) as LdNode[]) {
        for (const n of [ld, ...(ld["@graph"] ?? [])]) {
          if (![n["@type"]].flat().includes("FAQPage")) continue;
          for (const q of n.mainEntity ?? []) {
            const key = `${q.name}\u0000${q.acceptedAnswer?.text ?? ""}`;
            const first = seen.get(key) ?? e.path;
            expect(first, `${e.path} repeats "${q.name}"`).toBe(e.path);
            seen.set(key, first);
          }
        }
      }
    }
  });
});

// ---------------------------------------------------------------- static files

describe("sitemap, robots, llms", () => {
  it("sitemap.xml lists exactly the indexable pages, with lastmod", () => {
    const xml = renderSitemap(catalog);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const expected = catalog.filter((e) => e.indexable).map((e) => (e.path === "/" ? `${SITE_URL}/` : `${SITE_URL}${e.path}`));
    expect(locs.sort()).toEqual(expected.sort());
    expect(xml.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(expected.length);
    for (const e of catalog.filter((x) => !x.indexable)) expect(xml).not.toContain(`${SITE_URL}${e.path}<`);
  });

  it("robots.txt allows everything, AI bots included, and names the sitemap", () => {
    const txt = renderRobots();
    for (const ua of ["*", "GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot", "OAI-SearchBot"]) {
      expect(txt).toContain(`User-agent: ${ua}\n`);
    }
    expect(txt).toContain("Allow: /");
    expect(txt).not.toMatch(/Disallow/);
    expect(txt).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
  });

  it("llms.txt and llms-full.txt only link indexable pages", () => {
    const short = renderLlmsTxt(catalog);
    const full = renderLlmsFullTxt(catalog);
    for (const e of catalog.filter((x) => !x.indexable)) {
      expect(short, e.path).not.toContain(`(${SITE_URL}${e.path})`);
      expect(full, e.path).not.toContain(`${SITE_URL}${e.path}\n`);
    }
    for (const e of catalog.filter((x) => x.indexable && x.path !== "/")) expect(short, e.path).toContain(`${SITE_URL}${e.path}`);
    // Markdown links inside llms-full.txt point only at indexable pages too.
    const indexablePaths = new Set(catalog.filter((x) => x.indexable).map((x) => x.path));
    for (const m of full.matchAll(/\]\((https:\/\/[^)\s]+)\)/g)) {
      if (!m[1].startsWith(SITE_URL)) continue;
      const p = m[1].slice(SITE_URL.length).split("#")[0] || "/";
      expect(indexablePaths.has(p), `llms-full.txt links ${m[1]}`).toBe(true);
    }
    expect(short).not.toMatch(/bis zu 75/);
  });

  it("getStaticFiles returns the four files", () => {
    expect(getStaticFiles().map((f) => f.file)).toEqual(["sitemap.xml", "robots.txt", "llms.txt", "llms-full.txt"]);
  });
});

// ---------------------------------------------------------------- content lint

const BANNED = [
  /bis zu 75/i,
  /—/, // em dash
  /\bnahtlos/i,
  /revolution/i,
  /Mehrwert/,
  /gewährleist/i,
  /sicherstell/i,
  /\bentscheidend/i,
  /\bbietet\b/,
  /verfügt über/i,
  /Uber|Bolt|FreeNow|Free Now|Lyft|ShareNow|Share Now|Miles|Lime|Tier\b|Voi\b/,
  /Verspätungs-?(alarm|benachrichtigung)|benachrichtigen wir dich|automatisch.*Verspätung/i,
];
/** Keys whose strings are reader-facing copy (facts' value fields and internal notes are excluded). */
const COPY_KEYS = new Set(["intro", "paragraphs", "q", "a", "text", "list", "heading", "title", "notes", "label", "h1", "description"]);

function copyStrings(node: unknown, key = "", out: { key: string; s: string }[] = []): { key: string; s: string }[] {
  if (typeof node === "string") {
    if (COPY_KEYS.has(key)) out.push({ key, s: node });
  } else if (Array.isArray(node)) {
    for (const n of node) copyStrings(n, key, out);
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "sources" || k === "images" || k === "doNotClaim" || k === "ownerDecisionNote") continue;
      copyStrings(v, k, out);
    }
  }
  return out;
}

function sourceIdRefs(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => sourceIdRefs(n, out));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "sourceIds" && Array.isArray(v)) out.push(...(v as string[]));
      else sourceIdRefs(v, out);
    }
  }
  return out;
}

const pageModules = [
  { name: "so-funktionierts", c: howContent },
  { name: "faq", c: faqContent },
  { name: "ueber-uns", c: aboutContent },
  { name: "nachtguide", c: guideContent },
  { name: "home-faq", c: homeFaq },
];

describe("content lint", () => {
  const all: { name: string; c: AirportContent | RouteContent; t: (s: string) => string }[] = [
    ...allAirportContent().map((c) => ({ name: `airports/${c.airportSlug}`, c, t: airportPageData(c.airportSlug)!.t })),
    ...allRouteContent().map((c) => ({ name: `routes/${c.routeKey}`, c, t: routePageData(getSnapRoute(c.routeKey)!).t })),
  ];

  it("has the Munich example pair", () => {
    expect(all.map((x) => x.name)).toEqual(expect.arrayContaining(["airports/muenchen", "routes/MUC:muenchen"]));
  });

  it("uses no banned words, no em dash, no hand-typed euro amounts in copy", () => {
    for (const { name, c } of [...all, ...pageModules]) {
      for (const { key, s } of copyStrings(c)) {
        for (const re of BANNED) expect(s, `${name} ${key}: ${re}`).not.toMatch(re);
        expect(s, `${name} ${key}: use a price placeholder or {fact:id}`).not.toMatch(/\d\s?(€|Euro\b)/);
      }
    }
  });

  it("resolves every placeholder", () => {
    for (const { name, c, t } of all) for (const { s } of copyStrings(c)) expect(() => t(s), `${name}: ${s}`).not.toThrow();
    for (const { name, c } of pageModules) {
      for (const { s } of copyStrings(c)) expect(() => fill(s, { where: name }), `${name}: ${s}`).not.toThrow();
    }
  });

  it("resolves every sourceId to a listed https source", () => {
    for (const { name, c } of all) {
      const ids = new Set(c.sources.filter((s) => s.url.startsWith("https://")).map((s) => s.id));
      for (const id of sourceIdRefs(c)) expect(ids.has(id), `${name}: ${id}`).toBe(true);
    }
  });

  it("never states doNotClaim phrases", () => {
    for (const { name, c, t } of all) {
      const text = copyStrings(c).map(({ s }) => t(s)).join("\n").toLowerCase();
      for (const p of c.doNotClaim ?? []) expect(text, `${name}: ${p}`).not.toContain(p.toLowerCase());
    }
  });

  it("shows no clock times in blocks that need a recheck", () => {
    const blocks = (c: AirportContent | RouteContent): TimetableSection[] =>
      c.kind === "airport" ? [c.night] : [c.fromHub, ...(c.toHub ? [c.toHub] : [])];
    for (const { name, c } of all) {
      for (const b of blocks(c)) {
        if (!b.needsRecheck) continue;
        const text = copyStrings(b).map(({ s }) => s).join("\n");
        expect(text, name).not.toMatch(/\b\d{1,2}:\d{2}\b/);
      }
      for (const b of blocks(c)) {
        for (const row of b.rows ?? []) {
          if (row.needsRecheck) expect(`${row.last} ${row.first}`, `${name} ${row.destination}`).not.toMatch(/\d{1,2}:\d{2}/);
        }
      }
    }
  });

  // Live audit 12.12.2026: guards so these errors cannot come back.

  it("numbers sources S1 to Sn without gaps and links readable https pages, no API endpoints (F01, F31)", () => {
    for (const { name, c } of [...all, ...pageModules]) {
      const sources = (c as { sources?: { id: string; url: string }[] }).sources ?? [];
      expect(sources.map((s) => s.id), name).toEqual(sources.map((_, i) => `S${i + 1}`));
      for (const s of sources) {
        const u = new URL(s.url);
        expect(u.protocol, `${name} ${s.id}`).toBe("https:");
        expect(u.hostname, `${name} ${s.id}: API host`).not.toMatch(/^(api|webapi|rest)\.|\.transport\.rest$/i);
        expect(u.pathname, `${name} ${s.id}: API path`).not.toMatch(/(^|\/)(api|webapi|rest)(\/|$)|\.json$/i);
      }
    }
  });

  it("gives every way into town a travel time (F10, F31)", () => {
    for (const c of allAirportContent()) {
      for (const row of c.waysIntoTown?.rows ?? []) expect(row.travelTime.trim(), `${c.airportSlug} ${row.mode}`).not.toBe("");
    }
  });

  it("states payout timing as \"frühestens 48 Stunden\" (F03)", () => {
    const payout = /48 Stunden nach (der |dem )?(Abfahrt|Fahrt|Abflug)|nach 48 Stunden/g;
    const texts = [
      ...all.flatMap(({ name, c, t }) => copyStrings(c).map(({ s }) => ({ name, s: t(s) }))),
      ...pageModules.flatMap(({ name, c }) => copyStrings(c).map(({ s }) => ({ name, s: fill(s, { where: name }) }))),
    ];
    for (const { name, s } of texts) {
      for (const m of s.matchAll(payout)) {
        const before = s.slice(Math.max(0, m.index! - 80), m.index);
        if (/\b(bis|innerhalb von|spätestens)\s*$/i.test(before)) continue; // a deadline, not a payout date
        expect(before, `${name}: ${s}`).toMatch(/frühestens|nicht vor/i);
      }
    }
  });

  it("addresses the reader with du, never with Sie/Ihr (quotes in „…“ excepted) (F32)", () => {
    const formal = /(?<=[a-zäöüß,;)]\s+)(Sie|Ihnen|Ihr|Ihre|Ihrem|Ihren|Ihrer|Ihres)\b/;
    const quotes = /„[^“”]*[“”]|“[^”]*”|"[^"]*"|»[^«]*«/g;
    for (const { name, c } of [...all, ...pageModules]) {
      for (const { key, s } of copyStrings(c)) expect(s.replace(quotes, " "), `${name} ${key}`).not.toMatch(formal);
      // Fact notes can be reader-facing too.
      for (const f of JSON.stringify(c).match(/"note":"(?:[^"\\]|\\.)*"/g) ?? []) {
        expect(JSON.parse(`{${f}}`).note.replace(quotes, " "), `${name} note`).not.toMatch(formal);
      }
    }
  });

  it("never prints the same amount twice in \"X beziehungsweise X\" (F30)", () => {
    const pair = /(\d[\d.]*(?:,\d{2})?\s?€)\s+(?:beziehungsweise|bzw\.|oder|und)\s+(\d[\d.]*(?:,\d{2})?\s?€)/g;
    for (const { name, c, t } of all) {
      for (const { s } of copyStrings(c)) {
        for (const m of t(s).matchAll(pair)) expect(m[2], `${name}: ${t(s)}`).not.toBe(m[1]);
      }
    }
  });

  it("names Kiel and Lübeck with their own Richtpreis in the Hamburg copy (F30)", () => {
    // The Richtpreise differ (Kiel 170 €, Lübeck 165 € from the airport), so no "je".
    const t = (s: string) => fill(s, { route: getSnapRoute("HAM:hamburg"), hubCode: "HAM", where: "test" }).replace(/\u00a0/g, " ");
    const faq = t("{kiel.richtpreis_from_hub} / {luebeck.richtpreis_from_hub}");
    expect(faq).toBe("170 € / 165 €");
  });

  it("pins the Kiel example of the receipt model (owner decision 17.12.2026)", () => {
    const kiel = getSnapRoute("HAM:kiel")!;
    const p = receiptSeatPrice(kiel.pricing, "to_hub", 4);
    expect(p).toMatchObject({
      richtpreisCents: 16_000, seatCents: 4_000, feeCents: 600, bufferCents: 920, todayCents: 5_520,
      expectedCents: 4_600, maxCents: 6_900, maxTopupCents: 1_380, rangeLowCents: 4_284, rangeHighCents: 4_888,
      aboveCapFareCents: 21_000, aboveCapPayCents: 6_038, aboveCapTopupCents: 518,
    });
    const t = (s: string) => fill(s, { route: kiel, where: "test" }).replace(/\u00a0/g, " ");
    expect(t("{p4_today} {p4_expected} {p4_max} {fare_range_to_hub} {cap_to_hub} {max_fare_to_hub}")).toBe(
      "55,20 € 46,00 € 69,00 € 149 € bis 170 € 192 € 240 €",
    );
  });

  it("lists placeholders that exist (sanity check of the template helper)", () => {
    expect(placeholders("Ab {p4_today} pro Person, {fact:x}")).toEqual(["p4_today", "fact:x"]);
    expect(() => fill("{p4_rider}", { route: getSnapRoute("HAM:kiel"), where: "test" })).toThrow(/Unknown placeholder/);
    expect(() => fill("{fixed_price}", { route: getSnapRoute("HAM:kiel"), where: "test" })).toThrow(/Unknown placeholder/);
    expect(formatEur(4500)).toBe("45 €");
  });
});
