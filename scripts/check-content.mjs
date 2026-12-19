#!/usr/bin/env node
/**
 * Content QA on the built site (dist/). Run after `npm run build`:
 *
 *   npm run check:content            all checks, exit 1 on any failure
 *   node scripts/check-content.mjs --verbose   also print every page's numbers
 *
 * Checks (content-strategy.md §6.3/§6.4, copy/README.md):
 *   a) rendered text has no banned words or patterns: em dash, "bis zu 75",
 *      serif accents, ride-hailing / car-sharing brands, editor notes
 *      ("[REDAKTION"), fake phone numbers ("123456789"), the README's banned
 *      words (not on the legal pages); owner-data placeholders such as
 *      [BETREIBER] or [TELEFON] fail on indexable pages and are listed as
 *      warnings on noindex pages; public/manifest.webmanifest is scanned too;
 *   b) every euro amount in a page's visible text is a value of the receipt
 *      model computed from the route snapshot with the shared settlement math
 *      (src/content/prices.ts receiptAmounts: Richtpreis, cap, maximum fare,
 *      fare range, share, fee, buffer, today, expected, maximum, top-up and
 *      the example rows, both directions, 2 to 8 seats), or an official
 *      figure from a Fact.value / source title of that page's content; every
 *      route page shows its Richtpreis per direction and, from the airport
 *      with 4 seats, "today" and "voraussichtlich", and its JSON-LD Offer
 *      carries "today";
 *   c) 5-word-shingle similarity of the route pages' main text after
 *      stripping numbers, times, prices and place names: no pair above
 *      SIMILARITY_LIMIT (Jaccard);
 *   d) no fact that needs a recheck is rendered as a number: Fact values with
 *      needsRecheck, and clock times of routes that verified-facts marks
 *      needs_recheck, do not appear on that route's or airport's page;
 *   e) copy guards from the live audit of 12.12.2026: no formal "Sie/Ihr/
 *      Ihnen" addressing the reader (quotes in „…“ excepted; a list letter
 *      "a)" starts a sentence; on legal pages the statutory model texts in
 *      [data-gesetzliches-muster], i.e. Widerrufsbelehrung and
 *      Muster-Widerrufsformular, keep the Sie-form of the law), no FAQPage
 *      question+answer pair marked up on two pages, no payout timing without
 *      "frühestens" ("48 Stunden nach der Abfahrt" alone promises a fixed
 *      date, but payouts wait while a no-show report is open), no empty
 *      table cells, no source link that is not https or points at a raw API
 *      endpoint, no "X € beziehungsweise X €" with the same amount, every
 *      route page says that a higher fare is shared by all ("Mehrbetrag")
 *      and settled by the receipt ("Beleg"); receipt model guards (owner
 *      decisions 17.12.2026): no "Mehr zahlst du nie", "fester Anteil",
 *      "steht fest", "trägt ... die Differenz", "fester Preis", and no
 *      "Festpreis" as our own price ("Festpreis der Strecke", "Festpreis bei
 *      TaxiTeilen", "geteilt durch"); official or agreed taxi Festpreise stay.
 *
 * Content and prices are loaded through Vite's SSR module loader, so this
 * script reads the same TypeScript the build uses. No network access.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createServer } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const VERBOSE = process.argv.includes("--verbose");
const SIMILARITY_LIMIT = 0.6;

if (!existsSync(path.join(dist, "index.html"))) {
  console.error("check-content: dist/ is missing. Run `npm run build` first.");
  process.exit(2);
}

// ------------------------------------------------------------ load content

const vite = await createServer({
  root,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
});
let mod;
try {
  mod = {
    catalog: await vite.ssrLoadModule("/src/content/catalog.ts"),
    snapshot: await vite.ssrLoadModule("/src/content/snapshot.ts"),
    prices: await vite.ssrLoadModule("/src/content/prices.ts"),
    registry: await vite.ssrLoadModule("/src/content/registry.ts"),
    hubs: await vite.ssrLoadModule("/src/content/hubs.ts"),
    pages: {
      "so-funktionierts": (await vite.ssrLoadModule("/src/content/pages/so-funktionierts.ts")).default,
      faq: (await vite.ssrLoadModule("/src/content/pages/faq.ts")).default,
      "ueber-uns": (await vite.ssrLoadModule("/src/content/pages/ueber-uns.ts")).default,
      nachtguide: (await vite.ssrLoadModule("/src/content/pages/nachtguide.ts")).default,
      "home-faq": (await vite.ssrLoadModule("/src/content/pages/home-faq.ts")).default,
    },
  };
} finally {
  await vite.close();
}

const { getCatalog } = mod.catalog;
const { SNAP_ROUTES, SNAP_AIRPORTS } = mod.snapshot;
const { receiptAmounts, receiptSeatPrice } = mod.prices;
const { allAirportContent, allRouteContent } = mod.registry;
const catalog = getCatalog();

const failures = [];
const fail = (check, msg) => failures.push(`[${check}] ${msg}`);

// ------------------------------------------------------------ dist pages

function htmlFile(p) {
  return path.join(dist, p === "/" ? "index.html" : `${p.slice(1)}.html`);
}

/** Visible text of an element: text nodes joined with spaces (no <script>/<style>). */
function textOf(el) {
  if (!el) return "";
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, 4 /* SHOW_TEXT */);
  const parts = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const tag = n.parentElement?.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") continue;
    parts.push(n.nodeValue);
  }
  return parts.join(" ").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
}

