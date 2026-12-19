/**
 * The page catalog: one entry per prerendered page. Single source of truth
 * for the prerender list (src/prerender/entries.ts), head tags, JSON-LD,
 * sitemap.xml, llms.txt / llms-full.txt and the client-side head updates.
 *
 * Pages: "/", "/flughafen", 13 airport pages, 28 route pages,
 * "/so-funktionierts", "/faq", "/ueber-uns",
 * "/ratgeber/nachts-gelandet-kein-anschluss", "/bildnachweise" and the three
 * legal pages. Indexability: src/content/gate.ts (airports, routes) and
 * `status: "ready"` (global pages).
 */
import { ALL_CREDITS } from "@/components/home/photos";
import { SITE_NAME } from "@/config/site";
import { termsPath, VERSIONED_TERMS_PAGES } from "@/lib/terms-pages";
import type { FaqItem } from "./types";
import { AIRPORTS } from "./hubs";
import { SNAP_AIRPORTS, SNAP_ROUTES, SNAPSHOT_DATE } from "./snapshot";
import { airportPageData, routePageData, type AirportPageData, type RoutePageData } from "./page-data";
import { fill, type TemplateContext } from "./template";
import howItWorks from "./pages/so-funktionierts";
import faqPage from "./pages/faq";
import about from "./pages/ueber-uns";
import nightGuide from "./pages/nachtguide";
import homeFaq from "./pages/home-faq";
import {
  airportNode,
  articleNode,
  breadcrumbNode,
  faqNode,
  graph,
  itemListNode,
  organizationNode,
  routeServiceNode,
  serviceId,
  webPageNode,
  websiteNode,
  airportId,
  type Crumb,
  type JsonLdNode,
} from "@/seo/jsonld";
import { airportMarkdown, globalMarkdown, routeMarkdown, routesIndexMarkdown } from "@/seo/markdown";

export type PageKind =
  | "home"
  | "airports"
  | "airport"
  | "route"
  | "how"
  | "faq"
  | "about"
  | "guide"
  | "credits"
  | "legal";

export interface PageEntry {
  /** "/flughafen/muenchen/augsburg": lowercase, no trailing slash. */
  path: string;
  kind: PageKind;
  /** Full <title>. */
  title: string;
  description: string;
  h1: string;
  /** false → noindex, not in sitemap.xml or llms files. */
  indexable: boolean;
  /** Why the page is not indexable (empty when indexable). */
  gateFailures: string[];
  /** "YYYY-MM-DD": sitemap <lastmod>, JSON-LD dateModified. Editorial date, never the build time. */
  lastmod: string;
  /** Breadcrumb trail, Start first, the page itself last. Empty for the home page. */
  breadcrumbs: Crumb[];
  ogType: "website" | "article";
  /** Site-relative OG image path (stage B provides the files). */
  ogImage: string;
  ogImageAlt: string;
  /** JSON-LD @graph for this page. */
  jsonLd: () => JsonLdNode;
  /** Markdown version (llms-full.txt). */
  markdown: () => string;
  /** One line for llms.txt (after the link). */
  llmsSummary: string;
  airportSlug?: string;
  routeKey?: string;
}

/** Default OG image until stage B adds per-page images. */
export const DEFAULT_OG_IMAGE = "/og/default.jpg";
/** Describes public/og/default.jpg (photos.ts C09 with logo), used on every page until per-page images exist. */
export const DEFAULT_OG_ALT = "Taxis warten in einer Reihe am Flughafen München, dazu das TaxiTeilen-Logo";
/** og:image size of DEFAULT_OG_IMAGE. */
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

/**
 * The home page renders the home-faq.ts items (src/components/home/
 * HomeFaqSection.tsx), but its JSON-LD carries no FAQPage: most of those
 * questions are also on /faq, and Google wants an FAQ that repeats across a
 * site marked up only once. /faq holds the FAQPage for them
 * (scripts/check-content.mjs fails on a question + answer pair that appears
 * in the FAQPage markup of two pages).
 */
