/**
 * Content model for the prerendered SEO pages.
 *
 * Rules:
 * - Numbers of our product (fixed price, per-person prices, km, minutes) are
 *   NEVER stored here. Templates compute them from routes.snapshot.json and
 *   src/lib/pricing.ts. In copy, use placeholders such as {fixed_price} or
 *   {p4_rider} (src/content/template.ts lists them all).
 * - Third-party facts (timetables, tariffs, quotes) live in `facts` with a
 *   visible Stand and at least one source. In copy, reference them with
 *   {fact:<id>} so the number is printed from the fact (and replaced by
 *   "wird geprüft" when the fact needs a recheck).
 * - Copy is German, "du", no em dashes, none of the banned words in
 *   copy/README.md. src/test/content-lint.test.ts enforces the mechanical part.
 */

/** "YYYY-MM-DD". */
export type IsoDate = string;

/**
 * A copy string. May contain placeholders in curly braces, e.g.
 * "Zu viert zahlst du {p4_rider}." Unknown placeholders fail the build.
 */
export type Copy = string;

/** One source, listed in the page's "Quellen" block. Facts point to it by id. */
export interface Source {
  /** Page-local id, "S1", "S2", … */
  id: string;
  /** https URL. */
  url: string;
  /** Human-readable title, e.g. "MVV-Fahrplanauskunft, Abfahrten Flughafen München, Nacht 15./16.12.2026". */
  title: string;
  /** Date the source was read. */
  accessed: IsoDate;
}

/**
 * One third-party fact (timetable time, tariff, official statement, place).
 * Rendered in fact boxes (<dl>) with its Stand and source links.
 */
export interface Fact {
  /** Page-local id, referenced from copy as {fact:<id>}. kebab-case. */
  id: string;
  /** Short label, e.g. "Letzte S8 zum Hauptbahnhof". */
  label: string;
  /** The value as it may be printed, e.g. "1:24 Uhr, an München Hbf 2:04 Uhr". */
  value: string;
  /** Date the fact was verified. Shown as "Stand". */
  stand: IsoDate;
  /** Ids of entries in the page's `sources`. At least one. */
  sourceIds: string[];
  /**
   * true → the value is NOT shown (templates print "wird geprüft"), and a
   * route whose night block needs a recheck is not indexable. Mirrors
   * verified-facts.json → needs_recheck.
   */
  needsRecheck: boolean;
  /** Optional qualifier printed after the value, e.g. "Nächte auf Sa und So zusätzlich 1:44 Uhr". */
  note?: string;
}

/** A block of prose with an optional heading. */
export interface ProseSection {
  heading?: string;
  paragraphs: Copy[];
  /** Facts rendered as a <dl> below the prose; also usable as {fact:id} anywhere on the page. */
  facts?: Fact[];
}

/** One row of a night table: last and first connection to one destination. */
export interface NightRow {
  /** Destination as printed, e.g. "München Hbf". */
  destination: string;
  /** Last connection, e.g. "S8 um 1:24 Uhr, an 2:04 Uhr (jede Nacht)". */
  last: string;
  /** First connection after the gap, e.g. "S8 um 4:04 Uhr, an 4:44 Uhr". */
  first: string;
  /** Gap as printed, e.g. "ca. 1:25 bis 4:04 Uhr". Omit when there is no gap. */
  gap?: string;
  stand: IsoDate;
  sourceIds: string[];
  /** true → last/first/gap print "wird geprüft". */
  needsRecheck: boolean;
}

/**
 * Timetable block (night arrival or trip to the airport). Templates add the
 * Stand line, the source links and always end the block with
 * "Baustellen und Ausfälle prüfst du am Reisetag in der Fahrplanauskunft."
 */
export interface TimetableSection {
  heading?: string;
  /** false → public transport runs all night (or at least hourly). Copy must say so (content-strategy §8). */
  hasHardNightGap: boolean;
  /** Prose before the table. Placeholders allowed. */
  paragraphs: Copy[];
  /** Table rows (optional for route pages, which can use `facts` only). */
  rows?: NightRow[];
  /** Timetable facts shown as a <dl>. */
  facts?: Fact[];
  /** Notes printed below the table (weekday classes, "nur mit Fernverkehrsfahrkarte" …). */
  notes?: Copy[];
  /** Which timetable the data belong to, e.g. "Fahrplan ab 13.12.2026 (MVV-Auskunft, Nächte 15./16. und 18./19.12.2026)". */
  timetableBasis: string;
  stand: IsoDate;
  /** Ids of entries in the page's `sources` backing the block. At least one for the gate. */
  sourceIds: string[];
  /** Route-level needs_recheck from verified-facts.json. true → the page is not indexable. */
  needsRecheck: boolean;
}

/** FAQ entry. The answer may use placeholders; numbers come from data. */
export interface FaqItem {
  q: string;
  a: Copy;
  sourceIds?: string[];
}

/** Credit for a photo used on the page (also listed on /bildnachweise). */
export interface ImageCredit {
  /** Shortlist id from research/images/shortlist.json, e.g. "C09". */
  id: string;
  alt: string;
  author: string;
  licence: string;
  licenceUrl?: string;
  sourceUrl: string;
  /** e.g. "zugeschnitten und verkleinert". */
  modifications?: string;
  creditRequired: boolean;
}