const pages = new Map();
for (const e of catalog) {
  const file = htmlFile(e.path);
  if (!existsSync(file)) {
    fail("dist", `${e.path}: ${path.relative(root, file)} missing`);
    continue;
  }
  const html = readFileSync(file, "utf8");
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const rootEl = doc.getElementById("root");
  const main = doc.querySelector("main") ?? rootEl;
  // Main text without the numbered source list (titles there are citations).
  const mainClone = main.cloneNode(true);
  mainClone.querySelectorAll("#quellen").forEach((n) => n.remove());
  pages.set(e.path, {
    entry: e,
    html,
    doc,
    text: textOf(rootEl),
    mainText: textOf(main),
    mainNoSources: textOf(mainClone),
    jsonLd: [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent),
  });
}

// ------------------------------------------------------------ content index

const contentByPath = new Map();
for (const c of allAirportContent()) contentByPath.set(`/flughafen/${c.airportSlug}`, c);
for (const c of allRouteContent()) {
  const r = SNAP_ROUTES.find((x) => x.key === c.routeKey);
  if (r) contentByPath.set(r.path, c);
}

/** All Fact objects (anything with value + stand + sourceIds) in a content tree. */
function factsIn(node, out = []) {
  if (Array.isArray(node)) node.forEach((n) => factsIn(n, out));
  else if (node && typeof node === "object") {
    if (typeof node.value === "string" && "needsRecheck" in node && Array.isArray(node.sourceIds)) out.push(node);
    for (const v of Object.values(node)) factsIn(v, out);
  }
  return out;
}

// ------------------------------------------------------------ (a) banned