export const HOME_RENDERS_CONTENT_FAQ = true;

/**
 * Legal pages: titles and descriptions as in stage A1, Stand from the pages.
 * `placeholders: true` while the page still shows owner data to fill in
 * ([BETREIBER], [STRASSE], [TELEFON], …): the page is then noindex and stays
 * out of sitemap.xml and llms.txt (the footer link stays). Set it to false
 * once src/pages/{AGB,Datenschutz,Impressum}.tsx are complete (go-live
 * Phase 6); scripts/check-content.mjs fails if an indexable page shows a
 * placeholder.
 */
const LEGAL_PAGES = [
  {
    path: "/agb",
    name: "AGB",
    title: "AGB | TaxiTeilen",
    description:
      "Allgemeine Geschäftsbedingungen von TaxiTeilen: Buchung, Bezahlung, Stornierung und Auszahlung bei geteilten Taxifahrten.",
    h1: "Allgemeine Geschäftsbedingungen",
    lastmod: "2026-12-19",
    placeholders: false,
  },
  {
    path: "/datenschutz",
    name: "Datenschutz",
    title: "Datenschutzerklärung | TaxiTeilen",
    description: "Welche Daten TaxiTeilen verarbeitet, wofür und wie lange, und welche Rechte du hast.",
    h1: "Datenschutzerklärung",
    lastmod: "2026-12-20",
    placeholders: false,
  },
  {
    path: "/impressum",
    name: "Impressum",
    title: "Impressum | TaxiTeilen",
    description: "Anbieterkennzeichnung von TaxiTeilen: Betreiber, Handelsregister, Vertretung und Kontakt.",
    h1: "Impressum",
    lastmod: "2026-12-12",
    placeholders: false,
  },
] as const;

export const START: Crumb = { name: "Start", path: "/" };
export const AIRPORTS_CRUMB: Crumb = { name: "Flughäfen", path: "/flughafen" };

const GLOBAL_CTX: TemplateContext = { where: "global page" };
const g = (text: string, extra?: Partial<TemplateContext>) => fill(text, { ...GLOBAL_CTX, ...extra });

export function filledFaq(items: FaqItem[], t: (s: string) => string): { q: string; a: string }[] {
  return items.map((it) => ({ q: t(it.q), a: t(it.a) }));
}

/** Titles longer than this lose the " | TaxiTeilen" suffix (content-strategy §4: ≤ 60 characters where possible). */
export const TITLE_MAX = 60;

/**
 * Appends " | TaxiTeilen" when the title has no brand yet and the result stays
 * within TITLE_MAX characters. A template that already ends with the suffix
 * loses it when that pushes the title over TITLE_MAX.
 */
export function suffix(title: string): string {
  const brand = ` | ${SITE_NAME}`;
  const bare = title.replace(/\s*\|\s*TaxiTeilen$/, "");
  if (bare.includes(SITE_NAME)) return bare;
  const withBrand = `${bare}${brand}`;
  return withBrand.length <= TITLE_MAX ? withBrand : bare;
}

/**
 * WebPage (+ BreadcrumbList) plus the Organization and WebSite nodes, so the
 * #organization / #website references (isPartOf, provider, author,
 * publisher) resolve within every page's own graph.
 */
function basePageGraph(e: Omit<PageEntry, "jsonLd" | "markdown">, extra: JsonLdNode[] = [], mainEntityId?: string): JsonLdNode {
  const nodes: JsonLdNode[] = [
    organizationNode(),
    websiteNode(),
    webPageNode({
      path: e.path,
      name: e.h1,
      description: e.description,
      dateModified: e.lastmod,
      hasBreadcrumb: e.breadcrumbs.length > 0,
      mainEntityId,
    }),
  ];
  if (e.breadcrumbs.length > 0) nodes.push(breadcrumbNode(e.path, e.breadcrumbs));
  nodes.push(...extra);
  return graph(nodes);
}

// ---------------------------------------------------------------- routes

