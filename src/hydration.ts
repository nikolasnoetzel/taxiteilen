import { isAppPath } from "@/app-paths";
import { getCatalogEntry } from "@/content/catalog";
import { NOT_FOUND_PATH } from "@/prerender/entries";

/** "/agb/" → "/agb"; "/" stays "/". */
function normalize(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname;
}

/**
 * Whether the prerendered markup in #root may be hydrated at `pathname`.
 *
 * scripts/prerender.mjs writes the path a page was rendered for into
 * data-path ("/__404__" for dist/404.html). Static hosts can serve that HTML
 * under another URL: /AGB gets 404.html (agb.html is looked up by exact
 * name), while react-router matches the app routes case-insensitively, so
 * the client would render a different page than the server did and React
 * throws hydration errors #418/#423. Hydrate only when the client renders
 * exactly what the server rendered; otherwise the caller renders from
 * scratch with createRoot.
 *
 * - A page hydrates only at its own path (the prerendered routes are
 *   caseSensitive in src/AppRoutes.tsx).
 * - 404.html hydrates where the router renders NotFound: neither a catalog
 *   page nor a client-only app route.
 * - Markup without data-path (older builds) hydrates as before.
 */
export function canHydrate(renderedPath: string | undefined, pathname: string): boolean {
  if (!renderedPath) return true;
  const current = normalize(pathname);
  if (renderedPath === NOT_FOUND_PATH) return !isAppPath(current) && !getCatalogEntry(current);
  return renderedPath === current;
}