const HARD_BANS = [
  [/—/, "em dash"],
  [/bis zu 75/i, "bis zu 75"],
  [/\[REDAKTION/i, "editor note [REDAKTION"],
  [/123\s?456\s?789/, "fake phone number 123456789"],
  [
    /\b(Uber|Bolt|FreeNow|Free Now|Lyft|BlaBlaCar|SHARE ?NOW|ShareNow|Share Now|Miles Mobility|WeShare|Zity|Sixt Share|Lime|Tier|Voi|Bird|Dott|Clevershuttle|MOIA|Moia)\b/,
    "ride-hailing / car-sharing / scooter brand",
  ],
  [/Instrument Serif|serif-accent|font-serif/, "serif accent"],
];
const WORD_BANS = [
  /\bnahtlos/i,
  /revolutionär/i,
  /\binnovativ/i,
  /\bsmart\b/i,
  /Game-?Changer/i,
  /Mehrwert/i,
  /gewährleist/i,
  /sicherstell/i,
  /\bentscheidend/i,
  /essenziell/i,
  /\boptimal/i,
  /\bbietet\b/,
  /verfügt über/i,
  /zeichnet sich .* aus/i,
  /abgesichert/i,
  /100 ?% sicher/i,
  /Treuhand/i,
  /keine Taxis/i,
  /nichts fährt mehr/i,
  /Verspätungs-?(alarm|benachrichtigung|warnung)|benachrichtigen wir dich|automatisch[^.]{0,40}Verspätung/i,
];

/** Owner data still to fill in, e.g. [BETREIBER], [STRASSE], [EMAIL] (visible text only). */
const PLACEHOLDER_RE = /\[[A-ZÄÖÜ]{3,}\]/g;
const warnings = [];

function checkBans() {
  for (const [p, pg] of pages) {
    const ph = [...new Set([...pg.text.matchAll(PLACEHOLDER_RE)].map((m) => m[0]))];
    if (ph.length && pg.entry.indexable) fail("a banned", `${p}: indexable page shows placeholder(s) ${ph.join(", ")}`);
    else if (ph.length) warnings.push(`${p} (noindex): placeholder(s) ${ph.join(", ")} still to fill in`);
    for (const [re, label] of HARD_BANS) {
      const hay = label === "serif accent" ? pg.html : pg.text;
      const m = hay.match(re);
      if (m) fail("a banned", `${p}: ${label} ("${context(hay, m.index)}")`);
    }
    if (pg.entry.kind === "legal") continue;
    for (const re of WORD_BANS) {
      const m = pg.text.match(re);
      if (m) fail("a banned", `${p}: banned word ${re} ("${context(pg.text, m.index)}")`);
    }
  }
  for (const f of ["llms.txt", "llms-full.txt", "sitemap.xml", "robots.txt", "manifest.webmanifest"]) {
    const t = readFileSync(path.join(dist, f), "utf8");
    for (const [re, label] of HARD_BANS) if (re.test(t)) fail("a banned", `${f}: ${label}`);
  }
}

function context(s, i, w = 50) {
  return s.slice(Math.max(0, i - w), i + w).replace(/\s+/g, " ");
}

// ------------------------------------------------------------ (b) prices

/** Cents of every value the snapshot + pricing.ts can produce. */
const ALLOWED_CENTS = new Map();
function allow(cents, why) {
  if (!ALLOWED_CENTS.has(cents)) ALLOWED_CENTS.set(cents, why);
}
for (const r of SNAP_ROUTES) {
  for (const c of receiptAmounts(r.pricing)) allow(c, `${r.key} receipt model`);
}

const EUR_RE = /(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2}|-))?\s?€/g;
function eurosIn(text) {
  const out = [];
  for (const m of text.matchAll(EUR_RE)) {
    const euros = Number(m[1].replace(/\./g, ""));
    const cents = m[2] && m[2] !== "-" ? Number(m[2]) : 0;
    out.push({ raw: m[0], cents: euros * 100 + cents, index: m.index });
  }
  return out;
}

function officialCents(content) {
  const set = new Set();
  if (!content) return set;
  for (const f of factsIn(content)) {
    const t = `${f.value} ${f.note ?? ""}`;
    for (const e of eurosIn(t)) set.add(e.cents);
    // Ranges such as "58 bis 63 €" or "62–63 €": the first number is a euro amount too.
    for (const m of t.matchAll(/(\d+)(?:,(\d{2}))?\s?(?:bis|–|-)\s?\d+(?:,\d{2})?\s?€/g)) {
      set.add(Number(m[1]) * 100 + (m[2] ? Number(m[2]) : 0));
    }
  }
  for (const s of content.sources ?? []) for (const e of eurosIn(s.title ?? "")) set.add(e.cents);
  return set;
}
const globalOfficial = new Set();
for (const c of Object.values(mod.pages)) for (const v of officialCents(c)) globalOfficial.add(v);