export function routeTitleDefaults(d: RoutePageData) {
  const r = d.snap;
  return {
    title: `Taxi Flughafen ${r.airport.titleName} ↔ ${r.city.name}: zu viert {p4_today_span} p. P. | ${SITE_NAME}`,
    description:
      "{hub_name} ↔ {city_name}: Richtpreis {richtpreis_both}. Zu viert zahlst du heute {p4_today_both}, am Ende ca. {p4_expected_both} nach Beleg, inkl. {fee_percent} Gebühr. {distance_km} km, etwa {duration_min} Minuten.",
    h1: `Taxi teilen: ${r.hub.name} ↔ ${r.city.name}`,
  };
}

function routeEntry(d: RoutePageData): PageEntry {
  const r = d.snap;
  const defaults = routeTitleDefaults(d);
  const seo = d.content?.seo;
  const base = {
    path: r.path,
    kind: "route" as const,
    title: suffix(d.t(seo?.title ?? defaults.title)),
    description: d.t(seo?.description ?? defaults.description),
    h1: d.t(seo?.h1 ?? defaults.h1),
    indexable: d.gate.indexable,
    gateFailures: d.gate.failures,
    lastmod: d.lastmod,
    breadcrumbs: [START, AIRPORTS_CRUMB, { name: r.airport.searchName, path: `/flughafen/${r.airport.slug}` }, { name: r.city.name, path: r.path }],
    ogType: "website" as const,
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_ALT,
    llmsSummary: d.t("Richtpreis {richtpreis_both} · zu viert heute {p4_today_both}, voraussichtlich {p4_expected_both} pro Person inkl. Gebühr, abgerechnet nach Beleg · {distance_km} km · etwa {duration_min} Min."),
    routeKey: r.key,
    airportSlug: r.airport.slug,
  };
  return {
    ...base,
    jsonLd: () => {
      const extra: JsonLdNode[] = [routeServiceNode(r), airportNode(r.hub.code, r.hub.name, `/flughafen/${r.airport.slug}`)];
      if (d.content?.faq.length) extra.push(faqNode(r.path, filledFaq(d.content.faq, d.t)));
      return basePageGraph(base, extra, serviceId(r.path));
    },
    markdown: () => routeMarkdown(d, base.h1),
  };
}

// ---------------------------------------------------------------- airports

export function airportTitleDefaults(d: AirportPageData) {
  const a = d.snap.airport;
  return {
    title: `Taxi Flughafen ${a.titleName}: Preise und Taxi teilen | ${SITE_NAME}`,
    description: d.snap.mainRoute
      ? `Taxi teilen am ${a.searchName}: ${d.snap.routes.length === 1 ? "eine Strecke" : `${d.snap.routes.length} Strecken`}, zum Beispiel nach {city_name} mit Richtpreis {richtpreis_from_hub}, zu viert heute {p4_today_from_hub}, voraussichtlich {p4_expected_from_hub} pro Person. Abgerechnet wird der Beleg.`
      : `Taxi teilen am ${a.searchName}: Richtpreis vorab, echter Preis laut Beleg, zu gleichen Teilen.`,
    h1: `Taxi teilen am ${a.searchName}`,
  };
}

