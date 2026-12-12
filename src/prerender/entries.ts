import { renderHeadTags } from "./head";

/**
 * One prerendered HTML file.
 *
 * scripts/prerender.mjs gets this list from the SSR bundle
 * (dist-ssr/entry-server.js → getPrerenderEntries()), renders each `path`
 * with the same route tree as the client (src/AppRoutes.tsx), puts `head`
 * into <head> and writes dist/<outFile>.
 */
export interface PrerenderEntry {
  /** URL path the router renders ("/", "/agb", "/flughafen/muenchen"). Lowercase, no trailing slash. */
  path: string;
  /** Output file relative to dist/ ("index.html", "agb.html", "404.html"). Default: pathToOutFile(path). */
  outFile: string;
  /** Raw HTML for <head> (title, description, robots, canonical, OG, JSON-LD). Build it with renderHeadTags(). */
  head: string;
  /**
   * true → may appear in sitemap.xml / llms.txt. false → the head must carry
   * robots noindex (renderHeadTags does that) and the page stays out of both.
   */
  indexable: boolean;
}

/** Router path used to render the 404 page (matches the "*" route). */
export const NOT_FOUND_PATH = "/__404__";

/** "/" → "index.html", "/agb" → "agb.html", "/flughafen/muenchen" → "flughafen/muenchen.html". */
export function pathToOutFile(path: string): string {
  if (path === "/") return "index.html";
  return `${path.replace(/^\/+/, "").replace(/\/+$/, "")}.html`;
}

function entry(
  path: string,
  meta: { title: string; description: string; indexable: boolean; canonical?: boolean },
  outFile = pathToOutFile(path),
): PrerenderEntry {
  return {
    path,
    outFile,
    indexable: meta.indexable,
    head: renderHeadTags({
      title: meta.title,
      description: meta.description,
      indexable: meta.indexable,
      canonicalPath: meta.canonical === false ? undefined : path,
    }),
  };
}

/** Pages that exist since stage A1. */
const BASE_ENTRIES: PrerenderEntry[] = [
  entry("/", {
    title: "Taxi vom Flughafen teilen, Taxikosten aufteilen | TaxiTeilen",
    description:
      "Spät gelandet und keine Bahn mehr? Teil dir das Taxi vom Flughafen in die Stadt. Fester Streckenpreis, Anteil vorab bezahlt.",
    indexable: true,
  }),
  entry("/agb", {
    title: "AGB | TaxiTeilen",
    description:
      "Allgemeine Geschäftsbedingungen von TaxiTeilen: Buchung, Bezahlung, Stornierung und Auszahlung bei geteilten Taxifahrten.",
    indexable: true,
  }),
  entry("/datenschutz", {
    title: "Datenschutzerklärung | TaxiTeilen",
    description: "Welche Daten TaxiTeilen verarbeitet, wofür und wie lange, und welche Rechte du hast.",
    indexable: true,
  }),
  entry("/impressum", {
    title: "Impressum | TaxiTeilen",
    description: "Anbieterkennzeichnung und Kontakt von TaxiTeilen.",
    indexable: true,
  }),
  entry(
    NOT_FOUND_PATH,
    {
      title: "Seite nicht gefunden | TaxiTeilen",
      description: "Diese Seite gibt es nicht. Von der Startseite aus findest du alle Strecken.",
      indexable: false,
      canonical: false,
    },
    "404.html",
  ),
];

/**
 * All prerendered pages. Stage A2: append the catalog's entries here
 * (e.g. `...buildCatalog().map(toPrerenderEntry)`) and register their routes
 * in src/AppRoutes.tsx. Paths must be unique; the prerender script fails on
 * duplicates.
 */
export function getPrerenderEntries(): PrerenderEntry[] {
  return [...BASE_ENTRIES];
}