function checkPrices() {
  let counted = 0;
  for (const [p, pg] of pages) {
    if (pg.entry.kind === "legal") continue; // AGB etc. quote no route prices
    const official = officialCents(contentByPath.get(p));
    for (const v of globalOfficial) official.add(v);
    // Airport pages may show their routes' official figures; the night guide all.
    if (pg.entry.kind === "airport" || pg.entry.kind === "guide" || p === "/" || p === "/flughafen") {
      for (const [cp, c] of contentByPath) {
        if (pg.entry.kind === "airport" && !cp.startsWith(`${p}/`)) continue;
        for (const v of officialCents(c)) official.add(v);
      }
    }
    const found = eurosIn(pg.text);
    counted += found.length;
    const bad = found.filter((e) => !ALLOWED_CENTS.has(e.cents) && !official.has(e.cents));
    for (const e of bad) fail("b prices", `${p}: "${e.raw}" is neither a snapshot/pricing value nor an official figure ("${context(pg.text, e.index)}")`);
    if (VERBOSE) console.log(`  ${p}: ${found.map((e) => e.raw).join(", ")}`);
  }
  // Every route page shows its own numbers, and its Offer matches.
  for (const r of SNAP_ROUTES) {
    const pg = pages.get(r.path);
    if (!pg) continue;
    const from = receiptSeatPrice(r.pricing, "from_hub", 4);
    const to = receiptSeatPrice(r.pricing, "to_hub", 4);
    const cents = new Set(eurosIn(pg.mainText).map((e) => e.cents));
    for (const [v, what] of [
      [from.richtpreisCents, "Richtpreis from the airport"],
      [to.richtpreisCents, "Richtpreis to the airport"],
      [from.todayCents, "today for 4 from the airport"],
      [from.expectedCents, "voraussichtlich for 4 from the airport"],
    ]) {
      if (!cents.has(v)) fail("b prices", `${r.path}: ${what} (${v / 100} €) not shown`);
    }
    const ld = pg.jsonLd.join("\n");
    if (!ld.includes(`"price":"${(from.todayCents / 100).toFixed(2)}"`)) fail("b prices", `${r.path}: JSON-LD Offer price is not ${(from.todayCents / 100).toFixed(2)}`);
    for (const m of ld.matchAll(/"price":"([\d.]+)"/g)) {
      const c = Math.round(Number(m[1]) * 100);
      if (!ALLOWED_CENTS.has(c)) fail("b prices", `${r.path}: JSON-LD price ${m[1]} is not a snapshot/pricing value`);
    }
  }
  return counted;
}

// ------------------------------------------------------------ (c) similarity

const PLACE_WORDS = new Set();
function addPlace(name) {
  if (!name) return;
  for (const w of String(name).toLowerCase().split(/[^a-zäöüß]+/)) if (w.length > 1) PLACE_WORDS.add(w);
}
for (const r of SNAP_ROUTES) {
  addPlace(r.city?.name);
  addPlace(r.city?.slug);
  for (const c of r.companies ?? []) addPlace(c.name);
}
for (const a of SNAP_AIRPORTS) {
  addPlace(a.code);
  addPlace(a.hub?.name);
  addPlace(a.hub?.city_name);
  for (const v of Object.values(a.airport ?? {})) if (typeof v === "string") addPlace(v);
}
// Generic words that are part of place names but also plain German.
for (const w of ["flughafen", "airport", "hbf", "hauptbahnhof", "stadt", "am", "an", "der", "die", "das", "und", "in", "halle"]) {
  PLACE_WORDS.delete(w);
}
PLACE_WORDS.add("halle");

function shingles(text, k = 5) {
  const words = text
    .toLowerCase()
    .replace(/\d+([.,:]\d+)*/g, " ")
    .replace(/[€%]/g, " ")
    .split(/[^a-zäöüß]+/)
    .filter((w) => w && !PLACE_WORDS.has(w));
  const set = new Set();
  for (let i = 0; i + k <= words.length; i++) set.add(words.slice(i, i + k).join(" "));
  return set;
}

function checkSimilarity() {
  const routes = SNAP_ROUTES.map((r) => ({ path: r.path, sh: shingles(pages.get(r.path)?.mainNoSources ?? "") }));
  const pairs = [];
  for (let i = 0; i < routes.length; i++) {
    for (let j = i + 1; j < routes.length; j++) {
      const a = routes[i].sh;
      const b = routes[j].sh;
      let inter = 0;
      for (const s of a) if (b.has(s)) inter++;
      const jaccard = inter / (a.size + b.size - inter || 1);
      const containment = inter / (Math.min(a.size, b.size) || 1);
      pairs.push({ a: routes[i].path, b: routes[j].path, jaccard, containment });
    }
  }
  pairs.sort((x, y) => y.jaccard - x.jaccard);
  for (const p of pairs.filter((x) => x.jaccard > SIMILARITY_LIMIT)) {
    fail("c similarity", `${p.a} ~ ${p.b}: ${(p.jaccard * 100).toFixed(1)} % shared 5-word shingles (limit ${SIMILARITY_LIMIT * 100} %)`);
  }
  return pairs;
}