function airportEntry(d: AirportPageData): PageEntry {
  const a = d.snap.airport;
  const defaults = airportTitleDefaults(d);
  const seo = d.content?.seo;
  const base = {
    path: d.snap.path,
    kind: "airport" as const,
    title: suffix(d.t(seo?.title ?? defaults.title)),
    description: d.t(seo?.description ?? defaults.description),
    h1: d.t(seo?.h1 ?? defaults.h1),
    indexable: d.gate.indexable,
    gateFailures: d.gate.failures,
    lastmod: d.lastmod,
    breadcrumbs: [START, AIRPORTS_CRUMB, { name: a.searchName, path: d.snap.path }],
    ogType: "website" as const,
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_ALT,
    llmsSummary: d.routes.map((rd) => `${rd.snap.city.name} Richtpreis ${rd.t("{richtpreis_both}")}`).join(", "),
    airportSlug: a.slug,
  };
  return {
    ...base,
    jsonLd: () => {
      // Routes that fail the publish gate are not linked (content-strategy §5), so they are left out here too.
      const live = d.routes.filter((rd) => rd.gate.indexable);
      const extra: JsonLdNode[] = [airportNode(d.snap.code, d.snap.hub.name, d.snap.path)];
      if (live.length) {
        extra.push(
          itemListNode(
            d.snap.path,
            `Strecken ab ${d.snap.hub.name}`,
            live.map((rd) => ({ url: rd.snap.path, name: `${rd.snap.hub.name} ↔ ${rd.snap.city.name}`, id: serviceId(rd.snap.path) })),
          ),
          ...live.map((rd) => routeServiceNode(rd.snap)),
        );
      }
      if (d.content?.faq.length) extra.push(faqNode(d.snap.path, filledFaq(d.content.faq, d.t)));
      return basePageGraph(base, extra, airportId(d.snap.path));
    },
    markdown: () => airportMarkdown(d, base.h1),
  };
}

// ---------------------------------------------------------------- global pages

function globalEntry(opts: {
  path: string;
  kind: PageKind;
  crumbName: string;
  title: string;
  description: string;
  h1: string;
  indexable: boolean;
  gateFailures?: string[];
  /** false → no breadcrumb trail (and no BreadcrumbList); the page renders none. */
  breadcrumbs?: boolean;
  lastmod: string;
  ogType?: "website" | "article";
  faq?: { q: string; a: string }[];
  extraNodes?: () => JsonLdNode[];
  markdown: () => string;
  llmsSummary: string;
}): PageEntry {
  const base = {
    path: opts.path,
    kind: opts.kind,
    title: suffix(opts.title),
    description: opts.description,
    h1: opts.h1,
    indexable: opts.indexable,
    gateFailures: opts.gateFailures ?? (opts.indexable ? [] : ["status draft"]),
    lastmod: opts.lastmod,
    breadcrumbs: opts.breadcrumbs === false ? [] : [START, { name: opts.crumbName, path: opts.path }],
    ogType: opts.ogType ?? ("website" as const),
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_ALT,
    llmsSummary: opts.llmsSummary,
  };
  return {
    ...base,
    jsonLd: () => {
      const extra = opts.extraNodes ? opts.extraNodes() : [];
      if (opts.faq?.length) extra.push(faqNode(opts.path, opts.faq));
      return basePageGraph(base, extra);
    },
    markdown: opts.markdown,
  };
}

export const NIGHT_GUIDE_PATH = "/ratgeber/nachts-gelandet-kein-anschluss";