/** SEO overrides. Defaults come from the catalog (src/content/catalog.ts). */
export interface SeoOverrides {
  /** Full <title> incl. "| TaxiTeilen". Placeholders allowed. */
  title?: Copy;
  /** Meta description, ≤ 160 characters after filling. Placeholders allowed. */
  description?: Copy;
  h1?: Copy;
  /** Verbatim search phrasings (keywords/clusters.md). Not rendered. */
  primaryQueries?: string[];
}

/** Fields shared by airport and route content. */
interface PageContentBase {
  /** Editorial date of the page: newest Stand of its facts. Used for <lastmod> and "Stand". */
  stand: IsoDate;
  seo?: SeoOverrides;
  /** Answer-first paragraph(s): 2–3 sentences with the key numbers. Placeholders allowed. */
  intro: Copy[];
  /** Fact box at the top ("Auf einen Blick"): official prices, tariff, statements. */
  facts: Fact[];
  /** "Was ein Taxi kostet": official tariff context. Use {fact:…} for numbers. */
  taxiCost?: ProseSection;
  /** Meeting point and taxi rank. The initiator sets the exact point; say so. */
  meetingPoint: ProseSection & { sourceIds: string[] };
  /** Local tips (luggage, terminals, booking ahead …). Plain sentences, no bold labels. */
  localTips?: Copy[];
  faq: FaqItem[];
  sources: Source[];
  images?: ImageCredit[];
  /**
   * true → noindex and left out of sitemap/llms until the owner decides
   * (e.g. our fixed price is above an official fixed price). The page must
   * then state the official figure in `facts`.
   */
  ownerDecisionPending: boolean;
  /** Why the decision is pending. Not rendered. */
  ownerDecisionNote?: string;
  /** Sentences the copy must never contain (verified-facts.json → do_not_claim). Checked by the content lint. */
  doNotClaim?: string[];
}

/**
 * Airport page /flughafen/{airportSlug}. File: src/content/airports/{airportSlug}.ts,
 * default export of type AirportContent.
 */
export interface AirportContent extends PageContentBase {
  kind: "airport";
  /** Must equal the file name and AIRPORTS[code].slug (src/content/hubs.ts). */
  airportSlug: string;
  /** IATA code, e.g. "MUC". */
  hubCode: string;
  /** Section id "nachts": last and first connections for every route of the hub. Required. */
  night: TimetableSection;
  /** "Alle Wege in die Stadt" table. Ride-hailing/car sharing only as one generic row, no brands. */
  waysIntoTown?: {
    heading?: string;
    /**
     * travelTime is required: an empty cell shows a lone "Fahrzeit" label on
     * phones (live audit F10). Write "von uns nicht geprüft" when it is unknown.
     */
    rows: { mode: string; travelTime: Copy; night: Copy; sourceIds?: string[] }[];
    paragraphs?: Copy[];
  };
}

/**
 * Route page /flughafen/{airportSlug}/{citySlug}, one page for both
 * directions. File: src/content/routes/{airportSlug}--{citySlug}.ts, default
 * export of type RouteContent.
 */
export interface RouteContent extends PageContentBase {
  kind: "route";
  /** "{IATA}:{citySlug}", e.g. "MUC:augsburg". Must match the file name. */
  routeKey: string;
  /** "Vom Flughafen nach {Stadt}" (section id "nachts"). The publish gate reads this block. Required. */
  fromHub: TimetableSection;
  /** "Von {Stadt} zum Flughafen" (section id "zum-flughafen"). */
  toHub?: TimetableSection;
  /** Official taxi context for this destination (fixed price zone, "frei zu vereinbaren" …). */
  taxiContext?: ProseSection & { sourceIds: string[] };
}

/** Status of a global page: only "ready" pages are indexable. */
export type GlobalPageStatus = "draft" | "ready";

interface GlobalPageBase {
  status: GlobalPageStatus;
  /** Editorial date, used for <lastmod> and "Stand". */
  updated: IsoDate;
  seo: { title: string; description: string; h1: string };
  intro: Copy[];
}

/** /so-funktionierts */
export interface HowItWorksContent extends GlobalPageBase {
  /** Numbered steps (rendered as <ol>, title as h3). */
  steps: { title: string; text: Copy }[];
  /** Further sections (money, cancellation, payout). */
  sections: (ProseSection & { id?: string; list?: Copy[] })[];
  /** Route key whose numbers fill the 2/3/4-seat example table, e.g. "HAM:kiel". */
  exampleRouteKey: string;
  faq?: FaqItem[];
}

/** /faq */
export interface FaqPageContent extends GlobalPageBase {
  groups: { heading: string; id?: string; items: FaqItem[] }[];
}

/** /ueber-uns */
export interface AboutContent extends GlobalPageBase {
  sections: (ProseSection & { id?: string; list?: Copy[] })[];
}

/** /ratgeber/nachts-gelandet-kein-anschluss */
export interface NightGuideContent extends GlobalPageBase {
  /** Article dates for JSON-LD. */
  datePublished: IsoDate;
  /** Sections before the airport table (e.g. "Vor dem Abflug"). */
  before: (ProseSection & { id?: string; list?: Copy[] })[];
  /** Sections after the table (e.g. "Nach der Landung"). */
  after: (ProseSection & { id?: string; list?: Copy[] })[];
  sources: Source[];
}

/** Home FAQ (src/content/pages/home-faq.ts). */
export interface HomeFaqContent {
  updated: IsoDate;
  /** Route key used for example numbers in answers ({HAM:kiel.p4_rider}). */
  exampleRouteKey: string;
  items: FaqItem[];
}