// ------------------------------------------------------------ (d) recheck

const verified = (() => {
  const f = process.env.VERIFIED_FACTS;
  if (!f || !existsSync(f)) return null;
  return JSON.parse(readFileSync(f, "utf8"));
})();

const TIME_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;

function checkRecheck() {
  // 1. Fact values that need a recheck are never printed.
  for (const [p, c] of contentByPath) {
    const pg = pages.get(p);
    if (!pg) continue;
    for (const f of factsIn(c)) {
      if (!f.needsRecheck || !/\d/.test(f.value)) continue;
      if (pg.mainNoSources.includes(f.value.replace(/[  ]/g, " ").replace(/\s+/g, " ").trim())) {
        fail("d recheck", `${p}: fact "${f.id}" needs a recheck but its value "${f.value}" is rendered`);
      }
    }
    // 2. Timetable blocks / rows that need a recheck print no clock time.
    const blocks = c.kind === "airport" ? [c.night] : [c.fromHub, c.toHub].filter(Boolean);
    for (const b of blocks) {
      for (const row of b.rows ?? []) {
        if (row.needsRecheck && /\d{1,2}:\d{2}/.test(`${row.last} ${row.first}`)) {
          fail("d recheck", `${p}: night row "${row.destination}" needs a recheck but has clock times`);
        }
      }
    }
  }
  // 3. Clock times are only shown where they come from verified facts. A
  //    route page whose own timetable needs a recheck may still show times of
  //    a verified neighbour (e.g. the S1 to Hamburg Hbf on the Lübeck page),
  //    but no time that only a recheck route knows.
  const okTimes = new Set();
  const badTimes = new Map();
  const norm = (m) => `${Number(m[1])}:${m[2]}`;
  const timesIn = (node, out = []) => {
    if (typeof node === "string") for (const m of node.matchAll(TIME_RE)) out.push(norm(m));
    else if (Array.isArray(node)) node.forEach((n) => timesIn(n, out));
    else if (node && typeof node === "object") Object.values(node).forEach((n) => timesIn(n, out));
    return out;
  };
  const verifiedBlock = (b) => b && !b.needsRecheck;
  for (const c of contentByPath.values()) {
    for (const f of factsIn(c)) if (!f.needsRecheck) timesIn([f.value, f.note], []).forEach((t) => okTimes.add(t));
    const blocks = c.kind === "airport" ? [c.night] : [c.fromHub, c.toHub];
    for (const b of blocks.filter(verifiedBlock)) timesIn(b).forEach((t) => okTimes.add(t));
  }
  for (const c of Object.values(mod.pages)) {
    for (const f of factsIn(c)) if (!f.needsRecheck) timesIn([f.value, f.note], []).forEach((t) => okTimes.add(t));
  }
  if (verified) {
    for (const hub of verified.hubs) {
      for (const rt of hub.routes ?? []) {
        const { source_urls: _s, stand: _st, timetable_basis: _tb, ...rest } = rt;
        for (const t of timesIn(rest)) {
          if (rt.needs_recheck) (badTimes.get(t) ?? badTimes.set(t, new Set()).get(t)).add(rt.route_key);
          else okTimes.add(t);
        }
      }
    }
  }
  for (const r of SNAP_ROUTES) {
    const c = contentByPath.get(r.path);
    if (c && !c.fromHub.needsRecheck) continue;
    const shown = new Set([...(pages.get(r.path)?.mainNoSources ?? "").matchAll(TIME_RE)].map(norm));
    for (const t of shown) {
      if (!okTimes.has(t)) fail("d recheck", `${r.path}: timetable needs a recheck and ${t} is not a verified time`);
    }
  }
  for (const [p, pg] of pages) {
    if (!["airport", "guide", "home", "route"].includes(pg.entry.kind)) continue;
    const shown = new Set([...pg.mainNoSources.matchAll(TIME_RE)].map(norm));
    for (const t of shown) {
      if (badTimes.has(t) && !okTimes.has(t)) {
        fail("d recheck", `${p}: shows ${t}, a time only known from routes that need a recheck (${[...badTimes.get(t)].join(", ")})`);
      }
    }
  }
}