function buildCatalog(): PageEntry[] {
  const airports = SNAP_AIRPORTS.map((a) => airportPageData(a.airport.slug)!);
  const routeData = airports.flatMap((a) => a.routes);

  const homeLastmod = [SNAPSHOT_DATE, homeFaq.updated].sort()[1];
  const homeTitle = "Taxi vom Flughafen teilen, Taxikosten aufteilen | TaxiTeilen";
  const homeDescription = g(
    "Spät gelandet und keine Bahn mehr? Teil dir das Taxi vom Flughafen in die Stadt. Richtpreis pro Strecke, echter Taxipreis zu gleichen Teilen. {airports_count} Flughäfen, {routes_count} Strecken.",
  );
  const homeBase = {
    path: "/",
    kind: "home" as const,
    title: homeTitle,
    description: homeDescription,
    h1: "TaxiTeilen",
    indexable: true,
    gateFailures: [],
    lastmod: homeLastmod,
    breadcrumbs: [],
    ogType: "website" as const,
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_ALT,
    llmsSummary: "Startseite",
  };
  const home: PageEntry = {
    ...homeBase,
    jsonLd: () => {
      const nodes: JsonLdNode[] = [
        organizationNode(),
        websiteNode(),
        webPageNode({ path: "/", name: SITE_NAME, description: homeDescription, dateModified: homeLastmod, hasBreadcrumb: false }),
      ];
      return graph(nodes);
    },
    markdown: () => routesIndexMarkdown("TaxiTeilen", airports),
  };

  const airportsIndex = globalEntry({
    path: "/flughafen",
    kind: "airports",
    crumbName: "Flughäfen",
    title: g("Flughafen-Taxi teilen: {airports_count} Flughäfen, {routes_count} Strecken | TaxiTeilen"),
    description: g(
      "Alle Flughäfen und Strecken von TaxiTeilen mit Richtpreis fürs ganze Taxi und dem voraussichtlichen Preis pro Person, wenn ihr zu viert fahrt. Jede Strecke in beide Richtungen.",
    ),
    h1: "Alle Flughäfen und Strecken",
    indexable: SNAP_ROUTES.length > 0,
    gateFailures: SNAP_ROUTES.length > 0 ? [] : ["snapshot empty"],
    lastmod: SNAPSHOT_DATE,
    extraNodes: () => [
      itemListNode(
        "/flughafen",
        "Flughäfen",
        airports
          .filter((a) => a.gate.indexable)
          .map((a) => ({ url: a.snap.path, name: a.snap.hub.name })),
      ),
    ],
    markdown: () => routesIndexMarkdown("Alle Flughäfen und Strecken", airports),
    llmsSummary: "Alle Flughäfen und Strecken mit Richtpreis und voraussichtlichem Preis pro Person",
  });

  const how = globalEntry({
    path: "/so-funktionierts",
    kind: "how",
    crumbName: "So funktioniert's",
    title: g(howItWorks.seo.title),
    description: g(howItWorks.seo.description),
    h1: g(howItWorks.seo.h1),
    indexable: howItWorks.status === "ready",
    lastmod: howItWorks.updated,
    faq: howItWorks.faq ? filledFaq(howItWorks.faq, (s) => g(s)) : undefined,
    markdown: () => globalMarkdown("how"),
    llmsSummary: "Rollen, Preisformel, Stornierung und Auszahlung",
  });

  const faqEntry = globalEntry({
    path: "/faq",
    kind: "faq",
    crumbName: "Häufige Fragen",
    title: g(faqPage.seo.title),
    description: g(faqPage.seo.description),
    h1: g(faqPage.seo.h1),
    indexable: faqPage.status === "ready",
    lastmod: faqPage.updated,
    faq: filledFaq(
      faqPage.groups.flatMap((gr) => gr.items),
      (s) => g(s),
    ),
    markdown: () => globalMarkdown("faq"),
    llmsSummary: "Preis, Bezahlung, Stornierung, Absagen",
  });

  const aboutEntry = globalEntry({
    path: "/ueber-uns",
    kind: "about",
    crumbName: "Über uns",
    title: g(about.seo.title),
    description: g(about.seo.description),
    h1: g(about.seo.h1),
    indexable: about.status === "ready",
    lastmod: about.updated,
    markdown: () => globalMarkdown("about"),
    llmsSummary: "Betreiber, wie die Richtpreise entstehen",
  });

  const guideTitle = g(nightGuide.seo.title);
  const guideDescription = g(nightGuide.seo.description);
  const guide = globalEntry({
    path: NIGHT_GUIDE_PATH,
    kind: "guide",
    crumbName: "Nachts gelandet",
    title: guideTitle,
    description: guideDescription,
    h1: g(nightGuide.seo.h1),
    indexable: nightGuide.status === "ready",
    lastmod: nightGuide.updated,
    ogType: "article",
    extraNodes: () => [
      articleNode({
        path: NIGHT_GUIDE_PATH,
        headline: g(nightGuide.seo.h1),
        description: guideDescription,
        datePublished: nightGuide.datePublished,
        dateModified: nightGuide.updated,
      }),
    ],
    markdown: () => globalMarkdown("guide"),
    llmsSummary: "Letzte und erste Bahn an deutschen Flughäfen, mit Stand und Quelle",
  });

  const credits = globalEntry({
    path: "/bildnachweise",
    kind: "credits",
    crumbName: "Bildnachweise",
    title: "Bildnachweise | TaxiTeilen",
    description: "Urheber, Lizenzen und Quellen der Fotos auf TaxiTeilen.",
    h1: "Bildnachweise",
    indexable: true,
    lastmod: "2026-12-12",
    markdown: () =>
      [
        "# Bildnachweise",
        "",
        "Urheber, Lizenz und Quelle jedes Fotos auf TaxiTeilen.",
        "",
        ...ALL_CREDITS.map(
          (c) =>
            `- ${c.alt} Foto: ${c.author}. Lizenz: [${c.licence}](${c.licenceUrl}). Quelle: ${c.sourceUrl}. Änderungen: ${c.modifications}.`,
        ),
        "",
      ].join("\n"),
    llmsSummary: "Fotos, Urheber und Lizenzen",
  });

  // AGB in a fixed version (/agb/receipt-2, AGB § 15 Abs. 2): linked from
  // Checkout and the booking confirmation. Prerendered like /agb, but noindex
  // (same text as /agb today), so not in sitemap.xml or llms.txt.
  const agb = LEGAL_PAGES.find((l) => l.path === "/agb")!;
  const versionedTerms = VERSIONED_TERMS_PAGES.map((version) =>
    globalEntry({
      path: termsPath(version),
      kind: "legal",
      crumbName: agb.name,
      title: `AGB, Fassung „${version}“ | TaxiTeilen`,
      description: `Allgemeine Geschäftsbedingungen von TaxiTeilen in der Fassung „${version}“, wie sie für Fahrten aus dieser Fassung gelten.`,
      h1: agb.h1,
      indexable: false,
      gateFailures: ["versioned copy of /agb"],
      breadcrumbs: false,
      lastmod: agb.lastmod,
      markdown: () => `# ${agb.h1}\n\nFassung „${version}“.\n`,
      llmsSummary: agb.description,
    }),
  );

  const legal = LEGAL_PAGES.map((l) =>
    globalEntry({
      path: l.path,
      kind: "legal",
      crumbName: l.name,
      title: l.title,
      description: l.description,
      h1: l.h1,
      indexable: !l.placeholders,
      gateFailures: l.placeholders ? ["placeholder"] : [],
      // The legal pages render no visible breadcrumb, so they get no BreadcrumbList either.
      breadcrumbs: false,
      lastmod: l.lastmod,
      markdown: () => `# ${l.h1}\n\n${l.description}\n`,
      llmsSummary: l.description,
    }),
  );

  return [
    home,
    airportsIndex,
    ...airports.map(airportEntry),
    ...routeData.map(routeEntry),
    how,
    faqEntry,
    aboutEntry,
    guide,
    credits,
    ...legal,
    ...versionedTerms,
  ];
}

let cache: PageEntry[] | null = null;

/** All catalog pages (cached; the data is static per build). */
export function getCatalog(): PageEntry[] {
  if (!cache) cache = buildCatalog();
  return cache;
}

export function getCatalogEntry(path: string): PageEntry | undefined {
  return getCatalog().find((e) => e.path === path);
}

/**
 * true when `path` is a prerendered page that passes the publish gate. Pages
 * link only to such pages (content-strategy §5); a page that fails the gate
 * is still built, but shown as plain text where others would link to it.
 */
export function isLivePath(path: string): boolean {
  return getCatalogEntry(path)?.indexable ?? false;
}

/** Airport slugs and route file names, for writers and tests. */
export function contentFileNames(): { airports: string[]; routes: string[] } {
  return {
    airports: Object.values(AIRPORTS).map((a) => `src/content/airports/${a.slug}.ts`),
    routes: SNAP_ROUTES.map((r) => `src/content/routes/${r.airport.slug}--${r.city.slug}.ts`),
  };
}

export { routePageData };
