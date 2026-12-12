import { renderHeadTags } from "./head";
import { getCatalog } from "@/content/catalog";
import { renderPageHead } from "@/seo/head";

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

/** The 404 page (not in the catalog). */
const NOT_FOUND_ENTRY: PrerenderEntry = entry(
  NOT_FOUND_PATH,
  {
    title: "Seite nicht gefunden | TaxiTeilen",
    description: "Diese Seite gibt es nicht. Von der Startseite aus findest du alle Strecken.",
    indexable: false,
    canonical: false,
  },
  "404.html",
);

/**
 * All prerendered pages: every page of the catalog (src/content/catalog.ts:
 * home, airports, routes, guides, legal pages) plus 404.html. To add a page,
 * add it to the catalog and register its route in src/AppRoutes.tsx. Paths
 * must be unique; the prerender script fails on duplicates.
 */
export function getPrerenderEntries(): PrerenderEntry[] {
  const pages = getCatalog().map(
    (p): PrerenderEntry => ({ path: p.path, outFile: pathToOutFile(p.path), head: renderPageHead(p), indexable: p.indexable }),
  );
  return [...pages, NOT_FOUND_ENTRY];
}