// ------------------------------------------------------------ (e) copy guards

/** Capitalised Sie/Ihr/Ihnen after a lower-case word or a comma: a form of address, not a sentence start. */
const FORMAL_RE = /(?<=[a-zäöüß,;)]\s+)(Sie|Ihnen|Ihr|Ihre|Ihrem|Ihren|Ihrer|Ihres)\b/g;
const QUOTE_RE = /„[^“”]*[“”]|“[^”]*”|"[^"]*"|»[^«]*«/g;
/** A list letter at the start of a block ("a) Sie gilt nur für diese Fahrt"): what follows starts a sentence. */
const LIST_LETTER_RE = /^\s*[a-z]\)\s+/;
const BLOCK_SEL = "p, li, td, th, h1, h2, h3, h4, h5, h6, dt, dd, figcaption, caption, summary, blockquote, label, button, a";
// Old fixed-model wording. Official or agreed taxi Festpreise (Tarifordnung,
// Zentrale, Vorbestellung) stay allowed; only "Festpreis" as our own price is banned.
const FIXED_MODEL_BANS = [
  /Mehr zahlst du nie/i,
  /fester Anteil/i,
  /\bsteht (?:vorher |vorab |schon |bereits )?fest\b/i,
  /\b(?:der|dein|unser|euer) Preis steht\b/i,
  /Preis (?:ist|bleibt) (?:fix|fest)\b/i,
  /trägt[^.]{0,40}\bDifferenz/i,
  /fester Preis/i,
  /Fester Streckenpreis/i,
  /unser\w* Festpreis/i,
  /(?:TaxiTeilen|wir)\s+(?:rechne\w*|berechne\w*|nimmt|nehmen|legt|legen)[^.]{0,40}\bmit [^.]{0,20}Festpreis/i,
  /Festpreis[^.]{0,30}(?:bei TaxiTeilen|geteilt durch)/i,
  /Festpreise? (?:der|einer) Strecke/i,
];

/** Old fixed-model wording on a rendered page. */
function fixedModelProblems(text) {
  const out = [];
  for (const re of FIXED_MODEL_BANS) {
    const m = text.match(re);
    if (m) out.push(context(text, m.index));
  }
  return out;
}

/** Payout timing: needs "frühestens" (or "nicht vor") in the same sentence before it; deadlines ("bis 48 Stunden nach …") are fine. */
const PAYOUT_RE = /48 Stunden nach (?:der |dem )?(?:Abfahrt|Fahrt|Abflug)|nach 48 Stunden/g;
const SAME_AMOUNT_RE = /(\d[\d.]*(?:,\d{2})?\s?€)\s+(?:beziehungsweise|bzw\.|oder|und)\s+(\d[\d.]*(?:,\d{2})?\s?€)/g;

function apiLikeUrl(u) {
  let url;
  try {
    url = new URL(u);
  } catch {
    return "not a URL";
  }
  if (url.protocol !== "https:") return "not https";
  if (/^(api|webapi|rest)\./i.test(url.hostname) || /\.transport\.rest$/i.test(url.hostname)) return "API host";
  if (/(^|\/)(api|webapi|rest)(\/|$)/i.test(url.pathname) || /\.json$/i.test(url.pathname)) return "API path";
  return "";
}

function payoutProblems(text) {
  const out = [];
  for (const m of text.matchAll(PAYOUT_RE)) {
    const sentenceStart = Math.max(text.lastIndexOf(". ", m.index), text.lastIndexOf("? ", m.index), text.lastIndexOf(": ", m.index), 0);
    const before = text.slice(Math.max(sentenceStart, m.index - 80), m.index);
    // "bis 48 Stunden nach der Abfahrt melden" is a deadline, not a payout date.
    if (/\b(bis|innerhalb von|spätestens)\s*$/i.test(before)) continue;
    if (!/frühestens|nicht vor/i.test(before)) out.push(context(text, m.index));
  }
  return out;
}

function sameAmountProblems(text) {
  const out = [];
  for (const m of text.matchAll(SAME_AMOUNT_RE)) {
    const norm = (x) => x.replace(/\s/g, "").replace(/,00€$/, "€");
    if (norm(m[1]) === norm(m[2])) out.push(context(text, m.index));
  }
  return out;
}

function checkCopyGuards() {
  const faqSeen = new Map();
  for (const [p, pg] of pages) {
    const doc = pg.doc;
    // 1. Formal address of the reader.
    // Statutory model texts on legal pages (Anlage 1 and 2 of the AGB) must keep
    // the Sie-form of the law (Art. 246a § 1 Abs. 2 EGBGB); everything else is checked.
    const texts = [...doc.querySelectorAll(BLOCK_SEL)]
      .filter((el) => !(pg.entry.kind === "legal" && el.closest("[data-gesetzliches-muster]")))
      .map((el) => (el.textContent ?? "").replace(LIST_LETTER_RE, ""));
    texts.push(doc.title, doc.querySelector('meta[name="description"]')?.getAttribute("content") ?? "");
    const formal = new Set();
    for (const raw of texts) {
      const t = raw.replace(/[  ]/g, " ").replace(/\s+/g, " ").replace(QUOTE_RE, " ");
      for (const m of t.matchAll(FORMAL_RE)) formal.add(context(t, m.index, 40).trim());
    }
    for (const ctx of formal) fail("e copy", `${p}: formal "Sie/Ihr" addresses the reader ("${ctx}"); write "du"`);

    // 2. FAQPage pairs marked up once per site.
    for (const raw of pg.jsonLd) {
      let ld;
      try {
        ld = JSON.parse(raw);
      } catch {
        fail("e copy", `${p}: JSON-LD does not parse`);
        continue;
      }
      const nodes = [ld, ...(ld["@graph"] ?? [])];
      for (const n of nodes) {
        if (![n?.["@type"]].flat().includes("FAQPage")) continue;
        for (const q of n.mainEntity ?? []) {
          const key = `${q.name}\u0000${q.acceptedAnswer?.text ?? ""}`;
          const first = faqSeen.get(key);
          if (first && first !== p) fail("e copy", `${p}: FAQPage repeats "${q.name}" with the same answer as ${first}; mark it up on one page only`);
          else if (!first) faqSeen.set(key, p);
        }
      }
    }

    // 3. Payout timing and repeated amounts (visible text, all pages).
    for (const ctx of payoutProblems(pg.text)) fail("e copy", `${p}: payout timing without "frühestens" ("${ctx}")`);
    for (const ctx of sameAmountProblems(pg.text)) fail("e copy", `${p}: the same amount twice ("${ctx}")`);

    // 4. No empty table cells (on phones the cell label would stand alone).
    for (const td of doc.querySelectorAll("main td")) {
      if ((td.textContent ?? "").trim() === "") {
        const row = td.closest("tr");
        const label = td.getAttribute("data-label") ?? "?";
        fail("e copy", `${p}: empty table cell "${label}" in row "${(row?.querySelector("th, td")?.textContent ?? "").trim()}"`);
      }
    }

    // 5. Source links: https, readable pages, no API endpoints.
    for (const a of doc.querySelectorAll("#quellen a[href]")) {
      const why = apiLikeUrl(a.getAttribute("href"));
      if (why) fail("e copy", `${p}: source link ${a.getAttribute("href")} (${why})`);
    }
  }

  // Every route page says that a higher fare is shared by all and settled by the receipt.
  for (const r of SNAP_ROUTES) {
    const pg = pages.get(r.path);
    if (pg && !/Mehrbetrag/.test(pg.mainNoSources)) fail("e copy", `${r.path}: no sentence that all share a higher fare ("Mehrbetrag")`);
    if (pg && !/Beleg/.test(pg.mainNoSources)) fail("e copy", `${r.path}: no sentence that the receipt decides ("Beleg")`);
  }

  // Receipt model guards (owner decisions 17.12.2026); legal pages keep their own wording.
  for (const [p, pg] of pages) {
    if (pg.entry.kind === "legal") continue;
    for (const ctx of fixedModelProblems(pg.text)) fail("e copy", `${p}: fixed-price wording of the old model ("${ctx}")`);
  }

  // Sources in the content files (also printed in llms-full.txt).
  const contentSets = [...allAirportContent(), ...allRouteContent(), ...Object.values(mod.pages)];
  for (const c of contentSets) {
    for (const s of c.sources ?? []) {
      const why = apiLikeUrl(s.url);
      if (why) fail("e copy", `${c.airportSlug ?? c.routeKey ?? "page"} ${s.id}: source ${s.url} (${why})`);
    }
  }
  for (const f of ["llms.txt", "llms-full.txt"]) {
    const t = readFileSync(path.join(dist, f), "utf8");
    for (const ctx of payoutProblems(t)) fail("e copy", `${f}: payout timing without "frühestens" ("${ctx}")`);
    for (const ctx of sameAmountProblems(t)) fail("e copy", `${f}: the same amount twice ("${ctx}")`);
  }
}

// ------------------------------------------------------------ direction wording

/**
 * "{X.hub_name} nach Kiel" is the from_hub direction, "Kiel nach
 * {X.hub_name}" the to_hub one: price tokens of the same route prefix in the
 * same string must use that direction's suffix (unsuffixed = to_hub).
 */
const DIRECTED_TOKEN = /\{((?:[A-Z]{3}:)?(?:[a-z0-9-]+\.)?)(richtpreis|cap|max_fare|above_cap_fare|p[234]_[a-z_]+?)(_to_hub|_from_hub)?\}/g;
function contentFiles(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const full = path.join(dir, f);
    if (statSync(full).isDirectory()) contentFiles(full, out);
    else if (f.endsWith(".ts")) out.push(full);
  }
  return out;
}
function checkDirectionWording() {
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const file of contentFiles(path.join(root, "src/content"))) {
    const rel = path.relative(root, file);
    for (const str of readFileSync(file, "utf8").match(/"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? []) {
      for (const sentence of str.split(/(?<=[.!?])\s+/)) {
        for (const hm of sentence.matchAll(/\{((?:[A-Z]{3}:)?(?:[a-z0-9-]+\.)?)hub_name\}/g)) {
          const prefix = hm[1];
          const fromHub = new RegExp(`${esc(hm[0])} nach `).test(sentence);
          const toHub = new RegExp(` nach ${esc(hm[0])}`).test(sentence);
          if (fromHub === toHub) continue;
          for (const tm of sentence.matchAll(DIRECTED_TOKEN)) {
            if (tm[1] !== prefix) continue;
            if (tm[2] === "richtpreis" && !tm[3]) continue; // richtpreis_both etc.
            if (/_both$/.test(tm[2])) continue;
            const isFrom = tm[3] === "_from_hub";
            if (fromHub !== isFrom) {
              fail("e copy", `${rel}: "${tm[0]}" is the ${isFrom ? "from_hub" : "to_hub"} price, but the text says ${fromHub ? `${hm[0]} nach ...` : `... nach ${hm[0]}`}`);
            }
          }
        }
      }
    }
  }
}

// ------------------------------------------------------------ run

checkBans();
const euroCount = checkPrices();
const pairs = checkSimilarity();
checkRecheck();
checkCopyGuards();
checkDirectionWording();

console.log(`check-content: ${pages.size} pages, ${euroCount} euro amounts checked against ${ALLOWED_CENTS.size} snapshot/pricing values`);
console.log("check-content: most similar route pages (Jaccard of 5-word shingles, numbers and places stripped):");
for (const p of pairs.slice(0, 5)) {
  console.log(`  ${(p.jaccard * 100).toFixed(1).padStart(5)} %  ${p.a} ~ ${p.b}  (containment ${(p.containment * 100).toFixed(1)} %)`);
}
if (!verified) console.log("check-content: VERIFIED_FACTS not set, skipped the cross-page time check against verified-facts.json");
for (const w of warnings) console.warn(`check-content: warning: ${w}`);
if (failures.length) {
  console.error(`\ncheck-content: ${failures.length} problem(s):`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log("check-content: all checks passed");
